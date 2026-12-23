// Обновить src/data/locked-rooms.json: что лежит за дверями, которые открываются ключом.
// Источник — разделы «Behind the Lock» на страницах ключей в Escape from Tarkov Wiki (CC BY-NC-SA).
// Запуск: node tools/update-locked-rooms.js
const fs = require('fs');
const path = require('path');

const WIKI = 'https://escapefromtarkov.fandom.com/api.php';
const DATA = 'https://json.tarkov.dev/regular/';
const CONT = { 'weapon box': 'weapon-box', 'pc block': 'pc-block', 'sports bag': 'duffle-bag', 'sport bag': 'duffle-bag', drawer: 'drawer', jacket: 'jacket', safe: 'safe',
  toolbox: 'toolbox', medcase: 'medcase', medbag: 'medbag', 'wooden crate': 'wooden-crate', 'grenade box': 'grenade-box', 'wooden ammo box': 'wooden-ammo-box',
  'dead scav': 'dead-scav', 'technical supply crate': 'technical-supply-crate', 'medical supply crate': 'medical-supply-crate', 'ration supply crate': 'ration-supply-crate',
  'plastic suitcase': 'plastic-suitcase', 'terragroup safe': 'safe', 'pmc body': 'pmc-body' };
// общие слова вместо предмета: «ценности», «медицина»…
const LOOSE = [[/valuables/i, 'valuables'], [/currency|roubles|dollars|euros/i, 'money'], [/provisions/i, 'food'], [/weapon mods/i, 'mods'], [/medical|injectors/i, 'meds'],
  [/electronics|energy elements/i, 'tech'], [/ammo|ammunition/i, 'ammo'], [/^weapons?$|pistols/i, 'weapons'], [/keycards/i, 'keys'], [/info items/i, 'docs'], [/containers|armor/i, 'gear'],
  [/household|building|tools|flammable|others/i, 'other']];
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

const get = async (url, body) => {
  const res = await fetch(url, body ? { method: 'POST', body: new URLSearchParams(body) } : {});
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  return res.json();
};
const title = (url) => (url ? decodeURIComponent(url.split('/wiki/').pop()).replace(/_/g, ' ') : '');

// Предмет «лежит», только если строка начинается с него: «* [[Water]]», «* 4x [[LEDX]]», «* One [[Folder]]».
// Упомянутое по ходу («нужна карта …», «заперт, ключ …») — не лут.
const PLAIN = /^(?:\d+\s*[x×]\s*|(?:one|two|three|four|five|six|multiple|an?)\s+)?\[\[/i;
const VAGUE = /^loose|possible|rare|spawn|location|chance|random|sometimes/i;

// Одна комната: sure — названо прямо, may — «possible», «rare» или место появления, loose — виды лута, cont — контейнеры
function parse(text, idOf) {
  const sure = new Set(), may = new Set(), loose = new Set(), cont = {};
  const vagueAt = []; // «Possible on the gun rack:» относится и ко всем вложенным строкам
  for (const [, stars, line] of text.matchAll(/^(\*+) ?(.+)$/gm)) {
    vagueAt.length = stars.length - 1;
    vagueAt[stars.length - 1] = VAGUE.test(line);
    const links = [...line.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)].map((m) => m[1].trim());
    const vague = vagueAt.some(Boolean), plain = PLAIN.test(line);
    for (const [at, name] of links.entries()) {
      const kind = CONT[name.toLowerCase().replace(/ \(.*/, '')];
      if (kind) {
        const n = /^\W*(\d+)\s*[x×]/i.exec(line), w = /^\W*(\w+)/.exec(line);
        cont[kind] = (cont[kind] || 0) + (n ? Number(n[1]) : (w && WORDS[w[1].toLowerCase()]) || 1);
        continue;
      }
      const group = LOOSE.find(([re]) => re.test(name));
      const id = idOf(name);
      if (id && !(group && group[1] === 'money')) { if (vague) may.add(id); else if (plain && at === 0) sure.add(id); } else if (group) loose.add(group[1]);
    }
  }
  for (const id of sure) may.delete(id);
  const out = {};
  if (sure.size) out.sure = [...sure];
  if (may.size) out.may = [...may];
  if (loose.size) out.loose = [...loose];
  if (Object.keys(cont).length) out.cont = cont;
  return Object.keys(out).length ? out : null;
}

(async () => {
  const [items, en, maps, mapsEn] = await Promise.all(['items', 'items_en', 'maps', 'maps_en'].map((n) => get(DATA + n)));
  const all = Object.values(items.data.items), byId = new Map(all.map((i) => [i.id, i])), byName = new Map();
  for (const i of all) if (!(i.types || []).includes('preset')) for (const t of [title(i.wikiLink), en.data[i.name]]) if (t && !byName.has(t.toLowerCase())) byName.set(t.toLowerCase(), i.id);
  const idOf = (name) => byName.get(name.toLowerCase());
  const mapList = Object.values(maps.data.maps), mapOf = {};
  for (const m of mapList) mapOf[(mapsEn.data[m.name] || m.name).toLowerCase()] = m.normalizedName;

  const pages = new Map();
  for (const m of mapList) for (const l of m.locks || []) { const it = byId.get(l.key); if (it && it.wikiLink) pages.set(title(it.wikiLink), l.key); }
  const names = [...pages.keys()], keys = {};
  for (let i = 0; i < names.length; i += 50) {
    const { query } = await get(WIKI, { action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', format: 'json', formatversion: '2', redirects: '1', titles: names.slice(i, i + 50).join('|') });
    const from = Object.fromEntries([...(query.normalized || []), ...(query.redirects || [])].map((r) => [r.to, r.from]));
    for (const p of query.pages) {
      const key = pages.get(p.title) || pages.get(from[p.title]);
      const text = p.revisions ? p.revisions[0].slots.main.content : '';
      const sect = /\n==\s*Behind the Lock\s*==([\s\S]*?)(?=\n==[^=]|$)/.exec(text);
      if (!key || !sect) continue;
      // у ключа от нескольких карт раздел разбит по картам: ===[[Customs]]===
      const parts = sect[1].replace(/<gallery[\s\S]*?<\/gallery>|\[\[File:[^\]]*\]\]/g, '').split(/\n===+\s*(.*?)\s*===+/);
      const rooms = {};
      let where = '*', buf = { '*': parts[0] };
      for (let k = 1; k < parts.length; k += 2) { where = mapOf[parts[k].replace(/[[\]]/g, '').toLowerCase()] || where; buf[where] = (buf[where] || '') + '\n' + parts[k + 1]; }
      for (const [w, t] of Object.entries(buf)) { const r = parse(t, idOf); if (r) rooms[w] = r; }
      // Раздел без карты относим к карте из «Lock Location»: тот же ключ в данных игры бывает и у чужих замков,
      // например пустые сейфы на Улицах открываются ключом от сейфа на Маяке.
      const lock = /\n==\s*Lock Locations?\s*==([\s\S]*?)(?=\n==[^=]|$)/.exec(text);
      const at = [...new Set([...(lock ? lock[1] : '').matchAll(/\[\[([^\]|]+)/g)].map((m) => mapOf[m[1].trim().toLowerCase()]).filter(Boolean))];
      if (rooms['*'] && at.length) { for (const m of at) rooms[m] = rooms[m] || rooms['*']; delete rooms['*']; }
      if (Object.keys(rooms).length) keys[key] = rooms;
    }
  }
  const sorted = Object.fromEntries(Object.entries(keys).sort(([a], [b]) => (a < b ? -1 : 1)));
  fs.writeFileSync(path.join(__dirname, '..', 'src', 'data', 'locked-rooms.json'), JSON.stringify({ source: 'Escape from Tarkov Wiki, https://escapefromtarkov.fandom.com (CC BY-NC-SA)', keys: sorted }) + '\n');
  console.log(`ключей: ${Object.keys(sorted).length}`);
})().catch((e) => { console.error(e); process.exit(1); });
