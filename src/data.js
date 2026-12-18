// Загрузка игровых данных из бесплатного API tarkov.dev (https://tarkov.dev/api),
// перевод на русский, кэш на диске и сборка компактного «бандла» для интерфейса.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const API = 'https://json.tarkov.dev';
const MAPS_JSON_URL = 'https://raw.githubusercontent.com/the-hideout/tarkov-dev/main/src/data/maps.json';
const LANG = 'ru';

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

  async fetchJson(url, cacheName, maxAgeMs, staleOk = false) {
    const file = this.cachePath(cacheName);
    let stat = null;
    try { stat = fs.statSync(file); } catch { /* нет кэша */ }
    if (stat && Date.now() - stat.mtimeMs < maxAgeMs) {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    // мгновенный старт: отдаём старый кэш, а свежие данные подтянем в фоне
    if (stat && staleOk) {
      this.sawStale = true;
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'RaidBuddy/0.1' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const json = JSON.parse(text);
      fs.writeFileSync(file, text);
      return json;
    } catch (err) {
      if (stat) {
        this.log(`Не удалось обновить ${url} (${err.message}), использую кэш`);
        return JSON.parse(fs.readFileSync(file, 'utf8'));
      }
      throw new Error(`Не удалось скачать ${url}: ${err.message}`);
    }
  }

  async endpoint(mode, name, maxAgeMs, staleOk) {
    const [base, tr] = await Promise.all([
      this.fetchJson(`${API}/${mode}/${name}`, `${mode}_${name}`, maxAgeMs, staleOk),
      this.fetchJson(`${API}/${mode}/${name}_${LANG}`, `${mode}_${name}_${LANG}`, 24 * 3600e3, staleOk)
        .catch(() => ({ data: {} })),
    ]);
    return translate(base.data, tr.data || {}, '');
  }

  async mapsConfig() {
    try {
      return await this.fetchJson(MAPS_JSON_URL, 'maps_config', 24 * 3600e3);
    } catch {
      return JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'maps.json'), 'utf8'));
    }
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
    return { json: JSON.stringify(bundle), stale: this.sawStale };
  }

  // Тяжёлая работа (17 МБ JSON, перевод) идёт в отдельном потоке, чтобы окно не подвисало.
  buildInWorker(mode, opts) {
    return new Promise((resolve, reject) => {
      let Worker;
      try { ({ Worker } = require('worker_threads')); } catch (e) { reject(e); return; }
      let w;
      try {
        w = new Worker(path.join(__dirname, 'data-worker.js'), { workerData: { cacheDir: this.cacheDir, mode, opts } });
      } catch (e) { reject(e); return; }
      w.on('message', (m) => {
        if (m.log) this.log(m.log);
        if (m.result) resolve(m.result);
        if (m.error) reject(new Error(m.error));
      });
      w.on('error', reject);
      w.on('exit', (code) => { if (code) reject(new Error(`worker exit ${code}`)); });
    });
  }

  async load(mode, opts = {}) {
    let result;
    try {
      result = await this.buildInWorker(mode, opts);
    } catch (err) {
      if (/Не удалось скачать/.test(err.message)) throw err;
      result = await this.build(mode, opts); // запасной путь без отдельного потока
    }
    this.bundleJson[mode] = result.json;
    this.bundleGz[mode] = null;
    this.bundles[mode] = JSON.parse(result.json);
    const b = this.bundles[mode];
    this.log(`Данные (${mode}) загружены${result.stale ? ' из кэша' : ''}: ${Object.keys(b.items).length} предметов, ${Object.keys(b.tasks).length} квестов`);
    return { bundle: b, stale: result.stale };
  }

  gz(mode) {
    if (!this.bundleGz[mode] && this.bundleJson[mode]) this.bundleGz[mode] = zlib.gzipSync(this.bundleJson[mode], { level: 6 });
    return this.bundleGz[mode];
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
          'questItem', 'markerItem', 'exitName', 'targetNames', 'requiredKeys', 'zones', 'possibleLocations', 'dogTagLevel']);
        if (out.zones) out.zones = out.zones.map((z) => pick(z, ['map', 'position', 'outline', 'top', 'bottom']));
        return out;
      }),
    };
  }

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
  const outMaps = {};
  for (const m of Object.values(maps.maps)) {
    const cfg = cfgByKey[m.normalizedName] || cfgByKey[m.normalizedName.replace(/^night-/, '').replace(/-21$/, '').replace(/-dark$/, '')] || null;
    outMaps[m.id] = {
      id: m.id, name: m.name, nn: m.normalizedName, nameId: m.nameId, scene: m.scenePath,
      duration: m.raidDuration, players: m.players, wiki: m.wiki, minLvl: m.minPlayerLevel,
      cfg: cfg ? pick(cfg, ['transform', 'coordinateRotation', 'bounds', 'svgPath', 'svgLayer', 'svgBounds',
        'tilePath', 'tileSize', 'minZoom', 'maxZoom', 'heightRange', 'layers', 'labels']) : null,
      bosses: (m.bosses || []).map((b) => ({
        mob: b.mob, chance: b.spawnChance,
        locs: (b.spawnLocations || []).map((l) => ({ name: l.name, chance: l.chance, pos: (l.positions || [])[0] || null })),
        escorts: (b.escorts || []).map((e) => ({ mob: e.mob, amount: e.amount })),
      })),
      extracts: (m.extracts || []).map((e) => pick(e, ['name', 'faction', 'position', 'outline', 'top', 'bottom'])),
      transits: (m.transits || []).map((e) => ({ name: e.description, to: e.map, position: e.position, top: e.top, bottom: e.bottom })),
      locks: (m.locks || []).filter((l) => l.key).map((l) => ({ key: l.key, type: l.lockType, position: l.position, power: l.needsPower })),
      hazards: (m.hazards || []).map((h) => pick(h, ['hazardType', 'name', 'position', 'outline', 'top', 'bottom'])),
      spawns: (m.spawns || []).filter((s) => (s.categories || []).includes('player'))
        .map((s) => ({ position: s.position, sides: s.sides })),
      containers: (m.lootContainers || []).map((c) => ({ c: c.lootContainer, position: c.position })),
      stationary: (m.stationaryWeapons || []).map((s) => ({ position: s.position })),
      snipers: (m.spawns || []).filter((s) => /snipe/i.test(s.zoneName || '')).map((s) => ({ position: s.position })),
      switches: (m.switches || []).filter((w) => w.position).map((w) => ({ name: w.name, position: w.position })),
      loose: (m.lootLoose || []).filter((l) => l.position && (l.items || []).length).map((l) => {
        const ids = (l.items || []).map((i) => (typeof i === 'string' ? i : i.id)).filter((id) => outItems[id]);
        ids.sort((a, b) => (outItems[b].avg || outItems[b].base || 0) - (outItems[a].avg || outItems[a].base || 0));
        return { position: l.position, items: ids.slice(0, 8), gs: [...new Set(ids.map((id) => outItems[id].g).filter(Boolean))] };
      }).filter((l) => l.items.length),
    };
  }
  const containerNames = {};
  for (const c of Object.values(containers)) containerNames[c.id] = c.name;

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
    traders: outTraders, items: outItems, tasks: outTasks, questItems, mobs, maps: outMaps, containerNames, stations,
    flea: { minLevel: flea.minPlayerLevel, fee: [flea.sellOfferFeeRate, flea.sellRequirementFeeRate] },
    collectorTask: '5c51aac186f77432ea65c552',
    goons: (maps.goonReports || []).slice(0, 10).map((g) => ({ map: g.map && (g.map.id || g.map), t: Number(g.timestamp) || Date.parse(g.timestamp) || null })),
  };
}

module.exports = { DataManager, translate, buildBundle };
