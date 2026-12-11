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
  kredit('Biaya langsung', 12468000, 'lunas');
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
  assert.deepEqual(web.data.tagihan, [
    { nama: 'Pa Upit', awal: 2000000, dibayar: 500000, sisa: 1500000 },
    { nama: 'Material', awal: 6712500, dibayar: 2500000, sisa: 4212500 }
  ]);
  assert.deepEqual(web.data.totals, { debet: 17030000, kredit: 21180500, lunas: 15468000,
    saldoKas: 1562000, belumLunas: 5712500, kekurangan: 4150500 });
  assert.match(web.html, /Rincian sisa utang/);
  assert.match(web.html, /Sisa utang Pa Upit Rp\s*1\.500\.000/);
  assert.doesNotMatch(web.html, /Sisa utang Bon tgl/);
  assert.match((await call('/admin/kas-bgr')).html, /Jumlah pembayaran/);
  const edit = await call('/admin/kas-bgr/:id/edit', { ...rows[0], tanggal: '2026-12-31',
    nominal: '1500000', tagihan: 'Pa Upit' }, { id });
  assert.equal(edit.code, 422);
  assert.match(edit.html, /Cicilan sudah dihitung/);
  const payment = { pembayaran: 'ya', tagihan: 'Pa Upit', keterangan: 'Cicilan rangka' };
  assert.equal((await call('/admin/kas-bgr', { ...payment, nominal: '1500001' })).code, 422);
  assert.equal((await call('/admin/kas-bgr', { ...payment, nominal: '500000' })).code, 303);
  const updated = await call('/umum/kas-bgr');
  assert.match(updated.html, /Sisa utang Pa Upit Rp\s*1\.000\.000/);
  const { totals, tagihan } = updated.data;
  assert.equal(tagihan[0].sisa, 1000000);
  assert.equal(tagihan[1].sisa, 4212500);
  assert.equal(totals.saldoKas, 1062000);
  assert.equal(totals.kredit, 21180500);
  assert.equal(totals.kekurangan, 4150500);
});
