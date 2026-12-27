// База мест (src/data/places) и фото к ней. Самих фото в программе нет: права на снимки игры у Battlestate Games,
// поэтому программа берёт их с вики при первом показе и хранит на диске — дальше они открываются без интернета.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'data', 'places');
const CDN = 'https://static.wikia.nocookie.net/escapefromtarkov_gamepedia/images/';
const WIDTH = 1280;
const PAUSE = 6 * 3600e3; // сервер картинок отказал программам — столько его не беспокоим

let base = null;
// { карта: база }. Список прочитанных страниц нужен только скрипту сбора — в программу не берём
function all() {
  if (!base) base = Object.fromEntries(fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => {
    const { pages, ...db } = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    return [db.map, { ...db, pageCount: Object.keys(pages).length }];
  }));
  return base;
}
const photoUrl = (p) => `${CDN}${p.u}/revision/latest/scale-to-width-down/${WIDTH}?cb=${p.v}`;
function imageType(buf) {
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  return null;
}

// Отдаёт фото по имени файла. Имена — только из базы, поэтому через нас нельзя скачать что-то постороннее.
function createPhotos(dir, { get = fetch, maps = all() } = {}) {
  const known = new Map(Object.values(maps).flatMap((m) => Object.entries(m.photos))), busy = new Map();
  let until = 0;
  const refused = () => Object.assign(new Error('сервер картинок вики не отдаёт фото программам'), { code: 'photo-blocked' });
  async function load(p) {
    const file = path.join(dir, p.v + '_' + p.u.replace(/[^\w.-]/g, '_')); // v — версия фото на вики: заменили снимок — скачаем новый
    try { return await fs.promises.readFile(file); } catch { /* ещё не качали */ }
    if (Date.now() < until) throw refused();
    const res = await get(photoUrl(p), { signal: AbortSignal.timeout(20000) });
    if (res.status === 404) return null;
    // проверка «вы не робот» или «слишком часто»: не обходим её и не повторяем запросы
    if (res.status === 403 || res.status === 429) { until = Date.now() + PAUSE; throw refused(); }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!imageType(buf)) throw new Error('вместо фото пришло что-то другое');
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(file + '.tmp', buf);
    await fs.promises.rename(file + '.tmp', file);
    return buf;
  }
  return (name) => {
    const p = known.get(String(name));
    if (!p) return Promise.resolve(null);
    if (!busy.has(name)) busy.set(name, load(p).finally(() => busy.delete(name)));
    return busy.get(name);
  };
}

module.exports = { all, createPhotos, imageType, photoUrl };
