const PDFDocument = require('pdfkit');

function writeBgrTablePdf(res, { title, filename, columns, rows, total, summary = [] }) {
  const wide = columns.length > 4;
  const doc = new PDFDocument({ size: 'A4', layout: wide ? 'landscape' : 'portrait', margin: 32 });
  res.attachment(filename + '.pdf');
  doc.pipe(res);

  const margin = 32;
  const width = doc.page.width - 2 * margin;
  let y;
  let page = 0;

  function drawRow(cells, { header = false, bold = false, striped = false } = {}) {
    const font = header || bold ? 'Helvetica-Bold' : 'Helvetica';
    doc.font(font).fontSize(10);
    const height = Math.max(26, ...cells.map((cell, i) =>
      doc.heightOfString(cell, { width: columns[i].width - 14 }) + 14));
    if (!header && y + height > doc.page.height - 45) {
      doc.addPage();
      startPage();
    }
    doc.rect(margin, y, width, height).fill(header ? '#173f75' : bold ? '#e1ecfa' : striped ? '#f1f6fc' : '#ffffff');
    doc.font(font).fontSize(10).fillColor(header ? '#ffffff' : '#13213a');
    let x = margin;
    cells.forEach((cell, i) => {
      const column = columns[i];
      doc.text(cell, x + 7, y + 7, { width: column.width - 14, align: column.align });
      x += column.width;
    });
    y += height;
  }

  function startPage() {
    page++;
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#173f75').text(title, margin, 30);
    doc.font('Helvetica').fontSize(10).fillColor('#475569').text('Bale Gotong Royong RT 02 RW 27  |  Halaman ' + page, margin, 58);
    y = 82;
    drawRow(columns.map(column => column.label), { header: true });
  }

  startPage();
  if (!rows.length) doc.fillColor('#475569').text('Belum ada data.', margin + 7, y + 10);
  rows.forEach((row, i) => drawRow(row, { striped: i % 2 === 0 }));
  if (total && rows.length) drawRow(total, { bold: true });
  summary.forEach((cells, i) => drawRow(cells, { bold: i === 0 || i === summary.length - 1 }));
  doc.end();
}

module.exports = { writeBgrTablePdf };
