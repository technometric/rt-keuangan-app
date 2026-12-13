const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { buffer } = require('node:stream/consumers');
const { jakartaDay } = require('../utils/bgrReport');
const T = require('../models/TransaksiBgr');
const D = require('../models/DonaturBgr');
const router = require('../routes/bgrRoutes');

test('Tanggal cetak mengikuti pergantian hari WIB', () => {
  assert.equal(jakartaDay(new Date('2026-12-12T16:59:59Z')), '2026-12-12');
  assert.equal(jakartaDay(new Date('2026-12-12T17:00:00Z')), '2026-12-13');
});

test('Laporan lengkap hanya tersedia untuk admin dan diunduh sebagai PDF', async t => {
  const route = router.stack.find(r => r.route?.path === '/admin/kas-bgr/laporan-keuangan.pdf').route;
  const [guard, download] = route.stack.map(layer => layer.handle);
  for (const user of [undefined, { role: 'petugas' }]) {
    let redirect;
    guard({ session: { user } }, { redirect: url => { redirect = url; } }, () => assert.fail('Bukan admin'));
    assert.ok(redirect);
  }
  const req = { session: { user: { role: 'admin' } } };
  guard(req, { redirect: () => assert.fail('Admin ditolak') }, () => {});
  const past = new Date('2025-11-01'), future = new Date('2099-12-31');
  const rows = [
    { tipe: 'debet', nominal: 3000000, tanggal: past, keterangan: 'Donasi' },
    { tipe: 'kredit', nominal: -500000, status: 'lunas', tanggal: past, keterangan: 'Bayar ke Pa Upit' },
    { tipe: 'kredit', nominal: 2000000, status: 'belum_lunas', tanggal: future, keterangan: 'Sisa Uang Pa Upit' },
    { tipe: 'debet', nominal: 4000000, tanggal: future, keterangan: 'Penerimaan mendatang' }
  ];
  const donors = Array.from({ length: 60 }, (_, i) => ({ donatur: 'Donatur ' + (i + 1), periode: 1, nominal: 50000 }));
  t.mock.method(T, 'find', () => ({ sort: () => ({ lean: () => rows }) }));
  t.mock.method(D, 'aggregate', async () => []);
  t.mock.method(D, 'find', () => ({ select: () => ({ sort: () => ({ lean: () => donors }) }) }));
  const res = new PassThrough();
  res.set = (name, value) => assert.equal(value, 'private, no-store');
  res.attachment = name => assert.equal(name, 'laporan-keuangan-bale-gotong-royong-' + jakartaDay(new Date()) + '.pdf');
  const result = buffer(res);
  await download(req, res, err => { throw err; });
  const pdf = await result;
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.toString('latin1').match(/\/Type \/Page\b/g).length >= 5);
});

test('Modul PNG untuk browser tersedia dari vendor tanpa instalasi pdfjs-dist', async () => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  for (const file of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
    const route = router.stack.find(r => r.route?.path === '/admin/kas-bgr/pdfjs/' + file).route;
    const [guard, serve] = route.stack.map(layer => layer.handle);
    const req = { session: { user: { role: 'admin' } } };
    let sent;
    guard(req, {}, () => serve(req, {
      type(mime) { assert.equal(mime, 'application/javascript'); return this; },
      sendFile(filename) { sent = filename; }
    }));
    assert.equal(sent, path.resolve(__dirname, '../vendor/pdfjs', file));
    assert.ok((await fs.stat(sent)).size > 0);
  }
});
