const PDFDocument = require('pdfkit');

const zone = { timeZone: 'Asia/Jakarta' };
const iso = new Intl.DateTimeFormat('sv-SE', zone);
const jakartaDay = date => iso.format(date);
const calendar = new Intl.DateTimeFormat('id-ID', { ...zone, dateStyle: 'long' });
const short = new Intl.DateTimeFormat('id-ID', { ...zone, day: '2-digit', month: 'short', year: 'numeric' });
const clock = new Intl.DateTimeFormat('id-ID', { ...zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const number = new Intl.NumberFormat('id-ID');
const money = value => (value < 0 ? '-Rp ' : 'Rp ') + number.format(Math.abs(value));
const title = 'Laporan Keuangan Pembangunan Bale Gotong royong';

function writeBgrReport(res, { printedAt, totals, tagihan, bukuKas, donors }) {
  const doc = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false, info: { Title: title, Author: 'RT 02 RW 27' } });
  res.attachment('laporan-keuangan-bale-gotong-royong-' + jakartaDay(printedAt) + '.pdf');
  doc.pipe(res);
  const navy = '#163863', ink = '#162d47', muted = '#4a627e', teal = '#096859';
  const left = 36, width = 523, bottom = 778;
  const end = calendar.format(printedAt);
  const period = bukuKas.length ? calendar.format(bukuKas[0].tanggal) + ' s.d. ' + end : 'Sampai ' + end;
  let page = 0, y, section;

  function font(size, bold) {
    return doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
  }
  function text(value, x, top, w, size, color, bold = false, align = 'left') {
    font(size, bold).fillColor(color).text(value, x, top, { width: w, align });
  }
  function start(name) {
    section = name;
    doc.addPage();
    page++;
    doc.rect(0, 0, 595.28, 6).fill(teal);
    text('RT 02  /  RW 27     •     BALE GOTONG ROYONG', left, 29, width, 9, teal, true);
    text(title, left, 49, width, 18, navy, true);
    text('Periode  ' + period, left, 76, width, 10, muted);
    doc.rect(left, 791, width, 1).fill('#d2deeb');
    text('Dicetak ' + end + ' pukul ' + clock.format(printedAt) + ' WIB', left, 802, 390, 9, muted);
    text('Halaman ' + page, 439, 802, 120, 9, muted, false, 'right');
    text(name, left, 106, width, 14, navy, true);
    y = 133;
  }
  function note(value) {
    const height = font(9).heightOfString(value, { width }) + 12;
    if (y + height > bottom) start(section);
    text(value, left, y, width, 9, muted);
    y += height;
  }

  // Negative widths indicate right-aligned amount columns.
  function table(label, columns, header, lines, total) {
    function height(cells, bold) {
      font(9, bold);
      return 12 + Math.max(...cells.map((cell, i) =>
        doc.heightOfString(cell, { width: Math.abs(columns[i]) - 12 })));
    }
    function draw(cells, type, index = 0) {
      const h = height(cells, !!type);
      const bg = type === 'head' ? navy : type === 'total' ? '#d9eee9' : index % 2 ? '#eff4fa' : '#ffffff';
      doc.rect(left, y, width, h).fill(bg);
      let x = left;
      cells.forEach((cell, i) => {
        const w = Math.abs(columns[i]);
        text(cell, x + 6, y + 6, w - 12, 9, type === 'head' ? 'white' : ink, !!type, columns[i] < 0 ? 'right' : 'left');
        x += w;
      });
      y += h;
    }
    function heading() {
      text(label, left, y, width, 11, teal, true);
      y += font(11, true).heightOfString(label, { width }) + 7;
      draw(header, 'head');
    }
    if (!lines.length) return note('Belum ada data untuk ' + label + '.');
    const first = font(11, true).heightOfString(label, { width }) + 7 + height(header, true) + height(lines[0], false);
    if (y + first + (lines.length === 1 ? height(total, true) : 0) > bottom) start(section);
    heading();
    lines.forEach((line, i) => {
      const required = height(line, false) + (i === lines.length - 1 ? height(total, true) : 0);
      if (y + required > bottom) {
        start(section);
        heading();
      }
      draw(line, null, i);
    });
    draw(total, 'total');
    y += 16;
  }

  start('01   Ringkasan keuangan');
  const cards = [
    ['Total RAB', totals.kredit], ['Dana masuk', totals.debet], ['Pengeluaran aktual', totals.lunas],
    ['Saldo kas', totals.saldoKas, teal], ['Sisa utang', totals.belumLunas], ['Kekurangan dana', totals.kekurangan, '#a33e25']
  ];
  cards.forEach(([label, amount, color], i) => {
    const x = left + (i % 3) * 177;
    const top = y + Math.floor(i / 3) * 67;
    doc.roundedRect(x, top, 169, 59, 6).fill('#edf4fa');
    text(label, x + 10, top + 10, 149, 9, muted);
    const value = money(amount);
    const size = Math.min(14, 14 * 148 / font(14, true).widthOfString(value));
    text(value, x + 10, top + 27, 149, size, color || navy, true);
  });
  y += 146;
  table('Rencana anggaran biaya dan utang', [181, -114, -114, -114],
    ['Pekerjaan', 'Total biaya', 'Dibayar', 'Sisa utang'],
    tagihan.map(g => [g.nama, money(g.awal), money(g.dibayar), money(g.sisa)]),
    ['Total', money(totals.kredit), money(totals.lunas), money(totals.belumLunas)]);
  note('Saldo kas adalah dana masuk dikurangi pengeluaran aktual. Kekurangan dana adalah selisih antara total RAB dan dana masuk jika RAB lebih besar.');
  note('RAB mencakup tagihan yang sudah dicatat, termasuk yang jatuh tempo setelah tanggal cetak. Cicilan mengurangi utang dan saldo kas tanpa menambah biaya.');
  const periods = new Map();
  let sum = 0;
  for (const donor of donors) {
    const group = periods.get(donor.periode) || { count: 0, amount: 0 };
    group.count++;
    group.amount += donor.nominal;
    periods.set(donor.periode, group);
    sum += donor.nominal;
  }
  table('Rekap daftar donatur', [215, -125, -183], ['Periode donasi', 'Jumlah catatan', 'Nominal'],
    Array.from(periods, ([key, g]) => ['Periode ' + key, String(g.count), money(g.amount)]),
    ['Total daftar donatur', String(donors.length), money(sum)]);
  note('Daftar donatur merupakan rincian pendukung. Dana masuk dihitung dari buku kas dan tidak ditambah lagi dengan total daftar donatur.');
  if (sum !== totals.debet) note('Selisih antara daftar donatur dan penerimaan buku kas sebesar ' + money(Math.abs(sum - totals.debet)) + '.');

  start('02   Rincian biaya, bon dan pembayaran');
  note('Biaya yang langsung lunas tercantum di kedua kolom. Bon masuk ke kolom biaya, sedangkan cicilan masuk ke kolom pembayaran.');
  if (!tagihan.length) note('Belum ada biaya.');
  for (const g of tagihan) {
    table(g.nama, [77, 230, -108, -108], ['Tanggal', 'Keterangan', 'Biaya', 'Pembayaran'],
      g.rincian.map(r => [short.format(r.tanggal),
        r.status === 'belum_lunas' ? 'Tagihan awal / ' + r.keterangan : r.keterangan,
        r.nominal > 0 ? money(r.nominal) : '-', r.status === 'lunas' ? money(Math.abs(r.nominal)) : '-']),
      ['Total', 'Sisa utang ' + money(g.sisa), money(g.awal), money(g.dibayar)]);
  }

  start('03   Buku kas');
  table('Penerimaan dan pengeluaran', [73, 159, -97, -97, -97], ['Tanggal', 'Keterangan', 'Masuk', 'Keluar', 'Saldo'],
    bukuKas.map(r => [short.format(r.tanggal), r.keterangan, r.masuk ? money(r.masuk) : '-',
      r.keluar ? money(r.keluar) : '-', money(r.saldo)]),
    ['', 'Total dan saldo akhir', money(totals.debet), money(totals.lunas), money(totals.saldoKas)]);

  start('04   Daftar donatur');
  table('Donasi per periode', [42, 277, -76, -128], ['No', 'Donatur', 'Periode', 'Nominal'],
    donors.map((d, i) => [String(i + 1), d.donatur, String(d.periode), money(d.nominal)]),
    ['', 'Total donasi terdaftar', '', money(sum)]);
  doc.end();
}

module.exports = { writeBgrReport, jakartaDay };
