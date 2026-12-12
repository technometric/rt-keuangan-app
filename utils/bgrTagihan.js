// Kelompok untuk transaksi lama yang dibuat sebelum tersedia kolom tagihan.
function namaTagihan(row) {
  if (row.tipe !== 'kredit') return '';
  if (row.tagihan) return row.tagihan;
  if (/^(sisa uang|bayar ke|dp (awal|ke 2) rangka bangunan ke) pa upit$/i.test(row.keterangan)) return 'Pa Upit';
  if (/^(bon tgl\b|dp bon material$|cicilan desember ke matrial$)/i.test(row.keterangan)) return 'Material';
  if (row.nominal > 0 && row.status === 'lunas') return 'Biaya lainnya';
  return 'Tanpa kelompok';
}

function rekapTagihan(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.tipe !== 'kredit' || (row.nominal < 0 && row.status !== 'lunas')) continue;
    const nama = namaTagihan(row);
    const key = nama.toLowerCase();
    const group = groups.get(key) || { nama, awal: 0, dibayar: 0, sisa: 0, rincian: [] };
    group.rincian.push(row);
    // Biaya langsung masuk RAB dan kas sekaligus. Cicilan hanya masuk kas.
    if (row.nominal > 0) group.awal += row.nominal;
    if (row.status === 'lunas') group.dibayar += Math.abs(row.nominal);
    group.sisa = group.awal - group.dibayar;
    groups.set(key, group);
  }
  return Array.from(groups.values());
}

module.exports = { namaTagihan, rekapTagihan };
