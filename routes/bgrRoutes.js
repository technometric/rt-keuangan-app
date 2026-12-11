const express = require('express');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const path = require('path');
const { randomBytes } = require('crypto');
const TransaksiBgr = require('../models/TransaksiBgr');
const DonaturBgr = require('../models/DonaturBgr');
const User = require('../models/User');
const { pageRole, requireRole } = require('../middleware/auth');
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

async function buildKasBgr() {
  const [rows, additions] = await Promise.all([
    TransaksiBgr.find().sort({ tanggal: 1, _id: 1 }).lean(),
    DonaturBgr.aggregate([
      { $match: { periode: 2, kas_gelombang: { $exists: true } } },
      { $group: { _id: '$kas_gelombang', nominal: { $sum: '$nominal' }, updatedAt: { $max: '$updatedAt' } } }
    ])
  ]);
  // The donor record is the source of the increment, so a retry or donor edit cannot double-count it.
  const byKas = new Map(additions.map(entry => [String(entry._id), entry]));
  const totals = { debet: 0, kredit: 0, lunas: 0 };
  let updatedAt;
  let saldo = 0;
  for (const row of rows) {
    const adjustment = byKas.get(String(row._id));
    if (row.tipe === 'debet' && adjustment) row.nominal += adjustment.nominal;
    if (adjustment && (!updatedAt || adjustment.updatedAt > updatedAt)) updatedAt = adjustment.updatedAt;
    const debet = row.tipe === 'debet' ? row.nominal : 0;
    const kredit = row.tipe === 'kredit' ? Math.max(0, row.nominal) : 0;
    totals.debet += debet;
    totals.kredit += kredit;
    if (row.tipe === 'kredit' && row.status === 'lunas') totals.lunas += Math.abs(row.nominal);
    saldo += debet - kredit;
    row.saldo = saldo;
    if (!updatedAt || row.updatedAt > updatedAt) updatedAt = row.updatedAt;
  }
  totals.saldoKas = totals.debet - totals.lunas;
  const tagihan = rekapTagihan(rows);
  const byName = new Map(tagihan.map(group => [group.nama.toLowerCase(), group]));
  for (const row of rows) {
    if (row.tipe !== 'kredit' || row.nominal <= 0 || row.status !== 'belum_lunas') continue;
    const group = byName.get(namaTagihan(row).toLowerCase());
    if (group?.nama && group.dibayar > 0) {
      row.labelTagihan = row.keterangan.replace(/^Sisa Uang /i, '') + ' (tagihan awal)';
      // A shared payment cannot be allocated to individual material invoices.
      if (group.awal === row.nominal) {
        row.labelTagihan = row.keterangan.replace(/^Sisa Uang /i, '');
        row.sisaTagihan = group.sisa;
      }
      row.statusTagihan = group.sisa === 0 ? 'Lunas' : 'Dicicil';
    }
  }
  totals.belumLunas = tagihan.reduce((sum, group) => sum + group.sisa, 0);
  totals.kekurangan = Math.max(0, totals.kredit - totals.debet);

  return { rows, totals, updatedAt, tagihan };
}

async function renderBgr(req, res, { isAdmin = false, form, editId, error, importError, importResult, donaturNotice } = {}) {
  const [{ rows, totals, updatedAt, tagihan }, donors] = await Promise.all([buildKasBgr(), listDonatur()]);
  if (isAdmin && !req.session.bgrToken) {
    req.session.bgrToken = randomBytes(32).toString('hex');
  }
  res.render('kas-bgr', {
    isAdmin, user: isAdmin ? req.session.user : null, rows, totals, updatedAt, tagihan, form,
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
  if (req.params.tabel !== 'kas') return res.sendStatus(404);

  const { rows, totals, tagihan } = await buildKasBgr();
  return writeBgrTablePdf(res, {
    title: 'Transaksi Kas Pembangunan BGR',
    filename: 'transaksi-kas-bgr',
    columns: [
      { label: 'No', width: 37 }, { label: 'Nama', width: 236 }, { label: 'Tanggal', width: 91 },
      { label: 'Kredit', width: 100, align: 'right' }, { label: 'Status Kredit', width: 94 },
      { label: 'Debet', width: 109, align: 'right' }, { label: 'Saldo RAB', width: 111, align: 'right' }
    ],
    rows: rows.map((row, i) => [
      String(i + 1), row.sisaTagihan == null ? row.labelTagihan || row.keterangan
        : 'Sisa utang ' + row.labelTagihan + ' ' + money(row.sisaTagihan), tanggalPdf.format(row.tanggal),
      row.sisaTagihan != null ? 'Tagihan awal\n' + money(row.nominal) : row.tipe === 'kredit' ? money(row.nominal) : '-',
      row.tipe === 'kredit' ? row.statusTagihan || (row.status === 'lunas' ? 'Lunas' : 'Belum lunas') : '-',
      row.tipe === 'debet' ? money(row.nominal) : '-', money(row.saldo)
    ]),
    summary: tagihan.length ? [
      ['', 'Tagihan', '', 'Biaya awal', '', 'Dibayar', 'Sisa utang'],
      ...tagihan.map(g => ['', g.nama || 'Tanpa kelompok', '', money(g.awal), '', money(g.dibayar), money(g.sisa)]),
      ['', 'Total sisa utang', '', '', '', '', money(totals.belumLunas)]
    ] : [],
    total: ['', 'Total', '', money(totals.kredit), money(totals.lunas) + ' lunas', money(totals.debet), money(totals.debet - totals.kredit)]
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

  form.tagihan = req.body.tagihan;
  if (!editId && req.body.pembayaran === 'ya') {
    form.pembayaran = true;
    form.tipe = 'kredit';
    form.status = 'lunas';
    if (/^[0-9]+$/.test(form.nominal)) form.nominal = '-' + form.nominal;
  }
  const { data, error } = validateTransaction(form);
  if (editId) form.linkedDonations = Boolean(await DonaturBgr.exists({ kas_gelombang: editId }));
  if (data && form.linkedDonations && (data.tipe !== 'debet' || !/^Donasi Gelombang 2$/i.test(data.keterangan))) {
    return renderBgr(req, res.status(422), { isAdmin: true, form, editId,
      error: 'Transaksi yang terhubung harus tetap berjenis Debet dan bernama Donasi Gelombang 2.' });
  }
  if (error) return renderBgr(req, res.status(422), { isAdmin: true, form, editId, error });

  if (form.pembayaran) {
    const group = (await buildKasBgr()).tagihan.find(g => g.nama === data.tagihan);
    if (!group || -data.nominal > group.sisa) {
      return renderBgr(req, res.status(422), { isAdmin: true, form, editId,
        error: 'Periksa kelompok tagihan dan pastikan pembayaran tidak melebihi sisa utang.' });
    }
  }
  let updateId = editId;
  if (editId) {
    const original = await TransaksiBgr.findById(editId).lean();
    if (!original) return res.sendStatus(404);
    if (original.tipe === 'kredit' && original.nominal > 0 && original.status === 'belum_lunas' &&
        data.nominal > 0 && req.body.koreksiAwal !== 'ya' &&
        (original.nominal !== data.nominal || data.status !== original.status || namaTagihan(original) !== data.tagihan)) {
      const group = (await buildKasBgr()).tagihan.find(g => g.nama.toLowerCase() === namaTagihan(original).toLowerCase());
      if (group?.dibayar) {
        form.konfirmasiAwal = true;
        return renderBgr(req, res.status(422), { isAdmin: true, form, editId,
          error: 'Cicilan sudah dihitung. Tagihan awal baris ini ' + rupiah.format(original.nominal) +
            '. Sisa kelompok ' + rupiah.format(group.sisa) + '. Jangan mengganti biaya awal dengan sisa utang.' });
      }
    }
    if (original.tipe === 'kredit' && original.nominal > 0 && data.nominal < 0) {
      if (req.body.aksi === 'cicilan' && original.status === 'belum_lunas') {
        updateId = null;
        data.status = 'lunas';
        data.tagihan = namaTagihan(original);
      } else if (req.body.aksi !== 'koreksi') {
        form.biayaAwal = original.nominal;
        form.bisaCicil = original.status === 'belum_lunas';
        return renderBgr(req, res.status(422), { isAdmin: true, form, editId,
          error: 'Kredit berubah dari positif ke negatif. Pilih cara menyimpan transaksi.' });
      }
    }
  }

  if (updateId && req.body.aksi === "cicilan") {
    return renderBgr(req, res.status(409), { isAdmin: true, form, editId,
      error: "Cicilan perlu nominal negatif dan biaya awal yang belum lunas. Periksa kembali transaksi." });
  }
  const row = updateId
    ? await TransaksiBgr.findByIdAndUpdate(editId, data, { new: true, runValidators: true })
    : await TransaksiBgr.create({ ...data, dibuat_oleh: req.session.user.id });
  if (!row) return res.sendStatus(404);
  await tulisAudit(req, updateId ? 'UPDATE' : 'CREATE', 'Kas BGR', row.keterangan);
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
