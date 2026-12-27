// Собрать базу мест: src/data/places/<карта>.json — двери и ключи, точки появления, документы, выходы, фото.
// Заодно обновляет src/data/danger-zones.json — контуры опасных зон всех карт.
// Запуск после патча: node tools/update-places.js [карта …]     (без карт — все, для которых база уже собрана)
//   --game 1.4.0.0  версия игры, для которой сверены данные (по умолчанию — последняя в списке изменений на вики)
// Источники: json.tarkov.dev (координаты), Escape from Tarkov Wiki через api.php (описания, фото, отметки на карте),
// tarkov-dev-svg-maps (контуры зон). Повторный запуск качает только изменившиеся страницы (.cache/wiki).
// Ничего не додумываем: чего нет в источниках, того нет в базе; что расходится — помечаем.
const fs = require('fs');
const path = require('path');
const wiki = require('./places/wiki');
const { plain, section, byHeading, photos, intro, field, isMap } = require('./places/parse');
const { fitMap, dangerZones, zoneDist } = require('./places/geo');
const BUILDINGS = require('./places/buildings');
const RU = require('./places/ru.json');       // перевод подписей, которых нет на русской вики
const LINKS = require('./places/links.json'); // связи «фото — точка», проверенные глазами по снимку

const OUT = path.join(__dirname, '..', 'src', 'data', 'places');
const ZONES = path.join(__dirname, '..', 'src', 'data', 'danger-zones.json');
const MAPS_JSON = path.join(__dirname, '..', 'src', 'data', 'maps.json');
const SVG = 'https://raw.githubusercontent.com/the-hideout/tarkov-dev-svg-maps/refs/heads/main/';
const NEAR = 3; // метров: отметка вики и точка из игры — одно и то же место

const json = async (url) => { const r = await fetch(url, { headers: wiki.UA }); if (!r.ok) throw new Error(`HTTP ${r.status}: ${url}`); return r.json(); };
const titleOf = (url) => (url ? wiki.norm(decodeURIComponent(url.split('/wiki/').pop())) : '');
const r2 = (v) => Math.round(v * 100) / 100;
const P = (p) => [r2(p.x), r2(p.y), r2(p.z)];
const flat = (a, b) => Math.hypot(a[0] - b[0], a[a.length - 1] - b[b.length - 1]);
const has = (l, id) => (l.items || []).some((i) => (i.id || i) === id);

const CONT = [[/sports? bag/i, 'duffle-bag'], [/weapon (locker|box)/i, 'weapon-box'], [/jacket/i, 'jacket'], [/drawer/i, 'drawer'], [/\bsafe\b/i, 'safe'], [/toolbox/i, 'toolbox'], [/dead scav/i, 'dead-scav']];
const STOP = new Set('a an the on in of at to with it its is and or near next inside under underneath location spawn first second third fourth fifth sixth 1 2 3 4 5 6 7 8 9'.split(' '));
const stem = (w) => w.replace(/(?<=.{4})s$/, '').replace(/(?<=.{4})ed$/, '');
const words = (s) => new Set((s.toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => !STOP.has(w)).map(stem));
// Насколько подпись фото повторяет слова отметки на карте вики (1 — все слова отметки есть в подписи)
const likeness = (note, cap) => { const a = words(note), b = words(cap); if (!a.size) return 0; let n = 0; for (const w of a) if (b.has(w)) n++; return n / a.size; };

const EN_FLOOR = [/first floor/i, /second floor/i, /third floor/i, /fourth floor/i, /fifth floor/i];
const RU_FLOOR = [/(перв\S+|\b1)[- ]?\S{0,2} этаж/i, /(втор\S+|\b2)[- ]?\S{0,2} этаж/i, /(трет\S+|\b3)[- ]?\S{0,2} этаж/i, /(четв[её]рт\S+|\b4)[- ]?\S{0,2} этаж/i, /(пят\S+|\b5)[- ]?\S{0,2} этаж/i];
const floors = (t, list) => list.map((re, i) => (re.test(t || '') ? i + 1 : 0)).filter(Boolean);

async function load() {
  const names = ['maps', 'maps_en', 'items', 'items_en', 'tasks', 'tasks_en'];
  const [maps, mapsEn, items, itemsEn, tasks, tasksEn, pve] = (await Promise.all([...names.map((n) => 'regular/' + n), 'pve/maps'].map((n) => json('https://json.tarkov.dev/' + n)))).map((j) => j.data);
  const all = Object.values(items.items);
  const keys = all.filter((i) => (i.types || []).includes('keys')).map((i) => ({ id: i.id, page: titleOf(i.wikiLink) }));
  return { kinds: Object.fromEntries(Object.values(maps.lootContainers).map((c) => [c.id, c.normalizedName])), maps: Object.values(maps.maps), pve: Object.values(pve.maps), en: { ...mapsEn }, items: items.items, itemsEn, tasks: Object.values(tasks.tasks), tasksEn, keys };
}

// Точки обоих режимов: m = 'pvp' | 'pve', если точка есть только в одном
function both(a, b, pick) {
  const id = (x) => JSON.stringify(pick(x)), inB = new Set((b || []).map(id)), inA = new Set(a.map(id));
  return [...a.map((x) => (b && !inB.has(id(x)) ? { ...x, only: 'pvp' } : x)), ...(b || []).filter((x) => !inA.has(id(x))).map((x) => ({ ...x, only: 'pve' }))];
}

async function buildMap(nn, D, ctx) {
  const m = D.maps.find((x) => x.normalizedName === nn), v = D.pve.find((x) => x.normalizedName === nn);
  const mapEn = D.en[m.name] || m.name;
  const locks = both(m.locks.filter((l) => l.key && l.position), v && v.locks.filter((l) => l.key && l.position), (l) => [l.key, l.position]);
  const loose = both(m.lootLoose, v && v.lootLoose, (l) => [l.position, (l.items || []).map((i) => i.id || i)]);
  const used = new Map(); // файл -> сведения
  const pagesUsed = {}, warn = [];
  const use = (p) => { pagesUsed[p.title] = [p.rev, p.date]; return p.title; };

  // --- вики: отметки интерактивной карты ---
  const imap = ctx.en.get('Map:' + mapEn);
  const im = imap ? JSON.parse(imap.text) : { markers: [], categories: [] };
  if (imap) use(imap);
  const catName = Object.fromEntries(im.categories.map((c) => [c.id, c.name]));
  const marks = im.markers.map((x) => ({ a: x.position, cat: catName[x.categoryId] || '', title: plain(x.popup.title), raw: x.popup.description || '' }));
  const linkOf = (raw) => [...raw.matchAll(/\[\[([^\]|:]+)(?:\|[^\]]*)?\]\]/g)].map((x) => wiki.norm(x[1]));
  const doorMarks = marks.filter((x) => /requires/i.test(x.raw));
  const byPage = Object.fromEntries(D.keys.map((k) => [k.page.toLowerCase(), k.id]));
  const fitPairs = [];
  for (const id of new Set(locks.map((l) => l.key))) {
    const g = locks.filter((l) => l.key === id), a = doorMarks.filter((x) => linkOf(x.raw).some((t) => byPage[t.toLowerCase()] === id));
    if (g.length === 1 && a.length === 1) fitPairs.push({ key: id, a: a[0].a, g: [g[0].position.x, g[0].position.z] });
  }
  const fit = fitMap(fitPairs);
  if (!fit) warn.push('карта вики не совмещается с координатами игры: вторым источником не служит');
  const places = (a) => (fit ? fit.places(a) : []);
  // Есть ли отметка вики рядом с точкой игры. 2 — общий перевод или врезка, проверенная чем-то ещё, кроме самой этой двери
  const seen = (mark, p, own) => { const hit = places(mark.a).find((q) => q.by !== own && Math.hypot(q.g[0] - p[0], q.g[1] - p[2]) <= NEAR); return hit ? (hit.sure ? 2 : 1) : 0; };
  // Отметки вики и точки игры для одного предмета -> пары «ближайший к ближайшему». Сначала по общему переводу, потом по врезкам.
  const pairUp = (mk, spots) => {
    const got = new Map(), busy = new Set();
    for (const direct of [true, false]) {
      const near = [];
      for (const x of mk) if (!got.has(x)) for (const q of places(x.a)) if (!!q.direct === direct) for (const s of spots) if (!busy.has(s)) { const d = Math.hypot(q.g[0] - s.p[0], q.g[1] - s.p[2]); if (d <= NEAR) near.push({ x, s, d, q }); }
      for (const n of near.sort((a, b) => a.d - b.d)) if (!got.has(n.x) && !busy.has(n.s)) { got.set(n.x, n); busy.add(n.s); }
    }
    return got;
  };
  const keyMarks = (id) => marks.filter((x) => /key(card)? spawn/i.test(x.cat) && linkOf(x.raw).some((t) => byPage[t.toLowerCase()] === id)).map((x) => ({ ...x, note: plain(x.raw.replace(/\[\[[^\]]*\]\]/, '')) }));
  const isKey = (i) => D.items[i.id || i] && (D.items[i.id || i].types || []).includes('keys');
  const keyPoints = (id) => loose.filter((l) => l.position && has(l, id) && l.items.filter(isKey).length <= 3);
  const docMarks = {};
  for (const x of marks) { const f = photos(x.raw.replace(/\|center/g, '|300x169px'))[0]; if (f && /docum/i.test(x.cat)) (docMarks[x.cat] = docMarks[x.cat] || []).push({ ...x, f }); }
  const docIds = (cat) => Object.values(D.items).filter((i) => (D.itemsEn[i.name] || '').toLowerCase().startsWith(cat.toLowerCase() + ' (')).map((i) => i.id);
  const docPoints = (id) => loose.filter((l) => l.position && has(l, id));
  // Врезка, которую нашли по одной двери, подтверждается, если с тем же сдвигом на место встаёт и другой предмет
  if (fit) for (const [mk, l] of [...D.keys.map((k) => [keyMarks(k.id), keyPoints(k.id)]), ...Object.entries(docMarks).flatMap(([c, mk]) => docIds(c).map((id) => [mk, docPoints(id)]))]) {
    for (const { q } of pairUp(mk, l.map((x) => ({ p: P(x.position) }))).values()) if (q.by) for (const i of fit.insets) if (i.key === q.by) i.sure = true;
  }

  // --- подписи и фото ---
  const cap = (p, ruMap) => {
    const ru = ruMap && ruMap.get(p.f);
    if (ru && ru.c && /[а-яё]/i.test(ru.c)) return [ru.c];
    if (!p.c) return [''];
    if (RU[p.c]) return [RU[p.c]];
    ctx.untranslated.add(p.c);
    return [p.c, 1]; // 1 — подпись осталась на английском
  };
  const shot = (p, ruMap) => { const f = ctx.files.get(p.f); if (!f) return null; used.set(p.f, f); return [p.f, ...cap(p, ruMap)]; };
  const shots = (list, ruMap) => { const out = []; for (const p of list) { if (isMap(p) || out.some((x) => x[0] === p.f)) continue; const s = shot(p, ruMap); if (s) out.push(s); } return out; };
  const ruPhotos = (en) => { const ru = en.other && ctx.ru.get(en.other); return { ru, map: new Map(ru ? photos(ru.text).map((p) => [p.f, p]) : []) }; };
  const isRu = (s) => /[а-яё]/i.test(s || '');
  const buildingOf = (...texts) => { for (const t of texts) for (const [i, [re]] of (BUILDINGS[nn] || []).entries()) if (re.test(t || '')) return i; return null; };

  // --- ключи: что открывают и где появляются ---
  const keys = [];
  for (const { id, page } of D.keys) {
    const en = ctx.en.get(page), kl = locks.filter((l) => l.key === id);
    const pts = keyPoints(id);
    const pick = (text, name) => { const s = section(text, name), h = byHeading(s); return { here: h[mapEn], head: h[''], any: s }; };
    const kd = en ? pick(en.text, ['Key Locations?']) : {}, ld = en ? pick(en.text, ['Lock Locations?']) : {}, bd = en ? pick(en.text, ['Behind the Lock']) : {};
    const lockText = ld.here || (ld.head && ld.head.includes(mapEn) ? ld.head : '');
    const spawnText = kd.here || '';
    if (!kl.length && !lockText && !pts.length && !photos(spawnText).length) continue;
    const { ru, map: ruMap } = en ? ruPhotos(en) : { map: new Map() };
    const rec = { k: id };
    if (en) rec.w = use(en);
    if (ru) { rec.wr = ru.title; pagesUsed['ru:' + ru.title] = [ru.rev, ru.date]; }
    if (kl.length || lockText) {
      const lp = photos(lockText), b = buildingOf(...intro(lockText), plain(lockText));
      const mk = doorMarks.filter((x) => linkOf(x.raw).some((t) => byPage[t.toLowerCase()] === id));
      const ruText = ru && isRu(field(ru.text, ['usage'])) ? field(ru.text, ['usage']) : ru ? intro(byHeading(section(ru.text, ['Что открывает']))['Улицы Таркова'] || section(ru.text, ['Что открывает'])).filter(isRu)[0] : '';
      const door = { t: ruText || RU[intro(lockText)[0]] || '', pts: kl.map((l) => { const p = P(l.position), s = Math.max(0, ...mk.map((x) => seen(x, p, id))); return { p, s: s === 2 ? 2 : 1, ...(l.only ? { m: l.only } : {}) }; }) };
      if (!door.t && intro(lockText)[0]) { door.t = intro(lockText)[0]; door.en = 1; ctx.untranslated.add(door.t); }
      if (b !== null) door.b = b;
      const ways = shots(lp, ruMap), inside = bd.any && (bd.here || (Object.keys(byHeading(bd.any)).length < 2 && lockText)) ? shots(photos(bd.here || bd.any), ruMap) : [];
      if (ways.length) door.ph = ways;
      if (inside.length) door.in = inside.filter((x) => !ways.some((y) => y[0] === x[0]));
      // этаж в английской и русской статьях: бывает разный
      const fe = floors(intro(lockText)[0], EN_FLOOR), fr = floors(ruText, RU_FLOOR);
      if (fe.length === 1 && fr.length === 1 && fe[0] !== fr[0]) door.x = `этаж: ${fe[0]} в английской статье вики, ${fr[0]} в русской`;
      if (kl.length && en && !lockText) door.x = `tarkov.dev ставит на эту карту дверь под этот ключ, а в статье вики о ключе её нет`;
      if (!kl.length && lockText) door.x = 'вики описывает здесь дверь под этот ключ, а в данных tarkov.dev её нет';
      rec.door = door;
    }
    const sp = photos(spawnText).filter((p) => !isMap(p));
    if (pts.length || sp.length) {
      const mk = keyMarks(id);
      // общие виды (здание, дорога) — не точки: дальше по списку должно быть само место
      const context = (p) => /^(?:the )?(?:building|shopping mall|shelf|pub|store|house)$|^door to|^the .*building|entrance|location$|pegboard underneath|way to/i.test(p.c) || /marked/i.test(p.c);
      const spots = pts.map((l) => ({ p: P(l.position), s: 1, ph: [], ...(l.only ? { m: l.only } : {}) }));
      for (const [x, { s }] of pairUp(mk, spots)) { x.spot = s; s.s = 2; }
      // ключ внутри контейнера: точкой служит сам контейнер нужного вида рядом с отметкой вики
      for (const x of mk) if (!x.spot) {
        const kind = (CONT.find(([re]) => re.test(x.note)) || [])[1], q = kind && places(x.a).find((y) => y.direct);
        const c = q && m.lootContainers.filter((l) => D.kinds[l.lootContainer] === kind).map((l) => [Math.hypot(l.position.x - q.g[0], l.position.z - q.g[1]), l]).sort((a, b) => a[0] - b[0])[0];
        if (c && c[0] <= NEAR) { x.spot = { p: P(c[1].position), s: 2, ph: [], c: c[1].lootContainer }; spots.push(x.spot); }
      }
      const cand = sp.filter((p) => !context(p));
      // 1) подпись фото повторяет слова отметки вики — и ни одна другая пара не подходит так же
      const score = (x, p) => likeness(x.note, p.c);
      for (const x of mk) if (x.spot) {
        const best = cand.map((p) => [score(x, p), p]).sort((a, b) => b[0] - a[0]);
        if (!best.length || best[0][0] < 0.6 || (best[1] && best[1][0] === best[0][0])) continue;
        const rival = mk.filter((y) => y !== x && score(y, best[0][1]) >= best[0][0]);
        if (!rival.length) { x.spot.ph.push(best[0][1]); best[0][1].done = 1; x.spot.how = 'note'; }
      }
      // 2) проверено глазами по снимку
      for (const [f, at] of Object.entries((LINKS[nn] || {})[page] || {})) {
        const p = cand.find((x) => x.f === f && !x.done), s = spots.find((x) => Math.hypot(x.p[0] - at[0], x.p[2] - at[2]) < 1);
        if (p && s) { s.ph.push(p); p.done = 1; s.how = 'eye'; } else if (!p || !s) warn.push(`${page}: связь ${f} больше не подходит`);
      }
      // 3) одно место и в игре, и на вики — ошибиться негде
      const left = cand.filter((p) => !p.done), free = spots.filter((s) => !s.ph.length);
      if (free.length === 1 && left.length && (left.length === 1 || (spots.length === 1 && new Set(left.map((p) => p.g)).size === 1))) { free[0].ph.push(...left); left.forEach((p) => { p.done = 1; }); free[0].how = 'only'; }
      const ruPart = ru ? byHeading(section(ru.text, ['Где найти'])) : {}, ruMapName = Object.keys(ruPart).find((x) => x && ctx.ruMaps[x] === mapEn);
      const ruIntro = ruMapName ? intro(ruPart[ruMapName]).filter(isRu) : [];
      const b0 = buildingOf(plain(spawnText));
      const place = (p) => { const b = buildingOf(p.para, p.c); return b !== null ? b : b0; };
      const spawn = { t: ruIntro.join(' ') || RU[intro(spawnText).join(' ')] || '', pts: [] };
      if (!spawn.t && intro(spawnText).length) { spawn.t = intro(spawnText).join(' '); spawn.en = 1; ctx.untranslated.add(spawn.t); }
      for (const s of spots) spawn.pts.push({ p: s.p, s: s.s, ...(s.c ? { c: s.c } : {}), ...(s.m ? { m: s.m } : {}), ...(s.ph.length ? { ph: shots(s.ph, ruMap), b: place(s.ph[0]) } : { b: null }) });
      // дом точки без фото — дом ближайшей точки этого же ключа, если она рядом
      for (const s of spawn.pts) if (s.b === null) { const n = spawn.pts.filter((x) => x.b !== null && flat(x.p, s.p) < 45).sort((x, y) => flat(x.p, s.p) - flat(y.p, s.p))[0]; s.b = n ? n.b : new Set(cand.map(place)).size === 1 ? place(cand[0]) : null; }
      for (const s of spawn.pts) if (s.b === null) delete s.b;
      // фото, которые не удалось привязать к точке: только здание
      const loosePh = cand.filter((p) => !p.done);
      for (const p of loosePh) { const x = shots([p], ruMap); if (x.length) { const b = place(p); spawn.pts.push({ s: 1, ph: x, ...(b !== null ? { b } : {}) }); } }
      const ways = shots(sp.filter(context), ruMap);
      if (ways.length) spawn.ph = ways;
      const nWiki = cand.length, nGame = pts.length;
      if (nWiki && nGame && loosePh.length) spawn.x = `мест на вики: ${nWiki}, точек в данных tarkov.dev: ${nGame}`;
      if (spawn.pts.length) rec.spawn = spawn;
    }
    if (rec.door || rec.spawn) keys.push(rec);
  }

  // --- общие места, где может выпасть один из многих ключей ---
  const pools = loose.filter((l) => l.position).map((l) => ({ l, k: l.items.map((i) => i.id || i).filter((i) => D.items[i] && (D.items[i].types || []).includes('keys')) })).filter((x) => x.k.length > 3)
    .map(({ l, k }) => { const p = P(l.position); const d = locks.filter((x) => Math.hypot(x.position.x - p[0], x.position.z - p[2]) < 12 && Math.abs(x.position.y - p[1]) < 3).sort((x, y) => flat(P(x.position), p) - flat(P(y.position), p))[0]; return { p, n: k.length, s: 1, ...(d ? { by: d.key } : {}) }; });

  // --- документы: у каждой отметки вики своё фото ---
  const docs = [];
  for (const [cat, mk] of Object.entries(docMarks)) {
    for (const id of docIds(cat)) {
      const spots = docPoints(id).map((l) => ({ p: P(l.position), s: 1, ...(l.only ? { m: l.only } : {}) }));
      if (!spots.length) continue;
      for (const x of mk) x.spot = null;
      for (const [x, { s }] of pairUp(mk, spots)) { x.spot = s; s.x = x; }
      for (const [f, at] of Object.entries((LINKS[nn] || {}).docs || {})) { const x = mk.find((y) => !y.spot && y.f.f === f), s = x && spots.find((y) => !y.x && flat(y.p, at) < 1); if (s) { x.spot = s; s.x = x; s.last = 1; } }
      const left = mk.filter((x) => !x.spot), free = spots.filter((s) => !s.x);
      if (left.length === 1 && free.length === 1 && mk.length === spots.length) { free[0].x = left[0]; free[0].last = 1; left[0].spot = free[0]; }
      for (const s of spots) { const ph = s.x && shots([s.x.f]); docs.push({ i: id, p: s.p, s: s.x && !s.last ? 2 : 1, ...(s.m ? { m: s.m } : {}), ...(ph && ph.length ? { ph } : {}) }); }
      for (const x of mk) if (!x.spot) { const ph = shots([x.f]); warn.push(`${cat}: фото ${x.f.f} не привязано к точке`); if (ph.length) docs.push({ i: id, s: 1, ph }); }
    }
  }

  // --- выходы: фото из таблиц вики ---
  const exits = {}, mp = ctx.en.get(mapEn), rows = [];
  if (mp) {
    use(mp);
    for (const [kind, names] of [['extract', ['Extractions?']], ['transit', ['Transits?']]]) for (const row of section(mp.text, names).split(/\n\|-/).slice(1)) {
      const nm = /style="text-align: left;?"\s*\|\s*([^\n]+)/.exec(row), ph = photos(row).filter((p) => /\.(png|jpe?g)$/i.test(p.f) && !/icon|note|roubles/i.test(p.f));
      if (nm) rows.push({ kind, n: plain(nm[1]), ph });
    }
    const same = (a, b) => a.toLowerCase().replace(/[^a-z]/g, '') === b.toLowerCase().replace(/[^a-z]/g, '');
    for (const e of [...m.extracts.map((x) => ({ id: x.name, n: D.en[x.name] || x.name, p: x.position, o: x.outline, kind: 'extract' })), ...m.transits.map((x) => ({ id: x.description, n: D.en[x.description] || '', p: x.position, o: x.outline, kind: 'transit' }))]) {
      const row = rows.find((r) => r.kind === e.kind && same(r.n, e.n)); if (row) row.used = 1;
      const mk = marks.filter((x) => /PMC|Scav|Transit|Extract/i.test(x.cat) && same(x.title, e.n)), p = [e.p.x, e.p.y, e.p.z];
      // выход — зона, а не точка: расстояние считаем до её контура. Отметка на врезке верхнего этажа без проверенного сдвига ничего не доказывает
      const d = Math.min(...mk.flatMap((x) => places(x.a).filter((q) => q.sure).map((q) => zoneDist(e.o, q.g, p))));
      const known = mk.length && !mk.some((x) => fit && fit.nearInset(x.a));
      const ph = row ? shots(row.ph) : [];
      if (!row && !mk.length) continue;
      exits[e.id] = { s: d <= 10 ? 2 : 1, ...(ph.length ? { ph } : {}), ...(known && Number.isFinite(d) && d > 25 ? { x: `на карте вики выход отмечен в ${Math.round(d)} м от зоны tarkov.dev` } : {}) };
    }
  }

  // --- квесты: фото из раздела Guide ---
  const quests = {};
  for (const t of D.tasks) {
    const here = t.objectives.filter((o) => (o.zones || []).some((z) => z.map === m.id) || (o.possibleLocations || []).some((z) => z.map === m.id));
    if (!here.length) continue;
    const en = ctx.en.get(titleOf(t.wikiLink)); if (!en) continue;
    const { ru, map: ruMap } = ruPhotos(en), all = photos(section(en.text, ['Guide'])).filter((p) => !/icon/i.test(p.f) && !isMap(p));
    // подпись из абзаца над галереей, если своей нет («First spawn» и описание места под заголовком)
    const say = (p) => { if (p.c) return p; const r = ruMap.get(p.f); if (r && !r.c && isRu(r.para) && r.head) ruMap.set(p.f, { ...r, c: r.para }); return p.head && p.para ? { ...p, c: p.para } : p; };
    const list = shots(all.map(say), ruMap);
    if (!list.length) continue;
    const spot = (p) => /spawn/i.test(p.c + ' ' + p.head), nPh = new Set(all.filter(spot).map((p) => p.head + '|' + (p.c || p.head))).size;
    const find = here.filter((o) => (o.possibleLocations || []).length), nPos = find.reduce((a, o) => a + o.possibleLocations.filter((l) => l.map === m.id).reduce((b, l) => b + l.positions.length, 0), 0);
    use(en); if (ru) pagesUsed['ru:' + ru.title] = [ru.rev, ru.date];
    const text = ru ? intro(section(ru.text, ['Выполнение'])).filter(isRu)[0] || '' : '';
    quests[t.id] = { w: en.title, ...(ru ? { wr: ru.title } : {}), ...(text ? { t: text } : {}), ph: list, ...(nPos && nPh && nPh !== nPos ? { x: `мест на вики: ${nPh}, точек в данных tarkov.dev: ${nPos}` } : {}) };
  }

  // --- отчёт ---
  const S = (l) => l.filter((x) => x.p), door = keys.filter((k) => k.door), spawn = keys.filter((k) => k.spawn), sp = spawn.flatMap((k) => k.spawn.pts);
  const report = {
    keys: door.length, keysPhoto: door.filter((k) => k.door.ph).length, doors: door.reduce((a, k) => a + k.door.pts.length, 0), doors2: door.reduce((a, k) => a + k.door.pts.filter((p) => p.s === 2).length, 0),
    spawnKeys: spawn.length, spots: S(sp).length, spots2: S(sp).filter((p) => p.s === 2).length, spotsPhoto: S(sp).filter((p) => p.ph).length, photoNoSpot: sp.length - S(sp).length,
    docs: S(docs).length, docsPhoto: S(docs).filter((d) => d.ph).length, docs2: docs.filter((d) => d.s === 2).length,
    exits: m.extracts.length + m.transits.length, exitsPhoto: [...m.extracts.map((e) => e.name), ...m.transits.map((e) => e.description)].filter((e) => exits[e] && exits[e].ph).length,
    quests: D.tasks.filter((t) => t.objectives.some((o) => [...(o.zones || []), ...(o.possibleLocations || [])].some((z) => z.map === m.id))).length, questsPhoto: Object.keys(quests).length,
    zones: (ctx.zones[nn] || []).length, photos: used.size, fit: fit ? { doors: fit.used, of: fit.total, max: r2(fit.max) } : null,
    missing: [
      ...door.filter((k) => !k.door.ph).map((k) => ['key', k.k]), ...door.filter((k) => !k.door.pts.length).map((k) => ['point', k.k]),
      ...spawn.filter((k) => S(k.spawn.pts).some((p) => !p.ph)).map((k) => ['spot', k.k, S(k.spawn.pts).filter((p) => !p.ph).length]),
      ...m.extracts.filter((e) => !(exits[e.name] && exits[e.name].ph)).map((e) => ['exit', e.name]),
    ],
    conflicts: keys.filter((k) => (k.door && k.door.x) || (k.spawn && k.spawn.x)).length + Object.values(exits).filter((e) => e.x).length + Object.values(quests).filter((q) => q.x).length,
  };
  if (rows.some((r) => !r.used)) warn.push('на вики есть, в данных игры нет: ' + rows.filter((r) => !r.used).map((r) => r.n).join(', '));
  return {
    map: nn, title: mapEn, checked: ctx.today, game: ctx.game, buildings: (BUILDINGS[nn] || []).map((b) => b[1]), keys, pools, docs, exits, quests,
    photos: Object.fromEntries([...used].sort(([a], [b]) => (a < b ? -1 : 1))), pages: Object.fromEntries(Object.entries(pagesUsed).sort(([a], [b]) => (a < b ? -1 : 1))), report, warn,
  };
}

// Контуры опасных зон всех карт. Нарисованы на схемах SVG по игре, в отличие от прямоугольников tarkov.dev
async function zonesOfAll() {
  const out = {}, was = fs.existsSync(ZONES) ? JSON.parse(fs.readFileSync(ZONES, 'utf8')) : {};
  for (const m of JSON.parse(fs.readFileSync(MAPS_JSON, 'utf8')).flatMap((g) => g.maps)) {
    if (m.projection !== 'interactive' || !m.svgPath) continue;
    const r = await fetch(SVG + path.basename(m.svgPath));
    if (!r.ok) { console.log(`Внимание: схема ${m.key} не скачалась (HTTP ${r.status}), контуры зон прежние`); if (was[m.key]) out[m.key] = was[m.key]; continue; }
    const z = dangerZones(await r.text(), m.svgBounds || m.bounds, m.coordinateRotation);
    if (z === null) console.log(`Внимание: на схеме ${m.key} есть зоны, но карта повёрнута — контуры не перенесены`);
    else if (z.length) out[m.key] = z;
  }
  const text = '{\n' + Object.entries(out).map(([k, l]) => `${JSON.stringify(k)}:[\n${l.map((z) => JSON.stringify(z)).join(',\n')}\n]`).join(',\n') + '\n}\n';
  const same = fs.existsSync(ZONES) && fs.readFileSync(ZONES, 'utf8') === text;
  if (!same) fs.writeFileSync(ZONES, text);
  console.log(`Контуры опасных зон${same ? ' (без изменений)' : ''}: ${Object.entries(out).map(([k, l]) => `${k} ${l.length}`).join(', ')}`);
  return out;
}

// Что поменялось против прошлой сборки
function changes(was, now) {
  if (!was) return ['собрана впервые'];
  const out = [], cmp = (name, a, b) => { const A = new Map(a), B = new Map(b); const add = [...B.keys()].filter((k) => !A.has(k)).length, del = [...A.keys()].filter((k) => !B.has(k)).length, ch = [...B].filter(([k, x]) => A.has(k) && A.get(k) !== x).length; if (add + del + ch) out.push(`${name}: +${add} −${del} изменено ${ch}`); };
  const s = (x) => JSON.stringify(x);
  cmp('ключи', was.keys.map((k) => [k.k, s(k)]), now.keys.map((k) => [k.k, s(k)]));
  cmp('документы', was.docs.map((d) => [s([d.i, d.p]), s(d)]), now.docs.map((d) => [s([d.i, d.p]), s(d)]));
  for (const k of ['exits', 'quests', 'photos']) cmp({ exits: 'выходы', quests: 'квесты', photos: 'фото' }[k], Object.entries(was[k]).map(([a, b]) => [a, s(b)]), Object.entries(now[k]).map(([a, b]) => [a, s(b)]));
  return out;
}
// По записи на строку: так видно, что изменилось между версиями
const lines = (o) => '{\n' + Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}:` + (Array.isArray(v) && v.length && typeof v[0] === 'object' ? '[\n' + v.map((x) => JSON.stringify(x)).join(',\n') + '\n]' : v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 4 ? '{\n' + Object.entries(v).map(([a, b]) => JSON.stringify(a) + ':' + JSON.stringify(b)).join(',\n') + '\n}' : JSON.stringify(v))).join(',\n') + '\n}\n';

(async () => {
  const args = process.argv.slice(2), gi = args.indexOf('--game'), given = gi >= 0 ? args.splice(gi, 2)[1] : null;
  fs.mkdirSync(OUT, { recursive: true });
  const list = args.length ? args : fs.readdirSync(OUT).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  const D = await load();
  for (const nn of list) if (!D.maps.some((m) => m.normalizedName === nn)) throw new Error('нет такой карты: ' + nn);
  const maps = list.map((nn) => D.maps.find((m) => m.normalizedName === nn)), names = maps.map((m) => D.en[m.name] || m.name);
  const quests = D.tasks.filter((t) => t.objectives.some((o) => [...(o.zones || []), ...(o.possibleLocations || [])].some((z) => maps.some((m) => m.id === z.map)))).map((t) => titleOf(t.wikiLink));
  const en = await wiki.pages('en', ['Changelog', ...names, ...names.map((n) => 'Map:' + n), ...D.keys.map((k) => k.page), ...quests]);
  const ru = await wiki.pages('ru', [...en.values()].map((p) => p.other).filter(Boolean));
  const version = given || (/^==\s*(?:Patch )?(\d+\.\d+\.\d+\.\d+)/m.exec((en.get('Changelog') || {}).text || '') || [])[1] || '';
  const ruMaps = {}; // названия карт на русской вики
  for (const m of await wiki.pages('en', D.maps.map((x) => D.en[x.name] || x.name))) if (m[1].other) ruMaps[m[1].other] = m[0];
  const need = new Set();
  for (const p of en.values()) if (p.title !== 'Changelog') {
    const raw = p.title.startsWith('Map:') ? JSON.parse(p.text).markers.map((x) => x.popup.description || '').join('\n').replace(/\|center/g, '|300x169px') : p.text;
    for (const x of photos(raw)) if (!isMap(x)) need.add(x.f);
  }
  const files = await wiki.files([...need]);
  const ctx = { en, ru, files, ruMaps, game: version, today: new Date().toISOString().slice(0, 10), untranslated: new Set(), zones: await zonesOfAll() };
  for (const nn of list) {
    const file = path.join(OUT, nn + '.json'), was = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    const { warn, ...now } = await buildMap(nn, D, ctx), r = now.report;
    fs.writeFileSync(file, lines(now));
    console.log(`\n=== ${nn} · игра ${version} ===`);
    console.log(`Изменения: ${changes(was, now).join('; ') || 'нет'}`);
    console.log(`Ключи с дверями: ${r.keys} (дверей ${r.doors}, подтверждены двумя источниками ${r.doors2}), с фото ${r.keysPhoto}`);
    console.log(`Точки появления ключей: ${r.spots} у ${r.spawnKeys} ключей, двумя источниками ${r.spots2}, со своим фото ${r.spotsPhoto}; фото без точной точки ${r.photoNoSpot}`);
    console.log(`Документы: ${r.docs}, с фото ${r.docsPhoto}, двумя источниками ${r.docs2}`);
    console.log(`Выходы и переходы: ${r.exits}, с фото ${r.exitsPhoto}. Квесты: ${r.quests}, с фото ${r.questsPhoto}. Контуров зон: ${r.zones}. Всего фото: ${r.photos}`);
    if (r.fit) console.log(`Карта вики совмещена по ${r.fit.doors} дверям из ${r.fit.of}, ошибка не больше ${r.fit.max} м (остальные двери на врезках верхних этажей)`);
    const nm = (id) => D.itemsEn[(D.items[id] || {}).name] || D.en[id] || id;
    for (const [k, t] of [['key', 'Нет фото двери'], ['point', 'Нет координат двери'], ['spot', 'Точки без фото'], ['exit', 'Выходы без фото']]) { const l = r.missing.filter((x) => x[0] === k); if (l.length) console.log(`${t}: ${l.map((x) => nm(x[1]) + (x[2] ? ` (${x[2]})` : '')).join(', ')}`); }
    for (const k of now.keys) for (const x of [k.door, k.spawn]) if (x && x.x) console.log(`Противоречие, ${nm(k.k)}: ${x.x}`);
    for (const w of warn) console.log('Внимание: ' + w);
  }
  if (ctx.untranslated.size) { console.log(`\nБез русской подписи: ${ctx.untranslated.size}. Переводы — в tools/places/ru.json`); if (process.env.SHOW) console.log(JSON.stringify([...ctx.untranslated], null, 1)); }
  console.log(`\nЗапросов к вики: ${wiki.stat.requests}, скачано заново: ${wiki.stat.downloaded}, без изменений: ${wiki.stat.same}`);
})().catch((e) => { console.error(e); process.exit(1); });
