// Загрузка игровых данных из бесплатного API tarkov.dev (https://tarkov.dev/api),
// перевод на язык программы, кэш на диске и сборка компактного «бандла» для интерфейса.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { markExtracts } = require('./extracts');
const { I18N, localPlaces } = require('./lang');
const { T } = I18N;

const API = 'https://json.tarkov.dev';
const MAPS_JSON_URL = 'https://raw.githubusercontent.com/the-hideout/tarkov-dev/main/src/data/maps.json';
// Казахского в самой игре нет: названия предметов, карт и квестов берём русские.
const gameLang = () => (I18N.lang === 'kk' ? 'ru' : I18N.lang);

// Поля, значения которых являются ключами перевода.
const TRANSLATABLE = new Set([
  'name', 'shortName', 'description', 'exitName', 'exitStatus', 'targetNames',
  'bodyPart', 'enemies', 'customizationTypeName', 'bodyParts', 'effects', 'armorType', 'zones',
]);

function translate(node, dict, key) {
  if (typeof node === 'string') {
    return (TRANSLATABLE.has(key) && Object.prototype.hasOwnProperty.call(dict, node)) ? dict[node] : node;
  }
  if (Array.isArray(node)) return node.map((v) => translate(v, dict, key));
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = translate(v, dict, k);
    return out;
  }
  return node;
}

// Сколько в файле tarkov.dev точек каждого вида. По этим числам видно, что новый файл пришёл неполным: тогда вместо
// него остаётся прежний, иначе с карты молча пропали бы цели квестов, выходы или ящики (так было 29.12.2026).
const MAP_LISTS = ['extracts', 'transits', 'locks', 'hazards', 'spawns', 'bosses', 'lootContainers', 'lootLoose', 'stationaryWeapons', 'switches'];
const isPos = (p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
function richness(name, json) {
  const d = (json && json.data) || {}, n = {};
  if (name === 'tasks') {
    const list = Object.values(d.tasks || {});
    n.tasks = list.length;
    n.points = list.reduce((s, t) => s + (t.objectives || []).filter((o) => (o.zones || []).some((z) => isPos(z.position)) || (o.possibleLocations || []).some((l) => (l.positions || []).length)).length, 0);
  } else if (name === 'maps') {
    n.maps = Object.keys(d.maps || {}).length;
    for (const m of Object.values(d.maps || {})) for (const k of MAP_LISTS) n[`${m.normalizedName}.${k}`] = (m[k] || []).filter((x) => k === 'bosses' || isPos(x.position)).length;
  } else if (name === 'items') n.items = Object.keys(d.items || {}).length;
  else n.all = Object.keys(d.hideoutStations || d.traders || d).length;
  return n;
}
// Чего стало заметно меньше. Квесты и предметы почти не убывают, поэтому для них порог строже.
// Списки до 5 штук не сравниваем: босс или выход могли убрать и в самой игре. Но пропавший целиком список — уже потеря.
function shrunk(was, now) {
  for (const [k, n] of Object.entries(was || {})) {
    const m = now[k] || 0;
    if (n && !m && (n >= 3 || !k.includes('.'))) return `${k}: ${n} → ${m}`;
    if (n >= 5 && m < n * (k.includes('.') ? 0.8 : 0.98)) return `${k}: ${n} → ${m}`;
  }
  return '';
}
const KEEP_FULL = 3 * 24 * 3600e3; // если данных «мало» уже три дня, значит, так и в игре — берём новые
// Пишем рядом и переименовываем: выключили компьютер на середине — останется прежний целый файл
function writeWhole(file, text) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

class DataManager {
  constructor(cacheDir, log = console.log) {
    this.cacheDir = cacheDir;
    this.log = log;
    fs.mkdirSync(cacheDir, { recursive: true });
    this.bundles = {};      // mode -> bundle
    this.bundleJson = {};   // mode -> строка JSON (отдаём интерфейсу)
    this.bundleGz = {};     // mode -> сжатая копия, считается один раз
  }

  cachePath(name) { return path.join(this.cacheDir, name.replace(/[^\w.-]/g, '_') + '.json'); }

  // part — вид данных ('tasks', 'maps', …): новый файл сверяем с прежним, см. richness
  async fetchJson(url, cacheName, maxAgeMs, staleOk = false, part = '') {
    const file = this.cachePath(cacheName);
    let old = null, age = Infinity;
    // испорченный файл — всё равно что никакого: скачаем заново
    try { age = Date.now() - fs.statSync(file).mtimeMs; old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { old = null; }
    if (old && age < maxAgeMs) return old;
    // мгновенный старт: отдаём старый кэш, а свежие данные подтянем в фоне
    if (old && staleOk) { this.sawStale = true; return old; }
    let text, json;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'RaidBuddy/0.1' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      text = await res.text();
      json = JSON.parse(text);
      if (part && !(json && json.data)) throw new Error(T('пустой ответ'));
    } catch (err) {
      if (old) {
        this.log(T('Не удалось обновить {0} ({1}), использую кэш', url, err.message));
        return old;
      }
      throw Object.assign(new Error(T('Не удалось скачать {0}: {1}', url, err.message)), { offline: true });
    }
    const lost = part && old && age < KEEP_FULL ? shrunk(richness(part, old), richness(part, json)) : '';
    if (lost) {
      this.log(T('tarkov.dev отдал неполные данные ({0}), оставляю прежние', lost));
      return old; // файл не трогаем: он останется «старым», и при следующем обновлении спросим снова
    }
    // нет места или антивирус держит файл — работаем с тем, что скачали
    try { writeWhole(file, text); } catch (err) { this.log(T('Не удалось сохранить кэш: {0}', err.message)); }
    return json;
  }

  async endpoint(mode, name, maxAgeMs, staleOk) {
    const [base, tr] = await Promise.all([
      this.fetchJson(`${API}/${mode}/${name}`, `${mode}_${name}`, maxAgeMs, staleOk, name),
      this.fetchJson(`${API}/${mode}/${name}_${gameLang()}`, `${mode}_${name}_${gameLang()}`, 24 * 3600e3, staleOk)
        .catch(() => this.otherNames(mode, name)),
    ]);
    // внутреннее имя выхода: по нему цель квеста находит выход на карте
    if (name === 'tasks') for (const t of Object.values(base.data.tasks)) for (const o of t.objectives || []) if (o.exitName) o.exit = o.exitName;
    if (name === 'maps') markExtracts(base.data.maps); // до перевода: условия ищем по внутренним именам
    return translate(base.data, tr.data || {}, '');
  }

  // Язык сменили без интернета: названия на прежнем языке лучше, чем внутренние имена
  otherNames(mode, name) {
    for (const l of Object.keys(I18N.LANGS)) {
      try { return JSON.parse(fs.readFileSync(this.cachePath(`${mode}_${name}_${l}`), 'utf8')); } catch { /* такого нет */ }
    }
    return { data: {} };
  }

  async mapsConfig() {
    try {
      const list = await this.fetchJson(MAPS_JSON_URL, 'maps_config', 24 * 3600e3);
      if (Array.isArray(list) && list.length) return list;
    } catch { /* берём свой */ }
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'maps.json'), 'utf8'));
  }

  // Собрать бандл в этом потоке. Возвращает { json, stale }.
  async build(mode, { force = false, staleOk = false } = {}) {
    const HOUR = 3600e3;
    const age = force ? 0 : undefined;
    this.sawStale = false;
    const [items, tasks, maps, hideout, traders, mapsCfg] = await Promise.all([
      this.endpoint(mode, 'items', age ?? 0.5 * HOUR, staleOk),
      this.endpoint(mode, 'tasks', age ?? 6 * HOUR, staleOk),
      this.endpoint(mode, 'maps', age ?? 6 * HOUR, staleOk),
      this.endpoint(mode, 'hideout', age ?? 12 * HOUR, staleOk),
      this.endpoint(mode, 'traders', age ?? 6 * HOUR, staleOk),
      this.mapsConfig(),
    ]);
    const bundle = buildBundle({ items, tasks, maps, hideout, traders, mapsCfg });
    bundle.mode = mode;
    bundle.updated = new Date().toISOString();
    let builderJson = null;
    try { builderJson = JSON.stringify(buildBuilder(items)); } catch (e) { this.log(T('Сборщик оружия: {0}', e.message)); }
    return { json: JSON.stringify(bundle), builderJson, stale: this.sawStale };
  }

  // Тяжёлая работа (17 МБ JSON, перевод) идёт в отдельном потоке, чтобы окно не подвисало.
  buildInWorker(mode, opts) {
    return new Promise((resolve, reject) => {
      let Worker;
      try { ({ Worker } = require('worker_threads')); } catch (e) { reject(e); return; }
      let w;
      try {
        w = new Worker(path.join(__dirname, 'data-worker.js'), { workerData: { cacheDir: this.cacheDir, mode, opts, lang: I18N.lang } });
      } catch (e) { reject(e); return; }
      w.on('message', (m) => {
        if (m.log) this.log(m.log);
        if (m.result) resolve(m.result);
        if (m.error) reject(Object.assign(new Error(m.error), { offline: m.offline }));
      });
      w.on('error', reject);
      w.on('exit', (code) => { if (code) reject(new Error(`worker exit ${code}`)); });
    });
  }

  async load(mode, opts = {}) {
    const lang = I18N.lang;
    let result;
    try {
      result = await this.buildInWorker(mode, opts);
    } catch (err) {
      if (err.offline) throw err;
      result = await this.build(mode, opts); // запасной путь без отдельного потока
    }
    if (lang !== I18N.lang) return this.load(mode, opts); // пока собирали, сменили язык
    this.bundleJson[mode] = result.json;
    this.bundleGz[mode] = null;
    this.builderJson = this.builderJson || {};
    this.builderGz = this.builderGz || {};
    if (result.builderJson) { this.builderJson[mode] = result.builderJson; this.builderGz[mode] = null; }
    this.bundles[mode] = JSON.parse(result.json);
    const b = this.bundles[mode];
    this.log(T('Данные ({0}) загружены{1}: {2} предметов, {3} квестов', mode, result.stale ? ` ${T('из кэша')}` : '', Object.keys(b.items).length, Object.keys(b.tasks).length));
    return { bundle: b, stale: result.stale };
  }

  // Сменили язык: собранное на прежнем больше не нужно, файлы на диске остаются
  forget() { for (const k of ['bundles', 'bundleJson', 'bundleGz', 'builderJson', 'builderGz']) this[k] = {}; }

  gz(mode) {
    if (!this.bundleGz[mode] && this.bundleJson[mode]) this.bundleGz[mode] = zlib.gzipSync(this.bundleJson[mode], { level: 6 });
    return this.bundleGz[mode];
  }

  builder(mode) { return (this.builderJson && this.builderJson[mode]) || null; }
  builderGzip(mode) {
    const j = this.builder(mode);
    if (!j) return null;
    if (!this.builderGz[mode]) this.builderGz[mode] = zlib.gzipSync(j, { level: 6 });
    return this.builderGz[mode];
  }

  async priceHistory(mode, itemId) {
    if (!/^[a-f0-9]{24}$/.test(itemId)) throw new Error('bad id');
    const json = await this.fetchJson(`${API}/${mode}/prices/${itemId}`, `prices_${mode}_${itemId}`, 3 * 3600e3);
    return json.data || [];
  }
}

function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== null) out[k] = obj[k];
  return out;
}


// Группы предметов для тир-листов и слоёв лута на карте (по категориям tarkov.dev)
const GROUPS = [
  ['valuables', ['jewelry']],
  ['keys', ['mechanical-key', 'keycard', 'key']],
  ['injectors', ['stimulant']],
  ['meds', ['medikit', 'medical-supplies', 'drug', 'meds', 'medical-item']],
  ['food', ['food', 'drink', 'food-and-drink']],
  ['ammo', ['ammo', 'ammo-container']],
  ['plates', ['armor-plate', 'plates']],
  ['rigs', ['plate-carrier']],
  ['armor', ['armor', 'body-armor']],
  ['rigs', ['chest-rig']],
  ['helmets', ['helmet']],
  ['headphones', ['headphones', 'head-set']],
  ['backpacks', ['backpack']],
  ['containers', ['common-container', 'locking-container']],
  ['weapons', ['weapon']],
  ['mods', ['weapon-mod', 'gear-mod', 'functional-mod', 'essential-mod']],
  ['tech', ['electronics', 'battery', 'info']],
  ['bpdocs', ['battle-pass-document']],
  ['flyer', ['flyer']],
  ['barter', ['household-goods', 'fuel', 'building-material', 'tool', 'repair-kits', 'medical-supplies-barter', 'barter-item', 'other']],
];
function itemGroup(it, catNorm) {
  const chain = (it.categories || []).map((c) => catNorm[typeof c === 'string' ? c : c && c.id]).filter(Boolean);
  for (const [g, list] of GROUPS) if (chain.some((n) => list.includes(n))) return g;
  return null;
}

// Что может лежать в контейнерах каждого типа (tools/update-container-loot.js).
const CONTAINER_LOOT = require('./data/container-loot.json');
// Как часто контейнер стоит на месте: места в данных — все возможные (tools/update-container-spawn.js).
// Что лежит за дверями под ключ (tools/update-locked-rooms.js).
const LOCKED_ROOMS = require('./data/locked-rooms.json').keys;
const CONTAINER_SPAWN = require('./data/container-spawn.json');
// Запас координат целей квестов: в данных tarkov.dev они иногда пропадают (tools/update-quest-points.js).
const QUEST_POINTS = require('./data/quest-points.json');
const DANGER_ZONES = require('./data/danger-zones.json');
const PLACES = require('./places').all();
// ночные и «21+» версии карты — та же местность
const baseName = (nn) => nn.replace(/^night-/, '').replace(/-21$/, '').replace(/-dark$/, '');
// Варианты одного и того же контейнера с другим id (например, в Лабиринте) берут список у обычного.
function containerLoot(containers, indexOf) {
  const byKind = {};
  const kind = (c) => c.normalizedName;
  const lists = CONTAINER_LOOT.containers;
  for (const c of Object.values(containers)) {
    const own = lists[c.id];
    if (own && (!byKind[kind(c)] || own.length > byKind[kind(c)].length)) byKind[kind(c)] = own;
  }
  const out = {};
  for (const c of Object.values(containers)) {
    const list = lists[c.id] || byKind[kind(c)];
    if (list) out[c.id] = list.map((i) => indexOf(CONTAINER_LOOT.ids[i])).filter((i) => i >= 0);
  }
  return out;
}

function buildBundle({ items, tasks, maps, hideout, traders, mapsCfg }) {
  const traderList = Object.values(traders.traders || traders);
  const outTraders = {};
  for (const t of traderList) {
    outTraders[t.id] = { id: t.id, name: t.name, norm: t.normalizedName, img: t.imageLink, levels: (t.levels || []).length,
      reset: t.resetTime ? Date.parse(t.resetTime) || null : null };
  }

  const catNorm = {};
  for (const c of Object.values(items.itemCategories || {})) if (c && c.id) catNorm[c.id] = c.normalizedName;
  const outItems = {};
  for (const it of Object.values(items.items)) {
    const sells = (it.sellToTrader || []).filter((s) => s.priceRUB > 0);
    const bestSell = sells.reduce((a, b) => (!a || b.priceRUB > a.priceRUB ? b : a), null);
    const o = {
      id: it.id, n: it.name, s: it.shortName, nn: it.normalizedName,
      icon: it.iconLink, w: it.width, h: it.height,
      t: it.types || [], base: it.basePrice,
      avg: it.avg24hPrice || null, low: it.lastLowPrice || null,
      chg: it.changeLast48hPercent || 0, offers: it.lastOfferCount || 0,
      fleaLvl: it.minLevelForFlea, wiki: it.wikiLink, g: itemGroup(it, catNorm),
      sell: bestSell ? { tr: bestSell.trader, p: bestSell.priceRUB } : null,
      buy: (it.buyFromTrader || []).map((b) => ({ tr: b.trader, p: b.priceRUB, lvl: b.minTraderLevel, task: !!b.taskUnlock, lim: b.buyLimit })),
    };
    const p = it.properties;
    if (p && p.propertiesType === 'ItemPropertiesAmmo') {
      o.ammo = pick(p, ['caliber', 'damage', 'armorDamage', 'penetrationPower', 'fragmentationChance', 'initialSpeed',
        'tracer', 'projectileCount', 'ammoType', 'recoilModifier', 'accuracyModifier', 'lightBleedModifier', 'heavyBleedModifier']);
    }
    outItems[it.id] = o;
  }

  const outTasks = {};
  for (const t of Object.values(tasks.tasks)) {
    outTasks[t.id] = {
      id: t.id, name: t.name, nn: t.normalizedName, trader: t.trader, map: t.map || null,
      lvl: t.minPlayerLevel || 0, kappa: !!t.kappaRequired, lk: !!t.lightkeeperRequired,
      faction: t.factionName || 'Any', wiki: t.wikiLink, img: t.taskImageLink, xp: t.experience,
      req: (t.taskRequirements || []).map((r) => ({ task: r.task, status: r.status })),
      traderReq: (t.traderRequirements || []).map((r) => pick(r, ['trader', 'requirementType', 'compareMethod', 'value'])),
      neededKeys: t.neededKeys || [],
      rewards: {
        items: ((t.finishRewards && t.finishRewards.items) || []).map((r) => ({ item: r.item, count: r.count })),
        standing: ((t.finishRewards && t.finishRewards.traderStanding) || []).map((r) => ({ trader: r.trader, v: r.standing })),
      },
      objectives: (t.objectives || []).map((o) => {
        const out = pick(o, ['id', 'type', 'description', 'optional', 'count', 'maps', 'items', 'foundInRaid',
          'questItem', 'markerItem', 'exitName', 'exit', 'targetNames', 'requiredKeys', 'zones', 'possibleLocations', 'dogTagLevel']);
        if (!(out.zones || []).some((z) => isPos(z.position)) && !(out.possibleLocations || []).some((l) => (l.positions || []).some(isPos))) Object.assign(out, QUEST_POINTS[o.id]);
        if (out.possibleLocations) out.possibleLocations = out.possibleLocations.map((l) => ({ ...l, positions: (l.positions || []).filter(isPos) }));
        if (out.zones) out.zones = out.zones.filter((z) => isPos(z.position)).map((z) => pick(z, ['map', 'position', 'outline', 'top', 'bottom']));
        return out;
      }),
    };
  }

  // Имени выхода может не быть в переводе карт, но оно есть в задании, где этот выход назван
  const exitNames = {};
  for (const t of Object.values(tasks.tasks)) for (const o of t.objectives || []) if (o.exit && o.exitName !== o.exit) exitNames[o.exit] = o.exitName;
  // «Inside_t4», «2ScavPort29», «GateTowerLeft» — внутренние имена, игроку они ничего не говорят
  const rawName = (n) => /_/.test(n || '') || /^(?=.*([a-z][A-Z]|\d))[A-Za-z0-9]+$/.test(n || '');

  const questItems = {};
  for (const q of Object.values(tasks.questItems || {})) {
    questItems[q.id] = { id: q.id, n: q.name, s: q.shortName, icon: q.iconLink };
  }

  const mobs = {};
  for (const m of Object.values(maps.mobs || {})) {
    const hp = (m.health || []).reduce((a, b) => a + (b.max || 0), 0);
    mobs[m.id] = {
      id: m.id, name: m.name, nn: m.normalizedName, img: m.imagePortraitLink, poster: m.imagePosterLink,
      health: hp, parts: (m.health || []).map((h) => ({ part: h.bodyPart, max: h.max })),
      gear: (m.equipment || []).map((e) => e.item),
      loot: (m.items || []).map((e) => e.id),
    };
  }

  const containers = maps.lootContainers || {};
  const cfgByKey = {};
  for (const group of mapsCfg) {
    for (const m of group.maps || []) {
      if (m.projection !== 'interactive') continue;
      cfgByKey[m.key] = m;
      for (const alt of m.altMaps || []) cfgByKey[alt] = m;
    }
  }
  // Предметы, которые вообще встречаются в луте: точки хранят не длинные id, а номера в этом списке.
  const lootIds = [], lootIndex = new Map();
  const indexOf = (id) => {
    if (!outItems[id]) return -1;
    if (!lootIndex.has(id)) { lootIndex.set(id, lootIds.length); lootIds.push(id); }
    return lootIndex.get(id);
  };
  // Комната: дверь, ключ и что внутри. Соседние двери одного ключа — одна комната. Если ключ открывает разные
  // комнаты, неизвестно, в какой из них что лежит, поэтому «почти всегда» там не обещаем.
  const roomsOf = (m) => {
    const base = m.normalizedName.replace(/^night-|-21$/g, ''), out = [];
    for (const l of m.locks || []) {
      const r = LOCKED_ROOMS[l.key], here = r && l.position && (r[base] || r['*']);
      if (!here || out.some((x) => x.key === l.key && Math.hypot(x.position.x - l.position.x, x.position.y - l.position.y, x.position.z - l.position.z) < 15)) continue;
      const known = (ids) => (ids || []).filter((id) => indexOf(id) >= 0);
      out.push({ key: l.key, position: l.position, sure: known(here.sure), may: known(here.may), loose: here.loose || [], cont: here.cont || {} });
    }
    for (const x of out) if (x.sure.length && out.some((y) => y !== x && y.key === x.key)) Object.assign(x, { may: [...x.sure, ...x.may], sure: [], split: true });
    return out;
  };
  // Места ключей, которых сейчас нет в данных игры, но они есть в «Местах с фото»: отметка с карты вики, ящик, где лежит ключ,
  // или точка, пропавшая из очередного обновления tarkov.dev. Без них слой ключей и поиск лута показывали бы не все места.
  const wikiKeys = (m, loose) => {
    const db = PLACES[baseName(m.normalizedName)], out = new Map();
    const at = (l, p, far) => Math.hypot(l.x - p[0], l.z - p[2]) < far && (p[1] === null || Math.abs(l.y - p[1]) < 3);
    for (const k of (db && db.keys) || []) {
      const n = k.spawn ? indexOf(k.k) : -1;
      if (n < 0) continue;
      const exact = k.spawn.pts.filter((x) => x.p && !x.w);
      for (const { p, w, c, m: only } of k.spawn.pts) {
        if (!p || (only && !w && !c)) continue; // only — точка есть лишь в PvP, в PvE или на 21+
        // отметка вики неточная: если рядом есть точка игры с этим ключом и её не описывает другое место — это она и есть
        if (loose.some((l) => l.all.includes(n) && at(l.position, p, 1.5) && !exact.some((x) => x.p !== p && at(l.position, x.p, 0.1)))) continue;
        const id = p.join(), l = out.get(id) || { position: { x: p[0], ...(p[1] === null ? {} : { y: p[1] }), z: p[2] }, items: [], all: [], gs: ['keys'], ...(w ? { wiki: 1 } : {}) };
        l.items.push(k.k); l.all.push(n);
        out.set(id, l);
      }
    }
    return [...out.values()];
  };
  // Точка без координат уронила бы всю карту, а точки далеко за её краем — мусор в данных: на Заводе это десятки мест
  // лута в 150 м от здания, и маршрут вёл бы к ним. Выходы за краем бывают настоящие, их не трогаем.
  const EDGE = 40;
  const clean = (m, cfg) => {
    const out = { ...m }, b = cfg && cfg.bounds;
    const inside = (p) => !b || [['x', 0], ['z', 1]].every(([k, i]) => p[k] > Math.min(b[0][i], b[1][i]) - EDGE && p[k] < Math.max(b[0][i], b[1][i]) + EDGE);
    for (const k of MAP_LISTS) if (k !== 'bosses') out[k] = (m[k] || []).filter((x) => (isPos(x.position) || (x.wiki && x.position)) && (!/^loot/.test(k) || inside(x.position)));
    return out;
  };
  const outMaps = {};
  for (const rawMap of Object.values(maps.maps)) {
    let m = rawMap;
    const cfg = cfgByKey[m.normalizedName] || cfgByKey[m.normalizedName.replace(/^night-/, '').replace(/-21$/, '').replace(/-dark$/, '')] || null;
    m = clean(m, cfg);
    outMaps[m.id] = {
      id: m.id, name: m.name, nn: m.normalizedName, nameId: m.nameId, scene: m.scenePath,
      duration: m.raidDuration, players: m.players, wiki: m.wiki, minLvl: m.minPlayerLevel,
      cfg: cfg ? pick(cfg, ['transform', 'coordinateRotation', 'bounds', 'svgPath', 'svgLayer', 'svgBounds',
        'tilePath', 'tileSize', 'minZoom', 'maxZoom', 'heightRange', 'layers', 'labels']) : null,
      bosses: (m.bosses || []).map((b) => ({
        mob: b.mob, chance: b.spawnChance,
        locs: (b.spawnLocations || []).map((l) => ({ name: rawName(l.name) ? '' : l.name, chance: l.chance, pos: (l.positions || []).find(isPos) || null })),
        escorts: (b.escorts || []).map((e) => ({ mob: e.mob, amount: e.amount })),
      })),
      extracts: (m.extracts || []).map((e) => ({ ...pick(e, ['id', 'name', 'faction', 'position', 'outline', 'top', 'bottom', 'cond', 'wiki']), name: exitNames[e.id] && e.name === e.id ? exitNames[e.id] : e.name })),
      transits: (m.transits || []).map((e) => ({ id: e.id, name: e.description === e.id && maps.maps[e.map] ? T('Переход на: {0}{1}', maps.maps[e.map].name, '') : e.description, to: e.map, position: e.position, top: e.top, bottom: e.bottom })),
      locks: (m.locks || []).filter((l) => l.key).map((l) => ({ key: l.key, type: l.lockType, position: l.position, power: l.needsPower })),
      rooms: roomsOf(m),
      zones: DANGER_ZONES[baseName(m.normalizedName)] || [],
      hazards: (m.hazards || []).map((h) => pick(h, ['hazardType', 'name', 'position', 'outline', 'top', 'bottom'])),
      spawns: (m.spawns || []).filter((s) => (s.categories || []).includes('player'))
        .map((s) => ({ position: s.position, sides: s.sides })),
      contP: CONTAINER_SPAWN.maps[m.normalizedName] || {},
      containers: (m.lootContainers || []).map((c) => ({ c: c.lootContainer, position: c.position })),
      stationary: (m.stationaryWeapons || []).map((s) => ({ position: s.position })),
      snipers: (m.spawns || []).filter((s) => /snipe/i.test(s.zoneName || '')).map((s) => ({ position: s.position })),
      switches: (m.switches || []).filter((w) => w.position).map((w) => ({ name: w.name, position: w.position })),
      loose: (m.lootLoose || []).filter((l) => l.position && (l.items || []).length).map((l) => {
        const ids = (l.items || []).map((i) => (typeof i === 'string' ? i : i.id)).filter((id) => outItems[id]);
        ids.sort((a, b) => (outItems[b].avg || outItems[b].base || 0) - (outItems[a].avg || outItems[a].base || 0));
        return { position: l.position, items: ids.slice(0, 8), all: ids.map(indexOf), gs: [...new Set(ids.map((id) => outItems[id].g).filter(Boolean))] };
      }).filter((l) => l.items.length),
    };
    outMaps[m.id].loose.push(...wikiKeys(m, outMaps[m.id].loose));
  }
  const containerNames = {};
  const containerKinds = {};
  for (const c of Object.values(containers)) { containerNames[c.id] = c.name; containerKinds[c.id] = c.normalizedName || ''; }
  const contLoot = containerLoot(containers, indexOf);

  const stations = {};
  for (const s of Object.values(hideout.hideoutStations || hideout)) {
    if (!s || !s.id) continue;
    stations[s.id] = {
      id: s.id, name: s.name, img: s.imageLink,
      levels: (s.levels || []).map((l) => ({
        level: l.level,
        items: (l.itemRequirements || []).map((r) => ({ item: r.item, count: r.count, fir: !!(r.attributes && r.attributes.foundInRaid) })),
        stations: (l.stationLevelRequirements || []).map((r) => ({ station: r.station, level: r.level })),
        traders: (l.traderRequirements || []).map((r) => ({ trader: r.trader, value: r.value })),
      })),
    };
  }

  const flea = items.fleaMarket || {};
  return {
    traders: outTraders, items: outItems, tasks: outTasks, questItems, mobs, maps: outMaps, containerNames, containerKinds, contLoot, lootIds, stations, places: localPlaces(PLACES),
    flea: { minLevel: flea.minPlayerLevel, fee: [flea.sellOfferFeeRate, flea.sellRequirementFeeRate] },
    collectorTask: '5c51aac186f77432ea65c552',
    goons: (maps.goonReports || []).slice(0, 10).map((g) => ({ map: g.map && (g.map.id || g.map), t: Number(g.timestamp) || Date.parse(g.timestamp) || null })),
  };
}

// ---------- Сборщик оружия ----------
// Понятные названия слотов (в игре они сокращены: «Газ.кам.», «Ств.кор.»), по nameId слота.
const slotNames = () => ({
  mod_gas_block: T('Газовая камора'), mod_launcher: T('Подствольник'), mod_muzzle: T('Дульное устройство'), mod_pistol_grip: T('Пистолетная рукоятка'),
  mod_reciever: T('Крышка ствольной коробки'), mod_receiver: T('Ствольная коробка'), mod_sight_rear: T('Целик'), mod_sight_front: T('Мушка'), mod_stock: T('Приклад'),
  mod_magazine: T('Магазин'), mod_mount: T('Крепление'), mod_charge: T('Рукоятка затвора'), mod_barrel: T('Ствол'), mod_handguard: T('Цевьё'),
  mod_scope: T('Прицел'), mod_tactical: T('Тактическое устройство'), mod_foregrip: T('Передняя рукоятка'), mod_bipod: T('Сошки'),
  mod_nvg: T('Ночное видение'), mod_flashlight: T('Фонарь'), mod_equipment: T('Оборудование'), mod_pistolgrip: T('Пистолетная рукоятка'),
  mod_stock_akms: T('Приклад'), mod_hammer: T('Курок'), mod_trigger: T('Спусковой крючок'), mod_catch: T('Затворная задержка'), mod_tactical_2: T('Тактическое устройство'),
});
function slotName(sl, names) {
  const base = String(sl.nameId || '').toLowerCase().replace(/_\d{3}$/, '').replace(/_\d$/, '');
  return names[base] || names[String(sl.nameId || '').toLowerCase()] || sl.name || sl.nameId || T('Слот');
}
const MOD_TYPES = new Set(['ItemPropertiesWeaponMod', 'ItemPropertiesScope', 'ItemPropertiesMagazine', 'ItemPropertiesBarrel']);
const r3 = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0);

function buildBuilder(items) {
  const all = items.items || {};
  const cats = items.itemCategories || {}, names = slotNames();
  const slotsOf = (p) => (p && Array.isArray(p.slots) ? p.slots : []).map((sl) => ({
    id: sl.id, n: slotName(sl, names), req: !!sl.required,
    items: ((sl.filters && sl.filters.allowedItems) || []).filter((id) => all[id]),
  })).filter((sl) => sl.items.length);
  const weapons = {}, mods = {}, presets = {};
  for (const it of Object.values(all)) {
    const p = it.properties;
    if (!p) continue;
    if (p.propertiesType === 'ItemPropertiesWeapon') {
      const cat = (it.categories || []).map((c) => cats[c]).find((c) => c && c.normalizedName && !['weapon', 'item', 'compound-item'].includes(c.normalizedName));
      weapons[it.id] = {
        cal: p.caliber || '', ergo: r3(p.ergonomics), rv: r3(p.recoilVertical), rh: r3(p.recoilHorizontal), rate: p.fireRate || 0,
        modes: p.fireModes || [], wt: r3(it.weight), slots: slotsOf(p), presets: (p.presets || []).filter((id) => all[id]), def: p.defaultPreset || null,
        cat: cat ? cat.normalizedName : 'other', catName: cat ? cat.name : '',
      };
    } else if (MOD_TYPES.has(p.propertiesType)) {
      const m = { ergo: r3(p.ergonomics), rec: r3(p.recoilModifier), acc: r3(p.accuracyModifier), wt: r3(it.weight), slots: slotsOf(p) };
      if (it.conflictingItems && it.conflictingItems.length) m.conf = it.conflictingItems;
      if (p.capacity) m.cap = p.capacity;
      if (p.zoomLevels && p.zoomLevels.length) m.zoom = [...new Set(p.zoomLevels.flat())].filter((z) => z > 1);
      if (p.propertiesType === 'ItemPropertiesScope') m.sight = 1;
      if (!m.slots.length) delete m.slots;
      mods[it.id] = m;
    } else if (p.propertiesType === 'ItemPropertiesPreset' && p.baseItem) {
      presets[it.id] = {
        base: p.baseItem, def: !!p.default, ergo: r3(p.ergonomics), rv: r3(p.recoilVertical), rh: r3(p.recoilHorizontal),
        parts: (it.containsItems || []).map((c) => (c && (c.item && (c.item.id || c.item)))).filter((id) => id && id !== p.baseItem && all[id]),
      };
    }
  }
  return { weapons, mods, presets };
}

module.exports = { DataManager, translate, buildBundle, buildBuilder };
