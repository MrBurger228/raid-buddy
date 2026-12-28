// База мест (src/data/places) и фото к ней. Самих фото в программе нет: они лежат архивами по картам в релизах проекта
// (tools/photo-packs.js). Программа скачивает архив карты при первом показе и хранит на диске — дальше интернет не нужен.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { T } = require('./renderer/i18n');

const DIR = path.join(__dirname, 'data', 'places');
// l: 'ru' — фото лежит в русской вики, у неё своё хранилище
const cdnOf = (p) => `https://static.wikia.nocookie.net/escapefromtarkov_${p.l === 'ru' ? 'ru_' : ''}gamepedia/images/`;
const WIDTH = 1280;
const RETRY = 60e3; // архив не скачался — столько не пробуем снова: фото на карте сотни, и каждое просит архив

let base = null;
// { карта: база }. Список прочитанных страниц нужен только скрипту сбора — в программу не берём
function all() {
  if (!base) base = Object.fromEntries(fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => {
    const { pages, ...db } = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    return [db.map, { ...db, pageCount: Object.keys(pages).length }];
  }));
  return base;
}
const photoUrl = (p) => `${cdnOf(p)}${p.u}/revision/latest/scale-to-width-down/${WIDTH}?cb=${p.v}`;
function imageType(buf) {
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  return null;
}

// Имя файла фото на диске и в архиве. v — версия фото на вики: заменили снимок — это уже другой файл
const fileOf = (p) => p.v + '_' + p.u.replace(/[^\w.-]/g, '_');
let packs = null;
const packList = () => (packs = packs || JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'photo-packs.json'), 'utf8')));
const packUrl = (list, pack) => `${list.url}/${pack.tag}/${pack.f}`;

// Архив zip без сжатия (webp уже сжат): [[имя, содержимое]]
function unzip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error(T('это не архив'));
  const out = [];
  for (let i = 0, at = buf.readUInt32LE(end + 16); i < buf.readUInt16LE(end + 10); i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50 || buf.readUInt16LE(at + 10) !== 0) throw new Error(T('архив повреждён'));
    const size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42);
    const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    out.push([buf.toString('utf8', at + 46, at + 46 + nameLen), buf.subarray(from, from + size)]);
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return out;
}

// Отдаёт фото по имени файла. Имена — только из базы, поэтому через нас нельзя прочитать или скачать что-то постороннее.
// У карты архивов может быть несколько: первый большой и маленькие с фото, которые добавились позже. Качаем только тот, где лежит нужное фото.
function createPhotos(dir, { get = fetch, maps = all(), list = packList() } = {}) {
  const jobs = new Map(), failed = new Map(), state = new Map();
  const packsOf = (nn) => list.maps[nn] || [];
  async function pull(nn, pack) {
    const st = { nn, got: 0, size: pack.size };
    state.set(pack, st);
    const res = await get(packUrl(list, pack), { signal: AbortSignal.timeout(15 * 60e3) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parts = [];
    for await (const part of res.body) { parts.push(Buffer.from(part)); st.got += part.length; }
    const buf = Buffer.concat(parts);
    if (crypto.createHash('sha256').update(buf).digest('hex') !== pack.sha256) throw new Error(T('архив скачался с ошибкой'));
    const known = new Set(Object.values(maps[nn].photos).map(fileOf));
    await fs.promises.mkdir(dir, { recursive: true });
    for (const [name, data] of unzip(buf)) {
      if (!known.has(name) || !imageType(data)) continue; // пишем только те файлы, что есть в базе
      await fs.promises.writeFile(path.join(dir, name + '.tmp'), data);
      await fs.promises.rename(path.join(dir, name + '.tmp'), path.join(dir, name));
    }
  }
  // Один архив качаем один раз, сколько бы фото его ни ждало
  function load(nn, pack) {
    if (jobs.has(pack)) return jobs.get(pack);
    const f = failed.get(pack);
    if (f && Date.now() - f.t < RETRY) return Promise.reject(f.err);
    const job = pull(nn, pack).then(() => { failed.delete(pack); }, (err) => { failed.set(pack, { t: Date.now(), err }); throw err; }).finally(() => { jobs.delete(pack); state.delete(pack); });
    jobs.set(pack, job);
    return job;
  }
  async function photo(name, nn) {
    name = String(name);
    const has = (m) => maps[m] && Object.prototype.hasOwnProperty.call(maps[m].photos, name), map = has(nn) ? nn : Object.keys(maps).find(has);
    if (!map) return null;
    const f = fileOf(maps[map].photos[name]), file = path.join(dir, f), pack = packsOf(map).find((p) => p.files.includes(f));
    try { return await fs.promises.readFile(file); } catch { /* ещё не качали */ }
    if (!pack) throw new Error(T('для этого фото нет архива'));
    await load(map, pack);
    return fs.promises.readFile(file).catch(() => null);
  }
  // now — сколько уже скачано (null — сейчас ничего не качается), saved — все ли фото карты на диске, size — сколько осталось скачать
  photo.state = async (nn) => {
    if (!Object.prototype.hasOwnProperty.call(maps, nn)) return { now: null, saved: false };
    const have = new Set(await fs.promises.readdir(dir).catch(() => [])), need = new Set(Object.values(maps[nn].photos).map(fileOf).filter((f) => !have.has(f)));
    const run = [...state.values()].filter((x) => x.nn === nn), sum = (l, k) => l.reduce((n, x) => n + x[k], 0);
    return { now: run.length ? { got: sum(run, 'got'), size: sum(run, 'size') } : null, saved: !need.size, size: sum(packsOf(nn).filter((p) => p.files.some((f) => need.has(f))), 'size') };
  };
  return photo;
}

module.exports = { all, createPhotos, fileOf, imageType, packUrl, photoUrl, unzip };
