// Телефон: доступ приложения к серверу, интерфейс одним пакетом и отметки, сделанные без связи.
const assert = require('assert');
const http = require('http');
const Ops = require('../src/renderer/ops');
const { createHandler, listen } = require('../src/server');
const { emptyProgress } = require('../src/store');

// в очереди без связи остаётся только последнее значение каждой отметки, порядок сохраняется
const op = (section, key, value) => ({ section, key, value });
assert.deepStrictEqual(Ops.squash([op('pool', 'a', true), op('fav', 'b', true), op('pool', 'a', null)]), [op('fav', 'b', true), op('pool', 'a', null)]);
const p = emptyProgress();
Ops.apply(p, [op('pool', 'a', true), op('loot', 'route', false), op('fav', 'b', true), op('fav', 'b', null), op('settings', 'x', 1)]);
assert.deepStrictEqual([p.pool, p.loot, p.fav, p.settings], [{ a: true }, { route: false }, {}, undefined]);

(async () => {
  const ctx = { log() {}, onBroadcast() {}, version: '1', settings: () => ({ phoneToken: 'key' }), state: () => ({ ok: 1 }) };
  const phone = await listen(createHandler(ctx, { requireToken: true }), '127.0.0.1', 0);
  const own = await listen(createHandler(ctx, { requireToken: false }), '127.0.0.1', 0);
  const ask = (srv, path, origin, method = 'GET') => new Promise((res, rej) => {
    http.request({ port: srv.address().port, host: '127.0.0.1', path, method, headers: origin ? { Origin: origin } : {} }, (r) => {
      let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => res({ code: r.statusCode, cors: r.headers['access-control-allow-origin'], body: b }));
    }).on('error', rej).end();
  });
  const app = 'http://localhost';
  let r = await ask(phone, '/api/state?t=key', app);
  assert.deepStrictEqual([r.code, r.cors], [200, app], 'приложение с ключом');
  assert.strictEqual((await ask(phone, '/api/state', app)).code, 403, 'без ключа нельзя');
  assert.strictEqual((await ask(phone, '/api/progress', app, 'OPTIONS')).code, 204);
  for (const bad of ['http://evil.com', 'http://localhost:3000', 'https://localhost', 'null']) {
    r = await ask(phone, '/api/state?t=key', bad);
    assert.deepStrictEqual([r.code, r.cors], [403, undefined], 'чужой адрес: ' + bad);
  }
  assert.strictEqual((await ask(own, '/api/state', app)).code, 403, 'окну на компьютере приложение телефона не нужно');
  const shell = JSON.parse((await ask(phone, '/api/shell?t=key', app)).body);
  assert(shell.js.length >= 7 && shell.css.length === 2 && Object.keys(shell.fonts).length === 4 && /id="view"/.test(shell.body) && !/<script/.test(shell.body));
  assert.deepStrictEqual(JSON.parse((await ask(phone, '/api/shell?t=key&rev=' + shell.rev, app)).body), { rev: shell.rev, same: true });
  phone.close(); own.close();
  console.log('Проверка связи с телефоном пройдена');
})().catch((e) => { console.error(e); process.exit(1); });
