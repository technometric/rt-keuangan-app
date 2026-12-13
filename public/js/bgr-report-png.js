(() => {
  const button = document.getElementById('bgr-report-png');
  const pdfLink = document.getElementById('bgr-report-pdf');
  const pages = document.getElementById('bgr-report-pages');
  const status = document.getElementById('bgr-report-status');
  const urls = [];
  const moduleRoot = '/admin/kas-bgr/pdfjs/';

  function clearPages() {
    pages.replaceChildren();
    pages.hidden = true;
    for (const url of urls) URL.revokeObjectURL(url);
    urls.length = 0;
  }

  function addShare(files) {
    if (!navigator.share || !navigator.canShare?.({ files })) return;
    const share = document.createElement('button');
    share.className = 'btn';
    share.type = 'button';
    share.textContent = 'Bagikan semua gambar';
    share.onclick = async () => {
      try {
        await navigator.share({ files });
      } catch (error) {
        if (error.name !== 'AbortError') status.textContent = 'Tidak dapat membagikan sekaligus. Unduh gambar per halaman.';
      }
    };
    pages.prepend(share);
  }

  async function renderPage(page) {
    const canvas = document.createElement('canvas');
    const viewport = page.getViewport({ scale: 2.5 });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    try {
      await page.render({ canvas, viewport, background: 'white' }).promise;
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('PNG gagal dibuat');
      return blob;
    } finally {
      page.cleanup();
      canvas.width = canvas.height = 0;
    }
  }

  button.hidden = false;
  button.addEventListener('click', async () => {
    clearPages();
    button.disabled = true;
    status.hidden = false;
    status.textContent = 'Menyiapkan laporan lengkap…';
    let task;
    try {
      const response = await fetch(pdfLink.href, { cache: 'no-store' });
      if (response.redirected || response.status === 403 || response.status === 401) {
        status.textContent = 'Silakan masuk kembali sebagai admin.';
        return;
      }
      if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf')) {
        throw new Error('PDF tidak tersedia');
      }
      const date = response.headers.get('content-disposition')?.match(/\d{4}-\d{2}-\d{2}/)?.[0];
      const pdfjs = await import(moduleRoot + 'pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = moduleRoot + 'pdf.worker.min.mjs';
      task = pdfjs.getDocument({ data: await response.arrayBuffer(), useSystemFonts: true });
      const pdf = await task.promise;
      const files = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        status.textContent = 'Membuat PNG halaman ' + i + ' dari ' + pdf.numPages + '…';
        const blob = await renderPage(await pdf.getPage(i));
        const suffix = String(i).padStart(String(pdf.numPages).length, '0');
        const name = ['laporan-keuangan-bgr', date, suffix].filter(Boolean).join('-') + '.png';
        files.push(new File([blob], name, { type: 'image/png' }));
        const link = document.createElement('a');
        link.className = 'mini-btn';
        link.href = URL.createObjectURL(blob);
        urls.push(link.href);
        link.download = name;
        link.textContent = i === 1 ? '1 · Ringkasan' : 'Halaman ' + i;
        pages.append(link);
      }
      addShare(files);
      status.textContent = 'Pilih halaman untuk mengunduh PNG (' + files.length + ' gambar).';
      pages.hidden = false;
      button.textContent = 'Perbarui gambar PNG';
    } catch {
      clearPages();
      status.textContent = 'Gagal membuat PNG. Coba lagi atau unduh laporan PDF.';
    } finally {
      button.disabled = false;
      if (task) await task.destroy();
    }
  });
})();
