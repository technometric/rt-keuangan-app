// Data lama belum memiliki kelompok tagihan. Kolom eksplisit selalu diutamakan.
function namaTagihan(row) {
  if (row.tipe !== 'kredit') return '';
  if (row.tagihan != null) return row.tagihan;
  if (/^(sisa uang|bayar ke) pa upit$/i.test(row.keterangan)) return 'Pa Upit';
  if (/^(bon tgl\b|dp bon material$|cicilan desember ke matrial$)/i.test(row.keterangan)) return 'Material';
  return '';
}

function rekapTagihan(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.tipe !== 'kredit') continue;
    const biaya = row.nominal > 0 && row.status === 'belum_lunas';
    const cicilan = row.nominal < 0 && row.status === 'lunas';
    if (!biaya && !cicilan) continue;
    const nama = namaTagihan(row);
    const key = nama.toLowerCase();
    const group = groups.get(key) || { nama, awal: 0, dibayar: 0, sisa: 0 };
    if (biaya) group.awal += row.nominal;
    if (cicilan) group.dibayar -= row.nominal;
    group.sisa = group.awal - group.dibayar;
    groups.set(key, group);
  }
  return Array.from(groups.values());
}

module.exports = { namaTagihan, rekapTagihan };
