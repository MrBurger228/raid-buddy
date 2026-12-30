// Локальный HTTP-сервер: отдаёт интерфейс окну приложения и (по желанию) телефону в той же Wi-Fi сети.
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.map': 'application/json', '.woff2': 'font/woff2',
};

const { buildShell } = require('./shell');
const { imageType } = require('./places');
const { I18N, langScript } = require('./lang');
const { T } = I18N;

const RENDERER_DIR = path.join(__dirname, 'renderer');
const LEAFLET_DIR = path.join(path.dirname(require.resolve('leaflet/package.json')), 'dist');

function safeJoin(base, rel) {
  const full = path.normalize(path.join(base, rel));
  return full.startsWith(base) ? full : null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 2e6) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// Приложение на телефоне открывает интерфейс у себя (адрес http://localhost внутри приложения) и обращается к компьютеру отсюда.
// Разрешаем этот адрес только серверу для телефона, и ключ по-прежнему обязателен.
const PHONE_APP = 'http://localhost';

function createHandler(ctx, { requireToken }) {
  const shells = {}; // язык -> интерфейс одним пакетом
  const clients = new Set();
  ctx.onBroadcast((event, data) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(msg);
  });
  // «Пульс» — настоящее событие, а не комментарий: по нему телефон понимает, что связь жива.
  // Нет пульса дольше обычного (экран гас, Wi-Fi засыпал) — телефон сам переподключается.
  setInterval(() => { for (const res of clients) res.write('event: ping\ndata: {}\n\n'); }, 8000).unref();

  function send(req, res, code, body, type = 'application/json; charset=utf-8', extraHeaders = {}) {
    let buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const headers = { 'Content-Type': type, 'Cache-Control': 'no-store', ...extraHeaders };
    if (buf.length > 4096 && /gzip/.test(req.headers['accept-encoding'] || '') && !/image\/(png|webp|jpeg)/.test(type)) {
      buf = zlib.gzipSync(buf, { level: 5 });
      headers['Content-Encoding'] = 'gzip';
    }
    headers['Content-Length'] = buf.length;
    res.writeHead(code, headers);
    res.end(buf);
  }

  const fileCache = new Map();
  function serveFile(req, res, file) {
    if (!file) return send(req, res, 404, { error: 'not found' });
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    if (fileCache.has(file)) return send(req, res, 200, fileCache.get(file), type);
    fs.readFile(file, (err, data) => {
      if (err) return send(req, res, 404, { error: 'not found' });
      fileCache.set(file, data);
      send(req, res, 200, data, type);
    });
  }

  return async function handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const extra = {};
    // Проверка связи для приложения на телефоне: доступна без ключа, но о ключе говорит только «подходит / нет».
    if (p === '/api/ping') {
      const t = url.searchParams.get('t');
      // c — случайная строка от телефона: ответ доказывает, что это тот самый компьютер, а ключ по сети не передаётся.
      const c = url.searchParams.get('c');
      const proof = c && /^[\w-]{8,64}$/.test(c) ? crypto.createHmac('sha256', ctx.settings().phoneToken).update(c).digest('hex') : undefined;
      return send(req, res, 200, { app: 'raid-buddy', version: ctx.version, tokenOk: !requireToken || t === ctx.settings().phoneToken, proof, shell: true },
        undefined, { 'Access-Control-Allow-Origin': '*' });
    }
    // Защита от чужих сайтов в браузере: они не должны управлять Raid Buddy через localhost.
    const host = String(req.headers.host || '');
    if (!requireToken && !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return send(req, res, 403, { error: 'forbidden host' });
    const origin = req.headers.origin;
    const fromApp = requireToken && origin === PHONE_APP;
    if (fromApp) {
      res.setHeader('Access-Control-Allow-Origin', PHONE_APP); res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Max-Age': '600' });
        return res.end();
      }
    }
    if (origin && !fromApp && origin !== 'http://' + host) return send(req, res, 403, { error: 'forbidden origin' });
    if (req.method === 'POST' && !/^application\/json/.test(req.headers['content-type'] || '')) return send(req, res, 415, { error: 'json only' });
    if (requireToken) {
      const token = ctx.settings().phoneToken;
      const given = url.searchParams.get('t') || parseCookies(req).rb_t;
      if (given !== token) {
        return send(req, res, 403, `<h3>${T('Raid Buddy: нужна ссылка из QR-кода в приложении')}</h3>`, 'text/html; charset=utf-8');
      }
      if (url.searchParams.get('t')) extra['Set-Cookie'] = `rb_t=${encodeURIComponent(token)}; Path=/; Max-Age=31536000; SameSite=Strict`;
    }
    try {
      if (p === '/' || p === '/index.html') {
        return send(req, res, 200, fs.readFileSync(path.join(RENDERER_DIR, 'index.html')), MIME['.html'], extra);
      }
      if (p === '/static/lang.js') return send(req, res, 200, langScript(), MIME['.js']);
      if (p.startsWith('/static/')) return serveFile(req, res, safeJoin(RENDERER_DIR, p.slice(8)));
      if (p.startsWith('/vendor/leaflet/')) return serveFile(req, res, safeJoin(LEAFLET_DIR, p.slice(16)));

      if (p === '/api/shell') {
        const shell = (shells[I18N.lang] = shells[I18N.lang] || buildShell(RENDERER_DIR, LEAFLET_DIR));
        return send(req, res, 200, url.searchParams.get('rev') === shell.rev ? { rev: shell.rev, same: true } : { version: ctx.version, ...shell });
      }
      if (p === '/api/bundle') {
        const mode = url.searchParams.get('mode');
        if (ctx.bundleGz && /gzip/.test(req.headers['accept-encoding'] || '')) {
          const gz = await ctx.bundleGz(mode);
          res.writeHead(200, { 'Content-Type': MIME['.json'], 'Content-Encoding': 'gzip', 'Content-Length': gz.length, 'Cache-Control': 'no-store' });
          return res.end(gz);
        }
        return send(req, res, 200, await ctx.bundleJson(mode));
      }
      if (p === '/api/builder') {
        const r = await ctx.builder(url.searchParams.get('mode'), /gzip/.test(req.headers['accept-encoding'] || ''));
        if (!r) return send(req, res, 503, { error: T('данные для сборщика ещё не готовы') });
        if (r.gz) {
          res.writeHead(200, { 'Content-Type': MIME['.json'], 'Content-Encoding': 'gzip', 'Content-Length': r.gz.length, 'Cache-Control': 'no-store' });
          return res.end(r.gz);
        }
        return send(req, res, 200, r.json);
      }
      if (p === '/api/state') return send(req, res, 200, ctx.state({ remote: requireToken }));
      if (p === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(`retry: 2000\nevent: hello\ndata: {}\n\n`);
        // телефон мог пропасть без прощания: пусть система сама обнаружит оборванное соединение
        req.socket.setKeepAlive(true, 15000);
        req.socket.setNoDelay(true);
        clients.add(res);
        if (requireToken && ctx.phoneClients) ctx.phoneClients(+1);
        let open = true;
        const drop = () => {
          if (!open) return;
          open = false; clients.delete(res);
          if (requireToken && ctx.phoneClients) ctx.phoneClients(-1);
        };
        req.on('close', drop); res.on('close', drop); res.on('error', drop);
        return;
      }
      if (p === '/api/progress' && req.method === 'POST') {
        const body = await readBody(req);
        // с телефона приходят только отметки: сбросить или заменить весь прогресс можно лишь на компьютере
        if (requireToken) for (const k of ['reset', 'restore', 'undo']) delete body[k];
        return send(req, res, 200, ctx.patchProgress(body));
      }
      if (p === '/api/backup' && !requireToken) return send(req, res, 200, ctx.backup());
      if (p === '/api/settings' && req.method === 'POST') {
        if (requireToken) return send(req, res, 403, { error: T('настройки меняются только на компьютере') });
        const body = await readBody(req);
        return send(req, res, 200, await ctx.patchSettings(body));
      }
      if (p === '/api/refresh' && req.method === 'POST') {
        await ctx.refresh();
        return send(req, res, 200, { ok: true });
      }
      if (p.startsWith('/api/prices/')) {
        return send(req, res, 200, await ctx.priceHistory(p.slice(12)));
      }
      if (p === '/api/tile') {
        const png = await ctx.tile(url.searchParams.get('url'));
        return png ? send(req, res, 200, png, 'image/png', { 'Cache-Control': 'private, max-age=604800' }) : send(req, res, 404, { error: T('нет снимка') });
      }
      if (p === '/api/photo-state') return send(req, res, 200, await ctx.photo.state(String(url.searchParams.get('m'))));
      if (p === '/api/photo') {
        const img = await ctx.photo(url.searchParams.get('f'), url.searchParams.get('m'));
        return img ? send(req, res, 200, img, imageType(img), { 'Cache-Control': 'private, max-age=2592000' }) : send(req, res, 404, { error: T('нет такого фото') });
      }
      if (p === '/api/svg') {
        const svg = await ctx.svg(url.searchParams.get('url'));
        return send(req, res, 200, svg, 'image/svg+xml');
      }
      if (p === '/api/position' && req.method === 'POST') {
        const body = await readBody(req);
        return send(req, res, 200, ctx.manualPosition(body));
      }
      if (p === '/api/squad' && req.method === 'POST') {
        const body = await readBody(req);
        return send(req, res, 200, await ctx.squad(body, { remote: requireToken }));
      }
      if (p === '/api/phone') {
        if (requireToken) return send(req, res, 403, { error: 'forbidden' });
        return send(req, res, 200, await ctx.phoneInfo());
      }
      if (p === '/api/action' && req.method === 'POST') {
        if (requireToken) return send(req, res, 403, { error: 'forbidden' });
        const body = await readBody(req);
        return send(req, res, 200, await ctx.action(body));
      }
      return send(req, res, 404, { error: 'not found' });
    } catch (err) {
      ctx.log(T('Ошибка запроса {0}: {1}', p, err.message));
      return send(req, res, 500, { error: err.message });
    }
  };
}

function listen(handler, host, port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

module.exports = { createHandler, listen };
