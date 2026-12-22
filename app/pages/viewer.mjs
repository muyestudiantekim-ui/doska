import * as pdfjs from './pdfjs/pdf.min.mjs';

const params = new URLSearchParams(location.search);
const base = 'doska://app/pdfjs/';
const box = document.getElementById('pages');
const note = document.getElementById('note');
document.title = params.get('name') || 'PDF';
pdfjs.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.mjs`;

try {
  const res = await fetch(`/file/${params.get('id')}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const pdf = await pdfjs.getDocument({
    data: await res.arrayBuffer(), cMapUrl: `${base}cmaps/`, cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`, wasmUrl: `${base}wasm/`,
  }).promise;
  note.remove();

  const jobs = new Map();
  async function render(div) {
    const scale = Math.max(devicePixelRatio, 1.5);
    if (div.dataset.scale === String(scale)) return;
    div.dataset.scale = scale;
    jobs.get(div)?.cancel();
    const page = await pdf.getPage(Number(div.dataset.page));
    const viewport = page.getViewport({ scale: Number(div.dataset.fit) * scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const job = page.render({ canvas, viewport });
    jobs.set(div, job);
    try { await job.promise; div.replaceChildren(canvas); } catch (e) { if (e.name !== 'RenderingCancelledException') throw e; }
  }
  const visible = new Set();
  const watcher = new IntersectionObserver((list) => {
    for (const { target, isIntersecting } of list) {
      if (isIntersecting) { visible.add(target); render(target); }
      else { visible.delete(target); jobs.get(target)?.cancel(); target.replaceChildren(); delete target.dataset.scale; }
    }
  }, { rootMargin: '1500px' });

  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const size = page.getViewport({ scale: 1 });
    const fit = 960 / size.width;
    const div = document.createElement('div');
    div.className = 'page';
    div.dataset.page = n;
    div.dataset.fit = fit;
    div.style.width = '960px';
    div.style.height = `${size.height * fit}px`;
    box.append(div);
    watcher.observe(div);
  }
  addEventListener('resize', () => visible.forEach(render)); // чёткость при смене масштаба
} catch (e) {
  note.textContent = `Не удалось открыть PDF: ${e.message}`;
}
