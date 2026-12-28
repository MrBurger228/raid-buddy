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
const { fitMap, localFit, dangerZones, zoneDist } = require('./places/geo');
const BUILDINGS = require('./places/buildings');
const RU = require('./places/ru.json');       // перевод подписей, которых нет на русской вики
const LINKS = require('./places/links.json'); // связи «фото — точка», проверенные глазами по снимку

const OUT = path.join(__dirname, '..', 'src', 'data', 'places');
const ZONES = path.join(__dirname, '..', 'src', 'data', 'danger-zones.json');
const MAPS_JSON = path.join(__dirname, '..', 'src', 'data', 'maps.json');
const SVG = 'https://raw.githubusercontent.com/the-hideout/tarkov-dev-svg-maps/refs/heads/main/';
const NEAR = 3, FAR = 12; // метров: отметка вики и точка игры — одно место, если ближе NEAR или ближе FAR и других таких рядом нет (карта вики местами растянута)

const json = async (url) => { const r = await fetch(url, { headers: wiki.UA }); if (!r.ok) throw new Error(`HTTP ${r.status}: ${url}`); return r.json(); };
const titleOf = (url) => (url ? wiki.norm(decodeURIComponent(url.split('/wiki/').pop())) : '');
const r2 = (v) => Math.round(v * 100) / 100;
const P = (p) => [r2(p.x), r2(p.y), r2(p.z)];
const isIcon = (p) => /icon|иконк|\.gif$/i.test(p.f);
const baseMap = (x) => x.normalizedName.replace(/-21$|^night-/, ''); // ночной Завод и Эпицентр 21+ — те же места
const flat = (a, b) => Math.hypot(a[0] - b[0], a[a.length - 1] - b[b.length - 1]);
const has = (l, id) => (l.items || []).some((i) => (i.id || i) === id);

const CONT = [[/sports? bag/i, 'duffle-bag'], [/weapon (locker|box)/i, 'weapon-box'], [/jacket/i, 'jacket'], [/drawer/i, 'drawer'], [/\bsafe\b/i, 'safe'], [/toolbox/i, 'toolbox'], [/dead scav/i, 'dead-scav']];
// Виды ящиков: отметка на карте вики -> контейнер игры. По ним проверяем, куда на самом деле попадает отметка
const CRATES = [[/^sports bag/i, 'duffle-bag'], [/^weapon box/i, 'weapon-box'], [/^jacket/i, 'jacket'], [/^drawer/i, 'drawer'], [/^safe/i, 'safe'], [/^toolbox/i, 'toolbox'], [/^dead (scav|body)/i, 'dead-scav'], [/^medcase/i, 'medcase'], [/^medbag/i, 'medbag'], [/^computer/i, 'pc-block'], [/^grenade box/i, 'grenade-box'], [/^wooden crate/i, 'wooden-crate'], [/^cash register/i, 'cash-register'], [/^ammo box/i, 'wooden-ammo-box'], [/^suitcase/i, 'plastic-suitcase']];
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
  // Эпицентр 21+ — та же карта, но дверей под ключ на ней больше
  const senior = D.maps.find((x) => x.normalizedName === nn + '-21');
  if (senior) locks.push(...senior.locks.filter((l) => l.key && l.position && !locks.some((x) => x.key === l.key && flat(P(x.position), P(l.position)) < 1)).map((l) => ({ ...l, only: '21' })));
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
    if (g.length === 1 && a.length === 1) fitPairs.push({ key: id, a: a[0].a, g: [g[0].position.x, g[0].position.z], y: g[0].position.y });
  }
  const same = (a, b) => a.toLowerCase().replace(/[^a-z]/g, '') === b.toLowerCase().replace(/[^a-z]/g, '');
  const ways = [...m.extracts.map((x) => ({ id: x.name, n: D.en[x.name] || x.name, p: x.position, o: x.outline, kind: 'extract' })), ...m.transits.map((x) => ({ id: x.description, n: D.en[x.description] || '', p: x.position, o: x.outline, kind: 'transit' }))];
  const wayMarks = (e) => marks.filter((x) => /PMC|Scav|Transit|Extract/i.test(x.cat) && same(x.title, e.n));
  // документы: на карте вики это отметка с фото, сезон — в названии отметки или её вида («User S1»)
  const docMarks = {};
  for (const x of marks) {
    const f = photos(x.raw.replace(/\|center/g, '|300x169px'))[0], season = /\(Season \d+\)/.test(x.title) ? '' : (/\bS(\d+)$/.exec(x.cat) || [])[1];
    if (f && /docum|personnel files|blueprints/i.test(x.title)) { const t = x.title + (season ? ` (Season ${season})` : ''); (docMarks[t.toLowerCase()] = docMarks[t.toLowerCase()] || []).push({ ...x, f }); }
  }
  const docIds = (title) => Object.values(D.items).filter((i) => (D.itemsEn[i.name] || '').toLowerCase() === title).map((i) => i.id);
  const docPoints = (id) => loose.filter((l) => l.position && has(l, id));
  const fit = fitMap(fitPairs, ways.map((e) => [e, wayMarks(e)]).filter(([, l]) => l.length === 1).map(([e, l]) => ({ a: l[0].a, g: [e.p.x, e.p.z] })),
    Object.entries(docMarks).flatMap(([t, mk]) => docIds(t).map((id) => ({ a: mk.map((x) => x.a), g: docPoints(id).map((l) => [l.position.x, l.position.z]) }))));
  if (!fit) warn.push('карта вики не совмещается с координатами игры: вторым источником не служит');
  // Соседи каждой отметки: ящики, двери и документы, которые есть и на карте вики, и в игре
  const mates = [], spotsOf = {}, put = (kind, p) => (spotsOf[kind] = spotsOf[kind] || []).push(P(p));
  for (const l of m.lootContainers) put(D.kinds[l.lootContainer], l.position);
  for (const x of marks) { const c = CRATES.find(([re]) => re.test(x.cat)); if (c) mates.push({ a: x.a, kind: c[1] }); }
  for (const p of fitPairs) { mates.push({ a: p.a, kind: p.key }); put(p.key, { x: p.g[0], y: p.y, z: p.g[1] }); }
  for (const [t, mk] of Object.entries(docMarks)) for (const id of docIds(t)) { mates.push(...mk.map((x) => ({ a: x.a, kind: id }))); for (const l of docPoints(id)) put(id, l.position); }
  const local = fit ? localFit(fit, mates, spotsOf) : () => null;
  const places = (a) => {
    if (!fit) return [];
    const l = local(a);
    if (l && l.inset) return [{ g: l.g, y: l.y, sure: true, local: true }];
    return [...(l ? [{ g: l.g, y: l.y, sure: true, local: true }] : []), ...fit.places(a)];
  };
  // Есть ли отметка вики рядом с точкой игры. 2 — общий перевод или врезка, проверенная чем-то ещё, кроме самой этой двери
  const seen = (mark, p, own) => { const hit = places(mark.a).find((q) => q.by !== own && Math.hypot(q.g[0] - p[0], q.g[1] - p[2]) <= NEAR); return hit ? (hit.sure ? 2 : 1) : 0; };
  // Отметки вики и точки игры для одного предмета -> пары «ближайший к ближайшему». Сначала по общему переводу, потом по врезкам.
  const pairUp = (mk, spots) => {
    const got = new Map(), busy = new Set(), take = (n) => { if (!got.has(n.x) && !busy.has(n.s)) { got.set(n.x, n); busy.add(n.s); } };
    const gap = (q, s) => Math.hypot(q.g[0] - s.p[0], q.g[1] - s.p[2]);
    const pairs = (ok) => mk.filter((x) => !got.has(x)).flatMap((x) => places(x.a).filter(ok).flatMap((q) => spots.filter((s) => !busy.has(s)).map((s) => ({ x, s, d: gap(q, s), q })))).sort((a, b) => a.d - b.d);
    for (const ok of [(q) => q.local, (q) => q.direct, (q) => !q.local && !q.direct]) for (const n of pairs(ok)) if (n.d <= NEAR) take(n);
    // карта вики местами растянута: пара годится и на FAR метрах, если вдвое с лишним ближе любой другой такой же
    const far = pairs((q) => q.local || q.direct);
    for (const n of far) if (n.d <= FAR && !far.some((o) => o !== n && (o.x === n.x) !== (o.s === n.s) && o.d < Math.max(n.d * 2.5, 8)) && !spots.some((s) => s !== n.s && gap(n.q, s) < n.d * 1.5)) take(n);
    return got;
  };
  const inBox = (id) => { const en = ctx.en.get(D.keys.find((k) => k.id === id).page); return !!en && /key cabinet/i.test(byHeading(section(en.text, ['Key Locations?']))[mapEn] || ''); }; // ключница: на карте вики она одна на все ключи
  const keyMarks = (id) => marks.filter((x) => /spawn|^key|torch/i.test(x.cat) && (linkOf(x.raw).some((t) => byPage[t.toLowerCase()] === id) || (/^key box/i.test(x.title) && inBox(id)))).map((x) => ({ ...x, note: /^key box/i.test(x.title) ? 'key cabinet' : plain(x.raw.replace(/\[\[[^\]]*\]\]/, '')) }));
  const isKey = (i) => D.items[i.id || i] && (D.items[i.id || i].types || []).includes('keys');
  const keyPoints = (id) => loose.filter((l) => l.position && has(l, id) && l.items.filter(isKey).length <= 3);
  // Врезка, которую нашли по одной двери, подтверждается, если с тем же сдвигом на место встаёт и другой предмет
  if (fit) for (const [mk, l] of [...D.keys.map((k) => [keyMarks(k.id), keyPoints(k.id)]), ...Object.entries(docMarks).flatMap(([c, mk]) => docIds(c).map((id) => [mk, docPoints(id)]))]) {
    for (const { q } of pairUp(mk, l.map((x) => ({ p: P(x.position) }))).values()) if (q.by) for (const i of fit.insets) if (i.key === q.by) i.sure = true;
  }

  // --- подписи и фото ---
  const cap = (p, ruMap) => {
    const ru = ruMap && ruMap.get(p.f);
    if (ru && ru.c && /[а-яё]/i.test(ru.c)) return [ru.c];
    if (!p.c) return [''];
    if (isRu(p.c)) return [p.c];
    if (RU[p.c]) return [RU[p.c]];
    ctx.untranslated.add(p.c);
    return [p.c, 1]; // 1 — подпись осталась на английском
  };
  const shot = (p, ruMap) => { const f = ctx.files.get(p.f); if (!f) return null; used.set(p.f, f); return [p.f, ...cap(p, ruMap)]; };
  const shots = (list, ruMap) => { const out = []; for (const p of list) { if (isMap(p) || out.some((x) => x[0] === p.f)) continue; const s = shot(p, ruMap); if (s) out.push(s); } return out; };
  const ruPhotos = (en) => { const ru = en.other && ctx.ru.get(en.other); return { ru, map: new Map(ru ? photos(ru.text).map((p) => [p.f, p]) : []) }; };
  // подраздел этой карты в русской статье
  const ruHere = (ru, name) => { const h = byHeading(section(ru.text, [name])), k = Object.keys(h).find((x) => x && ctx.ruMaps[x] === mapEn); return k ? h[k] : ''; };
  // Свои фото русской статьи для этой карты. only — предмет нужен только на этой карте: тогда годится и раздел без подразделов карт
  const ruOwn = (ru, name, only, have) => {
    if (!ru) return [];
    const h = byHeading(section(ru.text, [name])), text = ruHere(ru, name) || (only ? Object.entries(h).filter(([k]) => !ctx.ruMaps[k]).map(([, t]) => t).join('\n') : '');
    // снимки лута на русской вики без подписи: что это лут, сказано в имени файла («… key 226 loot 7.png»)
    return photos(text).filter((p) => !isMap(p) && !isIcon(p) && !have.some((x) => x.f === p.f)).map((p) => (!p.c && /[ (_]loot\b/i.test(p.f.replace(/_/g, ' ')) ? { ...p, c: 'Здесь может лежать лут' } : p));
  };
  const isRu = (s) => /[а-яё]/i.test(s || '');
  const PLACES = BUILDINGS[nn] || [];
  // Здание по координате: ближайшее из тех, в чей круг попала точка
  const buildingAt = (p) => { const l = PLACES.map(([, , at], i) => ({ i, d: at ? Math.hypot(at[0] - p[0], at[1] - p[p.length - 1]) / at[2] : 9 })).filter((x) => x.d <= 1).sort((a, b) => a.d - b.d)[0]; return l ? l.i : null; };
  const buildingOf = (...texts) => { for (const t of texts) for (const [i, [re]] of (BUILDINGS[nn] || []).entries()) if (re.test(t || '')) return i; return null; };

  // Общие виды (здание, дорога) — не точки: дальше по списку должно быть само место
  const context = (p) => /^(?:the )?(?:building|shopping mall|shelf|pub|store|house)$|^door to|^the .*building|entrance|location$|pegboard underneath|way to/i.test(p.c) || /marked/i.test(p.c);
  // Одно место на вики — это либо одно фото, либо абзац со всеми его фото. Выбираем то, что ближе к числу отметок на карте
  const unitsOf = (list, count) => {
    const single = list.filter((p) => !context(p)), groups = [...new Set(list.map((p) => p.g))].map((g) => list.filter((p) => p.g === g));
    const many = groups.length > 1, byGroup = groups.every((g) => g.length === 1) || Math.abs(groups.length - count) <= Math.abs(single.length - count);
    return byGroup ? groups.map((ph) => ({ ph, text: [ph[0].head, ph[0].para, ...ph.map((p) => p.c)].join(' ') })) : single.map((p) => ({ ph: [p], text: many ? p.para + ' ' + p.c : p.c || p.para }));
  };
  // Подписи мест на схеме («Warehouse 7»): если описание называет место, точка должна быть рядом с ним
  const tokens = (t) => (t.toLowerCase().match(/[a-z]+|\d+/g) || []);
  const labels = (ctx.labels[nn] || []).map((l) => ({ w: tokens(l.text), p: l.position.map(Number) })).filter((l) => l.w.length);
  // Номера комнат берём из дверей: «west wing room 306» в описании — это место за дверью 306
  for (const l of locks) { const t = (D.keys.find((k) => k.id === l.key) || {}).page || ''; if (/\d{3}/.test(t) && !/safe/.test(t)) labels.push({ w: tokens(t.replace(/health resort|key|office|marked/gi, '')), p: [l.position.x, l.position.z], room: l.position.y }); }
  const nearby = (p, text) => {
    const t0 = new Set(tokens(text)), rooms = labels.filter((l) => l.room !== undefined && l.w.every((w) => t0.has(w)));
    if (rooms.length) return rooms.some((l) => Math.hypot(l.p[0] - p[0], l.p[1] - p[2]) < 9 && (p[1] === null || Math.abs(l.room - p[1]) < 2.5)) ? 0.7 : -0.6;
    const b = PLACES.find(([re, , at]) => at && re.test(text));
    if (b) { const d = Math.hypot(b[2][0] - p[0], b[2][1] - p[2]); return d <= b[2][2] ? 0.5 : d > b[2][2] + 40 ? -0.6 : 0; }
    const t = t0, named = labels.filter((l) => l.room === undefined && (l.w.length > 1 || l.w[0].length > 4) && l.w.every((w) => t.has(w)));
    if (!named.length) return 0;
    const d = Math.min(...named.map((l) => Math.hypot(l.p[0] - p[0], l.p[1] - p[2])));
    return d < 45 ? 0.45 : d > 90 && named.some((l) => l.w.length > 1) ? -0.6 : 0;
  };

  // --- ключи: что открывают и где появляются ---
  const keys = [];
  for (const { id, page } of D.keys) {
    const en = ctx.en.get(page), kl = locks.filter((l) => l.key === id);
    const pts = keyPoints(id);
    const pick = (text, name) => { const s = section(text, name), h = byHeading(s); return { here: h[mapEn], head: h[''], any: s }; };
    const kd = en ? pick(en.text, ['Key Locations?', 'Locations?']) : {}, ld = en ? pick(en.text, ['Lock Locations?']) : {}, bd = en ? pick(en.text, ['Behind the Lock']) : {};
    // Общий текст «где замок»: годится, если первая фраза говорит об этой карте, а не о другой
    const say1 = intro(ld.head || '')[0] || '', names = (t) => ctx.mapNames.filter((n) => new RegExp(`\\b${n}\\b`).test(t));
    const lockText = ld.here || (names(say1).includes(mapEn) || (kl.length && ld.head && !names(say1).length) ? ld.head : '');
    const inHead = names(kd.head || ''), onlyHere = new Set(D.maps.filter((x) => x.locks.some((l) => l.key === id)).map(baseMap)).size < 2;
    const spawnText = kd.here || (inHead.length === 1 && inHead[0] === mapEn ? kd.head : '');
    if (!kl.length && !lockText && !pts.length && !photos(spawnText).length) continue;
    const { ru, map: ruMap } = en ? ruPhotos(en) : { map: new Map() };
    const rec = { k: id };
    if (en) rec.w = use(en);
    if (ru) { rec.wr = ru.title; pagesUsed['ru:' + ru.title] = [ru.rev, ru.date]; }
    if (kl.length || lockText) {
      const lp = photos(lockText), b = buildingOf(...intro(lockText), plain(lockText));
      const mk = doorMarks.filter((x) => linkOf(x.raw).some((t) => byPage[t.toLowerCase()] === id));
      const nothing = /^(Ничего|Нет)\.?$/, ruText = ru && nothing.test(field(ru.text, ['usage'])) ? '' : ru && isRu(field(ru.text, ['usage'])) ? field(ru.text, ['usage']) : ru ? intro(ruHere(ru, 'Что открывает') || section(ru.text, ['Что открывает'])).filter(isRu)[0] : '';
      const say = (intro(lockText)[0] || '').replace(/^None\.$/, ''), door = { t: ruText || RU[say] || '', pts: kl.map((l) => { const p = P(l.position), s = Math.max(0, ...mk.map((x) => seen(x, p, id))); return { p, s: s === 2 ? 2 : 1, ...(l.only ? { m: l.only } : {}) }; }) };
      if (!door.t && say) { door.t = say; door.en = 1; ctx.untranslated.add(door.t); }
      const at = b !== null ? b : door.pts.length ? buildingAt(door.pts[0].p) : null;
      if (at !== null) door.b = at;
      const back = bd.any && (bd.here || (Object.keys(byHeading(bd.any)).length < 2 && lockText)) ? photos(bd.here || bd.any) : [];
      const ruWays = ruOwn(ru, 'Что открывает', onlyHere, [...lp, ...back]), ruBack = ruOwn(ru, 'Чем полезен', onlyHere, [...lp, ...back, ...ruWays]);
      const ways = shots([...lp, ...ruWays], ruMap), inside = shots([...back, ...ruBack], ruMap);
      if (ways.length) door.ph = ways;
      if (inside.length) door.in = inside.filter((x) => !ways.some((y) => y[0] === x[0]));
      // этаж в английской и русской статьях: бывает разный
      const fe = floors(intro(lockText)[0], EN_FLOOR), fr = floors(ruText, RU_FLOOR);
      if (fe.length === 1 && fr.length === 1 && fe[0] !== fr[0]) door.x = `этаж: ${fe[0]} в английской статье вики, ${fr[0]} в русской`;
      if (kl.length && en && !lockText) door.x = `tarkov.dev ставит на эту карту дверь под этот ключ, а в статье вики о ключе её нет`;
      if (!kl.length && lockText) door.x = 'вики описывает здесь замок под этот ключ, а в данных tarkov.dev его нет';
      rec.door = door;
    }
    const spEn = photos(spawnText).filter((p) => !isMap(p)), sp = spEn.length ? spEn : ruOwn(ru, 'Где найти', onlyHere, []);
    if (pts.length || sp.length) {
      const mk = keyMarks(id);
      const spots = pts.map((l) => ({ p: P(l.position), s: 1, ...(l.only ? { m: l.only } : {}) }));
      for (const [x, { s }] of pairUp(mk, spots)) { x.spot = s; s.x = x; s.s = 2; }
      for (const x of mk) if (!x.spot) {
        // ключ внутри контейнера: точкой служит сам контейнер нужного вида рядом с отметкой вики
        const kind = (CONT.find(([re]) => re.test(x.note)) || [])[1], q = places(x.a).find((y) => y.local) || (kind && places(x.a).find((y) => y.direct));
        const c = q && kind && m.lootContainers.filter((l) => D.kinds[l.lootContainer] === kind).map((l) => [Math.hypot(l.position.x - q.g[0], l.position.z - q.g[1]), l]).sort((u, v) => u[0] - v[0])[0];
        if (c && c[0] <= NEAR) x.spot = { p: P(c[1].position), s: 2, c: c[1].lootContainer };
        // места нет в данных игры, но отметку вики проверили по соседним ящикам: берём точку с карты вики
        else {
          const w = (q && q.local && q) || places(x.a).find((y) => y.floor < 15) || (fit && mk.filter((y) => !y.spot).length > spots.filter((y) => !y.x).length && fit.onMain(x.a) && { g: fit.to(x.a), y: null });
          // рядом свободная точка игры того же ключа — скорее всего, это она и есть, просто пара не доказана: вторую не ставим
          if (w && !spots.some((s) => !s.x && Math.hypot(s.p[0] - w.g[0], s.p[2] - w.g[1]) < 25)) x.spot = { p: [r2(w.g[0]), w.y === null ? null : r2(w.y), r2(w.g[1])], s: 1, w: 1 };
        }
        if (x.spot) { x.spot.x = x; spots.push(x.spot); }
      }
      const cand = unitsOf(sp, mk.length || pts.length);
      const link = (s, u, how) => { s.u = u; u.done = 1; s.how = how; };
      // 1) проверено вручную по снимку и описанию. «~» — шаблон имени файла; «w» — точки нет в данных игры, но это же место подтверждено у другого ключа
      for (const [f, at] of Object.entries((LINKS[nn] || {})[page] || {})) {
        const is = f[0] === '~' ? (n) => new RegExp(f.slice(1)).test(n) : (n) => n === f, u = cand.find((x) => x.ph.some((y) => is(y.f)));
        let s = spots.find((x) => !x.u && Math.hypot(x.p[0] - at[0], x.p[2] - at[2]) < 1.5 && (x.p[1] === null || Math.abs(x.p[1] - at[1]) < 1.6));
        if (!s && u && !u.done && at[3] === 'w') spots.push(s = { p: at.slice(0, 3), s: 1, w: 1 });
        if (u && s && !s.u && !u.done) { link(s, u, 'eye'); if (s.p[1] === null) s.p[1] = at[1]; } else warn.push(`${page}: связь ${f} больше не подходит`);
      }
      // 2) описание фото повторяет слова отметки вики и названия мест рядом — и ни одна другая пара не подходит так же
      for (let again = true; again;) {
        again = false;
        const all = spots.filter((s) => !s.u).flatMap((s) => cand.filter((u) => !u.done).map((u) => ({ s, u, v: (s.x ? likeness(s.x.note, u.text) : 0) + nearby(s.p, u.text) }))).sort((x, y) => y.v - x.v);
        for (const n of all) if (n.v >= 0.45 && !n.s.u && !n.u.done && !all.some((o) => o !== n && (o.s === n.s || o.u === n.u) && o.v > n.v - 0.15)) { link(n.s, n.u, 'note'); again = true; }
      }
      // 3) осталось одно место и в игре, и на вики — ошибиться негде
      const left = cand.filter((u) => !u.done), free = spots.filter((s) => !s.u), lost = mk.filter((x) => !x.spot).length;
      if (free.length === 1 && left.length === 1 && (!lost || (lost === 1 && !free[0].x && nearby(free[0].p, left[0].text) > -0.5))) link(free[0], left[0], 'only');
      // все места в одном доме, а фото общие: показываем их как общий вид
      const common = left.length === 1 && left[0].ph.length > 1 && free.length > 1 && free.every((s) => flat(s.p, free[0].p) < 15) ? left[0] : null;
      if (common) common.done = 1;
      if (process.env.LINKS) { console.log(`\n# ${nn} | ${page} | ${id}`); for (const s of spots) console.log(s.u ? '  ✓' : '  ·', 'точка', s.p.join(','), s.w ? '(вики)' : '', '|', s.x ? s.x.note : 'нет отметки', '|', s.u ? `${s.how}: ${s.u.ph[0].f}` : ''); for (const x of mk) if (!x.spot) console.log('  ? отметка без точки |', x.note); for (const u of cand) if (!u.done) console.log('  ФОТО', u.ph.map((p) => p.f).join(' + '), '|', u.text.slice(0, 200)); }

      const ruIntro = ru ? intro(ruHere(ru, 'Где найти')).filter(isRu) : [];
      const b0 = buildingOf(plain(spawnText));
      const place = (u) => { const x = buildingOf(...u.ph.map((p) => p.para), ...u.ph.map((p) => p.c)); return x !== null ? x : b0; };
      const spawn = { t: ruIntro.join(' ') || RU[intro(spawnText).join(' ')] || '', pts: [] };
      // без русской статьи общий текст собран из описаний мест: они и так будут у своих фото
      if (!spawn.t && intro(spawnText).length && new Set(cand.map((u) => u.ph[0].para)).size < 2) { spawn.t = intro(spawnText).join(' '); spawn.en = 1; ctx.untranslated.add(spawn.t); }
      const story = (u) => { // описание места: абзац над фото
        const { para } = u.ph[0], r = u.ph.map((p) => ruMap.get(p.f)).find((x) => x && isRu(x.para));
        if (!para || !cand.some((x) => x.ph[0].para !== para)) return {}; // одно описание на всех — оно уже в тексте карточки
        const t = r ? r.para : RU[para];
        if (!t) ctx.untranslated.add(para);
        return t ? { t } : { t: para, en: 1 };
      };
      for (const s of spots) spawn.pts.push({ p: s.p, s: s.s, ...(s.c ? { c: s.c } : {}), ...(s.w ? { w: 1 } : {}), ...(s.m ? { m: s.m } : {}), ...(s.u ? { ph: shots(s.u.ph, ruMap), ...story(s.u), b: place(s.u) } : { b: null }) });
      // дом точки без фото — дом ближайшей точки этого же ключа, если она рядом
      for (const s of spawn.pts) if (s.b === null) { const n = spawn.pts.filter((x) => x.b !== null && flat(x.p, s.p) < 45).sort((x, y) => flat(x.p, s.p) - flat(y.p, s.p))[0]; s.b = buildingAt(s.p) ?? (n ? n.b : cand.length && new Set(cand.map(place)).size === 1 ? place(cand[0]) : null); }
      // описание назвало здание, а точка далеко от него: верим координате
      for (const s of spawn.pts) if (s.p && PLACES[s.b] && PLACES[s.b][2]) { const [x, z, r] = PLACES[s.b][2]; if (Math.hypot(x - s.p[0], z - s.p[2]) > r + 25) s.b = buildingAt(s.p); }
      for (const s of spawn.pts) if (s.b === null) delete s.b;
      // фото, которые не удалось привязать к точке: только здание
      const loosePh = cand.filter((u) => !u.done);
      for (const u of loosePh) { const x = shots(u.ph, ruMap); if (x.length) { const at = place(u); spawn.pts.push({ s: 1, ph: x, ...story(u), ...(at !== null ? { b: at } : {}) }); } }
      const seenPh = new Set(cand.filter((u) => u !== common).flatMap((u) => u.ph.map((p) => p.f))), ways = shots(sp.filter((p) => !seenPh.has(p.f)), ruMap);
      if (ways.length) spawn.ph = ways;
      const nWiki = cand.length, nGame = pts.length;
      if (nWiki && nGame && nWiki !== nGame && loosePh.length) spawn.x = `мест на вики: ${nWiki}, точек в данных tarkov.dev: ${nGame}`;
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
    if (!docIds(cat).length) warn.push(`${cat}: на карте вики мест ${mk.length}, а такого предмета в данных игры нет`);
    for (const id of docIds(cat)) {
      const spots = docPoints(id).map((l) => ({ p: P(l.position), s: 1, ...(l.only ? { m: l.only } : {}) }));
      for (const x of mk) x.spot = null;
      for (const [x, { s }] of pairUp(mk, spots)) { x.spot = s; s.x = x; }
      for (const [f, at] of Object.entries((LINKS[nn] || {}).docs || {})) { const x = mk.find((y) => !y.spot && y.f.f === f), s = x && spots.find((y) => !y.x && flat(y.p, at) < 1); if (s) { x.spot = s; s.x = x; s.last = 1; } }
      const left = mk.filter((x) => !x.spot), free = spots.filter((s) => !s.x);
      if (left.length === 1 && free.length === 1 && mk.length === spots.length) { free[0].x = left[0]; free[0].last = 1; left[0].spot = free[0]; }
      for (const s of spots) { const ph = s.x && shots([s.x.f]); docs.push({ i: id, p: s.p, s: s.x && !s.last ? 2 : 1, ...(s.m ? { m: s.m } : {}), ...(ph && ph.length ? { ph } : {}), ...(buildingAt(s.p) !== null ? { b: buildingAt(s.p) } : {}) }); }
      if (mk.some((x) => !x.spot)) warn.push(`${cat}: без точной точки фото ${mk.filter((x) => !x.spot).map((x) => (/(\d+)\.\w+$/.exec(x.f.f) || [0, x.f.f])[1]).join(', ')}`);
      for (const x of mk) if (!x.spot) { const ph = shots([x.f]); if (ph.length) docs.push({ i: id, s: 1, ph }); }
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
    const wayDist = (e) => Math.min(...wayMarks(e).flatMap((x) => places(x.a).filter((q) => q.sure).map((q) => zoneDist(e.o, q.g, [e.p.x, e.p.y, e.p.z]))));
    // Развязка: улица на карте вики в другом масштабе, чем этажи ТЦ. Если к зонам не подходит большинство выходов, дело в карте, а не в выходах
    const seenWays = ways.map(wayDist).filter(Number.isFinite), usable = seenWays.filter((d) => d <= 25).length * 2 > seenWays.length;
    for (const e of ways) {
      const row = rows.find((r) => r.kind === e.kind && same(r.n, e.n)); if (row) row.used = 1;
      const mk = wayMarks(e);
      // выход — зона, а не точка: расстояние считаем до её контура. Отметка на врезке верхнего этажа без проверенного сдвига ничего не доказывает
      const d = usable ? wayDist(e) : Infinity;
      const known = fit && mk.length && mk.every((x) => !fit.nearInset(x.a) && fit.onMain(x.a));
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
    const alone = t.objectives.every((o) => [...(o.zones || []).map((z) => z.map), ...(o.possibleLocations || []).map((z) => z.map)].every((x) => { const z = D.maps.find((y) => y.id === x); return !z || baseMap(z) === nn; }));
    const list = shots([...all.map(say), ...ruOwn(ru, 'Выполнение', alone, all)], ruMap);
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
    zones: (ctx.zones[nn] || []).length, photos: used.size, fit: fit ? { points: fit.used, insets: fit.inset, max: r2(fit.max) } : null,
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
    const z = dangerZones(await r.text(), m.svgBounds || m.bounds, m.coordinateRotation, m.key);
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
  for (const p of ru.values()) for (const n of ['Где найти', 'Что открывает', 'Чем полезен', 'Выполнение']) for (const x of photos(section(p.text, [n]))) if (!isMap(x) && !isIcon(x)) need.add(x.f);
  const files = await wiki.files([...need]);
  const ctx = { en, ru, files, ruMaps, game: version, mapNames: D.maps.map((m) => D.en[m.name] || m.name), labels: Object.fromEntries(JSON.parse(fs.readFileSync(MAPS_JSON, 'utf8')).flatMap((g) => g.maps).filter((m) => m.projection === 'interactive').map((m) => [m.key, m.labels || []])), today: new Date().toISOString().slice(0, 10), untranslated: new Set(), zones: await zonesOfAll() };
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
    if (r.fit) console.log(`Карта вики совмещена по ${r.fit.points} точкам, врезок этажей со своим переводом: ${r.fit.insets}, ошибка не больше ${r.fit.max} м`);
    const nm = (id) => D.itemsEn[(D.items[id] || {}).name] || D.en[id] || id;
    for (const [k, t] of [['key', 'Нет фото двери'], ['point', 'Нет координат двери'], ['spot', 'Точки без фото'], ['exit', 'Выходы без фото']]) { const l = r.missing.filter((x) => x[0] === k); if (l.length) console.log(`${t}: ${l.map((x) => nm(x[1]) + (x[2] ? ` (${x[2]})` : '')).join(', ')}`); }
    for (const k of now.keys) for (const x of [k.door, k.spawn]) if (x && x.x) console.log(`Противоречие, ${nm(k.k)}: ${x.x}`);
    for (const w of warn) console.log('Внимание: ' + w);
  }
  if (ctx.untranslated.size) { console.log(`\nБез русской подписи: ${ctx.untranslated.size}. Переводы — в tools/places/ru.json`); if (process.env.SHOW) console.log(JSON.stringify([...ctx.untranslated], null, 1)); }
  console.log(`\nЗапросов к вики: ${wiki.stat.requests}, скачано заново: ${wiki.stat.downloaded}, без изменений: ${wiki.stat.same}`);
})().catch((e) => { console.error(e); process.exit(1); });
