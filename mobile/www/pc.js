/* Компьютер с Raid Buddy: проверка связи и поиск, если у него сменился адрес. Нужен странице подключения и самому приложению. */
'use strict';

const PC = (() => {
  const KEY = 'rb_pc';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
  const save = (pc) => localStorage.setItem(KEY, JSON.stringify(pc));

  async function getPing(origin, query, ms) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(origin + '/api/ping?' + query, { signal: ctl.signal, cache: 'no-store' });
      return await r.json();
    } catch { return null; } finally { clearTimeout(timer); }
  }
  // ok — можно подключаться; shell — компьютер умеет отдавать интерфейс для работы без связи (с версии 1.7.0)
  async function ping(pc, ms = 4000) {
    const j = await getPing(pc.origin, 't=' + encodeURIComponent(pc.token), ms);
    if (!j) return { state: 'down' };
    if (j.app !== 'raid-buddy') return { state: 'notrb' };
    return { state: j.tokenOk ? 'ok' : 'token', shell: !!j.shell };
  }

  // Роутер мог выдать компьютеру другой адрес. Ищем его среди соседних адресов той же сети.
  // Ключ при этом не рассылаем: каждому отправляем случайную строку, и только наш компьютер вернёт к ней верную подпись.
  async function findMoved(pc) {
    const u = new URL(pc.origin);
    const m = /^(\d+\.\d+\.\d+)\.(\d+)$/.exec(u.hostname);
    if (!m || !pc.token || !window.crypto || !crypto.subtle) return null;
    const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(pc.token), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const want = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(nonce)))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const near = Number(m[2]);
    const hosts = Array.from({ length: 254 }, (_, i) => i + 1).filter((n) => n !== near).sort((a, b) => Math.abs(a - near) - Math.abs(b - near));
    let found = null;
    const worker = async () => {
      while (!found && hosts.length) {
        const origin = `http://${m[1]}.${hosts.shift()}:${u.port || 80}`;
        const j = await getPing(origin, 'c=' + nonce, 1500);
        if (j && j.app === 'raid-buddy' && j.proof === want) found = { origin, token: pc.token };
      }
    };
    await Promise.all(Array.from({ length: 24 }, worker));
    return found;
  }
  return { load, save, ping, findMoved };
})();
