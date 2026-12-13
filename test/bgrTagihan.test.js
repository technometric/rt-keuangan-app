const test = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
const T = require('../models/TransaksiBgr');
const D = require('../models/DonaturBgr');

test('Kas BGR memisahkan RAB, cicilan dan sisa utang', async t => {
  t.mock.method(require('../utils/audit'), 'tulisAudit', async () => {});
  const router = require('../routes/bgrRoutes');
  const rows = [];
  const id = 'a'.repeat(24);
  function kredit(keterangan, nominal, status = nominal < 0 ? 'lunas' : 'belum_lunas') {
    rows.push({ keterangan, nominal, status, tipe: 'kredit', tanggal: new Date() });
  }
  kredit('Sisa Uang Pa Upit', 2000000);
  kredit('Bayar ke pa Upit', -500000);
  kredit('Bon tgl 6 Nov', 118500);
  kredit('Bon tgl lainnya', 6594000);
  kredit('Dp Bon Material', -1500000);
  kredit('Cicilan Desember ke Matrial', -1000000);
  kredit('Dp Awal Rangka bangunan ke Pa Upit', 7500000, 'lunas');
  kredit('Dp ke 2 Rangka bangunan ke pa Upit', 1272500, 'lunas');
  kredit('Biaya langsung', 3695500, 'lunas');
  rows.push({ tipe: 'debet', nominal: 17030000, tanggal: new Date() });
  t.mock.method(T, 'find', () => ({ sort: () => ({ lean: () => structuredClone(rows) }) }));
  t.mock.method(T, 'findById', () => ({ lean: () => rows[0] }));
  t.mock.method(T, 'create', async row => { rows.push(row); return row; });
  t.mock.method(D, 'aggregate', async () => []);
  t.mock.method(D, 'exists', async () => false);
  t.mock.method(D, 'find', () => ({ select: () => ({ sort: () => ({ lean: () => [] }) }) }));

  async function call(path, body, params = {}) {
    const route = router.stack.find(({route}) => route?.methods[body ? 'post' : 'get'] &&
      [route.path].flat().includes(path)).route;
    const req = { query: { bayar: 'Pa Upit' }, session: { user: { role: 'admin' }, bgrToken: 'test' },
      params, body: { csrfToken: 'test', tanggal: '2026-12-12', ...body } };
    const res = {
      status(code) { this.code = code; return this; },
      render(name, data) { this.data = data; },
      redirect(code) { this.code = code; }
    };
    await route.stack.at(-1).handle(req, res, err => { throw err; });
    if (res.data) res.html = await ejs.renderFile('views/kas-bgr.ejs', { ...res.data, assetVersion: 1 });
    return res;
  }
  const web = await call('/umum/kas-bgr');
  assert.deepEqual(web.data.tagihan.map(({ rincian, ...group }) => group), [
    { nama: 'Pa Upit', awal: 10772500, dibayar: 9272500, sisa: 1500000 },
    { nama: 'Material', awal: 6712500, dibayar: 2500000, sisa: 4212500 },
    { nama: 'Biaya lainnya', awal: 3695500, dibayar: 3695500, sisa: 0 }
  ]);
  assert.deepEqual(web.data.totals, { debet: 17030000, kredit: 21180500, lunas: 15468000,
    saldoKas: 1562000, belumLunas: 5712500, kekurangan: 4150500 });
  assert.match(web.html, /RAB dan utang/);
  const dialogs = Array.from(web.html.matchAll(/<dialog[^>]*>([\s\S]*?)<\/dialog>/g), match => match[1]);
  assert.equal(dialogs.length, 3);
  assert.match(dialogs[0], /Dp Awal Rangka/);
  assert.match(dialogs[0], /Dp ke 2 Rangka/);
  assert.match(dialogs[0], /Bayar ke pa Upit/);
  assert.doesNotMatch(dialogs[0], /Bon tgl/);
  assert.match(dialogs[1], /Bon tgl 6 Nov/);
  assert.match(dialogs[1], /Dp Bon Material/);
  assert.match(dialogs[1], /Cicilan Desember/);
  assert.doesNotMatch(dialogs[1], /Pa Upit/);
  assert.match(web.html, /Buku kas/);
  assert.equal(web.data.bukuKas.length, 7);
  assert.equal(web.data.bukuKas.at(-1).saldo, 1562000);
  assert.ok(web.data.bukuKas.every(row => row.status !== 'belum_lunas'));
  const adminPage = await call('/admin/kas-bgr');
  assert.match(adminPage.html, /Jumlah pembayaran/);
  assert.match(adminPage.html, /laporan-keuangan\.pdf/);
  assert.doesNotMatch(web.html, /laporan-keuangan\.pdf/);
  assert.match(adminPage.html, /id="bgr-report-png"/);
  assert.doesNotMatch(web.html, /bgr-report-png/);
  const edit = await call('/admin/kas-bgr/:id/edit', { ...rows[0], tanggal: '2026-12-31',
    nominal: '1500000', tagihan: 'Pa Upit' }, { id });
  assert.equal(edit.code, 422);
  assert.match(edit.html, /Cicilan sudah dihitung/);
  const payment = { pembayaran: 'ya', tagihan: 'Pa Upit', keterangan: 'Cicilan rangka' };
  assert.equal((await call('/admin/kas-bgr', { ...payment, nominal: '1500001' })).code, 422);
  assert.equal((await call('/admin/kas-bgr', { ...payment, nominal: '500000' })).code, 303);
  const updated = await call('/umum/kas-bgr');
  assert.equal(updated.data.bukuKas.at(-1).keluar, 500000);
  assert.equal(updated.data.bukuKas.length, 8);
  const { totals, tagihan } = updated.data;
  assert.equal(tagihan[0].rincian.at(-1).keterangan, 'Cicilan rangka');
  assert.equal(tagihan[0].sisa, 1000000);
  assert.equal(tagihan[1].sisa, 4212500);
  assert.equal(totals.saldoKas, 1062000);
  assert.equal(totals.kredit, 21180500);
  assert.equal(totals.kekurangan, 4150500);
  assert.equal((await call('/admin/kas-bgr', { ...payment, tagihan: 'Material', nominal: '1000000' })).code, 303);
  const after = (await call('/umum/kas-bgr')).data;
  assert.equal(after.tagihan[1].sisa, 3212500);
  assert.equal(after.totals.saldoKas, 62000);
  assert.equal(after.totals.kekurangan, 4150500);
  assert.equal((await call('/admin/kas-bgr', { ...payment, nominal: '1000000' })).code, 303);
  const paid = await call('/admin/kas-bgr');
  assert.equal(paid.data.tagihan[0].sisa, 0);
  assert.doesNotMatch(paid.html, /aria-label="Bayar Pa Upit"/);
  assert.equal((await call('/admin/kas-bgr', { ...payment, nominal: '1' })).code, 422);
});
