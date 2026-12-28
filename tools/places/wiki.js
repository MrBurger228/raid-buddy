// Escape from Tarkov Wiki через официальный API (api.php). Страницы и сведения о файлах лежат в .cache/wiki:
// при повторном запуске спрашиваем только номера правок и качаем то, что изменилось.
const fs = require('fs');
const path = require('path');

const API = { en: 'https://escapefromtarkov.fandom.com/api.php', ru: 'https://escapefromtarkov.fandom.com/ru/api.php' };
const UA = { 'User-Agent': 'RaidBuddy-database-tool/1.0' };
const CACHE = path.join(__dirname, '..', '..', '.cache', 'wiki');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (t) => t.replace(/_/g, ' ').trim();
const stat = { requests: 0, downloaded: 0, same: 0 };

async function api(lang, params) {
  for (let tryNo = 0; ; tryNo++) {
    await sleep(350); // не чаще трёх запросов в секунду
    stat.requests++;
    const res = await fetch(API[lang], { method: 'POST', headers: UA, body: new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params }) });
    const json = res.ok ? await res.json() : null;
    if (json && !json.error) return json;
    const wait = Number(res.headers.get('retry-after')) || 5 * (tryNo + 1);
    const why = json ? json.error.code : `HTTP ${res.status}`;
    if (tryNo >= 3 || (json && json.error.code !== 'maxlag')) throw new Error(`вики (${lang}): ${why}`);
    await sleep(wait * 1000);
  }
}
// CACHED=1 — не спрашивать у вики, что изменилось: собрать из того, что уже скачано (для отладки самого скрипта)
async function info(lang, titles) {
  const mem = store('info_' + lang), list = [...new Set(titles.map(norm))].filter(Boolean);
  if (process.env.CACHED && list.every((t) => t in mem.data)) return new Map(list.filter((t) => mem.data[t]).map((t) => [t, mem.data[t]]));
  const got = await query(lang, titles, { prop: 'info' });
  for (const t of list) { const p = got.get(t); mem.data[t] = p ? { title: p.title, lastrevid: p.lastrevid } : null; }
  mem.save();
  return got;
}
// Запрос по списку страниц: по 50 штук, с продолжением. Возвращает Map: запрошенное имя -> страница
async function query(lang, titles, params) {
  const out = new Map(), list = [...new Set(titles.map(norm))].filter(Boolean);
  for (let i = 0; i < list.length; i += 50) {
    const part = list.slice(i, i + 50), alias = {}, pages = {};
    let next = {};
    do {
      const j = await api(lang, { action: 'query', redirects: '1', titles: part.join('|'), ...params, ...next });
      const q = j.query || {};
      for (const r of [...(q.normalized || []), ...(q.redirects || [])]) alias[r.from] = r.to;
      for (const p of q.pages || []) pages[p.title] = { ...pages[p.title], ...p };
      next = j.continue || null;
    } while (next);
    for (const t of part) { let to = t; for (let k = 0; alias[to] && k < 4; k++) to = alias[to]; if (pages[to] && !pages[to].missing) out.set(t, pages[to]); }
  }
  return out;
}

function store(name) {
  const file = path.join(CACHE, name + '.json');
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* первый запуск */ }
  return { data, save() { fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(file, JSON.stringify(data)); } };
}

// Тексты страниц: { title, rev, date, text, other } (other — та же страница на другом языке)
async function pages(lang, titles) {
  const mem = store('pages_' + lang), out = new Map();
  const now = await info(lang, titles);
  const fresh = [...now].filter(([, p]) => !mem.data[p.title] || mem.data[p.title].rev !== p.lastrevid).map(([t]) => t);
  stat.same += now.size - fresh.length; stat.downloaded += fresh.length;
  const got = fresh.length ? await query(lang, fresh, { prop: 'revisions|langlinks', rvprop: 'content|ids|timestamp', rvslots: 'main', lllang: lang === 'en' ? 'ru' : 'en', lllimit: '500' }) : new Map();
  for (const p of got.values()) {
    const r = p.revisions[0];
    mem.data[p.title] = { title: p.title, rev: r.revid, date: r.timestamp.slice(0, 10), text: r.slots.main.content, other: p.langlinks ? p.langlinks[0].title : null };
  }
  if (fresh.length) mem.save();
  for (const [t, p] of now) if (mem.data[p.title]) out.set(t, mem.data[p.title]);
  return out;
}

// Сведения о картинках: адрес, размер, кто загрузил, своя лицензия (если на странице файла она указана).
// Ищем в английской вики, остальное — в русской: у неё своё хранилище картинок. Такие помечены l: 'ru'
async function files(names) {
  const out = await filesOf('en', names);
  for (const [f, p] of await filesOf('ru', names.filter((n) => !out.has(norm(n))))) out.set(f, { ...p, l: 'ru' });
  return out;
}
async function filesOf(lang, names) {
  const mem = store(lang === 'en' ? 'files' : 'files_' + lang), out = new Map();
  if (!names.length) return out;
  const now = await info(lang, names.map((n) => 'File:' + n));
  const fresh = [...now].filter(([, p]) => !mem.data[p.title] || mem.data[p.title].rev !== p.lastrevid).map(([t]) => t);
  stat.same += now.size - fresh.length; stat.downloaded += fresh.length;
  const got = fresh.length ? await query(lang, fresh, { prop: 'imageinfo|revisions', iiprop: 'url|user|size|timestamp|mime', rvprop: 'content|ids', rvslots: 'main' }) : new Map();
  for (const p of got.values()) {
    const i = p.imageinfo && p.imageinfo[0];
    if (!i || !/^image\/(png|jpeg|webp)$/.test(i.mime)) continue;
    const m = /\/escapefromtarkov_(?:ru_)?gamepedia\/images\/([0-9a-f]\/[0-9a-f]{2}\/[^/]+)\/revision\/latest\?cb=(\d+)/.exec(i.url);
    if (!m) continue;
    const text = p.revisions ? p.revisions[0].slots.main.content : '';
    const lic = /\{\{\s*((?:cc|copyright|fair ?use|license|licen[cs]e|pd|self)[^}|]*)/i.exec(text);
    mem.data[p.title] = { rev: p.revisions ? p.revisions[0].revid : 0, u: decodeURIComponent(m[1]), v: m[2], by: i.user, d: i.timestamp.slice(0, 10), w: i.width, h: i.height, ...(lic ? { lic: lic[1].trim() } : {}) };
  }
  if (fresh.length) mem.save();
  for (const [t, p] of now) if (mem.data[p.title]) { const { rev, ...f } = mem.data[p.title]; out.set(t.slice(5), f); }
  return out;
}

module.exports = { pages, files, norm, stat, UA, sleep };
