// Снимки этажей с tarkov.dev для карты. Идут через нашу программу: так они сохраняются на диске
// (второй раз не качаются), а страница может обработать картинку, чтобы стены оставались чёткими.
const fs = require('fs');
const path = require('path');
const { T } = require('./renderer/i18n');

const TILE_RE = /^https:\/\/(assets|maps)\.tarkov\.dev\/maps\/[\w-]+(\.[\w-]+)*\/[\w-]+(\.[\w-]+)*\/\d{1,2}\/\d{1,5}\/\d{1,5}\.png$/;
const MONTH = 30 * 24 * 3600e3;

function createTiles(dir, { get = fetch } = {}) {
  const busy = new Map(); // один и тот же снимок одновременно просят ПК и телефон — качаем один раз
  async function load(url, file) {
    try {
      const st = await fs.promises.stat(file);
      if (Date.now() - st.mtimeMs < MONTH) return await fs.promises.readFile(file);
    } catch { /* нет в кэше */ }
    try {
      const res = await get(url, { signal: AbortSignal.timeout(15000) });
      if (res.status === 404 || res.status === 403) return null; // такого снимка нет — это не ошибка
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      await fs.promises.mkdir(dir, { recursive: true });
      const tmp = file + '.tmp';
      await fs.promises.writeFile(tmp, buf);
      await fs.promises.rename(tmp, file);
      return buf;
    } catch (err) {
      try { return await fs.promises.readFile(file); } catch { throw err; } // нет сети — годится и старый снимок
    }
  }
  return (url) => {
    if (!TILE_RE.test(String(url))) return Promise.reject(new Error(T('запрещённый адрес')));
    if (!busy.has(url)) {
      const file = path.join(dir, new URL(url).pathname.replace(/^\/maps\//, '').replace(/[^\w.-]/g, '_'));
      busy.set(url, load(url, file).finally(() => busy.delete(url)));
    }
    return busy.get(url);
  };
}

module.exports = { createTiles, TILE_RE };
