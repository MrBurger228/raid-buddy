// Кладёт в www то, что нужно странице подключения: распознавание QR и иконку.
const fs = require('fs');
const path = require('path');
const www = path.join(__dirname, '..', 'www');
fs.copyFileSync(require.resolve('jsqr/dist/jsQR.js'), path.join(www, 'jsQR.js'));
fs.copyFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'icon.png'), path.join(www, 'icon.png'));
fs.copyFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'icons.js'), path.join(www, 'icons.js'));
fs.writeFileSync(path.join(www, 'version.js'), `window.APP_VERSION = ${JSON.stringify(require('../../package.json').version)};\n`);
console.log('www готов');
