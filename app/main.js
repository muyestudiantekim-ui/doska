const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, protocol, session, shell } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const chrome = require('./chrome');
const setupBrowser = require('./browser');
const setupUpdates = require('./update');

const PARTITION = 'persist:web';
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif'];
const PAGES = path.join(__dirname, 'pages');
const PDFJS = path.join(__dirname, 'pdfjs');
const MIME = {
  html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript',
  wasm: 'application/wasm', pdf: 'application/pdf', svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif',
};

protocol.registerSchemesAsPrivileged([
  { scheme: 'doska', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let win = null;
let browser = null; // привычные функции браузера, см. browser.js
const files = new Map(); // id -> { path } | { url }, открытые пользователем материалы
const drawings = new Map(); // id вкладки -> { pages: Map(адрес -> рисунки), images: Map }

const extOf = (name) => path.extname(name).slice(1).toLowerCase();
const mimeOf = (name) => MIME[extOf(name)] || 'application/octet-stream';

function register(source, name) {
  const id = crypto.createHash('sha1').update(source.path || source.url).digest('hex').slice(0, 20);
  files.set(id, source);
  const page = extOf(name) === 'pdf' ? 'viewer' : 'image';
  return `doska://app/${page}.html?id=${id}&name=${encodeURIComponent(name)}`;
}

function openPath(file) {
  const ext = extOf(file);
  if (ext !== 'pdf' && !IMAGE_EXT.includes(ext)) return null;
  return register({ path: file }, path.basename(file));
}

function openRemotePdf(url) {
  let name = 'document.pdf';
  try { name = decodeURIComponent(path.basename(new URL(url).pathname)) || name; } catch { /* имя не обязательно */ }
  if (extOf(name) !== 'pdf') name += '.pdf';
  return register({ url }, name);
}

async function serveFile(file) {
  try {
    return new Response(await fs.readFile(file), { headers: { 'content-type': mimeOf(file) } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

function setupSession() {
  const ses = session.fromPartition(PARTITION);

  ses.protocol.handle('doska', async (req) => {
    const parts = decodeURIComponent(new URL(req.url).pathname).split('/').filter(Boolean);
    if (parts[0] === 'file') {
      const source = files.get(parts[1]);
      if (!source) return new Response('Not found', { status: 404 });
      return source.path ? serveFile(source.path) : ses.fetch(source.url);
    }
    const root = parts[0] === 'pdfjs' ? PDFJS : PAGES;
    const file = path.join(root, ...(parts[0] === 'pdfjs' ? parts.slice(1) : parts));
    if (!file.startsWith(root + path.sep)) return new Response('Forbidden', { status: 403 });
    return serveFile(file);
  });

  // PDF на сайтах открываем в своём просмотрщике: к встроенному рисунок не привязать.
  ses.webRequest.onHeadersReceived((details, callback) => {
    const key = Object.keys(details.responseHeaders || {}).find((h) => h.toLowerCase() === 'content-type');
    const type = key ? String(details.responseHeaders[key][0]) : '';
    if (details.resourceType === 'mainFrame' && details.webContents && details.statusCode === 200
        && /^application\/(x-)?pdf/i.test(type)) {
      callback({ cancel: true });
      const url = openRemotePdf(details.url);
      const guest = details.webContents;
      setImmediate(() => { if (!guest.isDestroyed()) guest.loadURL(url).catch(() => {}); });
      return;
    }
    callback({});
  });

  ses.on('will-download', browser.onDownload);
  browser.permissions(ses);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400, height: 880, minWidth: 720, minHeight: 520,
    title: 'Доска', icon: path.join(__dirname, 'icon.png'), backgroundColor: '#1f2430', show: false,
    webPreferences: { preload: path.join(__dirname, 'shell-preload.js'), webviewTag: true, sandbox: true },
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (_e, prefs) => {
    prefs.preload = path.join(__dirname, 'ink.js');
    prefs.nodeIntegration = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
    prefs.spellcheck = false;
  });
  win.webContents.on('did-attach-webview', (_e, guest) => {
    const id = guest.id;
    drawings.set(id, { pages: new Map(), images: new Map() });
    guest.once('destroyed', () => drawings.delete(id));
    browser.attachGuest(guest);
    guest.setWindowOpenHandler(({ url, disposition }) => {
      if (/^https?:/.test(url)) browser.newTab(url, disposition === 'background-tab');
      return { action: 'deny' };
    });
    guest.on('will-navigate', (e) => {
      if (/^(https?|doska|about|blob):/.test(e.url)) return;
      e.preventDefault();
      if (/^(mailto|tel):/.test(e.url)) shell.openExternal(e.url);
      if (e.url.startsWith('file:')) { // файл перетащили прямо на страницу
        const url = openPath(require('url').fileURLToPath(e.url));
        if (url) browser.newTab(url);
      }
    });
  });
  browser.attachWindow(win);
  win.loadURL(pathToFileURL(path.join(__dirname, 'shell.html')).href);
  win.on('closed', () => { win = null; });
}

const fromShell = (e) => win && e.sender === win.webContents;

ipcMain.handle('open-files', async (e) => {
  if (!fromShell(e)) return [];
  const r = await dialog.showOpenDialog(win, {
    title: 'Открыть PDF или картинку', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PDF и картинки', extensions: ['pdf', ...IMAGE_EXT] }],
  });
  return r.filePaths.map(openPath).filter(Boolean);
});
ipcMain.handle('open-paths', (e, paths) => (fromShell(e) ? paths.map(openPath).filter(Boolean) : []));
ipcMain.handle('pick-image', async (e) => {
  if (!fromShell(e)) return null;
  const r = await dialog.showOpenDialog(win, {
    title: 'Вставить картинку', properties: ['openFile'],
    filters: [{ name: 'Картинки', extensions: IMAGE_EXT.filter((x) => x !== 'svg') }],
  });
  if (!r.filePaths[0]) return null;
  return { mime: mimeOf(r.filePaths[0]), bytes: new Uint8Array(await fs.readFile(r.filePaths[0])) };
});
ipcMain.handle('paste-image', async (e) => {
  if (!fromShell(e)) return null;
  for (const item of await clipboard.read()) {
    const mime = item.types.find((t) => t.startsWith('image/'));
    if (mime) return { mime, bytes: new Uint8Array(await (await item.getType(mime)).arrayBuffer()) };
  }
  return null;
});

ipcMain.on('lift-fullscreen', (e) => {
  if (fromShell(e)) win.webContents.executeJavaScript('document.documentElement.requestFullscreen().catch(() => {})', true);
});

// Закладки Chrome читаем только после того, как пользователь сам их подключил и выбрал профиль.
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
async function readSettings() { try { return JSON.parse(await fs.readFile(settingsFile(), 'utf8')); } catch { return {}; } }
ipcMain.handle('chrome-profiles', (e) => (fromShell(e) ? chrome.profiles() : []));
ipcMain.handle('chrome-use', async (e, profile) => {
  if (fromShell(e)) await fs.writeFile(settingsFile(), JSON.stringify({ ...(await readSettings()), chromeProfile: profile }));
});
ipcMain.handle('chrome-bookmarks', async (e) => {
  if (!fromShell(e)) return null;
  const { chromeProfile } = await readSettings();
  return chromeProfile ? { connected: true, trees: await chrome.bookmarks(chromeProfile) } : { connected: false };
});

// Рисунки живут, пока открыта вкладка: можно уйти со страницы и вернуться.
ipcMain.on('ink-save', (e, key, items) => { drawings.get(e.sender.id)?.pages.set(String(key), items); });
ipcMain.on('ink-image', (e, id, image) => { drawings.get(e.sender.id)?.images.set(String(id), image); });
ipcMain.handle('ink-load', (e, key) => {
  const store = drawings.get(e.sender.id);
  const items = store?.pages.get(String(key)) || [];
  const images = {};
  for (const it of items) if (it.imageId) images[it.imageId] = store.images.get(it.imageId);
  return { items, images };
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    browser = setupBrowser({ getWindow: () => win, fromShell, files, register: { remotePdf: openRemotePdf } });
    setupSession();
    setupUpdates({ fromShell, tell: (...args) => { if (win) win.webContents.send(...args); } });
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
