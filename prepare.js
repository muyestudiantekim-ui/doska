// Кладёт PDF.js рядом с кодом программы: в репозитории его копию не держим.
const fs = require('fs');
const path = require('path');

const from = path.join(__dirname, 'node_modules', 'pdfjs-dist');
const to = path.join(__dirname, 'app', 'pdfjs');
fs.rmSync(to, { recursive: true, force: true });
fs.mkdirSync(to);
for (const file of ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs', 'LICENSE']) fs.copyFileSync(path.join(from, file), path.join(to, path.basename(file)));
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) fs.cpSync(path.join(from, dir), path.join(to, dir), { recursive: true });
