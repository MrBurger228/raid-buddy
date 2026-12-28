// Интерфейс (на языке программы) одним пакетом для приложения на телефоне: оно хранит его у себя и открывается, даже когда компьютер выключен.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { langScript } = require('./lang');

function buildShell(rendererDir, leafletDir) {
  const text = (f) => fs.readFileSync(path.join(rendererDir, f), 'utf8');
  const html = text('index.html');
  const read = (url) => (url === '/static/lang.js' ? langScript() : url.startsWith('/vendor/leaflet/') ? fs.readFileSync(path.join(leafletDir, url.slice(16)), 'utf8') : text(url.slice(8)));
  const shell = {
    // только содержимое страницы: стили и скрипты лежат рядом отдельно
    body: /<body[^>]*>([\s\S]*)<\/body>/.exec(html)[1].replace(/<script[\s\S]*?<\/script>/g, '').trim(),
    css: [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => read(m[1])),
    js: [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => ({ name: m[1], text: read(m[1]) })),
    fonts: Object.fromEntries(fs.readdirSync(path.join(rendererDir, 'fonts')).filter((f) => f.endsWith('.woff2'))
      .map((f) => ['fonts/' + f, fs.readFileSync(path.join(rendererDir, 'fonts', f)).toString('base64')])),
  };
  shell.rev = crypto.createHash('sha1').update(JSON.stringify(shell)).digest('hex').slice(0, 16);
  return shell;
}

module.exports = { buildShell };
