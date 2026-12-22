// Обновления: раз в несколько часов смотрим последний выпуск на GitHub. Ставим только по нажатию кнопки.
const { app, ipcMain, net } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

const REPO = 'muyestudiantekim-ui/doska';
// Подменить адрес можно только при запуске из исходников, для проверок.
const FEED = (!app.isPackaged && process.env.DOSKA_FEED) || `https://api.github.com/repos/${REPO}/releases/latest`;
const EVERY = 4 * 60 * 60 * 1000;

function newer(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

module.exports = function updates({ fromShell, tell }) {
  let found = null; // { version, notes, url, size, sha256 }
  let busy = false;

  async function check() {
    const res = await net.fetch(FEED, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) });
    if (res.status === 404) return null; // выпусков ещё нет
    if (!res.ok) throw new Error(`GitHub ответил ${res.status}`);
    const r = await res.json();
    const version = String(r.tag_name || '').replace(/^v/, '');
    const asset = (r.assets || []).find((a) => /^Doska-Setup-[\d.]+\.exe$/.test(a.name));
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest || '')?.[1];
    if (!/^\d+\.\d+\.\d+$/.test(version) || !sha256 || !newer(version, app.getVersion())) return null;
    return { version, notes: String(r.body || ''), url: asset.browser_download_url, size: asset.size, sha256 };
  }
  async function look() {
    if (busy) return found;
    found = await check();
    tell('update', found && { version: found.version, notes: found.notes, size: found.size });
    return found;
  }

  async function install() {
    const u = found;
    const dir = await fsp.mkdtemp(path.join(app.getPath('temp'), 'doska-update-'));
    const file = path.join(dir, `Doska-Setup-${u.version}.exe`);
    try {
      const res = await net.fetch(u.url);
      if (!res.ok) throw new Error(`GitHub ответил ${res.status}`);
      const hash = crypto.createHash('sha256');
      let got = 0;
      let shown = -1;
      const meter = new Transform({
        transform(chunk, _enc, done) {
          hash.update(chunk);
          got += chunk.length;
          const percent = Math.min(100, Math.floor((got / u.size) * 100));
          if (percent !== shown) { shown = percent; tell('update-progress', percent); }
          done(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(file, { mode: 0o755 }));
      if (hash.digest('hex') !== u.sha256) throw new Error('файл скачался с ошибкой');
      const child = spawn(file, ['/UPDATE'], { detached: true, stdio: 'ignore' });
      await new Promise((ok, fail) => { child.once('spawn', ok); child.once('error', fail); });
      child.unref();
    } catch (e) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      throw e;
    }
    app.quit(); // установщик дождётся закрытия, заменит файлы и откроет Доску снова
  }

  // Скачанные установщики прошлых обновлений больше не нужны.
  async function sweep() {
    const temp = app.getPath('temp');
    for (const name of await fsp.readdir(temp)) {
      if (name.startsWith('doska-update-')) await fsp.rm(path.join(temp, name), { recursive: true, force: true }).catch(() => {});
    }
  }

  ipcMain.handle('app-info', (e) => (fromShell(e) ? { version: app.getVersion(), updated: process.argv.includes('--after-update') } : null));
  ipcMain.handle('update-check', async (e) => {
    if (!fromShell(e)) return null;
    try { return { found: Boolean(await look()) }; } catch (err) { return { error: err.message }; }
  });
  ipcMain.handle('update-install', async (e) => {
    if (!fromShell(e) || !found || busy) return null;
    busy = true;
    try { await install(); return {}; } catch (err) { return { error: err.message }; } finally { busy = false; }
  });

  setTimeout(() => sweep().catch(() => {}), 60000); // установщик, который нас запустил, успеет закрыться
  setTimeout(() => look().catch(() => {}), 4000);
  setInterval(() => look().catch(() => {}), EVERY);
};
