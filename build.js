// Сборка установщика для Windows: npm run build (нужен makensis: apt install nsis)
require('./prepare');
const { execFileSync } = require('child_process');
const { version } = require('./app/package.json');

import('@electron/packager').then(({ packager }) => packager({
  dir: 'app', name: 'Doska', platform: 'win32', arch: 'x64', electronVersion: require('electron/package.json').version,
  out: 'dist', overwrite: true, asar: true, icon: 'icon.ico',
  win32metadata: { FileDescription: 'Доска', ProductName: 'Доска' },
})).then(() => execFileSync('makensis', ['-V2', `-DVERSION=${version}`, 'installer.nsi'], { stdio: 'inherit' }));
