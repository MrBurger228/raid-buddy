// Собирает архивы фото по картам для релиза «photos-N»: node tools/photo-packs.js <папка с фото> <папка для архивов> [номер]
// Номер 1 собирает всё заново. Номер больше — только фото, которых нет в архивах с меньшими номерами: старые архивы остаются в деле.
// Источник фото — Escape from Tarkov Wiki, она обязательно указана в архиве и в программе. Качаются только недостающие и без спешки.
// Первый же отказ сервера останавливает скачивание. Список архивов пишется в src/data/photo-packs.json.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const { all, fileOf, imageType, photoUrl } = require('../src/places');

const [dir, out, num = '1'] = process.argv.slice(2);
if (!dir || !out) { console.error('Нужны две папки: для фото и для архивов'); process.exit(1); }
const LIST = path.join(__dirname, '..', 'src', 'data', 'photo-packs.json');
const wikiOf = (p) => `https://escapefromtarkov.fandom.com/${p.l === 'ru' ? 'ru/' : ''}wiki/`;

async function download(maps) {
  const need = new Map(Object.values(maps).flatMap((m) => Object.values(m.photos)).map((p) => [fileOf(p), p]));
  const left = [...need].filter(([f]) => !fs.existsSync(path.join(dir, f))), lost = [];
  console.log(`Фото в базе: ${need.size}, скачать: ${left.length}`);
  await Promise.all([1, 2, 3].map(async () => {
    while (left.length) {
      const [f, p] = left.shift();
      const r = await fetch(photoUrl(p), { headers: { 'User-Agent': 'RaidBuddy-database-tool/1.0' }, signal: AbortSignal.timeout(30000) });
      if (r.status === 403 || r.status === 429) throw new Error(`сервер картинок отказал (${r.status}), дальше не качаем`);
      const buf = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
      if (buf && imageType(buf)) fs.writeFileSync(path.join(dir, f), buf); else lost.push(f);
      await new Promise((res) => setTimeout(res, 150));
    }
  }));
  if (lost.length) console.log('Не скачались:', lost.join(', '));
}

// zip без сжатия и без дат: те же фото дают тот же архив
function zip(files) {
  const body = [], dirs = [];
  let at = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46), crc = zlib.crc32(data);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42);
    body.push(h, n, data); dirs.push(c, n);
    at += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(dirs), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...body, cd, e]);
}

// По строке на архив: так видно, что изменилось
const packText = (l) => `{\n"url":${JSON.stringify(l.url)},\n"maps":{\n${Object.entries(l.maps).map(([k, v]) => `${JSON.stringify(k)}:[\n${v.map((p) => JSON.stringify(p)).join(',\n')}\n]`).join(',\n')}\n}\n}\n`;

(async () => {
  const maps = all(), tag = `photos-${num}`, was = Number(num) > 1 ? JSON.parse(fs.readFileSync(LIST, 'utf8')).maps : {};
  const list = { url: 'https://github.com/MrBurger228/raid-buddy/releases/download', maps: {} };
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(out, { recursive: true });
  await download(maps);
  for (const [nn, db] of Object.entries(maps)) {
    const old = (was[nn] || []).filter((p) => Number(p.tag.slice(7)) < Number(num)), packed = new Set(old.flatMap((p) => p.files));
    if (old.length) list.maps[nn] = old;
    const photos = Object.entries(db.photos).filter(([, p]) => !packed.has(fileOf(p)) && fs.existsSync(path.join(dir, fileOf(p)))).sort(([a], [b]) => (a < b ? -1 : 1));
    if (!photos.length) continue;
    const about = ['Фото: Escape from Tarkov Wiki, https://escapefromtarkov.fandom.com, и русская вики, https://escapefromtarkov.fandom.com/ru', 'Снимки игры Escape from Tarkov, © Battlestate Games. Загрузили участники вики:', '',
      ...photos.map(([f, p]) => `${fileOf(p)}\t${p.by}\t${wikiOf(p)}File:${encodeURIComponent(f.replace(/ /g, '_'))}`)].join('\r\n');
    const seen = new Set(), files = [['ИСТОЧНИКИ.txt', Buffer.from('\ufeff' + about)]];
    for (const [, p] of photos) { const f = fileOf(p); if (!seen.has(f)) { seen.add(f); files.push([f, fs.readFileSync(path.join(dir, f))]); } }
    const buf = zip(files), f = num === '1' ? `photos-${nn}.zip` : `photos-${num}-${nn}.zip`;
    fs.writeFileSync(path.join(out, f), buf);
    list.maps[nn] = [...old, { tag, f, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), files: [...seen] }];
    console.log(`${f}: ${seen.size} фото, ${(buf.length / 1e6).toFixed(1)} МБ`);
  }
  fs.writeFileSync(LIST, packText(list));
})().catch((e) => { console.error(e.message); process.exit(1); });
