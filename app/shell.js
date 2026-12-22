const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const tools = $('#tools');
const address = $('#address');

const TOOLS = [
  ['pen', 'Перо'], ['marker', 'Маркер'], ['line', 'Линия'], ['arrow', 'Стрелка'], ['rect', 'Прямоугольник'],
  ['ellipse', 'Овал'], ['text', 'Текст'], ['curtain', 'Шторка: закрыть часть страницы'], ['select', 'Выбрать и передвинуть'],
  ['eraser', 'Ластик'],
];
const COLORS = [['#e5322d', 'Красный'], ['#1769e0', 'Синий'], ['#14a05a', 'Зелёный'], ['#ffd21f', 'Жёлтый'], ['#8b3fd9', 'Фиолетовый'], ['#111111', 'Чёрный']];

const state = { draw: false, tool: 'pen', color: '#e5322d', size: 1 };
const colorOf = { pen: '#e5322d', marker: '#ffd21f' }; // у маркера свой цвет
const tabs = [];
let current = null;

// ---------- вкладки ----------
const closed = []; // недавно закрытые: { url, title, index }
let nextTab = 1;

function addTab(url, { background = false, index } = {}) {
  const tab = { id: nextTab++, view: null, title: url ? 'Загрузка…' : 'Новая вкладка', url: '', ready: false, loading: false, audible: false, muted: false };
  tab.el = tabElement(tab);
  const at = index ?? (url && current ? tabs.indexOf(current) + 1 + (background ? opened(current) : 0) : tabs.length);
  tab.opener = background ? current : null;
  tabs.splice(at, 0, tab);
  if (url) attach(tab, url);
  if (background && current) { renderTabs(); keepCurrent(); } else activate(tab);
  return tab;
}
// Сколько вкладок уже открыто с этой страницы в фоне: новую ставим после них.
function opened(from) {
  let n = 0;
  while (tabs[tabs.indexOf(from) + 1 + n]?.opener === from) n++;
  return n;
}
function keepCurrent() { for (const t of tabs) t.view?.classList.toggle('on', t === current); }

function tabElement(tab) {
  const el = document.createElement('div');
  el.className = 'tab';
  el.draggable = true;
  el.innerHTML = '<i class="fav"></i><span></span><button class="snd"><svg><use/></svg></button><button class="x" title="Закрыть вкладку (Ctrl+W)">×</button>';
  el.querySelector('.x').onclick = (e) => { e.stopPropagation(); closeTab(tab); };
  el.querySelector('.snd').onclick = (e) => { e.stopPropagation(); mute(tab); };
  el.onclick = () => activate(tab);
  el.onmousedown = (e) => { if (e.button === 1) e.preventDefault(); };
  el.onauxclick = (e) => { if (e.button === 1) closeTab(tab); };
  el.oncontextmenu = (e) => {
    e.preventDefault();
    doska.tabMenu({ id: tab.id, loaded: Boolean(tab.view && tab.ready), muted: tab.muted, count: tabs.length, last: tabs.at(-1) === tab, closed: closed.length > 0 });
  };
  el.ondragstart = (e) => { dragged = tab; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', tab.url); };
  el.ondragend = () => { dragged = null; saveSession(); };
  el.ondragover = (e) => {
    if (!dragged || dragged === tab) return;
    const r = el.getBoundingClientRect();
    const from = tabs.indexOf(dragged);
    const to = tabs.indexOf(tab);
    if (from < to ? e.clientX < r.left + r.width / 2 : e.clientX > r.left + r.width / 2) return;
    tabs.splice(from, 1);
    tabs.splice(to, 0, dragged);
    renderTabs();
  };
  return el;
}
let dragged = null;
function mute(tab) {
  if (!tab.view || !tab.ready) return;
  tab.muted = !tab.muted;
  tab.view.setAudioMuted(tab.muted);
  renderTabs();
}

function attach(tab, url) {
  const v = document.createElement('webview');
  v.setAttribute('partition', 'persist:web');
  v.setAttribute('allowpopups', '');
  v.setAttribute('webpreferences', 'contextIsolation=yes,sandbox=yes');
  v.src = url;
  tab.view = v;
  tab.url = url;
  v.addEventListener('page-title-updated', (e) => { tab.title = e.title; renderTabs(); if (tab === current) showAddress(); saveSession(); });
  v.addEventListener('page-favicon-updated', (e) => { tab.icon = e.favicons.find((u) => /^(https?|data):/.test(u)) || ''; renderTabs(); });
  v.addEventListener('dom-ready', () => { tab.ready = true; if (tab === current) showZoom(); });
  v.addEventListener('did-start-loading', () => { tab.loading = true; renderTabs(); });
  v.addEventListener('did-stop-loading', () => { tab.loading = false; renderTabs(); });
  v.addEventListener('found-in-page', (e) => { if (tab === current) showFound(e.result); });
  for (const name of ['did-navigate', 'did-navigate-in-page']) {
    v.addEventListener(name, (e) => {
      if (e.isMainFrame === false) return;
      // Значок того же сайта движок повторно не присылает, поэтому сбрасываем его только при смене сайта.
      if (new URL(e.url).origin !== new URL(tab.site || 'about:blank').origin) tab.icon = '';
      tab.url = e.url;
      tab.site = e.url;
      if (tab === current) { showAddress(true); showZoom(); if (name === 'did-navigate') closeFind(); }
      renderTabs();
      saveSession();
    });
  }
  v.addEventListener('did-fail-load', (e) => {
    if (!e.isMainFrame || e.errorCode === -3) return;
    tab.title = 'Страница не открылась';
    tab.fail = `${e.validatedURL} (${e.errorDescription || e.errorCode}). Проверьте адрес и интернет.`;
    renderTabs();
    showFail();
  });
  v.addEventListener('did-start-navigation', (e) => { if (e.isMainFrame && !e.isInPlace) { tab.fail = ''; showFail(); } });
  v.addEventListener('ipc-message', (e) => {
    if (e.channel === 'hello') { tab.ready = true; send(tab, { type: 'state', state }); }
    if (e.channel === 'key' && tab === current) command(String(e.args[0]));
  });
  v.addEventListener('enter-html-full-screen', () => { pageFull = true; });
  v.addEventListener('leave-html-full-screen', () => { pageFull = false; if (document.fullscreenElement) document.exitFullscreen(); });
  stage.append(v);
}
// Когда видео раскрыто на весь экран, всё вне его перестаёт реагировать на мышь.
// Поэтому раскрываем и само окно программы, а панель поднимаем поверх.
let pageFull = false; // страница сейчас раскрыта на весь экран
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement && !pageFull) { document.exitFullscreen(); return; } // страница уже вышла, выходим следом
  if (document.fullscreenElement?.tagName === 'WEBVIEW') { doska.liftFullscreen(); return; }
  tools.hidePopover();
  tools.showPopover();
});

function activate(tab) {
  if (current !== tab) closeFind();
  current = tab;
  keepCurrent();
  $('#start').classList.toggle('on', !tab.view);
  renderTabs();
  showFail();
  showAddress(true);
  showZoom();
  saveSession();
  tab.el.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  if (tab.view) tab.view.focus(); else address.focus();
}
function closeTab(tab) {
  const i = tabs.indexOf(tab);
  if (i < 0) return;
  if (tab.url) { closed.push({ url: tab.url, title: tab.title, index: i }); if (closed.length > 30) closed.shift(); }
  tab.view?.remove();
  tabs.splice(i, 1);
  if (!tabs.length) addTab();
  else if (tab === current) activate(tabs.includes(tab.opener) ? tab.opener : tabs[Math.min(i, tabs.length - 1)]);
  else renderTabs();
  saveSession();
}
function saveSession() { doska.saveSession(tabs.filter((t) => t.url).map((t) => ({ url: t.url, title: t.title }))); }
function showFail() {
  $('#fail').classList.toggle('on', Boolean(current.fail));
  $('#reason').textContent = current.fail || '';
}
const plus = document.createElement('button');
plus.id = 'plus';
plus.textContent = '+';
plus.title = 'Новая вкладка (Ctrl+T)';
plus.onclick = () => addTab();
function renderTabs() {
  for (const t of tabs) {
    t.el.classList.toggle('on', t === current);
    t.el.title = t.title;
    t.el.children[1].textContent = t.title;
    const kind = t.loading ? 'spin' : t.icon || (t.url.startsWith('doska:') ? (t.url.includes('/board') ? '#i-board' : '#i-file') : '#i-globe');
    const fav = t.el.children[0];
    if (fav.dataset.kind !== kind) {
      fav.dataset.kind = kind;
      fav.classList.toggle('spin', t.loading);
      if (t.loading) fav.replaceChildren();
      else if (kind[0] === '#') fav.innerHTML = `<svg><use href="${kind}"/></svg>`;
      else {
        const img = new Image();
        img.alt = '';
        img.onerror = () => { t.icon = ''; renderTabs(); };
        img.src = kind;
        fav.replaceChildren(img);
      }
    }
    const snd = t.el.children[2];
    snd.hidden = !(t.audible || t.muted);
    snd.title = t.muted ? 'Включить звук' : 'Выключить звук';
    snd.querySelector('use').setAttribute('href', t.muted ? '#i-mute' : '#i-sound');
  }
  const want = [...tabs.map((t) => t.el), plus];
  const box = $('#tabs');
  if (want.length !== box.children.length || want.some((el, i) => box.children[i] !== el)) box.replaceChildren(...want);
  const loading = Boolean(current?.loading);
  $('#reload use').setAttribute('href', loading ? '#i-stop' : '#i-reload');
  $('#reload').title = loading ? 'Остановить' : 'Обновить (F5)';
  const can = (name) => { try { return Boolean(current?.view && current.ready && current.view[name]()); } catch { return false; } };
  $('[data-cmd=back]').disabled = !can('canGoBack');
  $('[data-cmd=forward]').disabled = !can('canGoForward');
  showStar();
}
function showAddress(force = false) {
  if (!force && document.activeElement === address) return; // человек печатает адрес
  const { url } = current;
  address.value = url.startsWith('doska:') ? '' : url;
  address.placeholder = url.startsWith('doska:') ? current.title : 'Адрес сайта или запрос для поиска';
}
function go(url) {
  if (!current.view) { attach(current, url); activate(current); return; }
  current.url = url;
  current.view.loadURL(url).catch(() => {});
  current.view.focus();
}
function toUrl(text) {
  if (/^https?:\/\//i.test(text)) return text;
  if (/^[^\s/]+\.[a-zа-яё]{2,}(:\d+)?(\/\S*)?$/i.test(text)) return `https://${text}`;
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}
function openAll(urls) {
  for (const url of urls) if (current.view) addTab(url); else go(url);
}

// ---------- панель ----------
function send(tab, message) { if (tab?.view && tab.ready) tab.view.send('ink', message); }
function update(change) {
  Object.assign(state, change);
  document.body.classList.toggle('drawing', state.draw);
  $('#toggle use').setAttribute('href', state.draw ? `#i-${state.tool}` : '#i-mouse');
  for (const b of document.querySelectorAll('[data-tool]')) b.classList.toggle('on-tool', b.dataset.tool === state.tool);
  for (const b of document.querySelectorAll('[data-color]')) b.classList.toggle('on', b.dataset.color === state.color);
  for (const b of document.querySelectorAll('[data-size]')) b.classList.toggle('on', Number(b.dataset.size) === state.size);
  for (const t of tabs) send(t, { type: 'state', state });
  keepInside();
}
function pick(tool) { update({ draw: true, tool, color: colorOf[tool === 'marker' ? 'marker' : 'pen'] }); }

TOOLS.forEach(([id, name], i) => {
  const b = document.createElement('button');
  b.dataset.tool = id;
  b.title = `${name} (${(i + 1) % 10})`;
  b.innerHTML = `<svg><use href="#i-${id}"/></svg>`;
  b.onclick = () => { pick(id); current.view?.focus(); };
  $('#toolset').append(b);
});
for (const [color, name] of COLORS) {
  const b = document.createElement('button');
  b.dataset.color = color;
  b.title = name;
  b.style.background = color;
  b.onclick = () => { colorOf[state.tool === 'marker' ? 'marker' : 'pen'] = color; update({ color }); current.view?.focus(); };
  $('#colors').append(b);
}
[['Тонко', 6], ['Средне', 11], ['Толсто', 17]].forEach(([name, px], i) => {
  const b = document.createElement('button');
  b.dataset.size = i;
  b.title = name;
  b.innerHTML = `<i style="width:${px}px;height:${px}px"></i>`;
  b.onclick = () => { update({ size: i }); current.view?.focus(); };
  $('#sizes').append(b);
});

function placeTools(x, y) {
  tools.style.left = `${Math.max(4, Math.min(x, innerWidth - tools.offsetWidth - 4))}px`;
  const top = document.fullscreenElement ? 4 : $('header').getBoundingClientRect().bottom + 6;
  tools.style.top = `${Math.max(top, Math.min(y, innerHeight - tools.offsetHeight - 4))}px`;
}
function keepInside() { const r = tools.getBoundingClientRect(); if (r.width) placeTools(r.left, r.top); }
$('#grab').addEventListener('pointerdown', (e) => {
  const r = tools.getBoundingClientRect();
  const dx = e.clientX - r.left;
  const dy = e.clientY - r.top;
  const grab = e.currentTarget;
  grab.setPointerCapture(e.pointerId);
  grab.onpointermove = (m) => placeTools(m.clientX - dx, m.clientY - dy);
  grab.onpointerup = () => { grab.onpointermove = null; };
});
addEventListener('resize', keepInside);

// ---------- команды ----------
async function insert(source) {
  const target = current;
  const image = await source;
  if (!image) return;
  pick('select');
  send(target, { type: 'image', image });
  target.view?.focus();
}
function zoom(delta) {
  if (!current.view || !current.ready) return;
  current.view.setZoomLevel(delta === 0 ? 0 : Math.max(-6, Math.min(8, current.view.getZoomLevel() + delta)));
  showZoom();
}
function showZoom() {
  let factor = 1;
  try { factor = current.view ? current.view.getZoomFactor() : 1; } catch { /* страница ещё не готова */ }
  $('#percent').textContent = `${Math.round(factor * 100)}%`;
}

// ---------- поиск на странице ----------
const find = $('#find');
const findInput = find.querySelector('input');
let finding = false;
function openFind() {
  if (!current.view) return;
  find.hidden = false;
  findInput.focus();
  findInput.select();
  if (findInput.value) search(true, true);
}
function closeFind() {
  if (find.hidden) return;
  find.hidden = true;
  finding = false;
  try { current.view?.stopFindInPage('keepSelection'); } catch { /* страница закрыта */ }
}
function search(forward, first = false) {
  if (!current.view || !current.ready) return;
  const text = findInput.value;
  if (!text) { finding = false; current.view.stopFindInPage('clearSelection'); find.querySelector('span').textContent = ''; return; }
  current.view.findInPage(text, { forward, findNext: first || !finding });
  finding = true;
}
function showFound(r) {
  if (r.finalUpdate) find.querySelector('span').textContent = r.matches ? `${r.activeMatchOrdinal} из ${r.matches}` : 'нет';
}
findInput.addEventListener('input', () => search(true, true));
find.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); search(!e.shiftKey); }
  if (e.code === 'Escape') { closeFind(); current.view?.focus(); }
});
const COMMANDS = {
  toggle: () => update({ draw: !state.draw }),
  work: () => update({ draw: false }),
  undo: () => send(current, { type: 'undo' }),
  redo: () => send(current, { type: 'redo' }),
  clear: () => send(current, { type: 'clear' }),
  image: () => { if (current.view) insert(doska.pickImage()); },
  paste: () => { if (current.view) insert(doska.pasteImage()); },
  back: () => { if (current.ready && current.view.canGoBack()) current.view.goBack(); },
  forward: () => { if (current.ready && current.view.canGoForward()) current.view.goForward(); },
  reload: () => {
    if (!current.view || !current.ready) return;
    if (current.fail) current.view.loadURL(current.url).catch(() => {}); else current.view.reload();
  },
  'hard-reload': () => { if (current.ready) current.view.reloadIgnoringCache(); },
  find: () => openFind(),
  'find-next': () => { if (find.hidden) openFind(); else search(true); },
  'find-prev': () => { if (find.hidden) openFind(); else search(false); },
  'find-close': () => { closeFind(); current.view?.focus(); },
  print: () => { if (current.ready) current.view.print().catch(() => {}); },
  save: () => { if (current.ready) doska.savePage(current.view.getWebContentsId()); },
  fullscreen: () => doska.fullscreen(),
  history: () => showHistory(),
  downloads: () => showDownloads(),
  star: () => star(),
  update: () => showUpdate(),
  'check-update': () => checkUpdate(),
  restore: () => restore(),
  'reopen-tab': () => { const t = closed.pop(); if (t) addTab(t.url, { index: Math.min(t.index, tabs.length) }); else restore(); },
  'next-tab': () => activate(tabs[(tabs.indexOf(current) + 1) % tabs.length]),
  'prev-tab': () => activate(tabs[(tabs.indexOf(current) + tabs.length - 1) % tabs.length]),
  open: async () => openAll(await doska.openFiles()),
  board: () => openAll(['doska://app/board.html']),
  youtube: () => openAll(['https://www.youtube.com/']),
  address: () => { window.focus(); address.focus(); address.select(); },
  'new-tab': () => addTab(),
  'close-tab': () => closeTab(current),
  bookmarks: () => toggleAll(),
  'zoom-in': () => zoom(0.5),
  'zoom-out': () => zoom(-0.5),
  'zoom-reset': () => zoom(0),
};
function command(name) {
  const digit = /^Digit(\d)$/.exec(name);
  if (digit) { const t = TOOLS[(Number(digit[1]) + 9) % 10]; if (t) pick(t[0]); return; }
  const nth = /^tab-(\d)$/.exec(name); // Ctrl+9 — последняя вкладка, как в Chrome
  if (nth) { const t = nth[1] === '9' ? tabs.at(-1) : tabs[nth[1] - 1]; if (t) activate(t); return; }
  COMMANDS[name]?.();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cmd]');
  if (!b) return;
  if (b.id === 'reload' && current.loading) { current.view.stop(); return; }
  command(b.dataset.cmd);
  if (tools.contains(b)) current.view?.focus();
});
$('#nav').addEventListener('submit', (e) => {
  e.preventDefault();
  const picked = suggest.querySelector('.on');
  const text = address.value.trim();
  closeSuggest();
  if (picked) go(picked.dataset.url);
  else if (text) go(toUrl(text));
});

// ---------- подсказки в адресной строке ----------
const suggest = $('#suggest');
let asked = 0;
function closeSuggest() { asked++; if (suggest.matches(':popover-open')) suggest.hidePopover(); suggest.replaceChildren(); }
// Первый щелчок выделяет адрес целиком, следующий ставит курсор.
let freshFocus = false;
address.addEventListener('focus', () => { freshFocus = true; address.select(); });
address.addEventListener('mouseup', () => { if (freshFocus && address.selectionStart === address.selectionEnd) address.select(); freshFocus = false; });
address.addEventListener('keydown', () => { freshFocus = false; });
address.addEventListener('blur', () => setTimeout(() => { closeSuggest(); showAddress(true); }, 150));
address.addEventListener('input', async () => {
  const q = address.value.trim();
  if (!q) { closeSuggest(); return; }
  const mine = ++asked;
  const past = await doska.suggest(q);
  if (mine !== asked) return;
  const words = q.toLowerCase().split(/\s+/);
  const saved = allMarks().filter((m) => words.every((w) => `${m.title} ${m.url}`.toLowerCase().includes(w))).slice(0, 4);
  const seen = new Set();
  const list = [...saved, ...past].filter((m) => !seen.has(m.url) && seen.add(m.url)).slice(0, 8);
  if (!list.length) { closeSuggest(); return; }
  suggest.replaceChildren(...list.map((m) => {
    const b = labelled('button', m);
    b.dataset.url = m.url;
    const where = document.createElement('small');
    where.textContent = m.url.replace(/^https?:\/\/(www\.)?/, '');
    b.append(where);
    b.onpointerdown = (e) => { if (e.button === 0) { e.preventDefault(); closeSuggest(); go(m.url); } };
    return b;
  }));
  const r = address.getBoundingClientRect();
  suggest.style.left = `${r.left}px`;
  suggest.style.top = `${r.bottom + 4}px`;
  suggest.style.width = `${r.width}px`;
  if (!suggest.matches(':popover-open')) suggest.showPopover();
});
address.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') { closeSuggest(); showAddress(true); address.select(); return; }
  if (e.code !== 'ArrowDown' && e.code !== 'ArrowUp') return;
  const list = [...suggest.children];
  if (!list.length) return;
  e.preventDefault();
  const i = list.findIndex((x) => x.classList.contains('on'));
  list[i]?.classList.remove('on');
  const next = i < 0 && e.code === 'ArrowUp' ? list.length - 1 : i + (e.code === 'ArrowDown' ? 1 : -1);
  list[next]?.classList.add('on');
});
// Рисование с клавиатуры, когда фокус на панели, а не на странице. Остальные клавиши ловит browser.js.
addEventListener('keydown', (e) => {
  if (!state.draw || e.target.closest?.('input')) return;
  const mod = e.ctrlKey || e.metaKey;
  let name;
  if (mod) name = { KeyZ: e.shiftKey ? 'redo' : 'undo', KeyY: 'redo', KeyV: 'paste' }[e.code];
  else if (e.code === 'Escape') name = 'work';
  else if (/^Digit\d$/.test(e.code)) name = e.code;
  else if (e.code === 'Delete') send(current, { type: 'delete' });
  if (name) { e.preventDefault(); command(name); }
});
addEventListener('mouseup', (e) => { if (e.button === 3 || e.button === 4) { e.preventDefault(); doska.mouseNav(e.button); } });
addEventListener('dragover', (e) => { e.preventDefault(); if (!dragged) $('#start').classList.add('drop'); });
addEventListener('dragleave', () => $('#start').classList.remove('drop'));
addEventListener('drop', async (e) => {
  e.preventDefault();
  $('#start').classList.remove('drop');
  if (dragged) return;
  openAll(await doska.openDropped([...e.dataTransfer.files]));
});
// ---------- закладки из Chrome ----------
const panel = $('#panel');
const bar = $('#marks');
let marks = null; // { bar, other, mobile }
let panelFor = null;
let own = []; // закладки, добавленные в самой Доске

function icon(node) {
  if (!node.children && node.icon) { const i = new Image(); i.src = node.icon; i.alt = ''; return i; }
  const box = document.createElement('i');
  box.innerHTML = `<svg><use href="#i-${node.children ? 'folder' : 'globe'}"/></svg>`;
  return box;
}
function labelled(tag, node) {
  const el = document.createElement(tag);
  const name = document.createElement('span');
  name.textContent = node.title;
  el.className = 'mark';
  el.title = node.url ? `${node.title}\n${node.url}` : node.title;
  el.append(icon(node), name);
  return el;
}
function openMark(node, e) {
  closePanel();
  if (e.ctrlKey || e.button === 1) addTab(node.url); else go(node.url);
}
function allMarks() { return [...own, ...(marks ? flat([...marks.bar, ...marks.other, ...marks.mobile]) : [])]; }
function showStar() {
  const on = own.some((m) => m.url === current?.url);
  $('#star').classList.toggle('on', on);
  $('#star').title = on ? 'Убрать из закладок Доски (Ctrl+D)' : 'Добавить в закладки Доски (Ctrl+D)';
}
async function star() {
  if (!/^https?:/.test(current.url)) return;
  own = await doska.ownToggle({ url: current.url, title: current.title, icon: current.icon });
  showStar();
  renderBar();
}
function link(node) {
  const b = labelled('button', node);
  b.onclick = (e) => openMark(node, e);
  b.onauxclick = (e) => { if (e.button === 1) openMark(node, e); };
  return b;
}
function tree(list) {
  return list.map((node) => {
    if (!node.children) return link(node);
    const d = document.createElement('details');
    d.append(labelled('summary', node));
    d.addEventListener('toggle', () => { if (d.open && d.children.length === 1) d.append(...tree(node.children)); });
    return d;
  });
}
function flat(list) { return list.flatMap((n) => (n.children ? flat(n.children) : [n])); }
function closePanel() { if (panel.matches(':popover-open')) panel.hidePopover(); panelFor = null; }
function showPanel(owner, x, ...content) {
  if (panelFor === owner) { closePanel(); return; }
  closePanel();
  panelFor = owner;
  panel.replaceChildren(...content);
  panel.style.top = `${$('header').getBoundingClientRect().bottom}px`;
  panel.showPopover();
  panel.style.left = `${Math.max(8, Math.min(x, innerWidth - panel.offsetWidth - 8))}px`;
}

// ---------- история ----------
async function showHistory() {
  if (panelFor === 'history') { closePanel(); return; }
  const box = document.createElement('input');
  box.placeholder = 'Найти в истории';
  box.setAttribute('aria-label', 'Найти в истории');
  const list = document.createElement('div');
  const show = async () => {
    const q = box.value;
    const found = await doska.history(q);
    if (q !== box.value) return;
    let day = '';
    const rows = [];
    for (const h of found) {
      const date = new Date(h.at).toLocaleDateString('ru', { weekday: 'long', day: 'numeric', month: 'long' });
      if (date !== day) { rows.push(text('h4', date)); day = date; }
      const row = document.createElement('div');
      row.className = 'row';
      const b = link(h);
      const at = text('small', new Date(h.at).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }));
      b.append(at);
      const x = text('button', '×');
      x.title = 'Удалить из истории';
      x.onclick = async () => { await doska.historyRemove({ url: h.url, at: h.at }); row.remove(); };
      row.append(b, x);
      rows.push(row);
    }
    list.replaceChildren(...(rows.length ? rows : [text('p', q ? 'Ничего не нашлось.' : 'История пока пустая.')]));
  };
  box.oninput = show;
  await show();
  const foot = document.createElement('footer');
  const wipe = action('Очистить историю', async () => {
    if (wipe.dataset.sure) { await doska.historyRemove(); closePanel(); return; }
    wipe.dataset.sure = '1';
    wipe.textContent = 'Точно очистить всю историю?';
  });
  foot.append(wipe);
  showPanel('history', $('[data-cmd=history]').getBoundingClientRect().right - 330, box, list, foot);
  box.focus();
}

// ---------- загрузки ----------
let loads = [];
const size = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} ГБ` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} МБ` : `${Math.ceil(n / 1e3)} КБ`);
function loadRows() {
  if (!loads.length) return [text('p', 'Загрузок пока нет.')];
  return loads.map((d) => {
    const row = document.createElement('div');
    row.className = 'load';
    const busy = d.state === 'progressing';
    row.append(text('b', d.name), text('small', busy ? `${size(d.received)}${d.total ? ` из ${size(d.total)}` : ''}` : d.state === 'completed' ? size(d.received) : 'Не скачалось'));
    if (busy) {
      const bar = document.createElement('progress');
      if (d.total) { bar.max = d.total; bar.value = d.received; }
      row.append(bar, action('Отменить', () => doska.downloadAction(d.id, 'cancel')));
    } else if (d.state === 'completed') {
      row.append(action('Открыть', () => doska.downloadAction(d.id, 'open')), action('Показать в папке', () => doska.downloadAction(d.id, 'folder')));
    }
    return row;
  });
}
function showDownloads() {
  showPanel('downloads', $('#dl').getBoundingClientRect().right - 330, text('h3', 'Загрузки'), ...loadRows());
}
doska.on('downloads', (list, fresh) => {
  loads = list;
  $('#dl').classList.toggle('busy', loads.some((d) => d.state === 'progressing'));
  if (panelFor === 'downloads') panel.replaceChildren(text('h3', 'Загрузки'), ...loadRows());
  else if (fresh) showDownloads();
});

// ---------- обновления ----------
let fresh = null; // { version, notes, size }
let installing = false;
function showUpdate() {
  if (!fresh) return;
  const line = text('p', `Скачается ${size(fresh.size)}, потом Доска закроется, обновится и откроется снова с теми же вкладками. Закладки и история останутся, а рисунки на открытых страницах исчезнут.`);
  line.id = 'update-line';
  const foot = document.createElement('footer');
  const now = action(installing ? 'Скачиваю…' : 'Обновить сейчас', async () => {
    if (installing) return;
    installing = true;
    now.textContent = 'Скачиваю…';
    const r = await doska.updateInstall();
    installing = false;
    now.textContent = 'Попробовать ещё раз';
    if (r?.error) line.textContent = `Не получилось обновить: ${r.error}. Доска работает как раньше.`;
    else if (r) line.textContent = 'Скачано. Доска сейчас перезапустится.';
  });
  foot.append(now, action('Позже', closePanel));
  const notes = text('p', fresh.notes);
  notes.className = 'notes';
  showPanel('update', $('#update').getBoundingClientRect().right - 330, text('h3', `Новая версия ${fresh.version}`), ...(fresh.notes ? [notes] : []), line, foot);
}
async function checkUpdate() {
  const label = $('#about span');
  const { version } = await doska.info();
  label.textContent = 'Проверяю…';
  const r = await doska.updateCheck();
  label.textContent = r?.error ? `Доска ${version}. Не удалось проверить: ${r.error}.` : r?.found ? `Доска ${version}. Есть новая версия.` : `Доска ${version}. Это последняя версия.`;
  if (r?.found) showUpdate();
}
doska.on('update', (u) => {
  fresh = u;
  $('#update').hidden = !fresh;
  if (fresh) $('#update').title = `Новая версия ${fresh.version}`;
});
doska.on('update-progress', (percent) => { const line = $('#update-line'); if (line) line.textContent = `Скачиваю обновление: ${percent}%`; });

// ---------- прошлые вкладки ----------
let past = [];
Promise.all([doska.previousSession(), doska.info()]).then(([list, info]) => {
  past = list;
  $('#about span').textContent = `Доска ${info.version}`;
  if (info.updated && past.length) { restore(); return; } // после обновления возвращаем всё как было
  $('#previous').hidden = !past.length;
  $('#previous span').textContent = `Вернуть прошлые вкладки: ${past.length}`;
});
function restore() {
  const list = past;
  if (!list.length) return;
  past = [];
  $('#previous').hidden = true;
  const empty = current.view ? null : current;
  const added = list.map((t) => { const tab = addTab(t.url, { background: true, index: tabs.length }); tab.title = t.title; return tab; });
  activate(added.at(-1));
  if (empty) closeTab(empty);
}
function text(tag, value) { const el = document.createElement(tag); el.textContent = value; return el; }
function action(name, fn) { const b = text('button', name); b.className = 'act'; b.onclick = fn; return b; }

function roots() {
  return [['Закладки Доски', own], ['Панель закладок Chrome', marks?.bar || []], ['Другие закладки Chrome', marks?.other || []], ['Закладки с телефона', marks?.mobile || []]]
    .filter(([, list]) => list.length).map(([title, children]) => ({ title, children }));
}
function toggleAll() {
  if (panelFor === 'all') { closePanel(); return; }
  if (!marks && !own.length) { chooseProfile(); return; }
  const search = document.createElement('input');
  search.placeholder = 'Найти закладку';
  search.setAttribute('aria-label', 'Найти закладку');
  const list = document.createElement('div');
  const all = allMarks();
  const show = () => {
    const q = search.value.trim().toLowerCase();
    if (!q) { list.replaceChildren(...tree(roots())); list.querySelectorAll('details').forEach((d, i) => { if (i < 2) d.open = true; }); return; }
    const found = all.filter((n) => `${n.title} ${n.url}`.toLowerCase().includes(q)).slice(0, 100);
    list.replaceChildren(...(found.length ? found.map(link) : [text('p', 'Ничего не нашлось.')]));
  };
  search.oninput = show;
  show();
  const foot = document.createElement('footer');
  foot.append(action('Обновить', async () => { await loadMarks(); closePanel(); toggleAll(); }), action(marks ? 'Другой профиль' : 'Подключить Chrome', () => chooseProfile()));
  showPanel('all', address.getBoundingClientRect().right - 300, search, list, foot);
  search.focus();
}
async function chooseProfile(note = '') {
  const found = await doska.chromeProfiles();
  closePanel();
  const items = found.map((p) => action(`${p.name}: закладок ${p.count}`, async () => {
    await doska.chromeUse(p.id);
    closePanel();
    await loadMarks();
  }));
  const hint = note || (found.length
    ? 'Выберите свой профиль. Доска только читает закладки и ничего не меняет в Chrome.'
    : 'Закладки Google Chrome на этом компьютере не нашлись.');
  showPanel('all', address.getBoundingClientRect().right - 300, text('h3', 'Закладки из Google Chrome'), text('p', hint), ...items);
}
async function loadMarks() {
  const r = await doska.chromeBookmarks();
  marks = r?.trees || null;
  own = await doska.ownBookmarks();
  if (r?.connected && !marks) chooseProfile('Не удалось прочитать закладки этого профиля. Выберите профиль ещё раз.');
  renderBar();
  showStar();
}
function renderBar() {
  const shown = [...own, ...(marks?.bar || [])];
  bar.hidden = !shown.length;
  $('#connect').hidden = Boolean(marks);
  if (bar.hidden) { keepInside(); return; }
  const chip = (node) => {
    if (!node.children) return link(node);
    const b = labelled('button', node);
    b.onclick = () => showPanel(node, b.getBoundingClientRect().left, ...(node.children.length ? tree(node.children) : [text('p', 'Папка пустая.')]));
    return b;
  };
  bar.replaceChildren(...shown.map(chip));
  // Что не поместилось, уходит в папку «Ещё».
  const hidden = [];
  const more = chip({ title: 'Ещё', children: hidden });
  if (bar.scrollWidth > bar.clientWidth) {
    bar.append(more);
    while (bar.scrollWidth > bar.clientWidth && bar.children.length > 1) {
      hidden.unshift(shown[bar.children.length - 2]);
      more.previousElementSibling.remove();
    }
  }
  keepInside();
}
addEventListener('resize', () => { closePanel(); renderBar(); });
addEventListener('blur', closePanel); // щелчок по странице
addEventListener('pointerdown', (e) => { if (panelFor && !e.target.closest('#panel, #marks, [data-cmd=bookmarks]')) closePanel(); });
addEventListener('keydown', (e) => { if (e.code === 'Escape' && panelFor) { e.stopImmediatePropagation(); closePanel(); } }, true);
loadMarks();

doska.on('new-tab', (url, background) => addTab(url, { background }));
doska.on('command', command);
doska.on('audible', (id, audible) => {
  const tab = tabs.find((t) => t.view && t.ready && t.view.getWebContentsId() === id);
  if (tab) { tab.audible = audible; renderTabs(); }
});
doska.on('tab-command', (name, id) => {
  const tab = tabs.find((t) => t.id === id);
  if (!tab) return;
  const i = tabs.indexOf(tab);
  if (name === 'reload') tab.view.reload();
  if (name === 'duplicate') addTab(tab.url, { index: i + 1 });
  if (name === 'mute') mute(tab);
  if (name === 'close') closeTab(tab);
  if (name === 'close-others') { activate(tab); tabs.filter((t) => t !== tab).forEach(closeTab); }
  if (name === 'close-right') { const right = tabs.slice(i + 1); if (right.includes(current)) activate(tab); right.forEach(closeTab); }
});

tools.showPopover();
addTab();
update({});
