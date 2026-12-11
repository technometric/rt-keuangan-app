(() => {
  const layouts = {
    kas: { widths: [60, 340, 150, 165, 165, 165, 175], right: [3, 5, 6], filename: 'transaksi-kas-bgr' },
    donatur: { widths: [65, 485, 115, 180], right: [3], filename: 'donatur-bgr' }
  };
  const margin = 24;
  const top = 86;
  const maxHeight = 3800;

  function wrap(ctx, text, width) {
    const lines = [];
    let line = '';
    for (const word of text.split(' ')) {
      const next = line ? line + ' ' + word : word;
      if (ctx.measureText(next).width <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const char of word) {
        if (ctx.measureText(line + char).width > width) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    return [...lines, line];
  }

  function createPages(table, layout) {
    const ctx = document.createElement('canvas').getContext('2d');
    const measure = (cells, type) => {
      ctx.font = (type ? 'bold ' : '') + '16px sans-serif';
      const lines = cells.map((cell, i) => wrap(ctx, cell, layout.widths[i] - 24));
      return { lines, type, height: Math.max(36, 14 + 20 * Math.max(...lines.map(line => line.length))) };
    };
    const cells = row => Array.from(row.cells, cell => cell.textContent.replace(/\s+/g, ' ').trim());
    const header = measure(cells(table.tHead.rows[0]), 'header');
    const rows = Array.from(table.tBodies[0].rows, row => measure(cells(row), ''));
    if (table.tFoot) {
      const [label, ...values] = cells(table.tFoot.rows[0]);
      rows.push(measure(['', label, '', ...values], 'total'));
    }
    const utang = document.getElementById("bgr-utang");
    if (layout === layouts.kas && utang) {
      for (const row of utang.rows) {
        const [nama, awal, dibayar, sisa] = cells(row);
        rows.push(measure(["", nama, "", awal, "", dibayar, sisa], row.parentElement === utang.tBodies[0] ? "" : "total"));
      }
    }
    const pages = [{ rows: [header], height: top + header.height + margin }];
    for (const row of rows) {
      let page = pages[pages.length - 1];
      if (page.height + row.height > maxHeight) {
        page = { rows: [header], height: top + header.height + margin };
        pages.push(page);
      }
      page.rows.push(row);
      page.height += row.height;
    }
    return pages;
  }

  async function savePage(page, layout, title, index, count) {
    const canvas = document.createElement('canvas');
    const tableWidth = layout.widths.reduce((sum, width) => sum + width, 0);
    canvas.width = tableWidth + margin * 2;
    canvas.height = page.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#173f75';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(title, margin, 42);
    ctx.fillStyle = '#475569';
    ctx.font = '16px sans-serif';
    ctx.fillText('Bale Gotong Royong RT 02 RW 27' + (count > 1 ? ` · Bagian ${index + 1}/${count}` : ''), margin, 67);
    let y = top;
    page.rows.forEach(({ lines, type, height }, rowIndex) => {
      ctx.fillStyle = type === 'header' ? '#173f75' : type === 'total' ? '#e1ecfa' : rowIndex % 2 ? '#f1f6fc' : '#ffffff';
      ctx.fillRect(margin, y, tableWidth, height);
      ctx.fillStyle = type === 'header' ? '#ffffff' : '#13213a';
      ctx.font = (type ? 'bold ' : '') + '16px sans-serif';
      let x = margin;
      lines.forEach((cell, col) => {
        const width = layout.widths[col];
        const right = layout.right.includes(col);
        ctx.textAlign = right ? 'right' : 'left';
        cell.forEach((line, lineIndex) => ctx.fillText(line, x + (right ? width - 12 : 12), y + 23 + lineIndex * 20));
        x += width;
      });
      y += height;
    });

    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('PNG tidak tersedia');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = layout.filename + (count > 1 ? '-' + (index + 1) : '') + '.png';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  document.querySelectorAll('[data-bgr-download]').forEach(actions => {
    const section = actions.closest('section');
    const layout = layouts[actions.dataset.bgrDownload];
    const title = section.querySelector('h2').textContent;
    const table = section.querySelector('table');
    const button = actions.querySelector('[data-bgr-png]');
    const status = section.querySelector('[data-bgr-download-status]');
    const save = async (page, index, count) => {
      try {
        await savePage(page, layout, title, index, count);
      } catch {
        status.hidden = false;
        status.textContent = 'PNG gagal dibuat. Coba lagi atau unduh PDF.';
      }
    };
    button.hidden = false;
    button.addEventListener('click', () => {
      let pages;
      try {
        pages = createPages(table, layout);
      } catch {
        status.hidden = false;
        status.textContent = 'PNG gagal dibuat. Coba unduh PDF.';
        return;
      }
      if (pages.length === 1) return save(pages[0], 0, 1);
      button.remove();
      status.hidden = false;
      status.textContent = 'Tabel dibagi menjadi beberapa PNG. Unduh tiap bagian.';
      pages.forEach((page, index) => {
        const part = document.createElement('button');
        part.type = 'button';
        part.className = 'btn';
        part.textContent = `PNG bagian ${index + 1}`;
        part.addEventListener('click', () => save(page, index, pages.length));
        actions.append(part);
      });
    });
  });
})();
