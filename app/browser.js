// Привычные функции браузера: горячие клавиши, меню правой кнопки, загрузки, история, прошлые вкладки, разрешения.
const { app, clipboard, dialog, ipcMain, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const isWeb = (url) => /^https?:/i.test(url || '');
const short = (s, n = 40) => (s.length > n ? `${s.slice(0, n)}…` : s).replace(/&/g, '&&');
const searchUrl = (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;

// ---------- файлы с данными программы ----------
function store(name, fallback) {
  const file = path.join(app.getPath('userData'), name);
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { data = fallback; }
  let timer = null;
  const flush = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    try { // сначала рядом, потом замена: при сбое старый файл останется целым
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
      fs.renameSync(`${file}.tmp`, file);
    } catch (e) { console.error(`Не удалось сохранить ${name}: ${e.message}`); }
  };
  app.on('will-quit', flush);
  return {
    get: () => data,
    set: (next) => { data = next; if (!timer) timer = setTimeout(flush, 1000); },
  };
}

// ---------- горячие клавиши, общие для страниц и панели ----------
function shortcut(i) {
  const ctrl = i.control || i.meta;
  if (!ctrl && !i.alt) {
    if (i.code === 'F3') return i.shift ? 'find-prev' : 'find-next';
    return { F2: 'toggle', F5: 'reload', F11: 'fullscreen', BrowserBack: 'back', BrowserForward: 'forward', BrowserRefresh: 'reload' }[i.code];
  }
  if (i.alt && !ctrl) return { ArrowLeft: 'back', ArrowRight: 'forward', KeyD: 'address' }[i.code];
  if (i.alt) return undefined; // Ctrl+Alt — это AltGr: им набирают символы
  if (i.code === 'Tab') return i.shift ? 'prev-tab' : 'next-tab';
  if (i.shift) return { KeyT: 'reopen-tab', KeyR: 'hard-reload', KeyG: 'find-prev', Equal: 'zoom-in' }[i.code];
  if (/^Digit[1-9]$/.test(i.code)) return `tab-${i.code[5]}`;
  return {
    KeyT: 'new-tab', KeyW: 'close-tab', F4: 'close-tab', KeyL: 'address', KeyO: 'open', KeyB: 'bookmarks', KeyR: 'reload', KeyF: 'find',
    KeyG: 'find-next', KeyH: 'history', KeyJ: 'downloads', KeyD: 'star', KeyP: 'print', KeyS: 'save', F5: 'hard-reload',
    PageDown: 'next-tab', PageUp: 'prev-tab', Equal: 'zoom-in', NumpadAdd: 'zoom-in', Minus: 'zoom-out',
    NumpadSubtract: 'zoom-out', Digit0: 'zoom-reset', Numpad0: 'zoom-reset',
  }[i.code];
}

module.exports = function browser({ getWindow, fromShell, files, register }) {
  const tell = (channel, ...args) => { const w = getWindow(); if (w && !w.isDestroyed()) w.webContents.send(channel, ...args); };
  const command = (name) => tell('command', name);
  const newTab = (url, background = false) => tell('new-tab', url, background);

  function keys(contents) {
    contents.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown') return;
      const name = shortcut(input);
      if (!name) return;
      e.preventDefault();
      if (!input.isAutoRepeat || /^(zoom|find|next|prev)/.test(name)) command(name);
    });
  }

  // ---------- кнопки «назад» и «вперёд» на мышке ----------
  // Нажатие может прийти и от страницы, и от Windows; второе такое же подряд пропускаем.
  let lastMouse = { name: '', at: 0 };
  function mouseNav(name) {
    if (lastMouse.name === name && Date.now() - lastMouse.at < 250) return;
    lastMouse = { name, at: Date.now() };
    command(name);
  }
  ipcMain.on('mouse-nav', (_e, button) => { if (button === 3) mouseNav('back'); if (button === 4) mouseNav('forward'); });

  // ---------- меню правой кнопки ----------
  const explicit = new Set(); // что пользователь сам попросил сохранить
  function saveAs(contents, url) { explicit.add(url); contents.downloadURL(url); }

  function editItems(contents, p) {
    const f = p.editFlags;
    return [
      { label: 'Отменить', enabled: f.canUndo, click: () => contents.undo() },
      { label: 'Повторить', enabled: f.canRedo, click: () => contents.redo() },
      { type: 'separator' },
      { label: 'Вырезать', enabled: f.canCut, click: () => contents.cut() },
      { label: 'Копировать', enabled: f.canCopy, click: () => contents.copy() },
      { label: 'Вставить', enabled: f.canPaste, click: () => contents.paste() },
      { label: 'Вставить без оформления', enabled: f.canPaste, click: () => contents.pasteAndMatchStyle() },
      { label: 'Выделить всё', enabled: f.canSelectAll, click: () => contents.selectAll() },
    ];
  }
  function pageMenu(contents, p) {
    const groups = [];
    const text = p.selectionText.trim();
    if (isWeb(p.linkURL)) {
      groups.push([
        { label: 'Открыть ссылку в новой вкладке', click: () => newTab(p.linkURL, true) },
        { label: 'Открыть ссылку и перейти к ней', click: () => newTab(p.linkURL) },
        { label: 'Сохранить ссылку как…', click: () => saveAs(contents, p.linkURL) },
        { label: 'Копировать адрес ссылки', click: () => clipboard.writeText(p.linkURL) },
      ]);
    }
    if (p.mediaType === 'image' && p.hasImageContents) {
      const own = p.srcURL.startsWith('doska:');
      groups.push([
        ...(isWeb(p.srcURL) ? [{ label: 'Открыть картинку в новой вкладке', click: () => newTab(p.srcURL, true) }] : []),
        ...(own ? [] : [{ label: 'Сохранить картинку как…', click: () => saveAs(contents, p.srcURL) }]),
        { label: 'Копировать картинку', click: () => contents.copyImageAt(p.x, p.y) },
        ...(isWeb(p.srcURL) ? [{ label: 'Копировать адрес картинки', click: () => clipboard.writeText(p.srcURL) }] : []),
      ]);
    }
    if (p.isEditable) groups.push(editItems(contents, p));
    else if (text) groups.push([{ label: 'Копировать', click: () => contents.copy() }]);
    if (text) groups.push([{ label: `Найти в Google «${short(text)}»`, click: () => newTab(searchUrl(text)) }]);
    if (!groups.length) {
      const id = contents.getURL().startsWith('doska:') && new URL(contents.getURL()).searchParams.get('id');
      const remote = id && files.get(id)?.url;
      const nav = contents.navigationHistory;
      groups.push(
        [
          { label: 'Назад', accelerator: 'Alt+Left', enabled: nav.canGoBack(), click: () => command('back') },
          { label: 'Вперёд', accelerator: 'Alt+Right', enabled: nav.canGoForward(), click: () => command('forward') },
          { label: 'Обновить', accelerator: 'Ctrl+R', click: () => command('reload') },
        ],
        [
          ...(remote ? [{ label: 'Сохранить PDF как…', click: () => saveAs(contents, remote) }] : []),
          ...(isWeb(contents.getURL()) ? [{ label: 'Сохранить страницу как…', accelerator: 'Ctrl+S', click: () => command('save') }] : []),
          { label: 'Печать…', accelerator: 'Ctrl+P', click: () => command('print') },
          { label: 'Найти на странице…', accelerator: 'Ctrl+F', click: () => command('find') },
          { label: 'Выделить всё', accelerator: 'Ctrl+A', click: () => contents.selectAll() },
        ],
      );
    }
    return groups.flatMap((g, i) => (i ? [{ type: 'separator' }, ...g] : g));
  }
  function popup(template) { Menu.buildFromTemplate(template).popup({ window: getWindow() }); }

  ipcMain.on('tab-menu', (e, tab) => {
    if (!fromShell(e)) return;
    const run = (name) => () => tell('tab-command', name, tab.id);
    popup([
      { label: 'Новая вкладка', click: () => command('new-tab') },
      { type: 'separator' },
      { label: 'Обновить', enabled: tab.loaded, click: run('reload') },
      { label: 'Дублировать', enabled: tab.loaded, click: run('duplicate') },
      { label: tab.muted ? 'Включить звук' : 'Выключить звук', enabled: tab.loaded, click: run('mute') },
      { type: 'separator' },
      { label: 'Закрыть', click: run('close') },
      { label: 'Закрыть остальные', enabled: tab.count > 1, click: run('close-others') },
      { label: 'Закрыть вкладки справа', enabled: !tab.last, click: run('close-right') },
      { label: 'Открыть закрытую вкладку', enabled: tab.closed, click: () => command('reopen-tab') },
    ]);
  });

  // ---------- загрузки ----------
  const downloads = []; // { id, name, path, state, received, total, item }
  const publicList = () => downloads.map(({ item, ...d }) => d);
  let nextId = 1;
  function freePath(name) {
    const dir = app.getPath('downloads');
    const { name: base, ext } = path.parse(name);
    const busy = (p) => fs.existsSync(p) || downloads.some((d) => d.state === 'progressing' && d.path === p);
    let p = path.join(dir, name);
    for (let n = 1; busy(p); n++) p = path.join(dir, `${base} (${n})${ext}`);
    return p;
  }
  function onDownload(event, item, contents) {
    const url = item.getURL();
    const asked = explicit.delete(url) || item.getURLChain().some((u) => explicit.delete(u));
    if (!asked && isWeb(url) && (item.getMimeType() === 'application/pdf' || /\.pdf$/i.test(item.getFilename()))) {
      event.preventDefault();
      contents.loadURL(register.remotePdf(url)).catch(() => {});
      return;
    }
    if (asked) item.setSaveDialogOptions({ defaultPath: path.join(app.getPath('downloads'), item.getFilename()) });
    else item.setSavePath(freePath(item.getFilename()));
    const d = { id: nextId++, name: item.getFilename(), path: item.getSavePath(), state: 'progressing', received: 0, total: item.getTotalBytes(), item };
    downloads.unshift(d);
    const refresh = () => {
      d.path = item.getSavePath() || d.path;
      if (d.path) d.name = path.basename(d.path);
      d.received = item.getReceivedBytes();
      d.total = item.getTotalBytes();
      tell('downloads', publicList());
    };
    item.on('updated', refresh);
    item.once('done', (_e, state) => {
      refresh();
      d.state = state; // completed | cancelled | interrupted
      d.item = null;
      if (state === 'cancelled') downloads.splice(downloads.indexOf(d), 1);
      tell('downloads', publicList());
    });
    if (!asked) tell('downloads', publicList(), true);
  }
  const RISKY = /\.(exe|msi|bat|cmd|com|scr|ps1|vbs|js|jse|wsf|hta|lnk|reg|jar)$/i;
  ipcMain.handle('download-action', async (e, id, what) => {
    const d = fromShell(e) && downloads.find((x) => x.id === id);
    if (!d) return;
    if (what === 'cancel') d.item?.cancel();
    if (what === 'folder') shell.showItemInFolder(d.path);
    if (what === 'open' && d.state === 'completed') {
      if (RISKY.test(d.path)) {
        const r = await dialog.showMessageBox(getWindow(), {
          type: 'warning', buttons: ['Не открывать', 'Открыть'], defaultId: 0, cancelId: 0, title: 'Доска',
          message: `Запустить «${d.name}»?`, detail: 'Это программа. Открывайте её, только если доверяете сайту, с которого она скачана.',
        });
        if (r.response !== 1) return;
      }
      const error = await shell.openPath(d.path);
      if (error) dialog.showMessageBox(getWindow(), { type: 'error', title: 'Доска', message: 'Файл не открылся', detail: error });
    }
  });
  ipcMain.handle('downloads', (e) => (fromShell(e) ? publicList() : []));

  // ---------- история ----------
  const history = store('history.json', []); // { url, title, at }, новые в конце
  function visit(contents, url) {
    if (!isWeb(url)) return;
    const list = history.get();
    const last = list[list.length - 1];
    if (last?.url === url) { last.at = Date.now(); history.set(list); return; }
    list.push({ url, title: contents.getTitle() || url, at: Date.now() });
    history.set(list.slice(-10000));
  }
  function retitle(url, title) {
    const list = history.get();
    for (let i = list.length - 1; i >= Math.max(0, list.length - 50); i--) {
      if (list[i].url === url) { list[i].title = title; history.set(list); return; }
    }
  }
  ipcMain.handle('history', (e, q = '') => {
    if (!fromShell(e)) return [];
    const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
    const found = [];
    const list = history.get();
    for (let i = list.length - 1; i >= 0 && found.length < 300; i--) {
      const s = `${list[i].title} ${list[i].url}`.toLowerCase();
      if (words.every((w) => s.includes(w))) found.push(list[i]);
    }
    return found;
  });
  ipcMain.handle('history-remove', (e, entry) => {
    if (fromShell(e)) history.set(entry ? history.get().filter((h) => !(h.url === entry.url && h.at === entry.at)) : []);
  });
  ipcMain.handle('suggest', (e, q) => {
    if (!fromShell(e)) return [];
    const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
    const best = new Map();
    for (const h of history.get()) {
      const s = `${h.title} ${h.url}`.toLowerCase();
      if (!words.every((w) => s.includes(w))) continue;
      const b = best.get(h.url) || { url: h.url, score: 0 };
      b.title = h.title;
      b.at = h.at;
      b.score += 1;
      best.set(h.url, b);
    }
    const start = (u) => (u.replace(/^https?:\/\/(www\.)?/, '').startsWith(words[0]) ? 20 : 0);
    return [...best.values()].sort((a, b) => b.score + start(b.url) - a.score - start(a.url) || b.at - a.at).slice(0, 8);
  });

  // ---------- свои закладки ----------
  const own = store('bookmarks.json', []);
  ipcMain.handle('own-bookmarks', (e) => (fromShell(e) ? own.get() : []));
  ipcMain.handle('own-toggle', (e, mark) => {
    if (!fromShell(e) || !isWeb(mark?.url)) return own.get();
    const list = own.get();
    const next = list.some((m) => m.url === mark.url)
      ? list.filter((m) => m.url !== mark.url)
      : [...list, { title: String(mark.title || mark.url), url: mark.url, icon: isWeb(mark.icon) ? mark.icon : undefined }];
    own.set(next);
    return next;
  });

  // ---------- прошлые вкладки ----------
  const session = store('session.json', []);
  const previous = session.get();
  const fileId = (url) => (url.startsWith('doska:') ? new URL(url).searchParams.get('id') : null);
  ipcMain.on('session', (e, tabs) => {
    if (!fromShell(e) || !tabs.length) return;
    session.set(tabs.map((t) => ({ url: t.url, title: t.title, source: files.get(fileId(t.url)) })));
  });
  ipcMain.handle('previous-session', (e) => {
    if (!fromShell(e)) return [];
    for (const t of previous) { const id = fileId(t.url); if (id && t.source) files.set(id, t.source); }
    return previous.map(({ url, title }) => ({ url, title }));
  });

  // ---------- разрешения сайтов ----------
  const ALWAYS = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock']);
  const ASK = { media: 'использовать камеру или микрофон', geolocation: 'узнать, где вы находитесь', notifications: 'показывать уведомления', 'clipboard-read': 'читать буфер обмена' };
  const answers = new Map(); // решения помним до закрытия программы
  const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };
  function permissions(ses) {
    ses.setPermissionRequestHandler(async (_contents, permission, done, details) => {
      if (ALWAYS.has(permission)) { done(true); return; }
      const origin = originOf(details.securityOrigin || details.requestingUrl);
      if (!ASK[permission] || !origin || !getWindow()) { done(false); return; }
      const key = `${permission} ${origin}`;
      if (!answers.has(key)) {
        answers.set(key, dialog.showMessageBox(getWindow(), {
          type: 'question', buttons: ['Запретить', 'Разрешить'], defaultId: 0, cancelId: 0, title: 'Доска', message: `Сайт ${origin} хочет ${ASK[permission]}.`,
        }).then((r) => r.response === 1));
      }
      const allowed = await answers.get(key);
      answers.set(key, allowed);
      done(allowed);
    });
    ses.setPermissionCheckHandler((_contents, permission, origin) => ALWAYS.has(permission) || answers.get(`${permission} ${originOf(origin)}`) === true);
  }

  // ---------- подключение ----------
  function attachWindow(win) {
    keys(win.webContents);
    win.on('app-command', (e, name) => {
      if (name === 'browser-backward') { e.preventDefault(); mouseNav('back'); }
      if (name === 'browser-forward') { e.preventDefault(); mouseNav('forward'); }
    });
    win.webContents.on('context-menu', (_e, p) => { if (p.isEditable) popup(editItems(win.webContents, p)); });
  }
  function attachGuest(contents) {
    keys(contents);
    contents.on('context-menu', (_e, p) => popup(pageMenu(contents, p)));
    contents.on('did-navigate', (_e, url, code) => { if (code < 400) visit(contents, url); });
    contents.on('did-navigate-in-page', (_e, url, main) => { if (main) visit(contents, url); });
    contents.on('page-title-updated', (_e, title) => retitle(contents.getURL(), title));
    contents.on('audio-state-changed', (e) => tell('audible', contents.id, e.audible));
    contents.on('will-prevent-unload', (e) => {
      const leave = dialog.showMessageBoxSync(getWindow(), {
        type: 'question', buttons: ['Остаться', 'Уйти'], defaultId: 0, cancelId: 0, title: 'Доска',
        message: 'Уйти со страницы?', detail: 'Изменения на ней могут не сохраниться.',
      });
      if (leave === 1) e.preventDefault();
    });
  }
  ipcMain.on('fullscreen', (e) => { const w = getWindow(); if (fromShell(e)) w.setFullScreen(!w.isFullScreen()); });
  ipcMain.handle('save-page', async (e, id) => {
    const contents = fromShell(e) && require('electron').webContents.fromId(id);
    if (!contents || !isWeb(contents.getURL())) return;
    const name = (contents.getTitle() || 'Страница').replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 100);
    const r = await dialog.showSaveDialog(getWindow(), {
      title: 'Сохранить страницу', defaultPath: path.join(app.getPath('downloads'), `${name}.html`), filters: [{ name: 'Веб-страница', extensions: ['html'] }],
    });
    if (!r.canceled) {
      await contents.savePage(r.filePath, 'HTMLComplete').catch((err) => dialog.showMessageBox(getWindow(), { type: 'error', title: 'Доска', message: 'Страница не сохранилась', detail: err.message }));
    }
  });

  return { attachWindow, attachGuest, permissions, onDownload, newTab };
};
