// Слой рисования. Работает внутри каждой страницы (сайт, PDF, картинка, доска).
// Рисунок кладётся в тот блок, который прокручивается, и поэтому едет вместе с ним.
// Дополнительно он помнит элемент, над которым сделан: если вёрстка сдвинется, рисунок сдвинется следом.
const { ipcRenderer } = require('electron');

const SVG = 'http://www.w3.org/2000/svg';
const Z = 2147483647;
const PEN = [3, 6, 12];
const MARKER = [16, 26, 40];
const TEXT = [20, 32, 48];
const FONT = '"Segoe UI", system-ui, sans-serif';

let state = { draw: false, tool: 'pen', color: '#e5322d', size: 1 };
let items = [];
let undo = [];
let redo = [];
let key = pageKey();
let selected = null;
let editing = null;
let action = null;
let ready = false;
const view = new Map(); // id -> { el, host, anchor, sx, sy }
const layers = new Map(); // блок прокрутки -> { el, root }
const images = new Map(); // id -> { mime, bytes, bitmap }

// ---------- мелочи ----------
function css(el, props) { for (const k in props) el.style.setProperty(k, String(props[k]), 'important'); }
function pageKey() { return /^#[!/]/.test(location.hash) ? location.href : location.href.split('#')[0]; }
function newId() { return crypto.getRandomValues(new Uint32Array(2)).join('-'); }
function pathOf(el) {
  const out = [];
  for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
    if (!e.parentElement) return null;
    out.unshift(`:nth-child(${[...e.parentElement.children].indexOf(e) + 1})`);
  }
  return ['html', ...out].join('>');
}
function find(path) { try { return document.querySelector(path); } catch { return null; } }

// ---------- блоки прокрутки ----------
function scrolls(e) {
  if (e === document.documentElement) return false;
  if (e === document.body && getComputedStyle(document.documentElement).overflowY === 'visible') return false;
  const s = getComputedStyle(e);
  return (/(auto|scroll|overlay)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1)
    || (/(auto|scroll|overlay)/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1);
}
function under(x, y) {
  capture.style.setProperty('pointer-events', 'none', 'important');
  const list = document.elementsFromPoint(x, y);
  if (state.draw) capture.style.setProperty('pointer-events', 'auto', 'important');
  return list.find((e) => ![...layers.values()].some((l) => l.el === e)) || document.documentElement;
}
// Возвращает блок, к которому привязывать: элемент, 'page' (вся страница) или 'fixed' (закреплено на экране).
function hostFor(el) {
  if (document.fullscreenElement) return document.fullscreenElement;
  for (let e = el; e; e = e.parentElement) {
    if (scrolls(e)) return e;
    if (getComputedStyle(e).position === 'fixed') return 'fixed';
  }
  return 'page';
}
function layerFor(host) {
  let l = layers.get(host);
  if (!l) {
    const el = document.createElement('doska-layer');
    const root = el.attachShadow({ mode: 'closed' });
    css(el, {
      all: 'initial', position: host === 'fixed' ? 'fixed' : 'absolute', left: 0, top: 0, width: 0, height: 0,
      display: 'block', overflow: 'visible', 'pointer-events': 'none', 'z-index': Z - 1,
    });
    l = { el, root };
    layers.set(host, l);
  }
  if (!l.el.isConnected) {
    const parent = typeof host === 'string' ? document.documentElement : host;
    if (parent.isConnected) {
      if (typeof host !== 'string' && getComputedStyle(host).position === 'static') host.style.position = 'relative';
      parent.append(l.el);
    }
  }
  return l;
}
function origin(host) { const r = layerFor(host).el.getBoundingClientRect(); return { x: r.left, y: r.top }; }

// ---------- привязка к элементу ----------
function sticky(el) {
  for (let e = el; e; e = e.parentElement) if (getComputedStyle(e).position === 'sticky') return true;
  return false;
}
function anchorAt(x, y, host) {
  if (host === 'fixed' || x < 0 || y < 0 || x > innerWidth || y > innerHeight) return null;
  const el = under(x, y);
  if (el === document.documentElement || el === document.body || el === host) return null;
  if (hostFor(el) !== host || sticky(el)) return null;
  const r = el.getBoundingClientRect();
  return r.width && r.height ? el : null;
}
function attach(it, host, points) {
  const o = origin(host);
  let anchor = null;
  for (const [x, y] of points) if ((anchor = anchorAt(x, y, host))) break;
  it.host = typeof host === 'string' ? host : pathOf(host);
  if (anchor) {
    const r = anchor.getBoundingClientRect();
    it.anchor = { path: pathOf(anchor), x: r.left - o.x, y: r.top - o.y };
  }
  view.set(it.id, { host, anchor, sx: 0, sy: 0, born: Date.now() });
}
function resolve(it) {
  const v = view.get(it.id);
  const late = Date.now() - v.born > 10000;
  if (!v.host) {
    if (it.host === 'page' || it.host === 'fixed') v.host = it.host;
    else v.host = find(it.host) || (late ? 'page' : null);
  }
  if (v.host && !v.anchor && it.anchor && !late) v.anchor = find(it.anchor.path);
}
function relayout() {
  for (const it of items) {
    const v = view.get(it.id);
    if (!v.host || (!v.anchor && it.anchor)) resolve(it);
    if (!v.host) continue;
    if (!v.el || !v.el.isConnected) draw(it);
    if (v.anchor && v.anchor.isConnected && it.anchor) {
      const r = v.anchor.getBoundingClientRect();
      if (r.width && r.height) {
        const o = origin(v.host);
        const sx = r.left - o.x - it.anchor.x;
        const sy = r.top - o.y - it.anchor.y;
        if (Math.abs(sx - v.sx) > 0.5 || Math.abs(sy - v.sy) > 0.5) { v.sx = sx; v.sy = sy; place(it); }
      }
    }
  }
}

// ---------- отрисовка ----------
function place(it) {
  const v = view.get(it.id);
  if (v.el) css(v.el, { transform: `translate(${it.dx + v.sx}px, ${it.dy + v.sy}px)` });
  if (selected === it.id) showSelection();
}
function smooth(p) {
  if (p.length === 1) return `M${p[0][0]} ${p[0][1]}l0.01 0`;
  let d = `M${p[0][0]} ${p[0][1]}`;
  for (let i = 1; i < p.length - 1; i++) {
    d += `Q${p[i][0]} ${p[i][1]} ${(p[i][0] + p[i + 1][0]) / 2} ${(p[i][1] + p[i + 1][1]) / 2}`;
  }
  const e = p[p.length - 1];
  return `${d}L${e[0]} ${e[1]}`;
}
function shape(it) {
  const { x1, y1, x2, y2 } = it;
  if (it.type === 'pen' || it.type === 'marker') return smooth(it.points);
  if (it.type === 'line') return `M${x1} ${y1}L${x2} ${y2}`;
  if (it.type === 'arrow') {
    const a = Math.atan2(y2 - y1, x2 - x1);
    const h = 10 + it.width * 2.5;
    const wing = (s) => `${x2 - h * Math.cos(a + s)} ${y2 - h * Math.sin(a + s)}`;
    return `M${x1} ${y1}L${x2} ${y2}M${wing(0.5)}L${x2} ${y2}L${wing(-0.5)}`;
  }
  if (it.type === 'rect') return `M${x1} ${y1}H${x2}V${y2}H${x1}Z`;
  const rx = Math.abs(x2 - x1) / 2;
  const ry = Math.abs(y2 - y1) / 2;
  const cy = (y1 + y2) / 2;
  const left = Math.min(x1, x2);
  return `M${left} ${cy}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0Z`;
}
function build(it) {
  if (it.type === 'text') {
    const el = document.createElement('div');
    css(el, {
      left: `${it.x}px`, top: `${it.y}px`, font: `600 ${it.width}px/1.25 ${FONT}`, color: it.color,
      'white-space': 'pre', 'text-shadow': '0 0 3px #fff, 0 0 3px #fff',
    });
    el.textContent = it.text;
    return el;
  }
  if (it.type === 'image') {
    const el = document.createElement('canvas');
    css(el, { left: `${it.x}px`, top: `${it.y}px`, width: `${it.w}px`, height: `${it.h}px` });
    const bmp = images.get(it.imageId)?.bitmap;
    if (bmp) { el.width = bmp.width; el.height = bmp.height; el.getContext('2d').drawImage(bmp, 0, 0); }
    return el;
  }
  if (it.type === 'curtain') {
    const el = document.createElement('div');
    css(el, {
      left: `${it.x}px`, top: `${it.y}px`, width: `${it.w}px`, height: `${it.h}px`, background: '#2b3245',
      'border-radius': '6px', 'box-shadow': '0 4px 18px rgba(0,0,0,.35)', 'pointer-events': 'auto', 'z-index': 2,
    });
    const x = document.createElement('div');
    css(x, {
      position: 'absolute', right: '6px', top: '6px', width: '24px', height: '24px', 'border-radius': '12px',
      background: 'rgba(255,255,255,.16)', color: '#fff', font: `16px/23px ${FONT}`, 'text-align': 'center',
    });
    x.textContent = '×';
    el.append(x);
    return el;
  }
  const el = document.createElementNS(SVG, 'svg');
  css(el, { left: 0, top: 0, width: '1px', height: '1px', overflow: 'visible' });
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', shape(it));
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', it.color);
  p.setAttribute('stroke-width', it.width);
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  if (it.type === 'marker') p.setAttribute('stroke-opacity', '0.4');
  el.append(p);
  return el;
}
function draw(it) {
  const v = view.get(it.id);
  if (!v || !v.host) return;
  const el = build(it);
  css(el, { position: 'absolute', display: 'block', 'transform-origin': '0 0', 'user-select': 'none' });
  const l = layerFor(v.host);
  if (v.el && v.el.parentNode === l.root) v.el.replaceWith(el);
  else l.root.append(el);
  v.el = el;
  place(it);
}
function remove(id) {
  view.get(id)?.el?.remove();
  view.delete(id);
  if (selected === id) select(null);
}
// Приводит экран к списку items (после отмены, загрузки, очистки).
function sync(next) {
  const keep = new Set(next.map((i) => i.id));
  for (const it of items) if (!keep.has(it.id)) { graveyard.set(it.id, view.get(it.id)); remove(it.id); }
  items = next;
  for (const it of items) {
    if (!view.has(it.id)) {
      const old = graveyard.get(it.id);
      view.set(it.id, { host: old?.host || null, anchor: old?.anchor || null, sx: old?.sx || 0, sy: old?.sy || 0, born: Date.now() });
    }
    resolve(it);
    draw(it);
  }
  relayout();
}
const graveyard = new Map(); // привязки удалённых рисунков, чтобы отмена вернула их на место

// ---------- история ----------
const copy = () => items.map((i) => ({ ...i }));
function checkpoint(before = copy()) { undo.push(before); if (undo.length > 200) undo.shift(); redo = []; }
function step(from, to) { if (!from.length) return; finishText(); to.push(copy()); sync(from.pop()); save(); }
let saveTimer = 0;
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 250); }
function saveNow() { clearTimeout(saveTimer); if (ready) ipcRenderer.send('ink-save', key, items); }

async function load() {
  const wanted = key;
  const data = await ipcRenderer.invoke('ink-load', wanted);
  if (wanted !== key) return;
  for (const id in data.images) if (data.images[id] && !images.has(id)) await addImage(id, data.images[id]);
  if (wanted !== key) return;
  sync([...data.items, ...items]);
  ready = true;
}
async function addImage(id, image) {
  const bitmap = await createImageBitmap(new Blob([image.bytes], { type: image.mime }));
  images.set(id, { bitmap });
  return bitmap;
}

// ---------- попадание мышью ----------
function bounds(it) {
  if (it.points) {
    const xs = it.points.map((p) => p[0]);
    const ys = it.points.map((p) => p[1]);
    const m = it.width / 2;
    const x = Math.min(...xs) - m;
    const y = Math.min(...ys) - m;
    return { x, y, w: Math.max(...xs) + m - x, h: Math.max(...ys) + m - y };
  }
  if ('x1' in it) {
    const m = it.width / 2;
    return { x: Math.min(it.x1, it.x2) - m, y: Math.min(it.y1, it.y2) - m, w: Math.abs(it.x2 - it.x1) + m * 2, h: Math.abs(it.y2 - it.y1) + m * 2 };
  }
  if (it.type === 'text') { const el = view.get(it.id)?.el; return { x: it.x, y: it.y, w: el?.offsetWidth || 0, h: el?.offsetHeight || 0 }; }
  return { x: it.x, y: it.y, w: it.w, h: it.h };
}
function local(it, cx, cy) {
  const v = view.get(it.id);
  const o = origin(v.host);
  return [cx - o.x - it.dx - v.sx, cy - o.y - it.dy - v.sy];
}
function segment(px, py, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}
function outline(it) {
  if (it.points) return it.points.length > 1 ? it.points : [it.points[0], it.points[0]];
  const { x1, y1, x2, y2 } = it;
  if (it.type === 'rect') return [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]];
  if (it.type === 'ellipse') {
    return Array.from({ length: 33 }, (_, i) => {
      const a = (i / 32) * Math.PI * 2;
      return [(x1 + x2) / 2 + (Math.cos(a) * (x2 - x1)) / 2, (y1 + y2) / 2 + (Math.sin(a) * (y2 - y1)) / 2];
    });
  }
  return [[x1, y1], [x2, y2]];
}
function hits(it, cx, cy) {
  if (!view.get(it.id)?.el) return false;
  const [x, y] = local(it, cx, cy);
  if (!it.points && !('x1' in it)) {
    const b = bounds(it);
    return x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h;
  }
  const line = outline(it);
  const reach = it.width / 2 + 7;
  for (let i = 1; i < line.length; i++) if (segment(x, y, line[i - 1], line[i]) <= reach) return true;
  return false;
}
function topAt(cx, cy, test = () => true) {
  for (let i = items.length - 1; i >= 0; i--) if (test(items[i]) && hits(items[i], cx, cy)) return items[i];
  return null;
}
const isCurtain = (it) => it.type === 'curtain';

// ---------- выделение ----------
const frame = document.createElement('div');
const grip = document.createElement('div');
css(frame, { position: 'absolute', 'box-sizing': 'border-box', border: '2px dashed #2f7cf6', 'border-radius': '4px', 'z-index': 3 });
css(grip, { position: 'absolute', right: '-8px', bottom: '-8px', width: '14px', height: '14px', background: '#2f7cf6', 'border-radius': '4px' });
frame.append(grip);
function select(id) { selected = id; showSelection(); }
function showSelection() {
  const it = items.find((i) => i.id === selected);
  const v = it && view.get(it.id);
  if (!v || !v.host || !state.draw) { frame.remove(); return; }
  const b = bounds(it);
  css(frame, { left: `${b.x - 6 + it.dx + v.sx}px`, top: `${b.y - 6 + it.dy + v.sy}px`, width: `${b.w + 12}px`, height: `${b.h + 12}px` });
  css(grip, { display: it.type === 'image' ? 'block' : 'none' });
  const root = layerFor(v.host).root;
  if (frame.parentNode !== root) root.append(frame);
}
function onGrip(cx, cy) {
  if (!selected || !frame.isConnected || grip.style.display === 'none') return false;
  const r = grip.getBoundingClientRect();
  return cx > r.left - 5 && cx < r.right + 5 && cy > r.top - 5 && cy < r.bottom + 5;
}
function removeSelected() {
  if (!selected) return;
  checkpoint();
  sync(items.filter((i) => i.id !== selected));
  save();
}

// ---------- текст ----------
function editText(cx, cy, it) {
  finishText();
  const host = it ? view.get(it.id).host : hostFor(under(cx, cy));
  const o = origin(host);
  const v = it && view.get(it.id);
  const width = it ? it.width : TEXT[state.size];
  const x = it ? it.x + it.dx + v.sx : cx - o.x;
  const y = it ? it.y + it.dy + v.sy : cy - o.y - width * 0.6;
  const box = document.createElement('textarea');
  css(box, {
    all: 'initial', position: 'absolute', left: `${x - 7}px`, top: `${y - 5}px`, padding: '3px 5px', margin: 0,
    border: '2px dashed #2f7cf6', 'border-radius': '4px', background: 'rgba(255,255,255,.75)', color: it ? it.color : state.color,
    font: `600 ${width}px/1.25 ${FONT}`, 'white-space': 'pre', overflow: 'hidden', resize: 'none',
    'field-sizing': 'content', 'min-width': `${width * 2}px`, 'pointer-events': 'auto', 'z-index': 4,
  });
  box.rows = 1;
  box.value = it ? it.text : '';
  if (v) css(v.el, { visibility: 'hidden' });
  layerFor(host).root.append(box);
  editing = { box, it, host, x, y, width, color: it ? it.color : state.color, cx, cy };
  box.focus({ preventScroll: true });
}
function finishText() {
  if (!editing) return;
  const e = editing;
  editing = null;
  const text = e.box.value.replace(/\s+$/, '');
  e.box.remove();
  if (e.it) {
    if (text === e.it.text) { draw(e.it); return; }
    checkpoint();
    if (!text) sync(items.filter((i) => i.id !== e.it.id));
    else { const it = { ...e.it, text }; items = items.map((i) => (i.id === it.id ? it : i)); draw(it); }
  } else if (text) {
    checkpoint();
    const it = { id: newId(), type: 'text', x: e.x, y: e.y, dx: 0, dy: 0, text, width: e.width, color: e.color };
    attach(it, e.host, [[e.cx, e.cy]]);
    items.push(it);
    draw(it);
  }
  save();
}

// ---------- картинки ----------
async function insertImage(image) {
  const id = newId();
  let bmp;
  try { bmp = await addImage(id, image); } catch { return; }
  ipcRenderer.send('ink-image', id, image);
  const cx = innerWidth / 2;
  const cy = innerHeight / 2;
  const host = hostFor(under(cx, cy));
  const o = origin(host);
  const k = Math.min(1, (innerWidth * 0.5) / bmp.width, (innerHeight * 0.6) / bmp.height);
  const w = bmp.width * k;
  const h = bmp.height * k;
  checkpoint();
  const it = { id: newId(), type: 'image', imageId: id, x: cx - o.x - w / 2, y: cy - o.y - h / 2, w, h, dx: 0, dy: 0 };
  attach(it, host, [[cx, cy]]);
  items.push(it);
  draw(it);
  select(it.id);
  save();
}

// ---------- шторка ----------
function curtainPart(it, cx, cy) {
  const [x, y] = local(it, cx, cy);
  const rx = x - it.x;
  const ry = y - it.y;
  if (rx > it.w - 34 && rx < it.w - 4 && ry > 4 && ry < 34) return 'close';
  const e = 12;
  const part = (ry < e ? 'n' : ry > it.h - e ? 's' : '') + (rx < e ? 'w' : rx > it.w - e ? 'e' : '');
  return part || 'move';
}
const CURTAIN_CURSOR = { close: 'pointer', move: 'move', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' };

// ---------- мышь ----------
let rightTimer = 0;
const restoreCapture = () => { clearTimeout(rightTimer); if (state.draw) capture.style.setProperty('pointer-events', 'auto', 'important'); };
const capture = document.createElement('doska-capture');
css(capture, { all: 'initial', position: 'fixed', left: 0, top: 0, right: 0, bottom: 0, display: 'none', 'z-index': Z, 'touch-action': 'none' });

function down(e) {
  if (e.button === 2 && e.target === capture) { // меню должно видеть ссылку или картинку под слоем рисования
    capture.style.setProperty('pointer-events', 'none', 'important');
    clearTimeout(rightTimer);
    rightTimer = setTimeout(restoreCapture, 1500);
    return;
  }
  if (e.button !== 0) return;
  const { clientX: cx, clientY: cy } = e;
  const curtain = topAt(cx, cy, isCurtain);
  if (curtain && !(state.draw && state.tool === 'eraser')) {
    e.preventDefault();
    e.stopImmediatePropagation();
    finishText();
    const part = curtainPart(curtain, cx, cy);
    checkpoint();
    if (part === 'close') { sync(items.filter((i) => i !== curtain)); save(); return; }
    action = { kind: 'curtain', it: curtain, part, cx, cy, from: { ...curtain } };
    return;
  }
  if (!state.draw || e.target !== capture) return;
  e.stopImmediatePropagation();
  if (editing) {
    const r = editing.box.getBoundingClientRect();
    if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) return;
    finishText();
    if (state.tool === 'text') return;
  }
  const { tool } = state;
  if (tool === 'select') {
    const chosen = items.find((i) => i.id === selected);
    if (chosen && onGrip(cx, cy)) { action = { kind: 'scale', it: chosen, from: { ...chosen }, before: copy() }; return; }
    const it = topAt(cx, cy);
    select(it ? it.id : null);
    if (it) action = { kind: 'move', it, cx, cy, from: { ...it }, before: copy() };
    return;
  }
  if (tool === 'eraser') { action = { kind: 'erase', before: copy(), cx, cy, done: false }; erase(cx, cy); return; }
  if (tool === 'text') { editText(cx, cy, topAt(cx, cy, (i) => i.type === 'text')); return; }

  const host = hostFor(under(cx, cy));
  const o = origin(host);
  const x = cx - o.x;
  const y = cy - o.y;
  const it = { id: newId(), type: tool, color: state.color, dx: 0, dy: 0 };
  if (tool === 'pen' || tool === 'marker') { it.points = [[x, y]]; it.width = (tool === 'pen' ? PEN : MARKER)[state.size]; }
  else if (tool === 'curtain') Object.assign(it, { x, y, w: 0, h: 0 });
  else Object.assign(it, { x1: x, y1: y, x2: x, y2: y, width: PEN[state.size] });
  view.set(it.id, { host, anchor: null, sx: 0, sy: 0, born: Date.now() });
  action = { kind: 'draw', it, host, x, y, cx, cy, before: copy() };
  if (it.points) draw(it);
}
function erase(cx, cy) {
  const steps = Math.max(1, Math.ceil(Math.hypot(cx - action.cx, cy - action.cy) / 6));
  const gone = new Set();
  for (let i = 0; i <= steps; i++) {
    const it = topAt(action.cx + ((cx - action.cx) * i) / steps, action.cy + ((cy - action.cy) * i) / steps, (n) => !gone.has(n.id));
    if (it) gone.add(it.id);
  }
  action.cx = cx;
  action.cy = cy;
  if (gone.size) { action.done = true; sync(items.filter((i) => !gone.has(i.id))); }
}
function move(e) {
  const { clientX: cx, clientY: cy } = e;
  if (!action) { hover(cx, cy); return; }
  e.stopImmediatePropagation();
  const a = action;
  if (a.kind === 'erase') { erase(cx, cy); return; }
  const { it } = a;
  if (a.kind === 'move') { it.dx = a.from.dx + cx - a.cx; it.dy = a.from.dy + cy - a.cy; place(it); return; }
  if (a.kind === 'scale') {
    const [x] = local(it, cx, cy);
    it.w = Math.max(30, x - it.x);
    it.h = (it.w * a.from.h) / a.from.w;
    draw(it);
    return;
  }
  if (a.kind === 'curtain') {
    const dx = cx - a.cx;
    const dy = cy - a.cy;
    const f = a.from;
    if (a.part === 'move') { it.x = f.x + dx; it.y = f.y + dy; }
    if (a.part.includes('e') && a.part !== 'move') it.w = Math.max(50, f.w + dx);
    if (a.part.includes('s')) it.h = Math.max(40, f.h + dy);
    if (a.part.includes('w')) { it.w = Math.max(50, f.w - dx); it.x = f.x + f.w - it.w; }
    if (a.part.includes('n')) { it.h = Math.max(40, f.h - dy); it.y = f.y + f.h - it.h; }
    draw(it);
    return;
  }
  const o = origin(a.host);
  let x = cx - o.x;
  let y = cy - o.y;
  if (it.points) {
    if (e.shiftKey) {
      if (Math.abs(x - a.x) > Math.abs(y - a.y)) y = a.y; else x = a.x;
      it.points = [[a.x, a.y], [x, y]];
    } else {
      const more = e.getCoalescedEvents?.() || [];
      for (const p of more.length ? more : [e]) {
        const q = [p.clientX - o.x, p.clientY - o.y];
        const last = it.points[it.points.length - 1];
        if (Math.hypot(q[0] - last[0], q[1] - last[1]) > 1.5) it.points.push(q);
      }
    }
    view.get(it.id).el.firstChild.setAttribute('d', shape(it));
    return;
  }
  if (it.type === 'curtain') { it.x = Math.min(a.x, x); it.y = Math.min(a.y, y); it.w = Math.abs(x - a.x); it.h = Math.abs(y - a.y); draw(it); return; }
  if (e.shiftKey) {
    const dx = x - a.x;
    const dy = y - a.y;
    if (it.type === 'line' || it.type === 'arrow') {
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
      const len = Math.hypot(dx, dy);
      x = a.x + len * Math.cos(angle);
      y = a.y + len * Math.sin(angle);
    } else {
      const s = Math.max(Math.abs(dx), Math.abs(dy));
      x = a.x + s * (Math.sign(dx) || 1);
      y = a.y + s * (Math.sign(dy) || 1);
    }
  }
  it.x2 = x;
  it.y2 = y;
  draw(it);
}
function up(e) {
  if (!action) return;
  e?.stopImmediatePropagation();
  const a = action;
  action = null;
  const { it } = a;
  if (a.kind === 'erase') { if (a.done) { checkpoint(a.before); save(); } return; }
  if (a.kind === 'move') { if (it.dx !== a.from.dx || it.dy !== a.from.dy) { checkpoint(a.before); save(); } return; }
  if (a.kind === 'scale') { checkpoint(a.before); save(); showSelection(); return; }
  if (a.kind === 'curtain') { save(); return; }

  if (it.type === 'curtain' && (it.w < 20 || it.h < 20)) { it.x = a.x - 200; it.y = a.y - 110; it.w = 400; it.h = 220; }
  else if ('x1' in it && Math.hypot(it.x2 - it.x1, it.y2 - it.y1) < 4) { remove(it.id); return; }
  const o = origin(a.host);
  const b = bounds(it);
  const el = view.get(it.id).el;
  attach(it, a.host, [[b.x + b.w / 2 + o.x, b.y + b.h / 2 + o.y], [a.cx, a.cy]]);
  view.get(it.id).el = el;
  checkpoint(a.before);
  items.push(it);
  draw(it);
  save();
}
const PEN_CURSOR = 'crosshair';
function hover(cx, cy) {
  const curtain = items.some(isCurtain) && topAt(cx, cy, isCurtain);
  if (curtain) {
    const c = CURTAIN_CURSOR[curtainPart(curtain, cx, cy)];
    css(view.get(curtain.id).el, { cursor: c });
    css(capture, { cursor: c });
    return;
  }
  if (!state.draw) return;
  let c = PEN_CURSOR;
  if (state.tool === 'select') c = onGrip(cx, cy) ? 'nwse-resize' : topAt(cx, cy) ? 'move' : 'default';
  if (state.tool === 'text') c = 'text';
  if (state.tool === 'eraser') c = 'cell';
  css(capture, { cursor: c });
}
// Колесо в режиме рисования: прокручиваем вложенный блок под курсором, всю страницу браузер прокрутит сам.
function wheel(e) {
  if (e.target !== capture || e.ctrlKey) return;
  for (let el = under(e.clientX, e.clientY); el; el = el.parentElement) {
    if (!scrolls(el)) continue;
    const { scrollTop, scrollLeft } = el;
    el.scrollBy({ top: e.shiftKey ? 0 : e.deltaY, left: e.shiftKey ? e.deltaY : e.deltaX, behavior: 'instant' });
    if (el.scrollTop !== scrollTop || el.scrollLeft !== scrollLeft) { e.preventDefault(); return; }
  }
}
// Ctrl+колесо меняет масштаб, если сайт (например, карта) не занял его под себя.
let zoomAt = 0;
addEventListener('wheel', (e) => {
  if (!e.ctrlKey || e.defaultPrevented || !e.deltaY) return;
  e.preventDefault();
  if (Date.now() - zoomAt < 60) return;
  zoomAt = Date.now();
  ipcRenderer.sendToHost('key', e.deltaY < 0 ? 'zoom-in' : 'zoom-out');
}, { passive: false });
addEventListener('contextmenu', () => setTimeout(restoreCapture, 0), true);
// Боковые кнопки мышки: 3 — назад, 4 — вперёд.
addEventListener('mouseup', (e) => {
  if (e.button !== 3 && e.button !== 4) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  ipcRenderer.send('mouse-nav', e.button);
}, true);
addEventListener('pointerdown', down, true);
addEventListener('pointermove', move, true);
addEventListener('pointerup', up, true);
addEventListener('pointercancel', up, true);
addEventListener('wheel', wheel, { capture: true, passive: false });
for (const type of ['mousedown', 'mouseup', 'click', 'dblclick', 'mousemove']) {
  addEventListener(type, (e) => {
    if (e.target !== capture && !action) return;
    e.stopImmediatePropagation();
    if (type === 'mousedown') e.preventDefault(); // не забираем фокус у текста
  }, true);
}

// ---------- клавиши ----------
function keydown(e) {
  if (editing) {
    e.stopImmediatePropagation();
    if (e.code === 'Escape') { e.preventDefault(); finishText(); }
    return;
  }
  const mod = e.ctrlKey || e.metaKey;
  const send = (name) => { e.preventDefault(); e.stopImmediatePropagation(); ipcRenderer.sendToHost('key', name); };
  if (!state.draw) return;
  if (mod && e.code === 'KeyZ') return send(e.shiftKey ? 'redo' : 'undo');
  if (mod && e.code === 'KeyY') return send('redo');
  if (mod && e.code === 'KeyV') return send('paste');
  if (mod || e.altKey) return;
  if (e.code === 'Escape') return send('work');
  if (e.code === 'Delete' || e.code === 'Backspace') { e.preventDefault(); e.stopImmediatePropagation(); removeSelected(); return; }
  if (/^Digit\d$/.test(e.code)) send(e.code);
}
addEventListener('keydown', keydown, true);
for (const type of ['keyup', 'keypress']) addEventListener(type, (e) => { if (editing) e.stopImmediatePropagation(); }, true);

// ---------- связь с окном программы ----------
function applyState() {
  const parent = document.fullscreenElement || document.documentElement;
  if (!parent) return;
  if (capture.parentNode !== parent) parent.append(capture);
  css(capture, { display: state.draw ? 'block' : 'none', 'pointer-events': state.draw ? 'auto' : 'none' });
  if (!state.draw) finishText();
  if (!state.draw || state.tool !== 'select') select(null);
}
ipcRenderer.on('ink', (_e, m) => {
  if (m.type === 'state') {
    if (editing && m.state.tool !== 'text') finishText();
    state = m.state;
    applyState();
  }
  if (m.type === 'undo') step(undo, redo);
  if (m.type === 'redo') step(redo, undo);
  if (m.type === 'delete') removeSelected();
  if (m.type === 'clear' && items.length) { finishText(); checkpoint(); sync([]); save(); }
  if (m.type === 'image') insertImage(m.image);
});

// Сайты вроде YouTube меняют страницу без перезагрузки: у каждого адреса свои рисунки.
window.navigation?.addEventListener('currententrychange', (e) => {
  const next = pageKey();
  if (next === key || !e.navigationType) return;
  if (e.navigationType === 'replace') { key = next; save(); return; }
  finishText();
  saveNow();
  action = null;
  sync([]);
  undo = [];
  redo = [];
  ready = false;
  key = next;
  load();
});
addEventListener('pagehide', () => { finishText(); saveNow(); });
document.addEventListener('fullscreenchange', applyState);
addEventListener('resize', () => requestAnimationFrame(relayout));

function start() {
  applyState();
  load();
  ipcRenderer.sendToHost('hello');
  new ResizeObserver(relayout).observe(document.documentElement);
  setInterval(() => {
    if (!capture.isConnected) applyState();
    if (items.length && !action) relayout();
  }, 300);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
