const express = require('express');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const path = require('path');
const { randomBytes } = require('crypto');
const TransaksiBgr = require('../models/TransaksiBgr');
const DonaturBgr = require('../models/DonaturBgr');
const User = require('../models/User');
const { pageRole, requireRole } = require('../middleware/auth');
const { writeBgrReport, jakartaDay } = require('../utils/bgrReport');
const { writeBgrTablePdf } = require('../utils/bgrTablePdf');
const { tulisAudit } = require('../utils/audit');

const { namaTagihan, rekapTagihan } = require('../utils/bgrTagihan');

const router = express.Router();
const admin = pageRole('admin');
const mobilePath = '/api/bgr-mobile';
const mobileAdmin = requireRole('admin');
const mobileSessionDuration = 30 * 24 * 60 * 60 * 1000;
const mobileSessionRefresh = 24 * 60 * 60 * 1000;

function refreshMobileSession(req) {
  req.session.cookie.maxAge = mobileSessionDuration;
  req.session.bgrSessionRefreshedAt = Date.now();
}

router.use(mobilePath, (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, files: 1, fields: 1 } }).single('transaksiJson');
const contohJson = path.join(__dirname, '../data/transaksi-bgr-rt02-2026-12-02.json');
const adminPath = '/admin/kas-bgr';
const loginPath = adminPath + '/login';
const loginAttempts = new Map();
const attemptWindow = 15 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [ip, attempt] of loginAttempts) {
    if (attempt.expiresAt <= now) loginAttempts.delete(ip);
  }
}, attemptWindow).unref();

const donaturPath = adminPath + '/donatur';
const dataDonaturJson = path.join(__dirname, '../data/donatur-bgr-rt02.json');
const rupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const tanggalPdf = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Jakarta' });
const tanggalWib = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'Asia/Jakarta' });

function listDonatur() {
  return DonaturBgr.find().select('donatur periode nominal').sort({ periode: 1, _id: 1 }).lean();
}

async function buildKasBgr(cutoff) {
  const [transactions, additions] = await Promise.all([
    TransaksiBgr.find().sort({ tanggal: 1, _id: 1 }).lean(),
    DonaturBgr.aggregate([
      { $match: { periode: 2, kas_gelombang: { $exists: true } } },
      { $group: { _id: '$kas_gelombang', nominal: { $sum: '$nominal' }, updatedAt: { $max: '$updatedAt' } } }
    ])
  ]);
  // Keep outstanding obligations in the budget even when their due date is later.
  const rows = cutoff ? transactions.filter(row =>
    (row.tipe === 'kredit' && row.status === 'belum_lunas') || jakartaDay(row.tanggal) <= cutoff
  ) : transactions;
  // The donor record is the source of the increment, so a retry or donor edit cannot double-count it.
  const byKas = new Map(additions.map(entry => [String(entry._id), entry]));
  const totals = { debet: 0, kredit: 0, lunas: 0 };
  let updatedAt;
  const bukuKas = [];
  for (const row of rows) {
    const adjustment = byKas.get(String(row._id));
    if (row.tipe === 'debet' && adjustment) row.nominal += adjustment.nominal;
    if (adjustment && (!updatedAt || adjustment.updatedAt > updatedAt)) updatedAt = adjustment.updatedAt;
    if (row.tipe === 'debet' || row.status === 'lunas') {
      const masuk = row.tipe === 'debet' ? row.nominal : 0;
      const keluar = row.tipe === 'kredit' ? Math.abs(row.nominal) : 0;
      totals.debet += masuk;
      totals.lunas += keluar;
      bukuKas.push({ ...row, masuk, keluar, saldo: totals.debet - totals.lunas });
    }
    if (!updatedAt || row.updatedAt > updatedAt) updatedAt = row.updatedAt;
  }
  totals.saldoKas = totals.debet - totals.lunas;
  const tagihan = rekapTagihan(rows);
  totals.kredit = tagihan.reduce((sum, group) => sum + group.awal, 0);
  totals.belumLunas = tagihan.reduce((sum, group) => sum + group.sisa, 0);
  totals.kekurangan = Math.max(0, totals.kredit - totals.debet);

  return { rows, bukuKas, totals, updatedAt, tagihan };
}

async function renderBgr(req, res, { isAdmin = false, form, editId, error, importError, importResult, donaturNotice } = {}) {
  const [{ rows, bukuKas, totals, updatedAt, tagihan }, donors] = await Promise.all([buildKasBgr(), listDonatur()]);
  if (isAdmin && !req.session.bgrToken) {
    req.session.bgrToken = randomBytes(32).toString('hex');
  }
  res.render('kas-bgr', {
    isAdmin, user: isAdmin ? req.session.user : null, rows, bukuKas, totals, updatedAt, tagihan, form,
    editId, error, importError, importResult, donors, donaturNotice, csrfToken: req.session.bgrToken,
    formatRupiah: amount => rupiah.format(amount),
    formatTanggal: date => tanggalWib.format(date)
  });
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res)).catch(next);
}

function validateTransaction(form) {
  const nominalPattern = form.tipe === 'kredit' ? /^-?[1-9][0-9]{0,11}$/ : /^[1-9][0-9]{0,11}$/;
  const date = new Date(form.tanggal + 'T00:00:00.000Z');
  let error;
  if (!form.keterangan || form.keterangan.length > 255) {
    error = 'Isi nama transaksi dengan maksimal 255 karakter.';
  } else if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(form.tanggal) ||
      Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== form.tanggal) {
    error = 'Pilih tanggal transaksi yang valid.';
  } else if (!nominalPattern.test(form.nominal)) {
    error = 'Isi nominal rupiah utuh dengan nilai absolut 1 sampai 999.999.999.999. Nilai minus hanya untuk kredit.';
  } else if (!['debet', 'kredit'].includes(form.tipe) ||
      (form.tipe === 'kredit' && !['lunas', 'belum_lunas'].includes(form.status))) {
    error = 'Pilih jenis transaksi dan status kredit yang valid.';
  }

  if (form.tagihan != null && (typeof form.tagihan !== 'string' || form.tagihan.length > 80)) {
    error = 'Nama kelompok tagihan maksimal 80 karakter.';
  }
  if (error) return { error };

  const data = {
    keterangan: form.keterangan,
    tanggal: date,
    tipe: form.tipe,
    nominal: Number(form.nominal),
    status: form.tipe === 'kredit' ? form.status : null
  };
  if (form.tagihan != null) data.tagihan = form.tipe === 'kredit' ? form.tagihan.trim() : '';
  return { data };
}

// Load PDF.js only when an admin requests PNG pages.
const pdfJsBuild = path.dirname(require.resolve('pdfjs-dist/legacy/build/pdf.min.mjs'));
for (const file of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  router.get(adminPath + '/pdfjs/' + file, admin, (req, res) => {
    res.type('application/javascript').sendFile(path.join(pdfJsBuild, file));
  });
}

router.get(adminPath + '/laporan-keuangan.pdf', admin, asyncRoute(async (req, res) => {
  const printedAt = new Date();
  const [kas, donors] = await Promise.all([buildKasBgr(jakartaDay(printedAt)), listDonatur()]);
  res.set('Cache-Control', 'private, no-store');
  writeBgrReport(res, { ...kas, donors, printedAt });
}));

router.get('/umum/kas-bgr', asyncRoute((req, res) => renderBgr(req, res)));
router.get('/umum/kas-bgr/unduh/:tabel.pdf', asyncRoute(async (req, res) => {
  const money = value => rupiah.format(value).replace(/\s/g, ' ');
  if (req.params.tabel === 'donatur') {
    const donors = await listDonatur();
    return writeBgrTablePdf(res, {
      title: 'Donatur Pembangunan BGR',
      filename: 'donatur-bgr',
      columns: [
        { label: 'No', width: 42 }, { label: 'Donatur', width: 286 },
        { label: 'Periode', width: 75, align: 'center' }, { label: 'Nominal', width: 126, align: 'right' }
      ],
      rows: donors.map((row, i) => [String(i + 1), row.donatur, String(row.periode), money(row.nominal)])
    });
  }
  if (!['rab', 'kas'].includes(req.params.tabel)) return res.sendStatus(404);
  const { bukuKas, totals, tagihan } = await buildKasBgr();
  const amount = (label, width) => ({ label, width, align: 'right' });
  if (req.params.tabel === 'rab') {
    return writeBgrTablePdf(res, {
      title: 'RAB dan Utang BGR', filename: 'rab-bgr',
      columns: [{ label: 'Pekerjaan', width: 184 }, amount('Total biaya', 115), amount('Dibayar', 115), amount('Sisa utang', 115)],
      rows: tagihan.map(g => [g.nama, money(g.awal), money(g.dibayar), money(g.sisa)]),
      total: ['Total', money(totals.kredit), money(totals.lunas), money(totals.belumLunas)]
    });
  }
  return writeBgrTablePdf(res, {
    title: 'Buku Kas BGR', filename: 'buku-kas-bgr',
    columns: [
      { label: 'No', width: 37 }, { label: 'Transaksi', width: 250 }, { label: 'Tanggal', width: 101 },
      amount('Masuk', 125), amount('Keluar', 125), amount('Saldo kas', 140)
    ],
    rows: bukuKas.map((row, i) => [
      String(i + 1), row.keterangan, tanggalPdf.format(row.tanggal),
      row.masuk ? money(row.masuk) : '-', row.keluar ? money(row.keluar) : '-', money(row.saldo)
    ]),
    total: ['', 'Total', '', money(totals.debet), money(totals.lunas), money(totals.saldoKas)]
  });
}));

function renderBgrLogin(req, res, message) {
  if (req.path.startsWith(mobilePath)) {
    return res.json({ token: req.session.bgrLoginToken, message });
  }
  return res.render('login-bgr', { token: req.session.bgrLoginToken, message });
}

router.get(adminPath, asyncRoute((req, res) => {
  if (req.session.user?.role === 'admin') {
    const bayar = req.query.bayar;
    const form = typeof bayar === 'string' && bayar.length <= 80 ? {
      tipe: 'kredit', status: 'lunas', tagihan: bayar, pembayaran: true,
      keterangan: 'Cicilan ' + bayar,
      tanggal: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date())
    } : undefined;
    return renderBgr(req, res, { isAdmin: true, form });
  }
  req.session.bgrLoginToken ||= randomBytes(32).toString('hex');
  return renderBgrLogin(req, res);
}));

router.get(mobilePath + '/login', (req, res) => {
  req.session.bgrLoginToken ||= randomBytes(32).toString('hex');
  return renderBgrLogin(req, res);
});

router.post([loginPath, mobilePath + '/login'], asyncRoute(async (req, res) => {
  const { username, password, token } = req.body || {};
  if (!req.session.bgrLoginToken || token !== req.session.bgrLoginToken) return res.sendStatus(403);
  if (typeof username !== 'string' || !username.trim() || username.length > 255 ||
      typeof password !== 'string' || !password || password.length > 1024) {
    return renderBgrLogin(req, res.status(400), 'Masukkan username dan password yang valid.');
  }

  const now = Date.now();
  let attempt = loginAttempts.get(req.ip);
  if (!attempt || attempt.expiresAt <= now) {
    attempt = { count: 0, expiresAt: now + attemptWindow };
    loginAttempts.set(req.ip, attempt);
  }
  if (attempt.count >= 10) {
    res.set('Retry-After', String(Math.ceil((attempt.expiresAt - now) / 1000)));
    return renderBgrLogin(req, res.status(429), 'Terlalu banyak percobaan. Coba lagi dalam beberapa menit.');
  }
  attempt.count++;

  const user = await User.findOne({ username: username.trim(), aktif: true, role: 'admin' });
  if (!user || !await bcrypt.compare(password, user.password)) {
    return renderBgrLogin(req, res.status(401), 'Username atau password admin salah.');
  }

  const { publicWarga } = req.session;
  await new Promise((resolve, reject) => req.session.regenerate(err => err ? reject(err) : resolve()));
  if (publicWarga) req.session.publicWarga = publicWarga;
  req.session.user = { id: user._id, nama: user.nama, role: user.role, area: user.area };
  const mobile = req.path.startsWith(mobilePath);
  if (mobile) {
    req.session.bgrToken = randomBytes(32).toString('hex');
    refreshMobileSession(req);
  }
  await new Promise((resolve, reject) => req.session.save(err => err ? reject(err) : resolve()));
  if (mobile) return res.json({ nama: user.nama, csrfToken: req.session.bgrToken });
  return res.redirect(303, adminPath);
}));
router.get(adminPath + '/:id/edit', admin, asyncRoute(async (req, res) => {
  const { id } = req.params;
  const form = /^[a-f0-9]{24}$/i.test(id) && await TransaksiBgr.findById(id).lean();
  if (!form) return res.sendStatus(404);
  form.tagihan = namaTagihan(form);
  if (form.nominal < 0 && form.status === 'lunas') {
    form.pembayaran = true;
    form.nominal = Math.abs(form.nominal);
  }
  form.tanggal = form.tanggal.toISOString().slice(0, 10);
  const linkedDonations = Boolean(await DonaturBgr.exists({ kas_gelombang: id }));
  return renderBgr(req, res, { isAdmin: true, form: { ...form, linkedDonations }, editId: id });
}));

router.post([adminPath, adminPath + '/:id/edit'], admin, asyncRoute(async (req, res) => {
  if (!validBgrToken(req)) return res.sendStatus(403);
  const editId = req.params.id;
  if (editId && !/^[a-f0-9]{24}$/i.test(editId)) return res.sendStatus(404);
  const form = {};
  for (const name of ['keterangan', 'tanggal', 'tipe', 'nominal', 'status']) {
    form[name] = typeof req.body[name] === 'string' ? req.body[name].trim() : '';
  }

  form.tagihan = typeof req.body.tagihan === 'string' ? req.body.tagihan.trim() : '';
  form.pembayaran = req.body.pembayaran === 'ya';
  if (form.pembayaran) {
    form.tipe = 'kredit';
    form.status = 'lunas';
  }
  const { data, error } = validateTransaction(form);
  if (data && data.nominal < 0) {
    return renderBgr(req, res.status(422), { isAdmin: true, form, editId,
      error: 'Masukkan nominal positif. Untuk cicilan, gunakan tombol Bayar di tabel RAB.' });
  }
  if (editId) form.linkedDonations = Boolean(await DonaturBgr.exists({ kas_gelombang: editId }));
  if (data && form.linkedDonations && (data.tipe !== 'debet' || !/^Donasi Gelombang 2$/i.test(data.keterangan))) {
    return renderBgr(req, res.status(422), { isAdmin: true, form, editId,
      error: 'Transaksi yang terhubung harus tetap berjenis Debet dan bernama Donasi Gelombang 2.' });
  }
  if (error) return renderBgr(req, res.status(422), { isAdmin: true, form, editId, error });

  const original = editId ? await TransaksiBgr.findById(editId).lean() : null;
  if (editId && !original) return res.sendStatus(404);
  const reject = message => renderBgr(req, res.status(422), { isAdmin: true, form, editId, error: message });
  if (original && form.pembayaran !== (original.nominal < 0 && original.status === 'lunas')) {
    return reject('Jenis pembayaran tidak sesuai dengan transaksi awal.');
  }
  if (form.pembayaran) {
    const group = (await buildKasBgr()).tagihan.find(g => g.nama.toLowerCase() === data.tagihan.toLowerCase());
    if (!group || (original && namaTagihan(original).toLowerCase() !== group.nama.toLowerCase()) ||
        data.nominal > group.sisa + (original ? Math.abs(original.nominal) : 0)) {
      return reject('Periksa kelompok tagihan dan pastikan pembayaran tidak melebihi sisa utang.');
    }
    // Simpan satu transaksi dengan format yang juga dibaca aplikasi Android.
    data.tagihan = group.nama;
    data.nominal = -data.nominal;
  } else if (original?.status === 'belum_lunas' && original.nominal > 0 &&
      (original.nominal !== data.nominal || data.status !== original.status || namaTagihan(original) !== data.tagihan)) {
    const group = (await buildKasBgr()).tagihan.find(g => g.nama.toLowerCase() === namaTagihan(original).toLowerCase());
    if (group?.dibayar && req.body.koreksiAwal !== 'ya') {
      form.konfirmasiAwal = true;
      return reject('Cicilan sudah dihitung. Sisa kelompok ' + rupiah.format(group.sisa) +
        '. Untuk mencatat pembayaran, gunakan tombol Bayar di tabel RAB.');
    }
  }
  if (data.status === 'belum_lunas' && !data.tagihan) data.tagihan = namaTagihan(data) === 'Tanpa kelompok'
    ? data.keterangan.slice(0, 80) : namaTagihan(data);
  const row = editId
    ? await TransaksiBgr.findByIdAndUpdate(editId, data, { new: true, runValidators: true })
    : await TransaksiBgr.create({ ...data, dibuat_oleh: req.session.user.id });
  if (!row) return res.sendStatus(404);
  await tulisAudit(req, editId ? 'UPDATE' : 'CREATE', 'Kas BGR', row.keterangan);
  return res.redirect(303, adminPath);
}));

router.get(adminPath + '/data-json', admin, (req, res) => res.download(contohJson));

function validBgrToken(req) {
  return req.session.bgrToken && req.body?.csrfToken === req.session.bgrToken;
}

function deleteBgrRow(Model, auditModule, nameField, anchor) {
  return asyncRoute(async (req, res) => {
    if (!validBgrToken(req)) return res.sendStatus(403);
    const { id } = req.params;
    if (!/^[a-f0-9]{24}$/i.test(id)) return res.sendStatus(404);
    if (Model === TransaksiBgr && await DonaturBgr.exists({ kas_gelombang: id })) {
      return renderBgr(req, res.status(409), { isAdmin: true,
        error: 'Hapus donatur yang terhubung sebelum menghapus transaksi Donasi Gelombang 2.' });
    }
    const row = await Model.findByIdAndDelete(id);
    if (!row) return res.sendStatus(404);
    await tulisAudit(req, 'DELETE', auditModule, row[nameField]);
    return res.redirect(303, adminPath + anchor);
  });
}

router.post(adminPath + '/:id/hapus', admin,
  deleteBgrRow(TransaksiBgr, 'Kas BGR', 'keterangan', '#transaksi-bgr'));

function validateDonatur(input, fromJson) {
  const donatur = typeof input?.donatur === 'string' ? input.donatur.trim() : '';
  if (!donatur || donatur.length > 255) return { error: 'Isi nama donatur dengan maksimal 255 karakter.' };

  const integer = value => fromJson ? value :
    (typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : NaN);
  const periode = integer(input.periode);
  if (!Number.isSafeInteger(periode) || periode < 1 || periode > 999999) {
    return { error: 'Periode harus berupa bilangan bulat antara 1 dan 999.999.' };
  }
  const nominal = integer(input.nominal);
  if (!Number.isSafeInteger(nominal) || nominal < 1 || nominal > 999999999999) {
    return { error: 'Nominal harus berupa rupiah utuh antara 1 dan 999.999.999.999.' };
  }
  return { data: { donatur, periode, nominal } };
}

function importJson(Model, auditModule, validate, renderResult) {
  function readImportFile(req, res, next) {
    upload(req, res, error => {
      if (!error) return next();
      renderResult(req, res.status(400), { error: 'Pilih satu file JSON dengan ukuran maksimal 1 MB.' }).catch(next);
    });
  }

  return [readImportFile, asyncRoute(async (req, res) => {
    if (!validBgrToken(req)) return res.sendStatus(403);

    const reject = error => renderResult(req, res.status(422), { error });
    if (!req.file) return reject('Pilih file JSON yang akan diimpor.');

    let rows;
    try {
      rows = JSON.parse(req.file.buffer.toString('utf8').replace(/^\uFEFF/, ''));
    } catch {
      return reject('File berisi JSON yang tidak valid.');
    }
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 1000) {
      return reject('File harus berisi daftar dengan 1 sampai 1.000 baris.');
    }

    const ids = new Set();
    const entries = [];
    for (const [index, row] of rows.entries()) {
      const label = `Baris ke-${index + 1}`;
      const id = row?.id_impor;
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) {
        return reject(`${label} harus memiliki id_impor yang valid.`);
      }
      if (ids.has(id)) return reject(`${label} memiliki id_impor yang sama dengan baris lain.`);
      const { data, error } = validate(row);
      if (error) return reject(`${label}. ${error}`);
      ids.add(id);
      entries.push({ id_impor: id, ...data });
    }

    // Keep previously imported rows and any subsequent admin edits.
    await Model.createIndexes();
    const now = new Date();
    const result = await Model.bulkWrite(entries.map(entry => ({
      updateOne: {
        filter: { id_impor: entry.id_impor },
        update: { $setOnInsert: {
          ...entry, dibuat_oleh: req.session.user.id, createdAt: now, updatedAt: now
        } },
        upsert: true,
        timestamps: false
      }
    })));
    const added = result.upsertedCount;
    const skipped = result.matchedCount;
    await tulisAudit(req, 'IMPORT', auditModule,
      `${added} baris ditambahkan, ${skipped} sudah ada`);
    return renderResult(req, res, { added, skipped });
  })];
}

router.post(adminPath + '/impor-json', admin, ...importJson(TransaksiBgr, 'Kas BGR', row => validateTransaction({
  keterangan: typeof row.keterangan === 'string' ? row.keterangan.trim() : '',
  tanggal: typeof row.tanggal === 'string' ? row.tanggal : '',
  tipe: row.tipe,
  nominal: Number.isSafeInteger(row.nominal) ? String(row.nominal) : '',
  status: row.status, tagihan: row.tagihan
}), (req, res, { error, added, skipped }) => renderBgr(req, res, {
  isAdmin: true,
  importError: error,
  importResult: error ? undefined : { added, skipped }
})));

router.get(donaturPath + '/data-json', admin, (req, res) => res.download(dataDonaturJson));
router.get(donaturPath + '/:id/edit', admin, asyncRoute(async (req, res) => {
  const { id } = req.params;
  const form = /^[a-f0-9]{24}$/i.test(id) && await DonaturBgr.findById(id).lean();
  if (!form) return res.sendStatus(404);
  return renderBgr(req, res, { isAdmin: true, donaturNotice: { form, editId: id } });
}));

router.post([donaturPath, donaturPath + '/:id/edit'], admin, asyncRoute(async (req, res) => {
  if (!validBgrToken(req)) return res.sendStatus(403);
  const editId = req.params.id;
  if (editId && !/^[a-f0-9]{24}$/i.test(editId)) return res.sendStatus(404);
  const { data, error } = validateDonatur(req.body, false);
  if (error) return renderBgr(req, res.status(422), {
    isAdmin: true, donaturNotice: { error, form: req.body, editId }
  });

  const row = editId
    ? await DonaturBgr.findByIdAndUpdate(editId, data, { new: true, runValidators: true })
    : await DonaturBgr.create({ ...data, dibuat_oleh: req.session.user.id });
  if (!row) return res.sendStatus(404);
  await tulisAudit(req, editId ? 'UPDATE' : 'CREATE', 'Donatur BGR', row.donatur);
  return res.redirect(303, adminPath + '#donatur-bgr');
}));

router.post(donaturPath + '/:id/hapus', admin,
  deleteBgrRow(DonaturBgr, 'Donatur BGR', 'donatur', '#donatur-bgr'));

router.post(donaturPath + '/impor-json', admin, ...importJson(
  DonaturBgr, 'Donatur BGR', row => validateDonatur(row, true),
  (req, res, donaturNotice) => renderBgr(req, res, { isAdmin: true, donaturNotice })
));

function mobileCreate(Model, auditModule, validate, nameField) {
  return asyncRoute(async (req, res) => {
    if (!validBgrToken(req)) return res.status(403).json({ message: 'Sesi berakhir. Silakan masuk lagi.' });
    const { id, ...input } = req.body || {};
    if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) {
      return res.status(422).json({ message: 'ID pengiriman tidak valid.' });
    }
    const { data, error } = validate(input);
    if (error) return res.status(422).json({ message: error });
    const existing = await Model.findById(id).select('dibuat_oleh kas_gelombang').lean();
    if (existing) {
      if (String(existing.dibuat_oleh) !== String(req.session.user.id)) {
        return res.status(409).json({ message: 'ID pengiriman sudah dipakai.' });
      }
      return res.json({ message: 'Data sudah tersimpan.' });
    }
    if (Model === DonaturBgr && data.periode === 2) {
      const target = await TransaksiBgr.findOne({
        tipe: 'debet', keterangan: /^Donasi Gelombang 2$/i
      }).sort({ tanggal: 1, _id: 1 }).select('_id').lean();
      if (!target) {
        return res.status(409).json({ message: 'Tambahkan transaksi Debet bernama Donasi Gelombang 2 di kas BGR terlebih dahulu.' });
      }
      data.kas_gelombang = target._id;
    }

    const now = new Date();
    const result = await Model.updateOne({ _id: id }, {
      $setOnInsert: { ...data, dibuat_oleh: req.session.user.id, createdAt: now, updatedAt: now }
    }, { upsert: true, timestamps: false });
    if (result.upsertedCount) await tulisAudit(req, 'CREATE', auditModule, data[nameField]);
    return res.status(result.upsertedCount ? 201 : 200).json({
      message: data.kas_gelombang ? 'Donasi tersimpan. Nominal Gelombang 2 diperbarui.' : 'Data tersimpan.'
    });
  });
}

router.get(mobilePath + '/sesi', mobileAdmin, asyncRoute(async (req, res) => {
  if (!req.session.bgrToken) return res.status(401).json({ message: 'Sesi BGR berakhir.' });
  const user = await User.findOne({ _id: req.session.user.id, role: 'admin', aktif: true }).select('nama').lean();
  if (!user) {
    await new Promise((resolve, reject) => req.session.destroy(err => err ? reject(err) : resolve()));
    return res.status(401).json({ message: 'Sesi BGR berakhir.' });
  }

  if (!req.session.bgrSessionRefreshedAt ||
      Date.now() - req.session.bgrSessionRefreshedAt >= mobileSessionRefresh) {
    refreshMobileSession(req);
  }
  return res.json({ nama: user.nama, csrfToken: req.session.bgrToken });
}));

router.get(mobilePath + '/ringkasan', mobileAdmin, asyncRoute(async (req, res) => {
  const { rows, totals } = await buildKasBgr();
  const gelombang2 = rows.find(row => row.tipe === 'debet' && /^Donasi Gelombang 2$/i.test(row.keterangan));
  return res.json({ saldo: totals.saldoKas, gelombang2: gelombang2?.nominal ?? null });
}));
router.post(mobilePath + '/kas', mobileAdmin, mobileCreate(TransaksiBgr, 'Kas BGR', row => validateTransaction({
  keterangan: typeof row.keterangan === 'string' ? row.keterangan.trim() : '',
  tanggal: typeof row.tanggal === 'string' ? row.tanggal : '',
  tipe: row.tipe,
  nominal: Number.isSafeInteger(row.nominal) ? String(row.nominal) : '',
  status: row.status, tagihan: row.tagihan
}), 'keterangan'));
router.post(mobilePath + '/donatur', mobileAdmin,
  mobileCreate(DonaturBgr, 'Donatur BGR', row => validateDonatur(row, true), 'donatur'));

module.exports = router;
