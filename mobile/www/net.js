/* Память телефона: интерфейс, данные игры, прогресс и открытые карты с последнего подключения.
   Есть связь — всё идёт с компьютера и попутно сохраняется. Нет — берётся сохранённое, а отметки ждут в очереди. */
'use strict';

window.RB_NET = (() => {
  const say = (s) => (window.I18N ? I18N.T(s) : s); // перевод приходит вместе с интерфейсом с компьютера
  let pc = PC.load(), db = null;
  const open = () => (db = db || new Promise((res, rej) => {
    const r = indexedDB.open('rb', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('main'); r.result.createObjectStore('tiles'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const run = (store, mode, fn) => open().then((d) => new Promise((res, rej) => {
    const t = d.transaction(store, mode), q = fn(t.objectStore(store));
    t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error);
  }));
  const get = (k, store = 'main') => run(store, 'readonly', (s) => s.get(k)).catch(() => undefined);
  const put = (k, v, store = 'main') => run(store, 'readwrite', (s) => s.put(v, k)).catch(() => { /* память телефона заполнена — работаем без копии */ });

  const SAVED = /^\/api\/(bundle|builder|svg|tile|prices\/)/;
  const storeOf = (path) => (path.startsWith('/api/tile') ? 'tiles' : 'main');
  const MAX_TILES = 900;
  let tiles = -1;
  async function keep(path, blob) {
    const st = storeOf(path);
    if (st === 'tiles') {
      if (tiles < 0) tiles = await run('tiles', 'readonly', (s) => s.count()).catch(() => 0);
      if (++tiles > MAX_TILES) { tiles = 1; await run('tiles', 'readwrite', (s) => s.clear()).catch(() => {}); }
    }
    await put(path, blob, st);
  }
  const saved = async (path) => { const b = await get(path, storeOf(path)); return b && new Response(b); };

  const net = {
    down: false, // связи нет: работаем с сохранённым
    savedAt: 0,  // когда телефон последний раз получал данные с компьютера
    get, put,
    url(path) { const u = new URL(path, pc.origin); u.searchParams.set('t', pc.token); return u.href; },
    async fetch(path, opt) {
      const keepIt = SAVED.test(path) && !(opt && opt.method === 'POST');
      if (net.down && path !== '/api/state') { // /api/state — проверка связи, её всегда спрашиваем у компьютера
        const hit = keepIt && await saved(path);
        if (hit) return hit;
        if (path.startsWith('/api/svg')) return fetch(new URL(path, pc.origin).searchParams.get('url')); // схемы карт открыты для всех: хватит интернета
        throw new TypeError(say('нет связи с компьютером'));
      }
      try {
        const r = await fetch(net.url(path), opt);
        if (r.ok && keepIt) r.clone().blob().then((b) => keep(path, b)).catch(() => {});
        return r;
      } catch (e) {
        const hit = keepIt && await saved(path);
        if (hit) return hit;
        throw e;
      }
    },
    // последнее состояние: прогресс, настройки, карта
    keepState(s) { if (!net.down) net.savedAt = Date.now(); return put('state', { t: net.savedAt, s }); },
    async lastState() { const x = await get('state'); if (!x) return null; net.savedAt = x.t; return x.s; },
    // отметки, сделанные без связи
    queue(ops, mode, lootRaid) { const q = waiting(); q.push({ ops, mode, lootRaid }); localStorage.setItem('rb_ops', JSON.stringify(q)); },
    async flush(state) {
      const q = waiting();
      if (!q.length) return false;
      for (const mode of new Set(q.map((x) => x.mode))) {
        // «здесь уже был» относится к рейду: если на компьютере начался новый, старые отметки не нужны
        const ops = q.filter((x) => x.mode === mode).flatMap((x) => x.ops.filter((o) => o.section !== 'lootDone' || (mode === state.settings.gameMode && x.lootRaid === state.progress.lootRaid)));
        const r = await fetch(net.url('/api/progress'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode, ops: Ops.squash(ops) }) });
        if (r.status === 403) throw Object.assign(new Error(say('ключ сменили')), { status: 403 }); // остальные отказы не повторяем: очередь не должна застрять
      }
      // пока отправляли, могли добавиться новые
      localStorage.setItem('rb_ops', JSON.stringify(waiting().slice(q.length)));
      return true;
    },
    // у компьютера сменился адрес
    async find() {
      const moved = pc && await PC.findMoved(pc);
      if (moved) { pc = moved; PC.save(pc); }
      return !!moved;
    },
    // схемы всех карт — заранее, чтобы без компьютера открывалась любая
    async prefetch(paths) {
      for (const p of paths) {
        if (net.down) return;
        if (await get(p, storeOf(p))) continue;
        await net.fetch(p).then((r) => r.blob()).catch(() => {});
        await new Promise((r) => setTimeout(r, 400));
      }
    },
    // есть ли что показать без компьютера
    async ready() {
      const [shell, st] = await Promise.all([get('shell'), get('state')]);
      return !!shell && !!st && !!await get('/api/bundle?mode=' + (st.s.settings.gameMode || 'regular'));
    },
  };
  function waiting() { try { return JSON.parse(localStorage.getItem('rb_ops') || '[]'); } catch { return []; } }

  // Берёт с компьютера интерфейс, если он новее сохранённого, и запускает его
  net.boot = async () => {
    const leave = (q) => location.replace('index.html' + q);
    if (!pc) return leave('?change=1');
    let shell = await get('shell');
    const ping = await PC.ping(pc, shell ? 2500 : 6000);
    if (ping.state === 'ok' && !ping.shell) { location.replace(pc.origin + '/?t=' + encodeURIComponent(pc.token) + '#map'); return; } // старая версия на компьютере
    if (ping.state === 'ok') {
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
      try {
        const r = await fetch(net.url('/api/shell?rev=' + (shell ? shell.rev : '')), { signal: ctl.signal });
        const next = r.ok && await r.json();
        if (next && !next.same) { shell = next; await put('shell', shell); }
      } catch { /* останется сохранённый */ } finally { clearTimeout(timer); }
    } else net.down = true;
    if (!shell || (net.down && !await net.ready())) return leave('?wait=1');
    start(shell);
  };
  function start(shell) {
    const urls = Object.fromEntries(Object.entries(shell.fonts).map(([f, b64]) => [f, URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'font/woff2' }))]));
    for (const css of shell.css) document.head.append(Object.assign(document.createElement('style'), { textContent: css.replace(/url\((fonts\/[^)]+)\)/g, (m, f) => (urls[f] ? `url(${urls[f]})` : m)) }));
    document.body.removeAttribute('style');
    document.body.innerHTML = shell.body;
    for (const js of shell.js) document.body.append(Object.assign(document.createElement('script'), { textContent: js.text + '\n//# sourceURL=' + js.name }));
  }
  return net;
})();
