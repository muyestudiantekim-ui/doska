// Обновление от начала до конца, вместо установщика — скрипт, который записывает, с чем его запустили.
const { _electron } = require('playwright-core');
const path = require('path'), fs = require('fs'), crypto = require('crypto'), http = require('http');
const D = fs.mkdtempSync('/tmp/upd'), mark = D + '/ran';
const exe = Buffer.from(`#!/bin/sh\necho "$@" > ${mark}\n#${'x'.repeat(3e6)}`);
let version = '9.9.9', digest = 'sha256:' + '0'.repeat(64);
http.createServer((q, r) => {
  if (q.url === '/s.exe') return r.end(exe);
  if (q.url !== '/latest') { r.setHeader('content-type', 'text/html'); return r.end('<title>pag</title>hola'); }
  r.end(JSON.stringify({ tag_name: 'v' + version, body: 'Новое: <b>кнопка</b>', assets: [{ name: `Doska-Setup-${version}.exe`, digest, size: exe.length, browser_download_url: 'http://localhost:8126/s.exe' }] }));
}).listen(8126);
let bad = 0; const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, x); }; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (...a) => _electron.launch({ env: { ...process.env, DOSKA_FEED: 'http://localhost:8126/latest' }, executablePath: require('electron'), args: ['--no-sandbox', '--user-data-dir=' + D + '/ud', path.join(__dirname, '../app'), ...a] });
(async () => {
  let app = await run(), s = await app.firstWindow(); s.setDefaultTimeout(4000); s.on('pageerror', (e) => { bad++; console.log('ERR', e.message); });
  await wait(1000); ok('сначала кнопки нет', await s.isHidden('#update'));
  await s.fill('#address', 'http://localhost:8126/p'); await s.press('#address', 'Enter');
  await s.waitForSelector('#update', { state: 'visible', timeout: 8000 }); ok('кнопка появилась сама', true);
  await s.click('#update'); await wait(200); ok('заметки показаны текстом', (await s.innerText('#panel')).includes('<b>кнопка</b>'));
  fs.mkdirSync(__dirname + '/out', { recursive: true }); await s.screenshot({ path: __dirname + '/out/u.png' });
  await s.click('#panel .act >> nth=0'); await wait(1500); ok('испорченный файл не запускается', !fs.existsSync(mark) && (await s.innerText('#panel')).includes('Не получилось'), (await s.innerText('#update-line')));
  digest = 'sha256:' + crypto.createHash('sha256').update(exe).digest('hex');
  await s.evaluate(() => doska.updateCheck()); await s.evaluate(() => closePanel()); await s.click('#update');
  const closed = new Promise((r) => app.on('close', r)); await s.click('#panel .act >> nth=0'); await Promise.race([closed, wait(8000)]); await wait(300);
  ok('установщик запущен с /UPDATE', fs.existsSync(mark) && fs.readFileSync(mark, 'utf8').trim() === '/UPDATE');
  version = '0.0.1'; app = await run('--after-update'); s = await app.firstWindow(); await wait(6000);
  ok('вкладки вернулись сами', await s.evaluate(() => current.url.endsWith('/p'))); ok('старая версия не предлагается', await s.isHidden('#update'));
  await app.close(); console.log('FAILED', bad); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log(e.message); process.exit(2); });
