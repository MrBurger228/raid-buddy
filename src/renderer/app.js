/* Raid Buddy — интерфейс. Работает и в окне приложения, и в браузере телефона. */
'use strict';

const QUICK = location.hash === '#quick';
const NET = window.RB_NET || null; // приложение для Android: данные хранятся и на телефоне, см. mobile/www/net.js
const APP = window.RB_UPDATE || null; // обновление самого приложения для Android, см. mobile/www/update.js
const request = NET ? NET.fetch : (path, opt) => fetch(path, opt);
const IN_APP = /RaidBuddyApp/.test(navigator.userAgent); // открыто в приложении для Android
let B = null;          // игровые данные (бандл)
let S = null;          // состояние: settings, progress, raid, status, logs
let NEED = null;       // индекс «что для чего нужно»
let view = 'overview';
const ui = {
  quests: { status: 'active', trader: '', map: '', kappa: false, q: '', open: {}, undo: {} },
  items: { q: '', sel: null, tab: 'search', detail: false, scroll: 0 },
  keys: { tab: 'need', q: '' },
  tiers: { cat: 'all' },
  needed: { scope: 'all', fir: false, q: '', hideDone: true, open: {} },
  ammo: { caliber: '', sort: 'pen' },
  overview: { map: null },
  map: { mapId: null, layers: null, floor: null, side: window.innerWidth > 760 && window.innerHeight > 520, tab: 'loot', follow: true, focus: null, q: '', views: {} },
  loot: { q: '', loose: true, cont: true, all: false, route: false, count: 8, by: 'chance', top: false, pins: [], on: true, at: null, done: {} },
  quick: { q: '' },
};

// ---------- утилиты ----------
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rub = (n) => (n || n === 0) ? Math.round(n).toLocaleString(I18N.locale) + ' ₽' : '—';
const pct = (n) => (n > 0 ? '+' : '') + (n || 0).toFixed(1) + '%';
function toast(msg, icon = 'info', ms = 2800) {
  const t = $('#toast'); t.innerHTML = ic(icon) + '<span>' + esc(msg) + '</span>'; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms);
}
// ms — сколько ждать ответа. После сна телефона старое соединение может «висеть» вечно, поэтому без предела нельзя.
async function api(path, body, ms = 0) {
  const ctl = ms ? new AbortController() : null;
  const timer = ms && setTimeout(() => ctl.abort(), ms);
  try {
    const opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    if (ctl) opt.signal = ctl.signal;
    const res = await request(path, opt);
    if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => ({}))).error || res.statusText), { status: res.status });
    return await res.json();
  } finally { clearTimeout(timer); }
}
// Язык выбирают на компьютере. Сменили — страница открывается заново, уже с другим переводом; телефон при этом берёт его с компьютера.
// За одним и тем же языком — не чаще раза в 15 секунд: если перевод почему-то не пришёл, страница не должна перезагружаться без конца.
function langCheck() {
  const l = S.settings.lang, [was, t] = (sessionStorage.getItem('rb_relang') || '').split('|');
  if (!l || l === I18N.lang || !I18N.has(l) || (was === l && Date.now() - t < 15000)) return false;
  sessionStorage.setItem('rb_relang', l + '|' + Date.now());
  if (wiz.open) sessionStorage.setItem('rb_wiz', '1');
  keepNow();
  location.reload();
  return true;
}
// Приложение на телефоне без связи: отметка остаётся у себя и уйдёт на компьютер, когда он появится.
let toldLater = false;
function progressLater(ops) {
  Ops.apply(S.progress, ops);
  NET.queue(ops, S.settings.gameMode || 'regular', S.progress.lootRaid);
  onProgress(); keepSoon();
  if (!toldLater) { toldLater = true; toast(T('Сохранено на телефоне. Отправлю на компьютер, когда он появится'), 'check', 3500); }
}
// Копия состояния на телефоне: не чаще раза в полторы секунды
let keepTimer = 0;
const keepNow = () => { clearTimeout(keepTimer); keepTimer = 0; if (NET && S) NET.keepState(S); };
const keepSoon = () => { if (NET && !keepTimer) keepTimer = setTimeout(keepNow, 1500); };
const setProgress = (ops) => (NET && NET.down ? Promise.resolve().then(() => progressLater(ops)) : api('/api/progress', { ops }, 10000).then((r) => { S.progress = r.progress; onProgress(); keepSoon(); }, (e) => {
  if (NET && !e.status) { progressLater(ops); return; }
  toast(T('Отметка не сохранилась: нет связи с компьютером'), 'wifi-off', 3500);
  throw e;
}));
// Телефон не меняет настройки компьютера, поэтому вид карты у него свой
const mapStyle = () => (S.remote && localStorage.getItem('rb_style')) || S.settings.mapStyle;
let ownSettings = 0; // когда настройку меняли отсюда
const setSettings = (patch) => (ownSettings = Date.now(), api('/api/settings', patch).then((r) => { if (r.settings) Object.assign(S.settings, r.settings); if (!langCheck()) applyTheme(); }));
const openUrl = (url) => {
  if (S && !S.remote) api('/api/action', { type: 'openExternal', url }); else window.open(url, '_blank');
};

const item = (id) => B.items[id] || (B.questItems && B.questItems[id] && { ...B.questItems[id], quest: true }) || { id, n: id, s: '?', t: [] };
const trader = (id) => B.traders[id] || { name: '?' };
const mapName = (id) => (B.maps[id] && B.maps[id].name) || '—';
const iconImg = (it, cls = 'icon') => `<img class="${cls}" loading="lazy" src="${esc(it.icon || '')}" alt="" onerror="this.style.visibility='hidden'">`;
const keyName = (acc) => String(acc || '').replace(/CommandOrControl|CmdOrCtrl/g, 'Ctrl');
const fleaPrice = (it) => (it.t && it.t.includes('noFlea')) ? null : (it.avg || it.low || null);
const bestValue = (it) => Math.max(fleaPrice(it) || 0, (it.sell && it.sell.p) || 0);
const slotsOf = (it) => Math.max(1, (it.w || 1) * (it.h || 1));
const perSlot = (it) => bestValue(it) / slotsOf(it);
const isDeferred = (id) => !!(S.progress.deferred && S.progress.deferred[id]);
const isFav = (id) => !!(S.progress.fav && S.progress.fav[id]);
const kRub = (n) => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + ` ${T('млн')}` : n >= 1e3 ? Math.round(n / 1e3) + T('к') : String(Math.round(n || 0));
// Время в Таркове идёт в 7 раз быстрее реального; вторые часы — на 12 часов позже.
function tarkovTime(second) {
  const d = new Date((3 * 3600e3 + Date.now() * 7 + (second ? 12 * 3600e3 : 0)) % 86400e3);
  return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
}
function untilText(t) {
  let s = Math.round((t - Date.now()) / 1000);
  if (s <= 0) return T('обновился');
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  return h ? T('{0} ч {1} мин', h, String(m).padStart(2, '0')) : `${m}:${String(s).padStart(2, '0')}`;
}
function agoText(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return T('только что');
  if (m < 60) return T('{0} мин назад', m);
  const h = Math.round(m / 60);
  return h < 48 ? T('{0} ч назад', h) : T('{0} дн назад', Math.round(h / 24));
}
const favBtn = (id) => `<button class="icon-btn star ${isFav(id) ? 'on' : ''}" data-act="favToggle" data-id="${id}" title="${isFav(id) ? T('Убрать из избранного') : T('В избранное')}">${ic('star')}</button>`;

// ---------- квесты: статусы ----------
function taskStatus(id) {
  const p = S.progress.tasks[id];
  if (p) return p;
  const t = B.tasks[id];
  if (!t) return 'locked';
  for (const r of t.req) {
    const st = S.progress.tasks[r.task];
    const need = r.status || ['complete'];
    const ok = (need.includes('complete') && st === 'done') || (need.includes('active') && (st === 'active' || st === 'done'))
      || (need.includes('failed') && st === 'failed');
    if (!ok) return 'locked';
  }
  if ((S.settings.playerLevel || 1) < t.lvl) return 'locked';
  return 'available';
}
function factionOk(t) {
  const f = S.settings.faction;
  if (!f || f === 'any' || !t.faction || t.faction === 'Any') return true;
  return t.faction.toLowerCase() === f;
}
const STATUS_RU = { active: T('Активен'), done: T('Выполнен'), failed: T('Провален'), available: T('Доступен'), locked: T('Закрыт') };

function objDone(o) {
  const v = S.progress.objectives[o.id];
  if (!v) return 0;
  return v === true ? (o.count || 1) : v;
}
function objComplete(o) { return objDone(o) >= (o.count || 1); }

const OBJ_ICON = {
  visit: 'map-pin', mark: 'target', plantItem: 'package', plantQuestItem: 'package', findQuestItem: 'search', giveQuestItem: 'hand-coins', giveItem: 'hand-coins',
  findItem: 'search', shoot: 'crosshair', extract: 'door-open', experience: 'star', skill: 'sparkles', traderLevel: 'coins', taskStatus: 'scroll-text', buildWeapon: 'swords',
  useItem: 'heart', sellItem: 'coins', traderStanding: 'coins',
};
const OBJ_RU = {
  visit: T('Посетить место'), mark: T('Пометить маркером'), plantItem: T('Заложить предмет'), plantQuestItem: T('Заложить предмет'), findQuestItem: T('Найти квестовый предмет'),
  giveQuestItem: T('Отдать квестовый предмет'), giveItem: T('Сдать предметы'), findItem: T('Найти предметы'), shoot: T('Убить'), extract: T('Выжить и выйти'),
  experience: T('Опыт'), skill: T('Навык'), traderLevel: T('Уровень торговца'), taskStatus: T('Квест'), buildWeapon: T('Собрать оружие'), useItem: T('Использовать предмет'),
  sellItem: T('Продать'), traderStanding: T('Репутация торговца'),
};
const objIc = (o) => `<span class="oi" title="${OBJ_RU[o.type] || ''}">${ic(OBJ_ICON[o.type] || 'circle', 'sm')}</span>`;

// Ссылаются ли цели квеста на карту.
const mapGroup = (mapId) => QuestPoints.group(B, mapId);
function objOnMaps(o, t, ids) {
  if (o.maps && o.maps.length) return o.maps.some((m) => ids.includes(m));
  return !!(t.map && ids.includes(t.map));
}
const objPoints = (o, ids) => QuestPoints.of(B, o, ids);
// цели, которые делают в определённом месте: если его координат нет в источниках, так и пишем
const AT_PLACE = new Set(['visit', 'mark', 'plantItem', 'plantQuestItem', 'findQuestItem', 'useItem']);
const allMapIds = () => Object.keys(B.maps);

// ---------- индекс нужных предметов ----------
function buildNeed() {
  const idx = {};
  const add = (id, rec) => { (idx[id] = idx[id] || { quests: [], hideout: [], kappa: false }); if (rec.kappa) idx[id].kappa = true; else idx[id][rec.kind].push(rec); };
  for (const t of Object.values(B.tasks)) {
    const st = taskStatus(t.id);
    if (st === 'done' || st === 'failed' || !factionOk(t)) continue;
    for (const o of t.objectives) {
      if (objComplete(o)) continue;
      const items = o.items || [];
      if (t.id === B.collectorTask && o.type === 'giveItem') { items.forEach((i) => add(i, { kappa: true })); continue; }
      if (items.length === 0 || items.length > 3) continue;
      if (o.type === 'giveItem' || o.type === 'plantItem' || o.type === 'mark') {
        add(items[0], { kind: 'quests', task: t.id, count: (o.count || 1) - objDone(o), fir: !!o.foundInRaid, type: o.type, status: st, obj: o.id });
      }
    }
  }
  for (const s of Object.values(B.stations)) {
    const built = S.progress.hideout[s.id] || 0;
    for (const l of s.levels) {
      if (l.level <= built) continue;
      for (const r of l.items) add(r.item, { kind: 'hideout', station: s.id, level: l.level, count: r.count, fir: r.fir });
    }
  }
  NEED = idx;
}

// ---------- выходы ----------
// cond приходит с данными (src/extracts.js): нет — выход без условий
const exitGroup = (e) => (e.faction === 'pmc' ? (e.cond ? 'pmcif' : 'pmc') : e.faction === 'scav' ? 'scav' : 'shared');
function exitPopup(e, who) {
  const c = e.cond, head = `<b>${esc(e.name)}</b><br>${T('Выход: {0}', who)}${e.wiki ? `<div class="small warn">${ic('circle-help', 'sm')} ${T('Примерная точка с карты вики')}</div>` : ''}`;
  if (e.faction === 'scav') return head;
  if (!c) return `${head}<div class="exit-cond free">${ic('circle-check', 'sm')} ${T('Без условий')}</div><div class="muted small">${T('Открыт, если есть в вашем списке: в рейде дважды нажмите O.')}</div>`;
  return `${head}<div class="exit-cond">${ic(c.ic, 'sm')} ${c.unknown ? T('Не проверен') : T('С условием')}</div><div class="small">${esc(c.t)}</div>
    ${c.pay ? `<div class="small">${T('Плата: <b>{0}</b>', esc(c.pay))}</div>` : ''}${(c.items || []).map((id) => item(id)).filter(Boolean).map((it) => `<div class="row small">${iconImg(it, 'icon sm')}<span class="grow">${esc(it.n)}</span></div>`).join('')}`;
}

// ---------- карта: дерево отрисовки ----------
const MapView = (() => {
  let map = null, mapId = null, cfg = null, schema = null, baseTiles = null, floorTiles = null;
  let groups = {}, playerMarker = null, markersMeta = [], canvas = null, squadMeta = [], dots = [], labels = [], lootPerFloor = {}, rooms = null;
  let counts = {}, sidx = [], contLayers = [], ruler = null, finder = null;
  // [ключ, название, цвет, включён по умолчанию, раздел]
  const LAYERS = [
    ['pmc', T('Выходы ЧВК без условий'), '#7fc06b', true, 'main'], ['pmcif', T('Выходы ЧВК с условием'), '#ff9b3d', true, 'main'],
    ['scav', T('Выходы Дикого'), '#e3c94f', true, 'main'], ['shared', T('Общие / совместные'), '#b58be0', true, 'main'],
    ['rooms', T('Почти всегда есть лут (под ключ)'), '#8be05a', true, 'main'], ['places', T('Места с фото'), '#ffe08a', true, 'photo'],
    ['transits', T('Переходы на другие карты'), '#5fd0d6', true, 'main'], ['quests', T('Цели квестов'), '#ff8c3a', true, 'main'],
    ['squad', T('Отряд и его метки'), '#ff7ab6', true, 'main'], ['custom', T('Мои метки'), '#4fb3ff', true, 'main'], ['trail', T('Мой путь'), '#ffd75e', true, 'main'], ['labels', T('Названия мест'), '#ffffff', true, 'main'],
    ['bosses', T('Боссы'), '#e0534a', true, 'danger'], ['hazards', T('Опасные зоны'), '#d9433a', true, 'danger'], ['hazbox', T('Опасные зоны: грубые границы из данных игры'), '#b0584f', false, 'danger'], ['snipers', T('Снайперы-Дикие'), '#d36bd3', false, 'danger'],
    ['stationary', T('Станковые пулемёты'), '#9a9a9a', false, 'danger'], ['spawns', T('Спавны игроков'), '#eeeeee', false, 'danger'],
    ['keys', T('Запертые двери (ключи)'), '#c9c9c9', false, 'doors'], ['switches', T('Рубильники и кнопки'), '#f2a541', false, 'doors'],
    ['l_valuables', T('Ценности'), '#f0c75e', false, 'loot'], ['l_tech', T('Техника и электроника'), '#6fc3ff', false, 'loot'], ['l_keys', T('Ключи и карты доступа'), '#e7e2c4', false, 'loot'],
    ['l_meds', T('Медицина и стимуляторы'), '#ff7b7b', false, 'loot'], ['l_bpdocs', T('Документы'), '#9fd0a0', false, 'loot'],
    ['l_weapons', T('Оружие и модули'), '#e58a5a', false, 'loot'], ['l_ammo', T('Патроны и гранаты'), '#d8b45a', false, 'loot'],
    ['l_gear', T('Броня и снаряжение'), '#8fb7a0', false, 'loot'], ['l_food', T('Еда и вода'), '#8fd16a', false, 'loot'],
    ['l_flyer', T('Плакаты и фигурки'), '#d79bff', false, 'loot'], ['l_other', T('Прочий лут'), '#a9a68f', false, 'loot'],
  ];
  const SECTIONS = [['main', T('Основное')], ['danger', T('Опасности')], ['doors', T('Двери и рубильники')], ['loot', T('Лут на полу (где может лежать)')], ['cont', T('Контейнеры')]];
  const ALWAYS = ['quests', 'custom', 'trail', 'labels'];
  const LAYER_IC = { places: 'camera', hazbox: 'triangle-alert', squad: 'users', rooms: 'gem', pmc: 'door-open', pmcif: 'key-round', scav: 'door-open', shared: 'door-open', transits: 'arrow-left-right', quests: 'target', bosses: 'skull',
    keys: 'key-round', hazards: 'triangle-alert', labels: 'info', custom: 'star', trail: 'footprints', spawns: 'user', stationary: 'crosshair',
    snipers: 'crosshair', switches: 'zap', l_valuables: 'gem', l_tech: 'cpu', l_keys: 'key-round', l_meds: 'pill', l_bpdocs: 'file-text',
    l_weapons: 'swords', l_ammo: 'ammo', l_gear: 'shield', l_food: 'utensils', l_flyer: 'image', l_other: 'package' };
  const LOOT_LAYER = { valuables: 'l_valuables', tech: 'l_tech', keys: 'l_keys', meds: 'l_meds', injectors: 'l_meds', bpdocs: 'l_bpdocs', flyer: 'l_flyer',
    weapons: 'l_weapons', mods: 'l_weapons', ammo: 'l_ammo', food: 'l_food', plates: 'l_gear', rigs: 'l_gear', armor: 'l_gear', helmets: 'l_gear',
    headphones: 'l_gear', backpacks: 'l_gear', containers: 'l_gear' };
  // У каждого вида контейнера свой значок и цвет.
  const CONT_LOOK = {
    safe: ['vault', '#f0c75e'], 'bank-safe': ['landmark', '#f0c75e'], 'cash-register': ['banknote', '#dcc06a'], 'bank-cash-register': ['banknote', '#dcc06a'],
    'weapon-box': ['crosshair', '#e0705a'], 'grenade-box': ['bomb', '#e0534a'], 'wooden-ammo-box': ['ammo', '#d8a04a'],
    medbag: ['briefcase-medical', '#ff7b7b'], medcase: ['cross', '#ff9a9a'], 'medical-supply-crate': ['syringe', '#ff6f8f'],
    'pc-block': ['pc-case', '#6fc3ff'], 'technical-supply-crate': ['drill', '#7fa8ff'], toolbox: ['toolbox', '#f08a4b'],
    jacket: ['shirt', '#b9a5e6'], drawer: ['archive', '#c9a27a'], 'duffle-bag': ['briefcase', '#9cc27a'], 'plastic-suitcase': ['luggage', '#8fd0c8'],
    'wooden-crate': ['box', '#b08a5e'], 'ration-supply-crate': ['utensils', '#8fd16a'], 'ground-cache': ['shovel', '#7fc06b'],
    'buried-barrel-cache': ['barrel', '#62b38a'], 'dead-scav': ['ghost', '#b7b7a4'], 'civilian-body': ['ghost', '#a4b1b7'], 'pmc-body': ['ghost', '#93b57c'],
    'scav-body': ['ghost', '#b7b7a4'], 'lab-technician-body': ['ghost', '#d5d9e6'], 'shturmans-stash': ['gem', '#f0c75e'],
  };
  const contLook = (cid) => CONT_LOOK[(B.containerKinds || {})[cid]] || ['box', '#b08a5e'];
  const layerColor = (k) => (LAYERS.find((l) => l[0] === k) || [])[2];
  const allLayers = () => LAYERS.concat(contLayers);
  const layerIc = (k) => LAYER_IC[k] || (k.startsWith('c_') ? contLook(k.slice(2))[0] : 'circle');
  const layerSw = (k, color) => `<span class="sw ${k.startsWith('c_') ? 'sq' : ''}" style="background:${color}">${ic(layerIc(k))}</span>`;
  function layersState() {
    if (!ui.map.layers) {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem('rb_layers') || 'null'); } catch { /* ignore */ }
      ui.map.layers = { ...Object.fromEntries(LAYERS.map(([k, , , on]) => [k, on])), ...(saved || {}) };
    }
    return ui.map.layers;
  }
  const pos = (p) => [p.z, p.x];
  function applyRotation(latLng, rotation) {
    if (!latLng.lng && !latLng.lat) return L.latLng(0, 0);
    if (!rotation) return latLng;
    const a = rotation * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const x = latLng.lng, y = latLng.lat;
    return L.latLng(x * s + y * c, x * c - y * s);
  }
  function makeCRS(c) {
    const t = c.transform || [1, 0, 1, 0];
    const rot = c.coordinateRotation || 0;
    return L.extend({}, L.CRS.Simple, {
      transformation: new L.Transformation(t[0], t[1], t[2] * -1, t[3]),
      projection: L.extend({}, L.Projection.LonLat, {
        project: (ll) => L.Projection.LonLat.project(applyRotation(ll, rot)),
        unproject: (pt) => applyRotation(L.Projection.LonLat.unproject(pt), rot * -1),
      }),
    });
  }
  const getBounds = (b) => L.latLngBounds([b[0][1], b[0][0]], [b[1][1], b[1][0]]);
  function scaledBounds(b, f) {
    const cx = (b[0][0] + b[1][0]) / 2, cy = (b[0][1] + b[1][1]) / 2;
    const w = (b[1][0] - b[0][0]) * f, h = (b[1][1] - b[0][1]) * f;
    return [[cy - h / 2, cx - w / 2], [cy + h / 2, cx + w / 2]];
  }

  const floorFor = (p) => (p.y === undefined || !cfg ? null : Floors.of(cfg.layers, p));
  const floorNow = () => ui.map.floor ?? null;
  const floorName = (f) => (f === null ? T('Земля') : FLOOR_RU[cfg.layers[f].name] || cfg.layers[f].name);
  const hasFloors = () => !!(cfg && cfg.layers && cfg.layers.length);
  // точки без высоты (например, ваши метки) видны на любом этаже
  const onFloor = (p) => p.y === undefined || floorFor(p) === floorNow();
  const isLoot = (g) => g.startsWith('l_') || g.startsWith('c_');

  // ---- мелкие значки: рисуются на одном canvas, поэтому тысячи точек не тормозят ----
  // Контуры значков (те же SVG, что в интерфейсе) превращаем в Path2D один раз.
  const glyphs = {};
  function glyph(name) {
    if (glyphs[name]) return glyphs[name];
    const path = new Path2D();
    const svg = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${ICONS[name] || ICONS.package}</svg>`, 'image/svg+xml').documentElement;
    const n = (el, a) => Number(el.getAttribute(a)) || 0;
    for (const el of svg.children) {
      if (el.tagName === 'path') path.addPath(new Path2D(el.getAttribute('d')));
      else if (el.tagName === 'circle') { const p = new Path2D(); p.arc(n(el, 'cx'), n(el, 'cy'), n(el, 'r'), 0, 7); path.addPath(p); }
      else if (el.tagName === 'line') { const p = new Path2D(); p.moveTo(n(el, 'x1'), n(el, 'y1')); p.lineTo(n(el, 'x2'), n(el, 'y2')); path.addPath(p); }
      else if (el.tagName === 'rect') { const p = new Path2D(); roundRect(p, n(el, 'x'), n(el, 'y'), n(el, 'width'), n(el, 'height'), n(el, 'rx')); path.addPath(p); }
      else if (el.tagName === 'polyline') { const p = new Path2D(); (el.getAttribute('points') || '').trim().split(/\s+/).forEach((c, i) => { const [x, y] = c.split(',').map(Number); if (i) p.lineTo(x, y); else p.moveTo(x, y); }); path.addPath(p); }
    }
    return (glyphs[name] = path);
  }
  function roundRect(p, x, y, w, h, r) {
    p.moveTo(x + r, y); p.arcTo(x + w, y, x + w, y + h, r); p.arcTo(x + w, y + h, x, y + h, r); p.arcTo(x, y + h, x, y, r); p.arcTo(x, y, x + w, y, r); p.closePath();
  }
  // Готовая картинка значка. Круг — лежит на полу, скруглённый квадрат — контейнер.
  const sprites = {};
  function sprite(name, color, size, square = false, badge = 0, hollow = false) {
    const key = [name, color, size, square, badge, hollow].join('|');
    if (sprites[key]) return sprites[key];
    const k = Math.max(2, Math.ceil(window.devicePixelRatio || 1)), full = size + (badge ? 14 : 4);
    const c = document.createElement('canvas');
    c.width = c.height = full * k;
    const g = c.getContext('2d');
    g.scale(k, k); g.translate(full / 2, full / 2);
    const body = new Path2D(), r = size / 2 - 1;
    if (square) roundRect(body, -r, -r, r * 2, r * 2, size * 0.26); else body.arc(0, 0, r, 0, 7);
    g.fillStyle = hollow ? 'rgba(16,20,23,.82)' : color; g.strokeStyle = 'rgba(8,10,8,.9)'; g.lineWidth = 3; g.stroke(body); g.fill(body);
    if (hollow) { g.strokeStyle = color; g.lineWidth = 1.3; g.stroke(body); }
    g.save();
    const z = size * 0.6 / 24; g.scale(z, z); g.translate(-12, -12);
    g.strokeStyle = hollow ? color : '#0d0e0b'; g.lineWidth = 2.5; g.lineCap = 'round'; g.lineJoin = 'round'; g.stroke(glyph(name));
    g.restore();
    if (badge === 'ok') { // осмотрено
      g.translate(r - 1, -r + 1);
      const b = new Path2D(); b.arc(0, 0, 7.5, 0, 7);
      g.fillStyle = '#fff'; g.fill(b); g.lineWidth = 1.2; g.strokeStyle = '#0d1012'; g.stroke(b);
      g.scale(0.48, 0.48); g.translate(-12, -12);
      g.lineWidth = 4; g.strokeStyle = '#0d1012'; g.stroke(glyph('check'));
    } else if (badge) {
      const t = badge > 99 ? '99+' : String(badge), bw = 6 + t.length * 6;
      const b = new Path2D(); roundRect(b, r - bw / 2, -r - 6, bw, 13, 6.5);
      g.fillStyle = '#0d1012'; g.fill(b); g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,.35)'; g.stroke(b);
      g.fillStyle = '#fff'; g.font = '700 9.5px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, r, -r + 1);
    }
    return (sprites[key] = { c, full });
  }
  const IconDot = L.CircleMarker.extend({
    _updatePath() {
      const r = this._renderer;
      if (!r || !r._drawing || this._empty() || this.options.off) return;
      const { sprite: sp, dim } = this.options, h = sp.full / 2;
      r._ctx.globalAlpha = dim ? 0.22 : 1;
      r._ctx.drawImage(sp.c, this._point.x - h, this._point.y - h, sp.full, sp.full);
      r._ctx.globalAlpha = 1;
    },
    _containsPoint(pt) { return !this.options.off && L.CircleMarker.prototype._containsPoint.call(this, pt); },
  });
  // Лут с чужого этажа не рисуем совсем, остальное (двери, рубильники, спавны) — полупрозрачным.
  function iconDot(p, sp, size, loot) {
    const d = new IconDot(pos(p), { renderer: canvas, radius: size / 2, weight: 4, sprite: sp });
    d._floor = p.y === undefined ? undefined : floorFor(p); d._loot = loot;
    dotFloor(d);
    return d;
  }
  function dotFloor(d) {
    const other = d._floor !== undefined && d._floor !== floorNow(), o = d.options;
    if (!!(d._loot ? o.off : o.dim) === other) return false;
    if (d._loot) o.off = other; else o.dim = other;
    return true;
  }

  // ---- схема карты ----
  // Раньше SVG вставлялся в страницу живьём: тысячи фигур с фильтром цвета перерисовывались при движении карты.
  // Теперь схема — картинка: браузер рисует её в стороне от интерфейса, а при сдвиге просто двигает.
  // Под ней лежит небольшая заранее нарисованная копия, чтобы при быстром движении не было пустых мест.
  const LITE = L.Browser.mobile;
  // Место слоя: левый верхний угол и масштаб. Сам слой не меняет размер никогда, его только двигает и растягивает
  // видеокарта — и пока карту масштабируют двумя пальцами, и при самом сильном приближении.
  const SchemaLayer = L.Layer.extend({
    getEvents() { return { zoom: this._place, viewreset: this._place, ...(this._zoomAnimated ? { zoomanim: this._animate } : {}) }; },
    onAdd() {
      this._el.classList.add('schema-img', this._zoomAnimated ? 'leaflet-zoom-animated' : 'leaflet-zoom-hide');
      this.getPane().appendChild(this._el);
      this._place();
    },
    onRemove() { this._el.remove(); },
    _put(a, b) { this._el.style.transform = `translate3d(${a.x}px,${a.y}px,0) scale(${(b.x - a.x) / this._w},${(b.y - a.y) / this._h})`; },
    _place() {
      if (!this._at) return;
      const b = L.bounds(map.latLngToLayerPoint(this._at.getNorthWest()), map.latLngToLayerPoint(this._at.getSouthEast())); // карты повёрнуты: северо-запад бывает и справа внизу
      this._put(b.min, b.max);
    },
    _animate(e) { if (!this._at) return; const b = map._latLngBoundsToNewLayerBounds(this._at, e.zoom, e.center); this._put(b.min, b.max); },
  });
  const SchemaBase = SchemaLayer.extend({
    options: { pane: 'schemaBase' },
    initialize(canvas, area) { this._el = canvas; this._at = area; this._w = canvas.width; this._h = canvas.height; },
  });
  // Чёткая схема: рисуем только то, что видно на экране, с запасом по краям. Раньше это была одна картинка размером
  // со всю карту: при сильном приближении 30 на 40 тысяч точек, и телефон рисовал её заново кусок за куском.
  // Рисует браузер в отдельном потоке; пока новый кусок не готов, на экране остаются старый и копия под ним.
  const SchemaSharp = SchemaLayer.extend({
    options: { pane: 'schema' },
    initialize(img, area, ready) { this._img = img; this._area = area; this._ready = ready; this._el = document.createElement('canvas'); this._w = this._h = 1; },
    getEvents() { return { ...SchemaLayer.prototype.getEvents.call(this), move: this._check, moveend: this._check, zoomend: this._check, resize: this._check }; },
    onAdd() { SchemaLayer.prototype.onAdd.call(this); this._check(); },
    onRemove() { SchemaLayer.prototype.onRemove.call(this); this._gone = true; this._el.width = this._el.height = 0; },
    _view(pad) { const s = map.getSize(), o = map.getPixelOrigin().add(map.containerPointToLayerPoint([0, 0])); return L.bounds(o.subtract(s.multiplyBy(pad)), o.add(s.multiplyBy(1 + pad))); },
    // хватает ли нарисованного: на ходу с небольшим запасом, чтобы новый кусок был готов раньше, чем закончится старый
    _enough(pad) {
      if (!this._drawn || this._drawn.z !== map.getZoom()) return false;
      const all = this._full(), v = this._view(pad), d = this._drawn.box;
      return d.min.x <= Math.max(v.min.x, all.min.x) + 1 && d.min.y <= Math.max(v.min.y, all.min.y) + 1 && d.max.x >= Math.min(v.max.x, all.max.x) - 1 && d.max.y >= Math.min(v.max.y, all.max.y) - 1;
    },
    _done() { if (this._ready) { this._ready(); this._ready = null; } },
    _full() { const z = map.getZoom(); return L.bounds(map.project(this._area.getNorthWest(), z), map.project(this._area.getSouthEast(), z)); },
    _check(e) {
      const zooming = map._animatingZoom || (map.touchZoom && map.touchZoom._zooming) || (e && e.type === 'move' && this._drawn && this._drawn.z !== map.getZoom());
      if (this._gone || this._busy || zooming || this._enough(0.12)) return;
      const z = map.getZoom(), all = this._full(), size = all.getSize(), v = this._view(LITE ? 0.45 : 0.3), img = this._img;
      const kx = img.naturalWidth / size.x, ky = img.naturalHeight / size.y;
      // кусок берём по целым точкам рисунка, иначе он встанет со сдвигом
      const x0 = Math.max(0, Math.floor((v.min.x - all.min.x) * kx)), x1 = Math.min(img.naturalWidth, Math.ceil((v.max.x - all.min.x) * kx));
      const y0 = Math.max(0, Math.floor((v.min.y - all.min.y) * ky)), y1 = Math.min(img.naturalHeight, Math.ceil((v.max.y - all.min.y) * ky));
      if (x1 <= x0 || y1 <= y0) return this._done(); // схемы на экране нет
      const w = (x1 - x0) / kx, h = (y1 - y0) / ky, dpr = window.devicePixelRatio || 1;
      const q = Math.min(LITE ? Math.min(dpr, 2) : dpr, Math.sqrt(16e6 / (w * h)));
      const box = L.bounds([all.min.x + x0 / kx, all.min.y + y0 / ky], [all.min.x + x1 / kx, all.min.y + y1 / ky]);
      this._busy = true;
      const part = [x0, y0, x1 - x0, y1 - y0], W = Math.max(1, Math.round(w * q)), H = Math.max(1, Math.round(h * q));
      createImageBitmap(img, ...part, { resizeWidth: W, resizeHeight: H, resizeQuality: 'high' }).catch(() => {
        const c = new OffscreenCanvas(W, H); // старый браузер не умеет рисовать схему в отдельном потоке
        c.getContext('2d').drawImage(img, ...part, 0, 0, W, H);
        return c.transferToImageBitmap();
      }).then((bmp) => {
        this._busy = false;
        if (this._gone || !map) return bmp.close();
        this._w = this._el.width = bmp.width; this._h = this._el.height = bmp.height;
        this._el.getContext('bitmaprenderer').transferFromImageBitmap(bmp);
        this._drawn = { z, box };
        this._at = L.latLngBounds(map.unproject(box.min, z), map.unproject(box.max, z));
        if (!map._animatingZoom) { this._place(); this._check(); }
        this._done();
      }, () => { this._busy = false; });
    },
  });
  if (LITE) L.Marker.include({
    // Leaflet кладёт каждую метку отдельным слоем видеокарты — на карте их под сотню. Без «3d» они лежат в одном.
    _setPos(p) {
      if (this._icon) { this._icon._leaflet_pos = p; this._icon.style.transform = `translate(${p.x}px,${p.y}px)`; }
      this._zIndex = p.y + this.options.zIndexOffset;
      this._resetZIndex();
    },
    getEvents() { return { viewreset: this.update, zoomend: this.update }; },
  });
  // Пока карту масштабируют, метки растягиваются вместе с ней одним движением, а обычный размер возвращают,
  // когда растянулись на треть, и в конце. Переставлять каждую на каждом кадре телефону тяжело. Мелкие значки лута Leaflet и так двигает таким же способом.
  function markersAsOne() {
    if (!LITE) return;
    const pane = map.getPane('markerPane');
    let z = map.getZoom(), from = map.getPixelOrigin();
    pane.classList.add('leaflet-zoom-animated');
    pane.style.willChange = 'transform'; // отдельный слой: при сдвиге и масштабе видеокарта его только двигает
    const move = (zoom, origin) => { const k = map.getZoomScale(zoom, z); L.DomUtil.setTransform(pane, from.multiplyBy(k).subtract(origin), k); };
    const settle = () => { z = map.getZoom(); from = map.getPixelOrigin(); pane.style.transform = ''; };
    map.on('zoom', () => {
      const k = map.getZoomScale(map.getZoom(), z);
      if (k < 1.33 && k > 0.75) { move(map.getZoom(), map.getPixelOrigin()); return; }
      settle(); map.eachLayer((l) => { if (l instanceof L.Marker) l.update(); });
    });
    map.on('zoomanim', (e) => move(e.zoom, map._getNewPixelOrigin(e.center, e.zoom)));
    map.on('zoomend viewreset', settle);
  }
  const clampByte = (v) => Math.max(0, Math.min(255, Math.round(v)));
  // приглушённые цвета (saturate .72, brightness .95) записываем прямо в SVG — фильтр на каждый кадр не нужен
  function calm(hex) {
    const h = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), s = 0.72, k = 0.95;
    const l = 0.213 * r + 0.715 * g + 0.072 * b;
    return '#' + [r, g, b].map((v) => clampByte((l + (v - l) * s) * k).toString(16).padStart(2, '0')).join('');
  }
  const svgUrl = (root) => URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' }));
  const loadImage = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
  class Schema {
    constructor(text, keep, nn, bounds) {
      this.doc = new DOMParser().parseFromString(text.replace(/(fill|stroke|stop-color|color)(\s*[:=]\s*["']?\s*)(#[0-9a-f]{6}|#[0-9a-f]{3})(?![0-9a-f])/gi, (m, p, eq, c) => p + eq + calm(c)), 'image/svg+xml').documentElement;
      this.keep = keep; this.images = {}; this.over = [];
      const vb = (this.doc.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
      this.vb = vb.length === 4 && vb[2] > 0 ? vb : [0, 0, parseFloat(this.doc.getAttribute('width')) || 1000, parseFloat(this.doc.getAttribute('height')) || 1000];
      // схема нарисована от руки: ставим её туда, где это место в игре (align.js)
      const rot = cfg.coordinateRotation, fix = MapAlign.find(nn, text), f = MapAlign.frame(bounds, rot, this.vb, fix);
      this.area = getBounds(MapAlign.area(f, rot));
      for (const g of this.doc.children) {
        const to = MapAlign.mover(fix, f, this.vb, g.id);
        if (!to) continue;
        for (const p of g.querySelectorAll('path')) p.setAttribute('d', MapAlign.warpPath(p.getAttribute('d'), to));
        for (const c of g.querySelectorAll('circle')) { const [x, y] = to(+c.getAttribute('cx'), +c.getAttribute('cy')); c.setAttribute('cx', x); c.setAttribute('cy', y); }
      }
    }
    // Адрес картинки для этажа (floor — id группы в SVG или null); faded — земля приглушена
    async url(floor, faded) {
      const key = floor + '|' + faded;
      if (this.images[key]) return this.images[key];
      const root = this.doc.cloneNode(true);
      root.setAttribute('viewBox', this.vb.join(' ')); root.setAttribute('width', Math.round(this.vb[2] * 8)); root.setAttribute('height', Math.round(this.vb[3] * 8)); root.setAttribute('preserveAspectRatio', 'none');
      for (const g of [...root.children]) {
        if (g.nodeName !== 'g' || !g.id) continue;
        const base = g.id === this.keep || g.getAttribute('data-keep-with-group') === this.keep;
        if (!base && g.id !== floor) g.remove();
        else if (base && faded) g.style.opacity = '.3';
      }
      await this.shade(root);
      return (this.images[key] = svgUrl(root));
    }
    // Тень под домами. Размытие из файла схемы занимает почти всё время рисования (при сильном приближении в 20 раз
    // дольше самой схемы), поэтому размываем один раз в небольшую картинку и подкладываем её под дом.
    async shade(root) {
      for (const g of root.querySelectorAll('g.shadow')) {
        const key = 'shade|' + g.id;
        if (!this.images[key]) {
          const only = root.cloneNode(false), body = g.cloneNode(true), k = 1600 / Math.max(this.vb[2], this.vb[3]);
          body.removeAttribute('class'); body.removeAttribute('style'); body.removeAttribute('transform');
          only.append(...[...root.children].filter((x) => x.nodeName === 'style' || x.nodeName === 'defs').map((x) => x.cloneNode(true)), body);
          const c = new OffscreenCanvas(Math.round(this.vb[2] * k), Math.round(this.vb[3] * k)), t = c.getContext('2d'), src = svgUrl(only);
          t.filter = `brightness(0) blur(${2 * k}px)`;
          try { t.drawImage(await loadImage(src), 0, 0, c.width, c.height); } finally { URL.revokeObjectURL(src); }
          const blob = await c.convertToBlob();
          this.images[key] = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
        }
        const im = document.createElementNS('http://www.w3.org/2000/svg', 'image');
        for (const [a, v] of Object.entries({ x: this.vb[0], y: this.vb[1], width: this.vb[2], height: this.vb[3], preserveAspectRatio: 'none', href: this.images[key] })) im.setAttribute(a, v);
        g.prepend(im);
        g.classList.remove('shadow');
      }
    }
    async setFloor(floor, faded) {
      const key = (this.key = floor + '|' + faded), stale = () => !map || schema !== this || this.key !== key;
      let img;
      try { img = await loadImage(await this.url(floor, faded)); } catch { if (!stale()) toast(T('Не удалось показать схему карты')); return; }
      if (stale()) return;
      const side = LITE ? 1200 : 2000, k = side / Math.max(this.vb[2], this.vb[3]);
      const c = document.createElement('canvas');
      c.width = Math.round(this.vb[2] * k); c.height = Math.round(this.vb[3] * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const base = new SchemaBase(c, this.area), sharp = new SchemaSharp(img, this.area, () => {
        while (this.over[0] !== base) this.over.shift().remove(); // прошлый этаж убираем, только когда готов новый
        c.classList.toggle('under', faded); // полупрозрачная земля не должна складываться сама с собой
      });
      this.over.push(base, sharp);
      base.addTo(map); sharp.addTo(map);
    }
    // Контуры зданий (groups — id групп в SVG) и быстрый ответ «есть ли здания в этом квадрате»
    mask(groups) {
      const d = groups.flatMap((id) => [...this.doc.querySelectorAll('#' + id + ' path')]).map((p) => p.getAttribute('d'));
      if (!d.length) return null;
      const k = 256 / Math.max(this.vb[2], this.vb[3]), w = Math.ceil(this.vb[2] * k), h = Math.ceil(this.vb[3] * k);
      const g = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true });
      g.setTransform(k, 0, 0, k, -this.vb[0] * k, -this.vb[1] * k);
      for (const p of d) g.fill(new Path2D(p));
      const px = g.getImageData(0, 0, w, h).data;
      const any = (x, y, size) => {
        for (let j = Math.max(0, Math.floor(y * k)); j <= Math.min(h - 1, (y + size) * k); j++) for (let i = Math.max(0, Math.floor(x * k)); i <= Math.min(w - 1, (x + size) * k); i++) if (px[(j * w + i) * 4 + 3]) return true;
        return false;
      };
      return { d, any };
    }
    // Прямоугольник, который схема занимает на экране при масштабе z, и сколько точек экрана в единице рисунка
    rect(z) {
      const a = map.project(this.area.getNorthWest(), z), b = map.project(this.area.getSouthEast(), z);
      return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), sx: Math.abs(b.x - a.x) / this.vb[2], sy: Math.abs(b.y - a.y) / this.vb[3] };
    }
    free() { Object.values(this.images).forEach((u) => URL.revokeObjectURL(u)); this.images = {}; }
  }

  // ---- комнаты внутри зданий ----
  // На части карт в схеме здания залиты сплошным: планов комнат в ней нет. Зато у tarkov.dev есть снимки этажей
  // в разрезе — те же, что в режиме «Спутник». Берём из них только то, что внутри зданий, и кладём поверх схемы.
  const ROOM_GROUPS = { interchange: ['Structure', 'Garage', 'Buildings'], reserve: ['Buildings'], woods: ['Buildings'] };
  const loadTile = (src, z, x, y) => request('/api/tile?url=' + encodeURIComponent(L.Util.template(src, { z, x, y }))).then((r) => (r.ok ? r.blob() : null), () => null);
  // Рисование квадрата. Функция самодостаточная: она работает в отдельном потоке, чтобы карта в это время не дёргалась.
  // parts — части снимка, size — сторона квадрата в точках, f — во сколько раз снимок подробнее, paths — контуры зданий.
  async function drawRoom({ parts, size, q, f, at, paths, m }) {
    const make = (n) => new OffscreenCanvas(n, n), full = size + q; // на пиксель шире соседа: иначе при дробном масштабе между квадратами видны щели
    for (const p of parts) p.img = await createImageBitmap(p.blob).catch(() => null);
    const good = parts.filter((p) => p.img);
    if (!good.length) return null;
    const up = Math.max(1, size / f / good[0].img.width), blurry = up > 1.05;
    const pic = make(full), p = pic.getContext('2d', { willReadFrequently: blurry });
    p.imageSmoothingQuality = 'high';
    p.filter = 'saturate(.45) brightness(1.55)'; // снимки тёмные и пёстрые, а схема светлая и спокойная
    for (const { img, i, j } of good) {
      if (f >= 1) { p.drawImage(img, i * size / f, j * size / f, size / f, size / f); } else {
        const part = img.width * f; // нужен только кусок снимка
        p.drawImage(img, (at.x * f % 1) * img.width, (at.y * f % 1) * img.width, part, part, 0, 0, size, size);
      }
      img.close();
    }
    p.filter = 'none';
    p.drawImage(pic, size - 1, 0, 1, size, size, 0, q, size); p.drawImage(pic, 0, size - 1, full, 1, 0, size, full, q);
    if (blurry) {
      // Снимок крупнее, чем он есть, не сделать, но мыло убрать можно: стены на снимке прозрачные, и их край
      // делаем снова резким, а рисунку внутри возвращаем контраст мелких деталей. up — во сколько раз растянули.
      const s = make(full).getContext('2d', { willReadFrequently: true });
      s.filter = `blur(${up * 0.7}px)`; s.drawImage(pic, 0, 0);
      const a = p.getImageData(0, 0, full, full), d = a.data, b = s.getImageData(0, 0, full, full).data;
      for (let i = 0; i < d.length; i += 4) {
        if (!d[i + 3]) continue;
        for (let j = i; j < i + 3; j++) d[j] += (d[j] - b[j]) * 0.9;
        d[i + 3] = (d[i + 3] - 128) * up * 1.6 + 128;
      }
      p.putImageData(a, 0, 0);
    }
    const out = make(full), g = out.getContext('2d');
    if (paths) {
      g.setTransform(...m);
      for (const d of paths) g.fill(new Path2D(d));
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-in';
    }
    g.drawImage(pic, 0, 0);
    return out.transferToImageBitmap();
  }
  // Очередь к потоку: сначала квадраты, которые нужны на текущем масштабе; уехавшие с экрана пропускаем
  const roomQueue = [];
  let roomWorker = null, roomBusy = null;
  function roomNext() {
    if (roomBusy) return;
    while (roomQueue.length) {
      const job = roomQueue.splice(Math.max(0, roomQueue.findIndex((q) => q.now())), 1)[0];
      if (!job.alive()) { job.done(null); continue; }
      if (!roomWorker) {
        roomWorker = new Worker(URL.createObjectURL(new Blob([`const drawRoom = ${drawRoom};
          onmessage = (e) => drawRoom(e.data).catch(() => null).then((r) => postMessage(r, r ? [r] : []));`], { type: 'text/javascript' })));
        const end = (r) => { const b = roomBusy; roomBusy = null; if (b) b.done(r); roomNext(); };
        roomWorker.onmessage = (e) => end(e.data);
        roomWorker.onerror = (e) => { console.warn(T('Снимок этажа:'), e.message); end(null); };
      }
      roomBusy = job;
      roomWorker.postMessage(job.data);
      return;
    }
  }
  // Готовые квадраты держим под рукой: вернулись на то же место — рисовать заново не нужно
  const roomDone = new Map();
  function roomKeep(key, tile) {
    roomDone.delete(key); roomDone.set(key, tile);
    for (const [k, t] of roomDone) { if (roomDone.size <= 40) break; if (!t.isConnected) roomDone.delete(k); }
  }
  const RoomTiles = L.GridLayer.extend({
    createTile(at, done) {
      const n = this.getTileSize().x, { mask, src, native } = this.options, box = mask && schema.rect(at.z);
      const q = (window.devicePixelRatio || 1) > 1.1 ? 2 : 1, size = n * q; // на плотном экране берём снимок вдвое подробнее
      const key = [src, !!mask, at.z, at.x, at.y].join('|'), old = roomDone.get(key);
      if (old && !old.isConnected) { old.className = ''; old.style.opacity = ''; setTimeout(() => done(null, old), 0); return old; }
      const tile = document.createElement('canvas');
      if (mask && !mask.any((at.x * n - box.x) / box.sx + schema.vb[0], (at.y * n - box.y) / box.sy + schema.vb[1], n / Math.min(box.sx, box.sy))) { tile.width = tile.height = 1; setTimeout(() => done(null, tile), 0); return tile; } // зданий здесь нет — снимок не качаем
      const z = Math.min(native, at.z + q - 1), f = 2 ** (z - at.z), jobs = [], kx = box ? box.sx * q : 1, ky = box ? box.sy * q : 1;
      for (let i = 0; i < Math.max(1, f); i++) for (let j = 0; j < Math.max(1, f); j++) jobs.push(loadTile(src, z, Math.floor(at.x * f) + i, Math.floor(at.y * f) + j).then((blob) => ({ blob, i, j })));
      Promise.all(jobs).then((parts) => {
        if (mask && !schema) return; // карту уже сменили
        parts = parts.filter((p) => p.blob);
        if (!parts.length) { done(null, tile); return; }
        roomQueue.push({
          now: () => at.z === this._tileZoom, alive: () => !!tile.parentNode,
          data: { parts, size, q, f, at: { x: at.x, y: at.y }, paths: mask && mask.d, m: mask && [kx, 0, 0, ky, (box.x - at.x * n) * q - schema.vb[0] * kx, (box.y - at.y * n) * q - schema.vb[1] * ky] },
          done: (bmp) => {
            if (bmp) {
              tile.width = tile.height = bmp.width; tile.style.width = tile.style.height = n + 1 + 'px';
              tile.getContext('bitmaprenderer').transferFromImageBitmap(bmp);
              roomKeep(key, tile);
            }
            done(null, tile);
          },
        });
        roomNext();
      });
      return tile;
    },
  });
  const roomTiles = (src, mask = null) => new RoomTiles({
    src, mask, native: cfg.maxZoom, keepBuffer: 1, pane: 'rooms', updateWhenZooming: !LITE, tileSize: cfg.tileSize || 256, bounds: getBounds(cfg.bounds), maxZoom: Math.max(7, cfg.maxZoom),
  }).addTo(map);
  function roomsBuild(id) {
    const groups = ROOM_GROUPS[B.maps[id].nn], mask = groups && cfg.tilePath && schema.mask(groups);
    if (mask) { rooms = roomTiles(cfg.tilePath, mask); rooms.bringToBack(); roomsFade(); }
  }
  // На чужом этаже земля приглушена; если этаж нарисован в самой схеме, комнаты земли закрыли бы его — прячем
  function roomsFade() {
    const layer = floorNow() === null ? null : cfg.layers[floorNow()];
    if (rooms) rooms.setOpacity(!layer ? 1 : layer.svgLayer ? 0 : 0.3);
  }

  function dot(color, size = 14, text = '', tag = '', dx = 0) {
    return L.divIcon({ className: '', iconSize: [size, size], iconAnchor: [size / 2 - dx, size / 2],
      html: `<div class="mk" style="width:${size}px;height:${size}px;background:${color}">${ICONS[text] ? ic(text) : text}${tag ? `<span class="mk-tag">${esc(tag)}</span>` : ''}</div>` });
  }
  function addMarker(group, p, color, popup, { size = 14, text = '', label = '', search = '', tag = '', z = 0, dx = 0, exit = null } = {}) {
    const m = L.marker(pos(p), { zIndexOffset: z, icon: dot(color, size, text, tag, dx), riseOnHover: true });
    if (popup) m.bindPopup(popup);
    if (label) m.bindTooltip(esc(label), { permanent: false, direction: 'top', offset: [0, -6] });
    m.addTo(groups[group]);
    markersMeta.push({ m, p, g: group, exit });
    counts[group] = (counts[group] || 0) + 1;
    const st = search || label;
    if (st) sidx.push({ txt: st.toLowerCase(), label: label || st, g: group, p, ref: m });
    return m;
  }
  // Ближайший выход ЧВК; каждое следующее касание — следующий по расстоянию
  let exitAt = { seen: null, i: 0 };
  function nearExit() {
    const me = map && here();
    if (!map) return;
    if (!me) return toast(T('Сначала нажмите PrtScn в рейде, чтобы карта знала, где вы'), 'camera');
    const list = markersMeta.filter((x) => x.exit && x.exit.faction !== 'scav' && !(x.exit.cond && x.exit.cond.unknown)).sort((a, b) => LootFinder.dist(me, a.p) - LootFinder.dist(me, b.p));
    if (!list.length) return toast(T('Для этой карты выходы неизвестны'), 'door-open');
    const seen = lastPosTime() + mapId;
    exitAt = { seen, i: exitAt.seen === seen ? (exitAt.i + 1) % list.length : 0 };
    const x = list[exitAt.i], w = wayTo(x.p);
    if (!layersState()[x.g]) { toggleLayer(x.g); renderLayerList(); }
    showPoint(x.p);
    setTimeout(() => x.m.openPopup(), 400);
    toast(T('{0}: {1} м.{2}', x.exit.name, w.m, list.length > 1 ? ` ${T('Ещё раз — следующий')}` : ''), 'door-open');
  }
  function flash(p) {
    if (!map) return;
    const c = L.circleMarker(pos(p), { radius: 24, color: '#fff', weight: 3, fill: false, interactive: false, className: 'map-flash' }).addTo(map);
    setTimeout(() => c.remove(), 2600);
  }
  function showPoint(p) {
    if (p.y !== undefined && hasFloors() && floorFor(p) !== floorNow()) setFloor(floorFor(p));
    ui.map.follow = false; renderFollowBtn();
    map.setView(pos(p), Math.max(map.getZoom(), (cfg.minZoom || 1) + 2.5), { animate: true });
    flash(p);
  }
  // поиск по карте: выходы, ключи, предметы на полу, контейнеры, места
  function search(q) {
    q = q.trim().toLowerCase();
    if (q.length < 2) return [];
    const words = q.split(/\s+/);
    const order = Object.fromEntries(allLayers().map(([k], i) => [k, i]));
    const out = [];
    const seen = new Set();
    sidx.forEach((e, i) => {
      if (!words.every((w) => e.txt.includes(w))) return;
      const k = e.label + '|' + Math.round(e.p.x) + '|' + Math.round(e.p.z);
      if (!seen.has(k)) { seen.add(k); out.push(i); }
    });
    out.sort((a, b) => (order[sidx[a].g] ?? 99) - (order[sidx[b].g] ?? 99));
    const L2 = Object.fromEntries(allLayers().map((l) => [l[0], l]));
    return out.slice(0, 40).map((i) => ({ i, label: sidx[i].label, g: sidx[i].g, layer: (L2[sidx[i].g] || [])[1] || '', sw: layerSw(sidx[i].g, (L2[sidx[i].g] || [])[2] || '#888') }));
  }
  function goto(i) {
    const e = sidx[i];
    if (!e || !map) return;
    if (e.g !== 'places' && !layersState()[e.g]) { toggleLayer(e.g); renderLayerList(); }
    showPoint(e.p);
    setTimeout(() => e.ref.openPopup && e.ref.openPopup(), 400);
  }
  // линейка: клики по карте ставят точки, показывается расстояние в метрах
  function rulerToggle() {
    if (!map) return false;
    if (ruler) { ruler.layer.remove(); ruler = null; map.getContainer().classList.remove('ruling'); return false; }
    ruler = { pts: [], layer: L.layerGroup().addTo(map) };
    map.getContainer().classList.add('ruling');
    const last = (S.raid.positions || []).filter((x) => !x.mapId || mapGroup(mapId).includes(x.mapId)).slice(-1)[0];
    if (last) rulerAdd(L.latLng(last.position.z, last.position.x));
    return true;
  }
  function rulerAdd(latlng) {
    ruler.pts.push(latlng);
    ruler.layer.clearLayers();
    L.polyline(ruler.pts, { color: '#ffd75e', weight: 3, dashArray: '7 6', interactive: false }).addTo(ruler.layer);
    let total = 0;
    ruler.pts.forEach((pt, i) => {
      if (i) total += Math.hypot(pt.lat - ruler.pts[i - 1].lat, pt.lng - ruler.pts[i - 1].lng);
      L.circleMarker(pt, { radius: 5, color: '#000', weight: 1.5, fillColor: '#ffd75e', fillOpacity: 1, interactive: false }).addTo(ruler.layer);
      if (i) L.marker(pt, { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="ruler-tip ${i === ruler.pts.length - 1 ? 'last' : ''}">${T('{0} м', Math.round(total))}</div>` }) }).addTo(ruler.layer);
    });
  }
  // Для контейнеров, которые стоят не всегда: сколько их бывает за рейд и сколько всего мест
  function layerCount(k) {
    const p = k.startsWith('c_') ? present(k.slice(2)) : null;
    return p === null || p >= 0.95 ? counts[k] : T('≈{0} из {1}', Math.max(1, Math.round(counts[k] * p)), counts[k]);
  }
  function layerListHtml() {
    const st = layersState();
    const sect = (key) => allLayers().filter((l) => l[4] === key && (counts[l[0]] || ALWAYS.includes(l[0])));
    const photos = counts.places ? `<label class="layer-toggle layer-photo"><input type="checkbox" data-layer="places" ${st.places ? 'checked' : ''}>${layerSw('places', layerColor('places'))}<span class="grow"><b>${T('Значки фото на карте')}</b><small>${T('Без них фото всё равно видно в окошке точки')}</small></span></label>` : '';
    return photos + `<div class="row" style="gap:6px;margin-bottom:6px"><button class="small grow" data-act="layersAll" data-v="1">${ic('eye', 'sm')} ${T('Показать всё')}</button><button class="small grow" data-act="layersAll" data-v="0">${ic('eye-off', 'sm')} ${T('Скрыть всё')}</button></div>` +
      SECTIONS.map(([key, name]) => {
        const list = sect(key);
        if (!list.length) return '';
        const on = list.filter((l) => st[l[0]]).length;
        const open = key === 'main' || key === 'danger' || on > 0 || (ui.map.open && ui.map.open[key]);
        return `<details class="lsect" data-sect="${key}" ${open ? 'open' : ''}><summary class="legend-sect">${name} <span class="muted">${on}/${list.length}</span></summary>${key === 'cont' ? `<div class="muted small" style="margin:2px 0 6px">${T('Залитый значок — стоит всегда. Контур — место, где контейнер появляется не в каждом рейде: «≈4 из 14» значит около 4 за рейд.')}</div>` : ''}${list.map(([k, nm, color]) => `<label class="layer-toggle"><input type="checkbox" data-layer="${k}" ${st[k] ? 'checked' : ''}>${layerSw(k, color)}<span class="grow">${esc(nm)}</span>${counts[k] ? `<span class="cnt">${layerCount(k)}</span>` : ''}</label>`).join('')}</details>`;
      }).join('');
  }
  function renderLayerList() { const box = $('#layerList'); if (box) box.innerHTML = layerListHtml(); }
  function setAll(on) {
    const st = layersState();
    for (const [k] of allLayers()) {
      if (['labels', 'custom', 'trail'].includes(k)) continue;
      if (!counts[k] && !ALWAYS.includes(k)) continue;
      st[k] = on;
      showGroup(k, on);
    }
    localStorage.setItem('rb_layers', JSON.stringify(st));
    renderLayerList(); renderFloors();
  }
  function addOutline(group, outline, color, popup, style) {
    if (!outline || outline.length < 3) return;
    const poly = L.polygon(outline.map(pos), { color, weight: 1.5, fillOpacity: 0.12, interactive: !!popup, ...style });
    if (popup) poly.bindPopup(popup);
    poly.addTo(groups[group]);
  }

  // метки не с выбранного этажа — полупрозрачные, подписи мест — только своего этажа
  function refreshFloorFade() {
    for (const { m, p, g } of markersMeta) {
      const el = m.getElement && m.getElement();
      if (!el || p.y === undefined) continue;
      const mk = el.querySelector('.mk');
      if (mk) { mk.classList.toggle('off', !onFloor(p)); mk.classList.toggle('quest', g === 'quests'); }
    }
    for (const { m, on } of labels) { const el = m.getElement(); if (el) el.style.display = !on || on.has(floorNow()) ? '' : 'none'; }
  }
  function fadeDots() { for (const d of dots) if (dotFloor(d) && d._map) d.redraw(); }
  // Сколько мест с лутом на каждом этаже: из поиска лута или из включённых слоёв.
  function floorCounts() {
    const n = {}, add = (f, k) => { n[f] = (n[f] || 0) + k; };
    if (finder) { for (const x of finder.pts) add(x.f, 1); } else if (map) {
      const st = layersState();
      for (const [g, per] of Object.entries(lootPerFloor)) if (st[g]) for (const [f, k] of Object.entries(per)) add(f, k);
    }
    return n;
  }

  function setFloor(i) {
    const changed = floorNow() !== (i ?? null);
    ui.map.floor = i;
    const layer = i === null || i === undefined ? null : cfg.layers[i];
    if (schema) schema.setFloor(layer ? layer.svgLayer || null : null, !!layer && !layer.show);
    if (floorTiles) { map.removeLayer(floorTiles); floorTiles = null; }
    if (baseTiles) baseTiles.setOpacity(layer ? 0.35 : 1);
    roomsFade();
    if (schema && layer && layer.tilePath && !layer.svgLayer) floorTiles = roomTiles(layer.tilePath); // этажа нет в схеме, но есть снимок
    if (baseTiles && layer && layer.tilePath) {
      floorTiles = L.tileLayer(layer.tilePath, {
        tileSize: cfg.tileSize || 256, bounds: getBounds(cfg.bounds), maxZoom: Math.max(7, cfg.maxZoom), maxNativeZoom: cfg.maxZoom,
      }).addTo(map);
    }
    refreshFloorFade(); fadeDots();
    if (changed && finder) { finderDraw(); routeDraw(); renderLootPane(); }
    renderFloors();
  }

  function playerIcon(rotation) {
    let add = cfg.coordinateRotation || 0;
    if (add === 90 || add === 270) add += 180;
    const r = (rotation || 0) + add;
    return L.divIcon({ className: '', iconSize: [40, 40], iconAnchor: [20, 20],
      html: `<div class="player"><span class="ring"></span><svg viewBox="0 0 40 40" style="transform: rotate(${r}deg)"><path d="M20 2 L28 16 L20 12.5 L12 16 Z" fill="#ffd75e" stroke="#000" stroke-width="1.5" stroke-linejoin="round"/><circle cx="20" cy="20" r="7.5" fill="#ffd75e" stroke="#000" stroke-width="2.2"/><circle cx="20" cy="20" r="2.6" fill="#000"/></svg></div>` });
  }

  function drawPlayer(centre) {
    if (!map) return;
    if (playerMarker) { playerMarker.remove(); playerMarker = null; }
    groups.trail && groups.trail.clearLayers();
    const list = (S.raid.positions || []).filter((p) => !p.mapId || mapGroup(mapId).includes(p.mapId));
    const hintEl = $('#mapEmpty'); if (hintEl) hintEl.style.display = list.length ? 'none' : '';
    if (!list.length) return;
    const last = list[list.length - 1];
    if (ui.map.layers.trail && list.length > 1) {
      L.polyline(list.map((p) => pos(p.position)), { color: '#ffd75e', weight: 2, dashArray: '4 6', opacity: 0.8 }).addTo(groups.trail);
      list.slice(0, -1).forEach((p) => L.circleMarker(pos(p.position), { renderer: canvas, radius: 4, color: '#000', weight: 1, fillColor: '#ffd75e', fillOpacity: 1, interactive: false }).addTo(groups.trail));
    }
    playerMarker = L.marker(pos(last.position), { icon: playerIcon(last.rotation), zIndexOffset: 2000 })
      .bindPopup(`<b>${T('Вы здесь')}</b><br>${T('x {0}, z {1}, высота {2}', last.position.x.toFixed(1), last.position.z.toFixed(1), last.position.y.toFixed(1))}<br><span class="muted">${new Date(last.time).toLocaleTimeString(I18N.locale)}</span>`)
      .addTo(map);
    if (S.settings.autoFloor) {
      const f = floorFor(last.position);
      if (f !== floorNow()) setFloor(f);
    }
    if (finder && finder.route) routeRefresh();
    Places.renderNear();
    if (centre && ui.map.follow) map.setView(pos(last.position), Math.max(map.getZoom(), (cfg.minZoom || 1) + 2), { animate: true });
  }

  function questMarkers() {
    const ids = mapGroup(mapId);
    counts.quests = 0; sidx = sidx.filter((e) => e.g !== 'quests');
    for (const t of Object.values(B.tasks)) {
      if (taskStatus(t.id) !== 'active' || isDeferred(t.id)) continue;
      for (const o of t.objectives) {
        if (objComplete(o)) continue;
        const popup = (p, may = '') => `<b>${esc(t.name)}</b><br>${ic(OBJ_ICON[o.type] || 'circle', 'sm')} ${esc(o.description)}<br><span class="muted">${esc(trader(t.trader).name)}${hasFloors() && p.y !== undefined ? ' · ' + esc(floorName(floorFor(p))) : ''}</span>${may}${Places.questPhotos(t.id)}`;
        const pts = objPoints(o, ids), own = pts.some((x) => x.map === mapId);
        for (const x of pts) {
          if (x.exit && own && x.map !== mapId) continue; // у дневной и ночной карты выходы одни и те же
          const may = x.may ? `<br><i>${T('возможное место предмета')}</i>` : x.exit ? `<br>${ic('door-open', 'sm')} ${esc(x.exit)}` : '';
          addMarker('quests', x.p, x.may ? '#ffb13a' : '#ff8c3a', () => popup(x.p, may), { size: x.may ? 18 : 22, text: x.may ? 'circle-help' : 'target', label: t.name, search: t.name + ' ' + (o.description || ''), dx: x.exit ? -20 : 0 });
          if (x.zone) addOutline('quests', x.zone.outline, '#ff8c3a');
        }
      }
    }
  }

  function build(id) {
    mapId = id;
    const m = B.maps[id];
    cfg = m && MapAlign.config(m.nn, m.cfg);
    if (cfg) cfg = { ...cfg, layers: Floors.refine(m.nn, cfg.layers) };
    const host = $('#leaflet');
    if (schema) schema.free();
    roomDone.clear();
    if (map) { map.remove(); map = null; }
    groups = {}; markersMeta = []; dots = []; labels = []; lootPerFloor = {}; rooms = null; playerMarker = null; schema = null; baseTiles = null; floorTiles = null;
    counts = {}; sidx = []; ruler = null; finder = null; pinLayer = null;
    const ctypes = {};
    for (const c of (m && m.containers) || []) ctypes[c.c] = (ctypes[c.c] || 0) + 1;
    contLayers = Object.keys(ctypes).map((cid) => { const nm = B.containerNames[cid] || T('Контейнер'); return ['c_' + cid, nm, contLook(cid)[1], false, 'cont']; })
      .sort((a, b) => ctypes[b[0].slice(2)] - ctypes[a[0].slice(2)]);
    if (!cfg) { host.innerHTML = '<div class="empty">' + ic('map') + `<div>${T('Для этой карты нет интерактивной схемы.')}</div></div>`; Places.reset(id); return; }
    const maxZoom = Math.max(7, cfg.maxZoom || 6);
    map = L.map(host, {
      crs: makeCRS(cfg), zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 80, wheelDebounceTime: 15, attributionControl: false,
      zoomAnimation: true, fadeAnimation: true, markerZoomAnimation: true, inertia: true,
      minZoom: cfg.minZoom || 1, maxZoom, maxBounds: scaledBounds(cfg.bounds, 1.5), zoomControl: false,
    });
    // Порядок снизу вверх: схема → зоны → мелкие значки → крупные метки. Раньше схема ложилась поверх значков лута.
    for (const [name, z] of [['schemaBase', 150], ['schema', 160], ['rooms', 170], ['dots', 420], ['routeLine', 430]]) map.createPane(name).style.zIndex = z;
    map.getPane('schemaBase').style.pointerEvents = 'none'; map.getPane('rooms').style.pointerEvents = 'none'; map.getPane('routeLine').style.pointerEvents = 'none';
    canvas = L.canvas({ padding: LITE ? 0.25 : 0.4, pane: 'dots', tolerance: L.Browser.mobile ? 8 : 2 });
    const bounds = getBounds(cfg.bounds);
    const useSat = mapStyle() === 'sat' && cfg.tilePath;
    if (useSat || !cfg.svgPath) {
      baseTiles = L.tileLayer(cfg.tilePath, { tileSize: cfg.tileSize || 256, bounds, maxZoom, maxNativeZoom: cfg.maxZoom }).addTo(map);
    } else {
      request('/api/svg?url=' + encodeURIComponent(cfg.svgPath)).then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); }).then((txt) => {
        if (mapId !== id || !map || map.getContainer() !== host) return;
        schema = new Schema(txt, cfg.svgLayer, m.nn, cfg.svgBounds || cfg.bounds);
        setFloor(ui.map.floor ?? null);
        roomsBuild(id);
      }).catch(() => toast(T('Не удалось загрузить схему карты')));
    }
    map.fitBounds(bounds);
    const seen = ui.map.views[id]; // вернуться туда, где карту смотрели в прошлый раз
    if (seen) map.setView(seen.c, seen.z, { animate: false });
    markersAsOne();
    // на телефоне подсказка и кнопки закрывали бы окошко точки — прячем их, пока оно открыто
    map.on('popupopen', (e) => { $('#mapwrap').classList.add('has-pop'); Places.popupOpened(e.popup.getElement()); });
    map.on('popupclose', () => $('#mapwrap').classList.remove('has-pop'));
    $('#mapwrap').classList.remove('has-pop');

    for (const [k] of allLayers()) {
      groups[k] = L.layerGroup();
      if (layersState()[k] && !hiddenByFinder(k)) groups[k].addTo(map);
    }

    // Выходы ЧВК и Дикого часто стоят в одной точке: сдвигаем Дикого вбок. Непроверенный рядом с обычным — тоже, и без подписи
    const near = (e, r) => m.extracts.some((x) => x !== e && x.faction !== 'scav' && !(x.cond && x.cond.unknown) && Math.hypot(x.position.x - e.position.x, x.position.z - e.position.z) < r);
    for (const e of m.extracts) {
      const unknown = !!(e.cond && e.cond.unknown), g = exitGroup(e), who = { pmc: T('ЧВК'), pmcif: T('ЧВК'), scav: T('Дикий'), shared: T('общий для ЧВК и Дикого') }[g];
      const at = e.cond && e.cond.outside ? { x: e.position.x, z: e.position.z } : e.position; // без высоты метка видна на всех этажах
      addMarker(g, at, layerColor(g), () => exitPopup(e, who) + '<br>' + pinBtn(e.position, e.name, 'door-open') + Places.exitPhotos(e.id, e.name), { size: 24, text: e.cond ? e.cond.ic : 'door-open', tag: e.cond && !(unknown && near(e, 40)) ? e.cond.s : '', label: e.name,
        z: g === 'scav' || unknown ? 0 : e.cond ? 500 : 600, exit: e, dx: (g === 'scav' || unknown) && near(e, 15) ? 18 : 0,
        search: T('{0} выход {1}', e.name, g === 'scav' ? '' : e.cond ? `${T('с условием')} ` + e.cond.s : T('без условий')) });
    }
    for (const t of m.transits) addMarker('transits', t.position, '#5fd0d6', () => `<b>${esc(t.name)}</b><br>${T('Переход на: {0}{1}', esc(mapName(t.to)), Places.exitPhotos(t.id, t.name))}`, { size: 24, text: 'arrow-left-right', label: t.name });
    drawHazards(m, useSat || !cfg.svgPath);
    for (const b of m.bosses) {
      const mob = B.mobs[b.mob];
      for (const l of b.locs) {
        if (!l.pos) continue;
        addMarker('bosses', l.pos, '#e0534a', `<b>${esc(mob ? mob.name : b.mob)}</b><br>${T('Шанс появления: {0}%', Math.round(b.chance * 100))}<br>${esc(l.name) || T('Это место')} (${Math.round((l.chance || 0) * 100)}%)`, { size: 26, text: 'skull', search: (mob ? mob.name : b.mob) + ` ${T('босс')} ` + l.name, label: mob ? mob.name : b.mob });
      }
    }
    // мелких точек бывают тысячи — рисуем их значками на canvas, это намного быстрее DOM-маркеров
    const dotOn = (g, p, color, popup, size = 17, txt = '', label = '', hollow = false) => {
      const c = iconDot(p, sprite(layerIc(g), color, size, g.startsWith('c_'), 0, hollow), size, isLoot(g)).bindPopup(popup).addTo(groups[g]);
      dots.push(c);
      if (isLoot(g)) { const per = (lootPerFloor[g] = lootPerFloor[g] || {}); per[c._floor ?? null] = (per[c._floor ?? null] || 0) + 1; }
      counts[g] = (counts[g] || 0) + 1;
      if (txt) sidx.push({ txt: txt.toLowerCase(), label: label || txt, g, p, ref: c });
      return c;
    };
    const colorOf = Object.fromEntries(allLayers().map((l) => [l[0], l[2]]));
    const roomAt = (l) => m.rooms.find((r) => r.key === l.key && LootFinder.dist(r.position, l.position) < 15);
    for (const l of m.locks) {
      const it = item(l.key), r = roomAt(l);
      dotOn('keys', l.position, colorOf.keys, () => `<b>${esc(it.n)}</b><br>${iconImg(it, 'icon sm')} ${rub(fleaPrice(it))}${l.power ? '<br>' + ic('zap', 'sm') + ` ${T('нужно электричество')}` : ''}${r ? roomInside(r) : ''}<br>${Places.keyBtn(l.key)}${pinBtn(l.position, it.n, 'key-round')}${Places.doorPhotos(l.key)}`, 20, it.n + ' ' + (it.s || ''), it.n);
    }
    for (const r of m.rooms) {
      if (!r.sure.length) continue;
      const it = item(r.key);
      addMarker('rooms', r.position, layerColor('rooms'), () => `<b>${esc(roomName(r))}</b>${roomInside(r)}${pinBtn(r.position, roomName(r), 'gem')}${Places.doorPhotos(r.key)}`,
        { size: 24, text: 'gem', tag: roomTag(r), label: roomName(r), search: `${it.n} ${r.sure.map((id) => item(id).n).join(' ')}` });
    }
    const SIDE_RU = { pmc: T('ЧВК'), scav: T('Дикие'), all: T('все') };
    for (const s of m.spawns) dotOn('spawns', s.position, colorOf.spawns, T('Спавн: {0}', esc((s.sides || []).map((x) => SIDE_RU[x] || x).join(', '))), 14);
    for (const c of m.containers) {
      const nm = B.containerNames[c.c] || T('Контейнер');
      dotOn('c_' + c.c, c.position, colorOf['c_' + c.c], () => `<b>${esc(nm)}</b>${presentNote(c.c)}${contPopup(c.c)}${pinBtn(c.position, nm, contLook(c.c)[0])}`, 18, nm, '', !always(c.c));
    }
    for (const s of m.stationary) dotOn('stationary', s.position, colorOf.stationary, T('Станковый пулемёт'));
    for (const s of m.snipers || []) dotOn('snipers', s.position, colorOf.snipers, `<b>${T('Снайпер-Дикий')}</b><br>${T('Стоит на возвышенности и стреляет издалека')}`, 20, T('снайпер'));
    for (const w of m.switches || []) dotOn('switches', w.position, colorOf.switches, `<b>${T('Рубильник / кнопка')}</b><br><span class="muted small">${esc(w.name.replace(/_/g, ' ').slice(0, 60))}</span>`, 19, T('рубильник кнопка'), T('Рубильник'));
    const loosePopup = (l) => `<b>${T('Здесь может лежать')}</b>${wikiNote(l)}<div class="loose-list">${l.items.map((id) => { const it = item(id); return `<div class="row small">${iconImg(it, 'icon sm')}<span class="grow">${esc(it.n)}</span><b class="price">${kRub(bestValue(it))}</b></div>`; }).join('')}</div>${l.all && l.all.length > l.items.length ? `<div class="muted small">${T('и ещё {0}', l.all.length - l.items.length)}</div>` : ''}`;
    for (const l of m.loose || []) {
      const lays = [...new Set((l.gs || []).map((g) => LOOT_LAYER[g]).filter(Boolean))];
      if (!lays.length) lays.push('l_other');
      const names = l.items.map((id) => { const it = item(id); return it.n + ' ' + (it.s || ''); }).join(' | ');
      const top = item(l.items[0]);
      for (const g of lays) dotOn(g, l.position, colorOf[g], () => loosePopup(l) + pinBtn(l.position, top.n, LAYER_IC[g]) + ' ' + Places.spotPhotos([{ p: l.position, ids: l.items }], top.n), 18, names, top.n);
    }
    for (const lab of cfg.labels || []) {
      const p = { x: lab.position[0], z: lab.position[1], y: lab.position[2] ?? (lab.top !== undefined ? (lab.top + lab.bottom) / 2 : undefined) };
      const size = Math.max(10, Math.min(18, (lab.size || 100) / 8));
      const mk = L.marker(pos(p), { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0],
        html: `<div class="map-label" style="font-size:${size}px;transform:translate(-50%,-50%) rotate(${lab.rotation || 0}deg)">${esc(lab.text)}</div>` }) });
      mk.addTo(groups.labels);
      labels.push({ m: mk, on: Floors.span(cfg.layers, p, lab.bottom, lab.top) });
      sidx.push({ txt: String(lab.text).toLowerCase(), label: lab.text, g: 'labels', p, ref: mk });
    }
    questMarkers();
    drawCustom();
    drawSquad();
    drawPlaces();

    map.on('mousemove', (e) => { const c = $('#coords'); if (c) c.textContent = `x ${e.latlng.lng.toFixed(0)}  z ${e.latlng.lat.toFixed(0)}`; });
    map.on('contextmenu', (e) => addCustomPrompt(e.latlng));
    map.on('click', (e) => { if (ruler) rulerAdd(e.latlng); });
    map.on('dragstart', () => { ui.map.follow = false; renderFollowBtn(); });
    map.on('moveend', () => { ui.map.views[id] = { c: map.getCenter(), z: map.getZoom() }; });
    let ps = placeSize();
    map.on('zoomend', () => { if (finder) finderDraw(); if (ps !== placeSize()) { ps = placeSize(); drawPlaces(); } });
    if (L.Browser.mobile) map.on('click', () => { if (!ruler && ui.map.side) setSide(false); }); // тап по карте убирает панель
    const f = ui.map.focus && mapGroup(id).includes(ui.map.focus.mapId) ? ui.map.focus : null;
    if (f) { ui.map.focus = null; ui.map.follow = false; renderFollowBtn(); }
    drawPlayer(true);
    renderFloors();
    if (f) {
      if (f.layer && !layersState()[f.layer]) toggleLayer(f.layer);
      if (f.p.y !== undefined && hasFloors()) setFloor(floorFor(f.p));
      map.setView(pos(f.p), (cfg.minZoom || 1) + 2.5, { animate: false });
      flash(f.p);
    }
    renderLayerList();
    setFloor(floorNow());
    finderRefresh();
    Places.reset(id);
    // «На карте»: сразу открываем окошко точки, там описание и фото
    const hit = f && markersMeta.find((x) => x.g === f.layer && x.m.getPopup && x.m.getPopup() && LootFinder.dist(x.p, f.p) < 0.5);
    if (hit) setTimeout(() => { if (map && map.hasLayer(hit.m)) hit.m.openPopup(); }, 350);
  }

  // ---- опасные зоны ----
  // На нарисованных схемах зоны обведены точно, а в данных игры это грубые прямоугольники: на Лесу они накрывают весь двор депо.
  // Где есть точный контур, рисуем его. Прямоугольник, у которого нет пары, остаётся как был.
  const inPoly = (o, x, z) => { let hit = false; for (let i = 0, j = o.length - 1; i < o.length; j = i++) if ((o[i][1] > z) !== (o[j][1] > z) && x < (o[j][0] - o[i][0]) * (z - o[i][1]) / (o[j][1] - o[i][1]) + o[i][0]) hit = !hit; return hit; };
  function drawHazards(m, noSchema) {
    const zones = m.zones || []; // в копии данных на телефоне от прошлой версии контуров ещё нет
    const ZONE = { minefield: T('Минное поле'), sniper: T('Снайперы'), danger: T('Опасная зона') };
    const paired = (h) => { // точный контур проходит по этому прямоугольнику: значит, остальная его часть на схеме безопасна
      if (!zones.length || !h.outline || h.outline.length < 4) return false;
      const [a, b, , d] = h.outline;
      for (let i = 0.5; i < 10; i++) for (let j = 0.5; j < 10; j++) { const x = a.x + (b.x - a.x) * i / 10 + (d.x - a.x) * j / 10, z = a.z + (b.z - a.z) * i / 10 + (d.z - a.z) * j / 10; if (zones.some((q) => inPoly(q.o, x, z))) return true; }
      return false;
    };
    for (const z of zones) {
      const popup = `<b>${ZONE[z.t]}</b><div class="small">${T('Не заходите сюда.')}</div><div class="muted small">${T('Контур со схемы карты. Границы в данных игры грубее и местами шире, их можно включить в «Слоях».')}</div>`;
      // на схеме зона уже нарисована — добавляем только подсказку по нажатию
      addOutline('hazards', z.o.map(([x, zz]) => ({ x, z: zz })), '#d9433a', popup, noSchema ? { fillOpacity: 0.22 } : { opacity: 0, fillOpacity: 0 });
      addMarker('hazards', middle(z.o), '#d9433a', popup, { size: 18, text: 'triangle-alert', search: ZONE[z.t] + ` ${T('опасн')}`, label: ZONE[z.t] });
    }
    const size = (h) => { const xs = (h.outline || []).map((p) => p.x), zs = (h.outline || []).map((p) => p.z); return xs.length ? (Math.max(...xs) - Math.min(...xs)) * (Math.max(...zs) - Math.min(...zs)) : 0; };
    for (const h of m.hazards) {
      const name = `<b>${esc(h.name || h.hazardType)}</b>`;
      if (paired(h)) { addOutline('hazbox', h.outline, '#b0584f', name + `<div class="muted small">${T('Прямоугольник из данных игры. Точный контур — в слое «Опасные зоны».')}</div>`, { dashArray: '5 5', fillOpacity: 0.05 }); counts.hazbox = (counts.hazbox || 0) + 1; continue; }
      // Лабиринт: одна «зона» под полом накрывает всю карту, и настоящие ловушки в ней не видны
      if (m.hazards.length > 5 && size(h) > 8 * m.hazards.reduce((a, x) => a + (x === h ? 0 : size(x)), 0)) { addOutline('hazbox', h.outline, '#b0584f', name + `<div class="muted small">${T('Граница из данных игры накрывает почти всю карту, поэтому по умолчанию скрыта.')}</div>`); continue; }
      if (h.position) addMarker('hazards', h.position, '#d9433a', name, { size: 18, text: 'triangle-alert', search: (h.name || h.hazardType || '') + ` ${T('опасн')}` });
      addOutline('hazards', h.outline, '#d9433a');
    }
  }
  // Точка внутри контура подальше от краёв: у изогнутой зоны середина может оказаться снаружи
  function middle(o) {
    const xs = o.map((p) => p[0]), zs = o.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    let best = { x: xs[0], z: zs[0] }, far = -1;
    for (let i = 0.5; i < 14; i++) for (let j = 0.5; j < 14; j++) {
      const x = x0 + (x1 - x0) * i / 14, z = z0 + (z1 - z0) * j / 14;
      if (!inPoly(o, x, z)) continue;
      const d = Math.min(...o.map((p) => Math.hypot(p[0] - x, p[1] - z)));
      if (d > far) { far = d; best = { x, z }; }
    }
    return best;
  }

  // ---- места с фото ----
  let pinLayer = null;
  const placeSize = () => (map.getZoom() < (cfg.minZoom || 1) + 1.5 ? (LITE ? 20 : 17) : LITE ? 32 : 25); // издалека значки мельче, чтобы не закрывали карту
  // Значок здания лежит под точками: иначе он накрывает точку ключа, и нажатие открывает список вместо фото
  const placesBack = () => groups.places.eachLayer((d) => { if (d._map) d.bringToBack(); });
  function drawPlaces() {
    if (!map || !groups.places) return;
    groups.places.clearLayers();
    sidx = sidx.filter((e) => e.g !== 'places');
    const list = Places.marks(mapId), color = layerColor('places'), size = placeSize();
    counts.places = list.length;
    for (const g of list) {
      const d = iconDot(g.p, sprite(g.ic, color, size, true, g.n > 1 && size > 20 ? g.n : 0), size, false);
      d.options.bubblingMouseEvents = false; // иначе касание карты сразу закроет панель
      d.on('click', () => Places.openGroup(g.i)).bindTooltip(esc(g.label), { direction: 'top', offset: [0, -10] }).addTo(groups.places);
    }
    placesBack();
    for (const e of Places.searchList(mapId)) sidx.push({ txt: e.txt.toLowerCase(), label: e.label, g: 'places', p: e.p, ref: { openPopup: e.open } });
    Places.renderNear();
  }
  // Номера мест открытой карточки; at — место, которое сейчас на фото
  const PL_PIN = LITE ? [34, 34] : [26, 26];
  function placePins(list, at, follow) {
    if (pinLayer) { pinLayer.remove(); pinLayer = null; }
    pinPts = list ? list.map((x) => x.p) : [];
    if (!map || !list || !list.length) return;
    // на телефоне этаж открытого места включается сам: искать кнопку на бегу некогда
    if (at && follow && SMALL() && at[1] !== null && hasFloors()) { const f = floorFor({ x: at[0], y: at[1], z: at[2] }); if (f !== floorNow()) setFloor(f); }
    pinLayer = L.layerGroup().addTo(map);
    const me = lastPos();
    if (at && me) L.polyline([pos(me), L.latLng(at[2], at[0])], { pane: 'routeLine', color: '#ffe08a', weight: 3, dashArray: '2 8', lineCap: 'round', interactive: false }).addTo(pinLayer);
    const near = (p) => !!at && Math.hypot(p.x - at[0], p.z - at[2]) < 0.5 && Math.abs((p.y || 0) - at[1]) < 0.5;
    for (const { p, n, i } of list) {
      const on = near(p), other = p.y !== undefined && hasFloors() && floorFor(p) !== floorNow();
      L.marker(pos(p), { zIndexOffset: on ? 3000 : 2000, icon: L.divIcon({ className: '', iconSize: PL_PIN, iconAnchor: [PL_PIN[0] / 2, PL_PIN[1] / 2], html: `<div class="pl-pin ${on ? 'on' : ''} ${other ? 'other' : ''} ${ui.loot.done[LootFinder.keyOf(p)] ? 'done' : ''}">${n || ic('lock')}</div>` }) }).on('click', () => Places.pinClick(i)).addTo(pinLayer);
    }
    if (!at || !follow) return;
    if (SMALL() && ui.map.side) { sheetFit(at, me); return; }
    // точка должна быть видна и не прятаться под панелью
    const q = map.latLngToContainerPoint(L.latLng(at[2], at[0])), s = map.getSize(), right = ui.map.side ? 370 : 40;
    if (q.x < 40 || q.y < 70 || q.x > s.x - right || q.y > s.y - 40) { ui.map.follow = false; renderFollowBtn(); map.panBy([q.x - (s.x - right) / 2, q.y - s.y / 2]); }
  }

  // Телефон: место и вы сами — в свободной части экрана над панелью. Если всё уже видно, карту не двигаем
  function sheetFit(at, me) {
    const s = map.getSize(), side = $('#mapside'), low = PHONE() ? s.y - side.offsetHeight : s.y, wide = PHONE() ? s.x : s.x - side.offsetWidth, p = L.latLng(at[2], at[0]), z = (cfg.minZoom || 1) + 2.5;
    const free = (ll) => { const q = map.latLngToContainerPoint(ll); return q.x > 30 && q.x < wide - 30 && q.y > 66 && q.y < low - 24; };
    const both = me && LootFinder.dist(me, { x: at[0], z: at[2] }) < 250;
    if (map.getZoom() >= z - 0.5 && free(p) && (!both || free(pos(me)))) return;
    ui.map.follow = false; renderFollowBtn();
    map.fitBounds(L.latLngBounds(both ? [p, pos(me)] : [p]), { paddingTopLeft: [50, 76], paddingBottomRight: [50 + s.x - wide, s.y - low + 34], maxZoom: Math.max(map.getZoom(), z + 0.5) });
  }
  // Сколько метров и в какую сторону экрана от вас до места
  function wayTo(p) {
    const me = here();
    if (!me || !map) return null;
    const a = map.project(pos(me), 3), b = map.project(pos(p), 3);
    return { m: Math.round(LootFinder.dist(me, p)), a: Math.round(Math.atan2(b.x - a.x, a.y - b.y) * 180 / Math.PI) };
  }

  // Приблизить карту так, чтобы номера мест не сливались; only — места одного здания, если открыли его метку
  let pinPts = [];
  function pinsFit(only) {
    const list = only && only.length ? only : pinPts;
    if (!map || !list.length) return;
    ui.map.follow = false; renderFollowBtn();
    map.fitBounds(L.latLngBounds(list.map(pos)), { paddingTopLeft: [60, 130], paddingBottomRight: [ui.map.side ? 400 : 60, 60], maxZoom: Math.max(map.getZoom(), (cfg.minZoom || 1) + 3) });
  }

  // Комната под ключ: что внутри, по описанию на вики
  const roomName = (r) => { const n = I18N.lang === 'ru' && /от комнаты (.+)/.exec(item(r.key).n); return n ? `${T('Комната')} ` + n[1] : T('За дверью «{0}»', item(r.key).s); };
  function roomTag(r) {
    const n = {};
    for (const id of r.sure) { const g = LOOT_LAYER[item(id).g] || 'l_other'; n[g] = (n[g] || 0) + 1; }
    const g = Object.keys(n).sort((a, b) => n[b] - n[a])[0];
    return r.sure.length === 1 ? item(r.sure[0]).s : (LAYERS.find((l) => l[0] === g) || [])[1];
  }
  const LOOSE_RU = { valuables: T('ценности'), money: T('деньги'), food: T('еда и вода'), mods: T('модули оружия'), meds: T('медицина'), tech: T('электроника'), ammo: T('патроны'), weapons: T('оружие'), keys: T('ключ-карты'), docs: T('документы'), gear: T('снаряжение'), other: T('разное') };
  function roomInside(r) {
    const rows = (ids) => `<div class="loose-list">${ids.slice(0, 8).map((id) => { const it = item(id); return `<div class="row small">${iconImg(it, 'icon sm')}<span class="grow">${esc(it.n)}</span><b class="price">${kRub(bestValue(it))}</b></div>`; }).join('')}</div>${ids.length > 8 ? `<div class="muted small">${T('и ещё {0}', ids.length - 8)}</div>` : ''}`;
    const kindName = (k) => { const id = Object.keys(B.containerKinds).find((x) => B.containerKinds[x] === k); return id ? B.containerNames[id] : k; };
    const cont = Object.entries(r.cont).map(([k, n]) => esc(kindName(k)) + (n > 1 ? ' ×' + n : '')).join(', ');
    return `<div class="small muted" style="margin-top:4px">${ic('key-round', 'sm')} ${esc(item(r.key).n)}</div>
      ${r.sure.length ? `<div class="small good" style="margin-top:6px">${T('{0} (по вики):', r.sure.length > 1 ? T('Почти всегда лежит что-то из этого') : T('Почти всегда лежит'))}</div>${rows(r.sure)}` : ''}
      ${r.may.length ? `<div class="small muted" style="margin-top:6px">${r.split ? T('Ключ открывает несколько комнат, в одной из них бывает:') : T('Иногда бывает:')}</div>${rows(r.may)}` : ''}
      ${cont ? `<div class="small" style="margin-top:6px"><span class="muted">${T('Контейнеры:')}</span> ${cont}</div>` : ''}${r.loose.length ? `<div class="small"><span class="muted">${T('На полках и полу:')}</span> ${r.loose.map((k) => LOOSE_RU[k] || k).join(', ')}</div>` : ''}`;
  }
  // Свои точки маршрута: кнопка есть в подсказке любой метки
  const pinReg = {};
  function pinBtn(p, name, icon) {
    const k = LootFinder.keyOf(p), on = ui.loot.pins.some((x) => x.k === k);
    pinReg[k] = { k, m: mapId, p: { x: p.x, y: p.y, z: p.z }, n: name, ic: icon };
    return `<button class="small ${on ? 'on' : ''}" style="margin-top:8px" data-act="routePin" data-id="${k}">${ic(on ? 'x' : 'route', 'sm')} ${on ? T('Убрать из маршрута') : T('В маршрут')}</button>`;
  }
  function pinToggle(k) {
    const on = ui.loot.pins.some((x) => x.k === k);
    if (!on && !pinReg[k]) return;
    ui.loot.pins = on ? ui.loot.pins.filter((x) => x.k !== k) : [...ui.loot.pins, pinReg[k]];
    if (!on) { ui.loot.on = true; ui.loot.route = true; delete ui.loot.done[k]; }
    map.closePopup(); lootSave(); finderRefresh();
    toast(on ? T('Точка убрана из маршрута') : T('Точка добавлена в маршрут'), 'route', 1600);
  }
  // Места контейнеров в данных — все возможные, а в рейде игра занимает только часть из них
  const present = (cid) => LootFinder.present(B.maps[mapId], cid);
  const always = (cid) => { const p = present(cid); return p !== null && p >= 0.95; };
  function presentNote(cid) {
    const p = present(cid);
    if (p === null) return `<div class="small muted">${T('Стоит здесь не в каждом рейде')}</div>`;
    return `<div class="small ${always(cid) ? 'good' : 'muted'}">${always(cid) ? T('Стоит здесь всегда') : T('Стоит здесь не всегда: примерно в {0}% рейдов', Math.max(1, Math.round(p * 100)))}</div>`;
  }
  function contPopup(cid) {
    const list = (B.contLoot || {})[cid];
    if (!list) return '';
    const top = list.map((i) => B.items[B.lootIds[i]]).filter((it) => bestValue(it)).sort((a, b) => bestValue(b) - bestValue(a)).slice(0, 6);
    return `<div class="muted small" style="margin-top:4px">${T('Может лежать (самое дорогое):')}</div><div class="loose-list">${top.map((it) => `<div class="row small">${iconImg(it, 'icon sm')}<span class="grow">${esc(it.n)}</span><b class="price">${kRub(bestValue(it))}</b></div>`).join('')}</div>`;
  }

  // ---------- режим поиска лута ----------
  // Пока он включён, обычные слои лута и контейнеров спрятаны: на карте только то, что вы ищете.
  const hiddenByFinder = (k) => lootOn() && searchIds().length > 0 && (k.startsWith('l_') || k.startsWith('c_') || k === 'spawns');
  function showGroup(k, on) {
    if (!map || !groups[k]) return;
    if (on && !hiddenByFinder(k)) { if (!map.hasLayer(groups[k])) { groups[k].addTo(map); refreshFloorFade(); if (k === 'places') placesBack(); } } else groups[k].remove();
  }
  function finderRefresh() {
    if (!map) return;
    const st = layersState();
    for (const [k] of allLayers()) if (k.startsWith('l_') || k.startsWith('c_') || k === 'spawns') showGroup(k, st[k]);
    if (finder) { finder.marks.forEach((m) => m.remove()); finder.line.remove(); finder = null; }
    if (lootOn()) {
      const all = LootFinder.points(B, mapId, searchIds(), { loose: ui.loot.loose, containers: ui.loot.cont });
      // «Лучшие места»: отбрасываем хвост с мизерным шансом, иначе карта превращается в кашу
      const rough = LootFinder.scale(all);
      const good = all.filter((x, i) => ui.loot.all || i < 12 || (rough(x.chance) >= 0.35 && i < 180));
      const t = LootFinder.scale(good); // цвета — от худшего к лучшему среди показанного
      for (const x of good) { x.t = t(x.chance); x.f = floorFor(x.p); }
      finder = { all, pts: good, marks: [], near: new Map(), line: L.layerGroup().addTo(map), route: null, total: all.length };
      finderDraw();
      if (ui.loot.route) routeBuild();
    }
    renderLootPane(); renderRouteBar(); renderFloors();
  }
  const pointIc = (x) => (x.kind === 'pin' ? x.ic : x.kind === 'room' ? 'gem' : x.kind === 'cont' ? contLook(x.cid)[0] : LAYER_IC[LOOT_LAYER[(item(x.items[0].id) || {}).g] || 'l_other']);
  const pointName = (x) => (x.kind === 'pin' ? x.n : x.kind === 'room' ? roomName(x.src) : x.kind === 'cont' ? B.containerNames[x.cid] || T('Контейнер') : `${T('Лежит:')} ` + x.items.slice().sort((a, b) => b.p - a.p).slice(0, 2).map((i) => item(i.id).s).join(', '));
  // Осмотренные места остаются на карте, у них только галочка.
  // Рисуем только выбранный этаж. Близкие на экране точки сливаются в одну с числом; приблизите — разойдутся.
  const wasAt = (x) => !!ui.loot.done[LootFinder.keyOf(x.p)];
  function finderDraw() {
    finder.marks.forEach((m) => m.remove()); finder.marks = []; finder.near.clear();
    const z = map.getZoom(), near = 24, cells = new Map(), list = [];
    for (const x of finder.pts) {
      if (!onFloor(x.p)) continue;
      const q = map.project(pos(x.p), z), cx = Math.floor(q.x / near), cy = Math.floor(q.y / near);
      let hit = null;
      for (let i = -1; i <= 1 && !hit; i++) for (let j = -1; j <= 1 && !hit; j++) hit = (cells.get((cx + i) + ':' + (cy + j)) || []).find((c) => Math.hypot(c.q.x - q.x, c.q.y - q.y) < near);
      if (hit) { hit.pts.push(x); continue; }
      const c = { q, pts: [x] }; list.push(c);
      const key = cx + ':' + cy; if (cells.has(key)) cells.get(key).push(c); else cells.set(key, [c]);
    }
    for (const c of list.reverse()) { // лучшие рисуем последними — они сверху
      const x = c.pts[0], size = 22 + Math.round(8 * x.t);
      finder.near.set(LootFinder.keyOf(x.p), c.pts);
      const m = iconDot(x.p, sprite(pointIc(x), LootFinder.color(Math.round(x.t * 12) / 12), size, x.kind === 'cont', c.pts.every(wasAt) ? 'ok' : c.pts.length > 1 ? c.pts.length : 0), size, true);
      m.bindPopup(() => finderPopup(c.pts), { maxWidth: popWidth() }).addTo(map);
      finder.marks.push(m);
    }
  }
  const PIN = '#4fb3ff'; // ваша точка: шанса у неё нет, поэтому не красный и не зелёный
  const pointColor = (x) => (x.kind === 'pin' ? PIN : LootFinder.color(x.t));
  const pointChance = (x) => (x.kind === 'pin' ? T('ваша точка') : x.sure ? T('почти всегда') : LootFinder.level(x.t));
  function chanceTag(x) { return `<span class="chance" style="--c:${pointColor(x)}">${pointChance(x)}</span>`; }
  // Место известно только по карте вики — точка примерная
  const wikiNote = (l) => (l && l.wiki ? `<div class="small warn">${ic('circle-help', 'sm')} ${T('Примерная точка с карты вики')}</div>` : '');
  function finderPopup(pts) {
    const kinds = {};
    for (const x of pts) { const k = pointName(x); (kinds[k] = kinds[k] || { x, n: 0 }).n++; }
    const key = pts[0].kind === 'pin' ? '' : nearLock(pts[0].p);
    return Object.entries(kinds).slice(0, 4).map(([name, { x, n }]) => `<div class="fp"><div class="row"><b class="grow">${esc(name)}${n > 1 ? ' ×' + n : ''}</b>${chanceTag(x)}</div>${x.kind === 'cont' ? presentNote(x.cid) : ''}${wikiNote(x.src)}
      <div class="loose-list">${x.items.slice(0, 5).map((i) => { const it = item(i.id); return `<div class="row small">${iconImg(it, 'icon sm')}<span class="grow">${esc(it.n)}</span></div>`; }).join('')}</div></div>`).join('')
      + (key ? `<div class="small warn" style="margin-top:6px">${ic('key-round', 'sm')} ${T('Рядом запертая дверь: {0}', esc(key))}</div>` : '')
      // издалека один значок собирает весь дом: одним нажатием его не отмечаем, сначала приближаем
      + (pts.some((x) => LootFinder.dist(x.p, pts[0].p) > 8) ? `<button class="small" style="margin-top:8px" data-act="finderZoom" data-id="${LootFinder.keyOf(pts[0].p)}">${ic('scan-search', 'sm')} ${T('Приблизить')}</button>`
        : `<button class="small" style="margin-top:8px" data-act="${pts.every(wasAt) ? 'lootUndo' : 'lootDone'}" data-id="${pts.map((x) => LootFinder.keyOf(x.p)).join(',')}">${pts.every(wasAt) ? `${ic('undo-2', 'sm')} ${T('Снять отметку')}` : `${ic('check', 'sm')} ${T('Здесь уже был')}`}</button>`) + ` ${pinBtn(pts[0].p, pointName(pts[0]), pointIc(pts[0]))} ${pointPhotos(pts)}`;
  }
  // Показать все места, собранные в один значок
  function finderZoom(key) {
    const pts = (finder && finder.near.get(key)) || [];
    if (!pts.length) return;
    map.closePopup(); ui.map.follow = false; renderFollowBtn();
    map.fitBounds(L.latLngBounds(pts.map((x) => pos(x.p))), { padding: [70, 70] });
  }
  // Комната под ключ — фото двери и что за ней, остальные точки — фото самого места
  function pointPhotos(pts) {
    const room = pts.find((x) => x.kind === 'room');
    return Places.spotPhotos(pts.map((x) => ({ p: x.p, ids: (x.items || []).map((i) => i.id) })), pointName(pts[0])) || (room ? Places.doorPhotos(room.src.key) : '');
  }
  function nearLock(p) {
    const l = (B.maps[mapId].locks || []).find((k) => LootFinder.dist(k.position, p) < 6 && Math.abs((k.position.y || 0) - (p.y || 0)) < 2.5);
    return l ? item(l.key).n : '';
  }
  const lastSeen = () => (S.raid.positions || []).filter((x) => !x.mapId || mapGroup(mapId).includes(x.mapId)).slice(-1)[0] || {};
  const lastPos = () => lastSeen().position || null;
  const lastPosTime = () => lastSeen().time || 0;

  // Где вы сейчас: отметили место осмотренным — значит, вы уже там, пока не придёт новая позиция
  function here() {
    const at = ui.loot.at;
    return at && ui.loot.done[LootFinder.keyOf(at.p)] && at.seen === lastPosTime() ? at.p : lastPos();
  }

  // Маршрут: пронумерованные остановки от вашей последней позиции.
  function routeBuild() {
    if (!finder) return;
    const left = finder.pts.filter((x) => !ui.loot.done[LootFinder.keyOf(x.p)]);
    const from = here();
    const must = myPins().filter((x) => !ui.loot.done[x.k]).map((x) => ({ p: x.p, f: floorFor(x.p), key: x.k, chance: 1, pts: [{ kind: 'pin', p: x.p, n: x.n, ic: x.ic, items: [], t: 1, chance: 1 }] }));
    const taken = (s) => must.some((x) => x.f === s.f && LootFinder.dist(x.p, s.p) < 4);
    finder.route = LootFinder.route(LootFinder.stops(left, floorFor).filter((s) => !taken(s)), from, ui.loot.count, floorFor, { by: ui.loot.by, must });
    finder.from = from;
    routeDraw();
  }
  function routeDraw() {
    finder.line.clearLayers();
    const r = finder.route;
    if (!r) return;
    const line = (finder.from ? [finder.from] : []).concat(r.stops.map((s) => s.p)).map(pos);
    if (line.length > 1) {
      L.polyline(line, { pane: 'routeLine', color: '#0b0d10', weight: 7, opacity: 0.55, interactive: false }).addTo(finder.line);
      L.polyline(line, { pane: 'routeLine', color: '#ffffff', weight: 3, dashArray: '2 8', lineCap: 'round', interactive: false }).addTo(finder.line);
    }
    r.stops.forEach((s, i) => {
      const other = floorFor(s.p) !== floorNow(); // остановка на другом этаже: бледнее и с подписью
      L.marker(pos(s.p), { zIndexOffset: 1000 - i, icon: L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 40],
        html: `<div class="stop ${i ? '' : 'next'} ${other ? 'other' : ''}" style="--c:${pointColor(s.pts[0])}"><span>${i + 1}</span></div>${other ? `<div class="stop-fl">${esc(floorName(floorFor(s.p)))}</div>` : ''}` }) })
        .bindPopup(() => finderPopup(s.pts), { maxWidth: popWidth(), offset: [0, -28] }).addTo(finder.line);
    });
  }
  // новая позиция (PrtScn) — маршрут перестраивается от неё, обойдённое в него не попадает
  function routeRefresh() { routeBuild(); renderLootPane(); renderRouteBar(); }
  function routeFit() {
    if (!finder || !finder.route || !finder.route.stops.length) return;
    ui.map.follow = false; renderFollowBtn();
    const pts = finder.route.stops.map((s) => pos(s.p)).concat(finder.from ? [pos(finder.from)] : []);
    map.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: (cfg.minZoom || 1) + 3 });
  }
  // новый маршрут: сразу показываем этаж первой остановки
  function routeStart() {
    const s = finder && finder.route && finder.route.stops[0];
    if (s && hasFloors()) setFloor(floorFor(s.p));
    routeFit();
  }
  function lootDone(keys, at, undo = false) {
    if (at) ui.loot.at = { p: at, seen: lastPosTime() };
    for (const k of keys) if (undo) delete ui.loot.done[k]; else ui.loot.done[k] = 1;
    lootSave();
    map.closePopup();
    if (finder) { finderDraw(); if (finder.route) routeRefresh(); else renderLootPane(); renderFloors(); }
    Places.renderNear();
  }

  function drawCustom() {
    if (!groups.custom) return;
    groups.custom.clearLayers();
    counts.custom = 0; sidx = sidx.filter((e) => e.g !== 'custom');
    // день и ночь, Эпицентр и Эпицентр 21+ — одна местность, метки у них общие
    for (const [on, mk] of mapGroup(mapId).flatMap((k) => (S.progress.markers[k] || []).map((x) => [k, x]))) {
      const m = addMarker('custom', mk, mk.color || '#4fb3ff', `<b>${esc(mk.text || T('Метка'))}</b><br><button class="small" data-act="delMarker" data-id="${esc(mk.id)}">${T('Удалить')}</button>`, { size: 22, text: 'star', label: mk.text });
      m.on('popupopen', (ev) => {
        const btn = ev.popup.getElement().querySelector('[data-act=delMarker]');
        if (btn) btn.onclick = () => {
          const list = (S.progress.markers[on] || []).filter((x) => x.id !== mk.id);
          setProgress([{ section: 'markers', key: on, value: list.length ? list : null }]);
          map.closePopup();
        };
      });
    }
  }

  // отряд: где друзья (по их скриншотам) и общие метки
  function squadArrow(color, rotation, name) {
    let add = cfg.coordinateRotation || 0;
    if (add === 90 || add === 270) add += 180;
    const r = (rotation || 0) + add;
    return L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17],
      html: `<div class="player mate"><svg viewBox="0 0 40 40" style="transform: rotate(${r}deg)"><path d="M20 3 L27 16 L20 13 L13 16 Z" fill="${color}" stroke="#000" stroke-width="1.5" stroke-linejoin="round"/><circle cx="20" cy="20" r="7" fill="${color}" stroke="#000" stroke-width="2.2"/></svg><span class="mate-name" style="border-color:${color}">${esc(name)}</span></div>` });
  }
  function drawSquad() {
    if (!groups.squad) return;
    groups.squad.clearLayers();
    sidx = sidx.filter((e) => e.g !== 'squad');
    markersMeta = markersMeta.filter((x) => !squadMeta.includes(x.m));
    squadMeta = []; counts.squad = 0;
    const q = S.squad;
    if (!q || !q.active) return;
    const here = mapGroup(mapId);
    const colorOf = (by) => (by === q.me ? '#ffd75e' : ((q.members.find((m) => m.id === by) || {}).color || '#ff7ab6'));
    const nameOf = (by) => (by === q.me ? T('Вы') : ((q.members.find((m) => m.id === by) || {}).name || T('Боец')));
    for (const mem of q.members) {
      if (!mem.pos || !here.includes(mem.mapId)) continue;
      const ago = mem.posTime ? agoText(mem.posTime) : '';
      const mk = L.marker(pos(mem.pos), { icon: squadArrow(mem.color, mem.pos.r, mem.name), zIndexOffset: 1500 })
        .bindPopup(`<b>${esc(mem.name)}</b><br>${T('Позиция по скриншоту{0}', ago ? ', ' + esc(ago) : '')}<br><span class="muted">${T('высота {0}', mem.pos.y.toFixed(1))}</span>`)
        .addTo(groups.squad);
      markersMeta.push({ m: mk, p: mem.pos }); squadMeta.push(mk); counts.squad++;
      sidx.push({ txt: mem.name.toLowerCase() + ` ${T('отряд')}`, label: mem.name, g: 'squad', p: mem.pos, ref: mk });
    }
    for (const mk of q.marks) {
      if (!here.includes(mk.mapId)) continue;
      const m = addMarker('squad', mk, colorOf(mk.by), `<b>${esc(mk.text || T('Метка отряда'))}</b><br><span class="muted">${T('поставил(а): {0}', esc(nameOf(mk.by)))}</span>${mk.mine ? `<br><button class="small" data-act="sqDelMark" data-id="${esc(mk.id)}">${T('Удалить')}</button>` : ''}`, { size: 22, text: 'flag', label: (mk.text || T('Метка')) + ' · ' + nameOf(mk.by) });
      squadMeta.push(m);
    }
    refreshFloorFade();
  }

  function addCustomPrompt(latlng) {
    const sq = S.squad && S.squad.active;
    const html = `<div style="display:flex;flex-direction:column;gap:6px;min-width:200px"><b>${T('Новая метка')}</b>
      <input id="mkText" placeholder="${T('Например: тайник, ключ, засада')}" maxlength="60">
      ${sq ? `<label class="row small"><input type="checkbox" id="mkSquad" checked> ${ic('users', 'sm')} ${T('Показать отряду')}</label>` : ''}
      <div class="row">${['#4fb3ff', '#7fc06b', '#e3c94f', '#e0534a', '#b58be0'].map((c, i) => `<label><input type="radio" name="mkc" value="${c}" ${i === 0 ? 'checked' : ''}><span class="dot" style="background:${c}"></span></label>`).join('')}</div>
      <button class="primary" id="mkSave">${T('Сохранить')}</button></div>`;
    const popup = L.popup().setLatLng(latlng).setContent(html).openOn(map);
    const el = popup.getElement();
    const input = el.querySelector('#mkText');
    setTimeout(() => input.focus(), 50);
    const save = () => {
      const color = (el.querySelector('input[name=mkc]:checked') || {}).value;
      // высоту знаем, только если метка рядом с вами; иначе она без этажа и видна на всех
      const me = lastPos(), at = { x: latlng.lng, z: latlng.lat };
      const mk = { id: Date.now().toString(36), ...at, y: me && LootFinder.dist(me, at) < 15 ? me.y : undefined, text: input.value.trim(), color };
      const toSquad = el.querySelector('#mkSquad');
      if (toSquad && toSquad.checked) {
        api('/api/squad', { type: 'mark', mapId, x: mk.x, z: mk.z, y: mk.y, text: mk.text })
          .then(() => toast(T('Метка отправлена отряду'), 'flag', 1800)).catch((e) => toast(e.message));
        map.closePopup();
        return;
      }
      setProgress([{ section: 'markers', key: mapId, value: [...(S.progress.markers[mapId] || []), mk] }]);
      map.closePopup();
    };
    el.querySelector('#mkSave').onclick = save;
    input.onkeydown = (e) => { if (e.key === 'Enter') save(); };
  }

  const floorList = () => (hasFloors() ? [null, ...cfg.layers.map((l, i) => (l.svgLayer || l.tilePath ? i : -1)).filter((i) => i >= 0)] : []);
  function renderFloors() {
    const box = $('#floors');
    if (!box) return;
    if (!hasFloors()) { box.innerHTML = ''; return; }
    const n = floorCounts(), now = floorNow();
    box.innerHTML = floorList().map((f) => `<button data-floor="${f}" class="${now === f ? 'on' : ''}"><span class="grow">${esc(floorName(f))}</span>${n[f] ? `<small title="${T('Мест с лутом на этом этаже')}">${n[f]}</small>` : ''}${now === f && floorList().length > 1 ? `<span class="only-m">${ic('layers', 'sm')}</span>` : ''}</button>`).join('');
    // телефон: видна одна кнопка с текущим этажом, список раскрывается по касанию
    box.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (SMALL() && !box.classList.contains('open')) { box.classList.add('open'); return; }
      box.classList.remove('open');
      map.closePopup();
      setFloor(b.dataset.floor === 'null' ? null : Number(b.dataset.floor));
    };
  }

  function toggleLayer(k) {
    if (!groups[k] && map) return;
    const st = layersState();
    st[k] = !st[k];
    localStorage.setItem('rb_layers', JSON.stringify(st));
    showGroup(k, st[k]);
    renderFloors();
    if (k === 'trail') drawPlayer(false);
  }

  return {
    pinBtn, drawPlaces, pins: placePins, pinsFit, closePopup: () => map && map.closePopup(),
    LAYERS, LAYER_IC, build, finderRefresh, routeRefresh, routeFit, routeStart, lootDone, finderZoom, chanceTag, pointName, pointIc, pointColor, pointChance, pinToggle, lastPos, here, wayTo, nearExit, finder: () => finder, showPoint: (p) => map && showPoint(p), search, goto, rulerToggle, setAll, renderLayerList, rulerOn: () => !!ruler, zoom: (d) => map && (d > 0 ? map.zoomIn() : map.zoomOut()), drawPlayer, toggleLayer, layersState, setFloor, floorList, floorNow, floorCounts,
    floorOf: (p) => (hasFloors() ? { f: floorFor(p), name: floorName(floorFor(p)) } : null),
    floorName: (f) => floorName(f),
    current: () => mapId, alive: () => !!map && document.body.contains(map.getContainer()),
    drawSquad: () => { if (map) drawSquad(); },
    refreshQuests: () => { if (!map) return; groups.quests.clearLayers(); markersMeta = markersMeta.filter((x) => x.g !== 'quests' && x.g !== 'custom'); questMarkers(); drawCustom(); refreshFloorFade(); renderLayerList(); },
    // пришли новые данные: метки строим заново, вид карты и этаж остаются
    rebuild: () => { if (!map || !B.maps[mapId]) return; const f = ui.map.follow; ui.map.follow = false; build(mapId); ui.map.follow = f; renderMapInfo(); },
    centre: () => { ui.map.follow = true; drawPlayer(true); },
    invalidate: () => map && map.invalidateSize(),
  };
})();
const FLOOR_RU = {
  '2nd Floor': T('2 этаж'), '3rd Floor': T('3 этаж'), '4th Floor': T('4 этаж'), '5th Floor': T('5 этаж'), Underground: T('Подземка'),
  Bunkers: T('Бункеры'), Tunnels: T('Тоннели'), Garage: T('Гараж'), 'Second Level': T('2 уровень'), Technical: T('Техэтаж'),
};

// ---------- общие куски интерфейса ----------
const NAV = [
  ['overview', 'compass', T('Обзор'), T('Рейд')], ['map', 'map', T('Карта')], ['squad', 'users', T('Отряд')], ['quests', 'scroll-text', T('Квесты')], ['keys', 'key-round', T('Ключи для квестов')], ['traders', 'store', T('Торговцы')],
  ['items', 'coins', T('Цены'), T('Лут')], ['tiers', 'medal', T('Тир-лист лута')], ['needed', 'backpack', T('Нужно найти')], ['hideout', 'house', T('Убежище')], ['kappa', 'trophy', T('Каппа')],
  ['guide', 'graduation-cap', T('Гид новичка'), T('Справка')], ['bosses', 'skull', T('Боссы')], ['ammo', 'crosshair', T('Патроны')], ['builder', 'wrench', T('Сборка оружия')],
  ['settings', 'settings', T('Настройки'), ''], ['sources', 'book-open', T('Источники')],
];
// Заголовок и пояснение для каждой страницы — чтобы новичку было понятно, что это и зачем.
const PAGES = {
  overview: ['compass', T('Обзор'), T('С чего начать рейд: на какой карте больше всего ваших задач, что взять с собой и где выходы.')],
  squad: ['users', T('Отряд'), T('Играете с друзьями? Создайте отряд и отправьте им код — вы увидите друг друга на карте (по скриншотам PrtScn), общие квесты и метки.')],
  builder: ['wrench', T('Сборка оружия'), T('Соберите оружие из настоящих деталей: что куда ставится, как меняются отдача и эргономика и сколько стоит сборка.')],
  quests: ['scroll-text', T('Квесты'), T('Все задания торговцев. Взятые в игре квесты отмечаются сами по логам. Раскройте квест, чтобы увидеть цели и отметить прогресс.')],
  items: ['coins', T('Цены предметов'), T('Сколько стоит предмет на барахолке и у торговцев, и нужен ли он для квестов, убежища или Каппы. Продавать или оставить — видно сразу.')],
  keys: ['key-round', T('Ключи для квестов'), T('Какие ключи нужны для ваших квестов, сколько стоят и где дверь. Отмечайте, сколько ключей уже лежит в схроне — тогда не купите лишний.')],
  traders: ['store', T('Торговцы'), T('Когда у торговца обновятся товары и сколько его квестов вы уже сделали. Нажмите на торговца, чтобы увидеть его квесты.')],
  tiers: ['medal', T('Тир-лист лута'), T('Что брать в рюкзак в первую очередь. S — самое ценное за одну клетку инвентаря, D — почти ничего не стоит. Цена — лучшая из барахолки и торговцев.')],
  needed: ['backpack', T('Нужно найти'), T('Список всего, что нужно для ваших квестов и убежища. Метка FIR — предмет должен быть найден в рейде, купленный не подойдёт.')],
  hideout: ['house', T('Убежище'), T('Укажите текущий уровень каждого модуля — список «Нужно найти» сам посчитает, что ещё нужно для следующих уровней.')],
  kappa: ['trophy', T('Каппа'), T('Самый ценный контейнер игры. Нужно выполнить квесты для Каппы и сдать Коллекционеру предметы ниже. Нажмите на предмет, когда он у вас.')],
  guide: ['graduation-cap', T('Гид новичка'), T('Коротко о главном в Таркове и о том, как Raid Buddy помогает в каждом рейде.')],
  bosses: ['skull', T('Боссы'), T('Кто где появляется, с каким шансом, и чем опасен. Если видите босса — лучше обойти, если вы только начинаете.')],
  ammo: ['crosshair', T('Патроны'), T('Пробитие и урон патронов. Цифры 1–6 — шанс пробить броню этого класса: зелёный — пробивает уверенно, красный — почти никогда.')],
  sources: ['book-open', T('Источники'), T('Откуда взяты карты, фото и точки, кто их сделал, что подтверждено и чего пока не хватает.')],
  settings: ['settings', T('Настройки'), T('Папки игры, горячие клавиши, телефон и обновления.')],
};
const pageHead = (k) => { const p = PAGES[k]; return p ? `<div class="page-head"><div class="hicon">${ic(p[0], 'lg')}</div><div><h1>${p[1]}</h1><p data-act="headMore">${p[2]}</p></div></div>` : ''; };
// Телефон: внизу четыре главных раздела, остальные под кнопкой «Ещё». Полоса из 17 значков листалась вбок, и нужный приходилось искать.
const NAV_MAIN = ['overview', 'map', 'quests', 'items'];
const navBadge = (k, act) => (k === 'quests' && act ? `<span class="badge">${act}</span>` : k === 'squad' && S.squad && S.squad.active ? `<span class="badge">${S.squad.members.length + 1}</span>` : '');
const activeCount = () => (B ? Object.values(B.tasks).filter((t) => taskStatus(t.id) === 'active').length : 0);
function navSheet(open) {
  let box = $('#navSheet');
  if (!open) { if (box) box.remove(); return; }
  if (!box) { box = document.createElement('div'); box.id = 'navSheet'; document.body.appendChild(box); history.pushState({ nav: 1 }, ''); }
  const act = activeCount();
  const groups = [];
  for (const [k, ico, name, sect] of NAV) {
    if (sect !== undefined) groups.push([sect || T('Программа'), []]);
    groups[groups.length - 1][1].push(`<button data-act="navGo" data-v="${k}" class="${view === k ? 'on' : ''}">${ic(ico)}<span>${name}</span>${navBadge(k, act)}</button>`);
  }
  box.innerHTML = `<div class="ns-back" data-act="navClose"></div><div class="ns" role="dialog" aria-label="${T('Все разделы')}"><div class="ns-grip" data-act="navClose"><span></span></div>${groups.map(([t, l]) => `<div class="legend-sect">${t}</div><div class="ns-grid">${l.join('')}</div>`).join('')}</div>`;
}
function renderNav() {
  const act = activeCount();
  $('#nav').innerHTML = `<div class="logo"><img src="/static/icon.png" alt=""><div><b>RAID BUDDY</b><small>${T('помощник для Таркова')}</small></div></div>` +
    NAV.map(([k, ico, name, sect]) => `${sect !== undefined ? (sect ? `<div class="sect">${sect}</div>` : '<div class="sect"></div>') : ''}<a href="#${k}" class="${view === k ? 'active' : ''}${NAV_MAIN.includes(k) ? ' main' : ''}">${ic(ico)}<span>${name}</span>${navBadge(k, act)}</a>`).join('') +
    `<button class="nav-more ${NAV_MAIN.includes(view) ? '' : 'active'}" data-act="navMore">${ic('menu')}<span>${T('Ещё')}</span></button>` +
    `<div class="nav-foot">${T('{0}данные tarkov.dev', S.version ? 'v' + esc(S.version) + ' · ' : '')}</div>`;
}

function raidTimer() {
  const r = S.raid;
  if (r.phase !== 'raid' || !r.startedAt || !r.mapId || !B.maps[r.mapId]) return '';
  const total = (B.maps[r.mapId].duration || 0) * 60;
  const left = Math.max(0, total - Math.floor((Date.now() - r.startedAt) / 1000));
  const mm = String(Math.floor(left / 60)).padStart(2, '0'), ss = String(left % 60).padStart(2, '0');
  return `<span class="pill ${left < 300 ? 'warn' : ''}" title="${T('Сколько осталось до конца рейда')}">${ic('timer', 'sm')} <span class="timer" id="raidTimer">${mm}:${ss}</span></span>`;
}
function updateBanner() {
  if (S.remote) return S.raid.phase === 'raid' ? '' : appUpdateButton(); // в рейде место нужно карте, кнопка остаётся в «Настройках»
  const u = S.update;
  if (!u) return '';
  if (u.state === 'downloading') return `<span class="pill accent">${ic('download', 'sm')} ${T('Обновление {0}: {1}%', esc(u.version || ''), u.percent || 0)}</span>`;
  if (u.state === 'ready') return `<button class="small primary" data-act="installUpdate">${ic('refresh-cw', 'sm')} ${T('Обновить до {0}', esc(u.version))}</button>`;
  if (u.state === 'manual') return `<button class="small primary" data-act="url" data-url="${esc(u.url)}">${ic('download', 'sm')} ${T('Новая версия {0}', esc(u.version))}</button>`;
  return '';
}
// Телефон: новая версия самого приложения. Скачивает и ставит его APK, здесь только кнопка и состояние.
function appUpdateButton() {
  if (!APP || !APP.version) return '';
  if (APP.state === 'downloading') return `<span class="pill accent">${ic('download', 'sm')} ${T('Обновление {0}: {1}%', esc(APP.version), APP.percent)}</span>`;
  return `<button class="small primary" data-act="appUpdate">${ic('download', 'sm')} ${APP.state === 'ready' ? T('Установить {0}', esc(APP.version)) : T('Обновить до {0}', esc(APP.version))}</button>`;
}
function appUpdateText() {
  return { check: T('Не удалось проверить: {0}', T('нет связи с GitHub')), net: T('Не удалось скачать. Проверьте интернет и попробуйте ещё раз.'),
    install: T('Android не открыл установку. Попробуйте ещё раз или скачайте APK со страницы Raid Buddy на GitHub.') }[APP.error]
    || { checking: T('Проверяю…'), latest: T('Приложение обновлять не нужно.'), available: T('Приложение скачает новую версию само, останется подтвердить установку. В первый раз Android попросит разрешить установку из Raid Buddy.'),
      ready: T('Новая версия скачана. Подтвердите установку в окне Android.') }[APP.state] || '';
}
function appUpdateCard() {
  if (!NET) return '';
  const old = !APP; // APK до 1.8.5 обновлять себя не умеет
  return `<div class="card" id="appUpd"><h3>${T('Приложение на телефоне')}</h3>
    ${old ? '' : `<div class="small">${T('Версия: <b>{0}</b>', esc(APP.current))}</div>`}
    <div class="small muted" style="margin-top:6px">${old ? T('Эта версия приложения не умеет обновляться сама. Поставьте новый APK один раз, дальше здесь будет кнопка «Обновить».') : appUpdateText()}</div>
    <div class="row" style="margin-top:10px">${old ? `<button class="small primary" data-act="url" data-url="https://github.com/MrBurger228/raid-buddy/releases/latest">${ic('download', 'sm')} ${T('Скачать APK')}</button>`
    : appUpdateButton() || `<button class="small" data-act="appCheck" ${APP.state === 'checking' ? 'disabled' : ''}>${T('Проверить сейчас')}</button>`}</div>
    <div class="small muted" style="margin-top:10px">${T('Карта, квесты и вид программы обновляются с компьютера сами, без установки.')}</div>
  </div>`;
}
function updateText() {
  const u = S.update || {};
  return { idle: '', checking: T('Проверяю…'), latest: T('У вас последняя версия.'), dev: T('Режим разработки — обновления выключены.'),
    downloading: T('Скачиваю версию {0}: {1}%', esc(u.version || ''), u.percent || 0), ready: T('Версия {0} скачана — нажмите «Обновить» вверху или просто перезапустите программу.', esc(u.version)),
    manual: T('Есть версия {0} — портативную версию нужно скачать заново.', esc(u.version)), error: T('Не удалось проверить: {0}', esc(u.error || '')) }[u.state] || '';
}
function renderTop() {
  const st = S.status || {};
  const phase = { menu: T('В меню'), loading: T('Загрузка рейда'), raid: T('В рейде') }[S.raid.phase] || '';
  const mapTxt = S.raid.mapId ? mapName(S.raid.mapId) : T('карта не определена');
  $('#topL').innerHTML = `
    ${S.remote ? `<span class="pill" id="modeSel" title="${T('Режим игры')}">${S.settings.gameMode === 'pve' ? 'PvE' : 'PvP'}</span><span class="pill hide-m">${T('Уровень')} ${Number(S.settings.playerLevel) || 1}</span>` : `<select id="modeSel" title="${T('Режим игры')}">
      <option value="regular" ${S.settings.gameMode !== 'pve' ? 'selected' : ''}>PvP</option>
      <option value="pve" ${S.settings.gameMode === 'pve' ? 'selected' : ''}>PvE</option>
    </select>
    <label class="pill hide-m" title="${T('Ваш уровень в игре — от него зависит, какие квесты доступны')}">${T('Уровень')} <input id="lvlInput" type="number" min="1" max="79" value="${S.settings.playerLevel}" style="width:58px;padding:2px 6px"></label>`}
    <span class="pill accent mapPill">${ic(S.raid.phase === 'raid' ? 'crosshair' : 'map', 'sm')} <span class="ell">${phase ? phase + ': ' : ''}${esc(mapTxt)}</span></span>
    ${raidTimer()}
    <span class="pill hide-m" title="${T('Время в Таркове: левое и правое — те же два варианта, что при выборе времени рейда')}">${ic('clock', 'sm')} <b class="tt1">${tarkovTime(false)}</b><span class="muted">·</span><b class="tt2">${tarkovTime(true)}</b></span>
    <span class="spacer"></span>
    <span class="pill hide-m" title="${esc(st.logsPath || T('Логи игры не найдены'))}"><span class="dot ${st.logsFound ? 'good' : 'bad'}"></span>${T('Логи')}</span>
    <span class="pill hide-m" title="${esc(st.screenshotsPath || '')}"><span class="dot ${st.shotsFound ? 'good' : 'warn'}"></span>${T('Скриншоты')}</span>
    ${S.remote ? `<span class="pill pcLink ${Link.state() === 'ok' ? 'live' : 'down'}" title="${Link.state() === 'ok' ? T('Связь с ПК есть') : T('Связи с ПК нет, подключаюсь снова')}">${ic(Link.state() === 'ok' ? 'wifi' : 'wifi-off', 'sm')} <span class="lbl">${Link.state() === 'ok' ? T('связь с ПК') : T('нет связи')}</span></span>${IN_APP ? `<button class="icon-btn pcBtn" data-act="appChangePc" title="${T('Подключиться к другому компьютеру')}">${ic('monitor')}</button>` : ''}` : `${S.phones ? `<span class="pill live hide-m" title="${T('Телефон открыт и получает вашу позицию')}">${ic('smartphone', 'sm')} ${T('телефон на связи')}</span>` : ''}<a class="icon-btn" href="#guide" title="${T('Гид новичка')}">${ic('circle-help')}</a>`}
    ${updateBanner()}`;
  if (!S.remote) $('#modeSel').onchange = (e) => setSettings({ gameMode: e.target.value, autoGameMode: false }).then(() => toast(T('Режим переключён. Автоопределение по логам выключено, включить можно в настройках.')));
  if (!S.remote) $('#lvlInput').onchange = (e) => setSettings({ playerLevel: Math.max(1, Math.min(79, Number(e.target.value) || 1)) }).then(() => { buildNeed(); render(); });
}
setInterval(() => {
  if (!S || !B) return;
  const t1 = tarkovTime(false), t2 = tarkovTime(true);
  document.querySelectorAll('.tt1').forEach((e) => { if (e.textContent !== t1) e.textContent = t1; });
  document.querySelectorAll('.tt2').forEach((e) => { if (e.textContent !== t2) e.textContent = t2; });
  document.querySelectorAll('.countdown[data-t]').forEach((e) => { const v = untilText(Number(e.dataset.t)); if (e.textContent !== v) e.textContent = v; });
}, 1000);
setInterval(() => {
  const el = $('#raidTimer');
  if (!el || !S || S.raid.phase !== 'raid') return;
  const m = /<span class="timer" id="raidTimer">([^<]*)</.exec(raidTimer());
  if (m && el.textContent !== m[1]) el.textContent = m[1];
}, 1000);

// ---------- Обзор ----------
function activeTasks() { return Object.values(B.tasks).filter((t) => taskStatus(t.id) === 'active' && !isDeferred(t.id)); }

function mapRanking() {
  const seen = new Set();
  const out = [];
  for (const m of Object.values(B.maps)) {
    const ids = mapGroup(m.id);
    const key = ids.slice().sort().join();
    if (seen.has(key) || !m.cfg || /tutorial/.test(m.nn)) continue;
    seen.add(key);
    const main = B.maps[ids.find((i) => B.maps[i].cfg && !/night|21|dark|tutorial/.test(B.maps[i].nn)) || m.id];
    let tasks = 0, objs = 0;
    for (const t of activeTasks()) {
      const left = t.objectives.filter((o) => !objComplete(o) && !o.optional && objOnMaps(o, t, ids));
      if (left.length) { tasks++; objs += left.length; }
    }
    out.push({ map: main, ids, tasks, objs });
  }
  return out.sort((a, b) => b.tasks - a.tasks || b.objs - a.objs);
}

function raidPlan(ids) {
  const tasks = [];
  const bring = {}; const keys = new Set();
  for (const t of activeTasks()) {
    const objs = t.objectives.filter((o) => !objComplete(o) && objOnMaps(o, t, ids));
    if (!objs.length) continue;
    tasks.push({ t, objs });
    for (const o of objs) {
      if ((o.type === 'plantItem' || o.type === 'mark') && o.items && o.items.length <= 3) {
        const id = o.markerItem || o.items[0];
        bring[id] = (bring[id] || 0) + ((o.count || 1) - objDone(o));
      }
      for (const alt of o.requiredKeys || []) (Array.isArray(alt) ? alt : [alt]).forEach((k) => keys.add(k));
    }
    for (const nk of t.neededKeys || []) if (ids.includes(nk.map)) nk.keys.forEach((k) => keys.add(k));
  }
  return { tasks, bring, keys: [...keys] };
}

function viewOverview() {
  const ranks = mapRanking();
  // в рейде нужен план той карты, где вы сейчас, а не той, где больше задач
  const nowId = S.raid.phase === 'raid' || S.raid.phase === 'loading' ? S.raid.mapId : null;
  const now = nowId && ranks.find((r) => r.ids.includes(nowId));
  const sel = (ui.overview.map && ranks.find((r) => r.map.id === ui.overview.map)) || now || ranks[0];
  const kappaTasks = Object.values(B.tasks).filter((t) => t.kappa && factionOk(t));
  const kappaDone = kappaTasks.filter((t) => taskStatus(t.id) === 'done').length;
  const col = B.tasks[B.collectorTask];
  const colItems = col ? col.objectives.filter((o) => o.type === 'giveItem').length : 0;
  const colGot = col ? col.objectives.filter((o) => o.type === 'giveItem' && (S.progress.kappa[o.items[0]] || objComplete(o))).length : 0;
  const st = S.status || {};
  let plan = '';
  if (sel) {
    const p = raidPlan(sel.ids);
    const m = sel.map;
    plan = `<div class="card"><div class="row"><h2 class="grow">${T('План рейда: {0}', esc(m.name))}</h2>${sel === now ? `<span class="tag here">${T('вы здесь')}</span>` : ''}
      <button data-act="openMap" data-id="${m.id}">${T('Открыть карту')}</button></div>
      <div class="muted small" style="margin-bottom:10px">${T('Рейд {0} мин · игроков {1} {2}', m.duration, esc(m.players || '?'), m.bosses.length ? `${T('· боссы:')} ` + m.bosses.filter((b) => b.chance > 0).map((b) => `${esc((B.mobs[b.mob] || {}).name || b.mob)} ${Math.round(b.chance * 100)}%`).join(', ') : '')}</div>
      ${p.tasks.length ? '' : `<div class="hint neutral">${ic('info')}<div>${T('Активных задач на этой карте нет. Возьмите квесты у торговцев в игре — они появятся здесь сами. Или отметьте их вручную во вкладке «Квесты».')}</div></div>`}
      <div class="list">${p.tasks.map(({ t, objs }) => `<div class="li" style="flex-direction:column;align-items:stretch">
        <div class="row"><b class="grow">${esc(t.name)}</b><span class="muted small">${esc(trader(t.trader).name)}</span>${t.kappa ? `<span class="tag kappa">${T('Каппа')}</span>` : ''}</div>
        ${objs.map((o) => `<div class="obj small">${objIc(o)}<span class="txt">${esc(o.description)}${o.count > 1 ? ` (${objDone(o)}/${o.count})` : ''}</span></div>`).join('')}
      </div>`).join('')}</div>
      ${Object.keys(p.bring).length ? `<h3 style="margin-top:14px">${T('Взять с собой')}</h3><div class="row">${Object.entries(p.bring).map(([id, n]) => `<span class="pill">${iconImg(item(id), 'icon sm')} ${esc(item(id).s)} ×${n}</span>`).join('')}</div>` : ''}
      ${p.keys.length ? `<h3 style="margin-top:14px">${T('Ключи')}</h3><div class="row">${p.keys.map((id) => `<span class="pill">${iconImg(item(id), 'icon sm')} ${esc(item(id).n)} <span class="muted">${rub(fleaPrice(item(id)))}</span></span>`).join('')}</div>` : ''}
      <h3 style="margin-top:14px">${T('Выходы')}</h3>
      <div class="small">${['pmc', 'pmcif', 'shared', 'scav'].map((f) => {
        const list = m.extracts.filter((e) => exitGroup(e) === f);
        return list.length ? `<div style="margin-bottom:4px"><b>${{ pmc: T('ЧВК без условий'), pmcif: T('ЧВК с условием'), scav: T('Дикий'), shared: T('Общие') }[f]}:</b> ${list.map((e) => esc(e.name) + (e.cond ? ` <span class="muted">(${esc(I18N.lang === 'de' ? e.cond.s : e.cond.s.toLowerCase())})</span>` : '')).join(' · ')}</div>` : '';
      }).join('')}</div></div>`;
  }
  const goons = (B.goons || []).filter((g) => g.t && B.maps[g.map]).sort((a, b) => b.t - a.t);
  const top = `<div class="grid cols3" style="margin-bottom:14px">
    <div class="card"><h3>${ic('clock', 'sm')} ${T('Время в Таркове')}</h3>
      <div class="tclock"><div><b class="tt1">${tarkovTime(false)}</b><span>${T('левое')}</span></div><div><b class="tt2">${tarkovTime(true)}</b><span>${T('правое')}</span></div></div>
      <div class="muted small">${T('Это два варианта времени, которые игра предлагает перед рейдом. Ночью очень темно — новичку лучше днём (с 6:00 до 21:00).')}</div></div>
    <div class="card"><h3>${ic('users', 'sm')} ${T('Кочевники (Goons)')}</h3>
      ${goons.length ? `<div class="big-line">${esc(mapName(goons[0].map))}</div><div class="muted small">${T('Видели {0} — по сообщениям игроков на tarkov.dev', agoText(goons[0].t))}</div>${goons.slice(1, 4).map((g) => `<div class="small">${esc(mapName(g.map))} <span class="muted">${agoText(g.t)}</span></div>`).join('')}`
        : `<div class="muted small">${T('Свежих сообщений нет. Это тройка опасных боссов, которые ходят между Маяком, Берегом, Лесом и Таможней. Слышите тяжёлый бой с пулемётом — лучше уйти.')}</div>`}</div>
    <div class="card"><h3>${ic('trophy', 'sm')} ${T('Каппа')}</h3>
      <div class="big-line">${kappaDone} / ${kappaTasks.length} <span class="muted small">${T('квестов')}</span></div>
      <div class="bar"><div style="width:${kappaTasks.length ? (kappaDone / kappaTasks.length * 100) : 0}%"></div></div>
      <div class="muted small" style="margin-top:6px">${T('Предметов «Коллекционера»: {0} / {1}', colGot, colItems)}</div>
      <div class="row" style="margin-top:8px"><a class="btn-link" href="#kappa">${T('Открыть')} ${ic('chevron-right', 'sm')}</a></div></div>
  </div>`;
  return `<div class="ov">${top}<div class="grid cols2">
    <div class="grid" style="align-content:start">
      ${questCard()}
      <div class="card">
        <h3>${T('Состояние')}</h3>
        <div class="list small">
          <div><span class="dot ${st.logsFound ? 'good' : 'bad'}"></span> ${T('Логи игры: {0}', st.logsFound ? esc(st.logsPath) : T('не найдены (укажите папку в настройках, если игра уже установлена)'))}</div>
          <div><span class="dot ${st.shotsFound ? 'good' : 'warn'}"></span> ${T('Папка скриншотов: {0}{1}', esc(st.screenshotsPath || ''), st.shotsFound ? '' : st.shotsCustom ? ` ${T('(такой папки нет)')}` : ` ${T('(игра создаст её после первого скриншота)')}`)}
            ${S.remote ? '' : `<button class="small ghost inline-btn" data-act="pick" data-v="screenshotsPath">${ic('folder-open', 'sm')} ${st.shotsFound ? T('Изменить') : T('Указать папку')}</button>`}</div>
        </div>
      </div>
      <div class="card"><h3>${T('Куда идти: карты по числу ваших задач')}</h3>
        <div class="list">${ranks.map((r, i) => `<div class="map-rank ${sel && r.map.id === sel.map.id ? 'sel' : ''}" data-act="pickPlan" data-id="${r.map.id}">
          <div class="num">${r.tasks}</div><div class="grow"><b>${esc(r.map.name)}</b><div class="muted small">${r.tasks} ${plural(r.tasks, 'квест', 'квеста', 'квестов')}, ${r.objs} ${plural(r.objs, 'цель', 'цели', 'целей')}</div></div>${r === now ? `<span class="tag here">${T('вы здесь')}</span>` : i === 0 && r.tasks ? `<span class="tag kappa">${T('лучший выбор')}</span>` : ''}</div>`).join('')}</div>
      </div>
      <div class="hint">${ic('lightbulb')}<div>
        ${T('<b>Как увидеть себя на карте.</b> В рейде нажмите клавишу скриншота (по умолчанию <b>PrtScn</b>). Игра сама пишет координаты в имя файла, а Raid Buddy сразу ставит вашу точку и направление взгляда на карту и выбирает этаж.\n        Чтобы окно быстрого поиска (<b>{0}</b>) было поверх игры, включите в игре режим экрана <b>«Без рамки»</b>.\n        Квесты подхватываются из логов игры, когда вы берёте или сдаёте их у торговца.', esc(keyName(S.settings.hotkeySearch)))}
      </div></div>
    </div>
    <div class="ov-plan">${plan}</div>
  </div></div>`;
}

// ---------- Карта ----------
const PHONE = () => window.innerWidth <= 760;
const SMALL = () => PHONE() || (L.Browser.mobile && window.innerHeight <= 520); // телефон стоя или боком
function mapTabs() {
  const n = lootIds().length;
  return [['loot', 'package-search', T('Лут'), n], ['places', 'camera', T('Фото'), 0], ['layers', 'layers', T('Слои'), 0], ['tasks', 'list-checks', T('Задачи'), 0]]
    .map(([k, i, name, c]) => `<button data-act="sideTab" data-v="${k}" class="${ui.map.tab === k ? 'on' : ''}">${ic(i, 'sm')} ${name}${c ? ` <b class="cnt">${c}</b>` : ''}</button>`).join('');
}
function viewMap() {
  const maps = Object.values(B.maps).filter((m) => m.cfg && !/tutorial/.test(m.nn));
  const cur = ui.map.mapId || S.raid.mapId || S.settings.lastMapId || (maps.find((m) => m.nn === 'customs') || maps[0]).id;
  ui.map.mapId = cur;
  return `<div class="mapwrap ${ui.map.side ? 'side-open' : ''}" id="mapwrap">
    <div id="leaflet"></div>
    <div class="maptools">
      <select id="mapSel" title="${T('Карта')}">${maps.map((m) => `<option value="${m.id}" ${m.id === cur ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
      <button data-act="openSide" data-v="loot" id="lootBtn" title="${T('Найти на карте нужные предметы')}">${ic('package-search', 'sm')} <span class="t2">${T('Поиск лута')}</span><span class="only-m">${T('Лут')}</span></button>
      <button data-act="routeQuick" id="routeBtn" title="${T('Построить или убрать маршрут по луту')}">${ic('route', 'sm')} <span>${T('Маршрут')}</span></button>
      <button data-act="openSide" data-v="places" id="placesBtn" title="${T('Где лежат ключи и документы, какие двери они открывают — с фото')}">${ic('camera', 'sm')} <span class="t2">${T('Места с фото')}</span><span class="only-m">${T('Фото')}</span></button>
      <button data-act="openSide" data-v="layers" id="layersBtn" title="${T('Что показывать на карте')}">${ic('layers', 'sm')} <span>${T('Слои')}</span></button>
      <button data-act="centre" id="followBtn" class="${ui.map.follow ? 'on' : ''}" title="${T('Держать карту на вашей позиции')}">${ic('locate-fixed', 'sm')} <span class="t2">${T('За мной')}</span></button>
      <button data-act="ruler" id="rulerBtn" title="${T('Линейка: кликайте по карте, чтобы измерить расстояние в метрах')}">${ic('ruler', 'sm')} <span class="t2">${T('Линейка')}</span></button>
      ${B.maps[cur] && B.maps[cur].cfg && B.maps[cur].cfg.tilePath && B.maps[cur].cfg.svgPath ? `<button data-act="mapStyle" title="${T('Переключить вид: схема или спутник')}">${ic('image', 'sm')} <span class="t2">${mapStyle() === 'sat' ? T('Схема') : T('Спутник')}</span></button>` : ''}
      <button data-act="mapFull" title="${T('Карта на весь экран')}" class="hide-m">${ic('maximize', 'sm')}</button>
    </div>
    <div class="floors" id="floors"></div>
    <div class="zoombox"><button data-act="nearExit" class="zb-exit" title="${T('Ближайший выход')}">${ic('door-open')}</button><button data-act="centre" id="followBtn2" class="only-m ${ui.map.follow ? 'on' : ''}" title="${T('Где я: держать карту на вашей позиции')}">${ic('locate-fixed')}</button><button data-act="zoomIn" title="${T('Приблизить')}">${ic('plus')}</button><button data-act="zoomOut" title="${T('Отдалить')}">${ic('minus')}</button></div>
    <div class="map-empty ${(NET && NET.down) || localStorage.getItem('rb_nohint') ? 'hidden' : ''}" id="mapEmpty">${ic('camera')}<div>${T('<b>Где я?</b> В рейде нажмите <kbd>PrtScn</kbd> — через секунду здесь появится ваша точка и направление взгляда{0}.', S.remote ? '' : T(', а на телефоне — то же самое'))}</div><button class="icon-btn ghost" data-act="hintHide" title="${T('Больше не показывать')}">${ic('x', 'sm')}</button></div>
    <div class="route-bar hidden" id="routeBar"></div>
    <div class="near-bar" id="nearBar"></div>
    <div class="mapside" id="mapside">
      <div class="ms-grip" data-act="toggleSide" title="${T('Свернуть')}"><span></span></div>
      <div class="ms-head"><div class="tabs" id="sideTabs">${mapTabs()}</div><button class="icon-btn" data-act="toggleSide" title="${T('Свернуть панель')}">${ic('x')}</button></div>
      <div class="ms-body" id="sideBody">
        <div data-pane="loot" id="lootPane"></div>
        <div data-pane="places" id="placesPane"></div>
        <div data-pane="layers">
          <div><label class="search" style="display:block">${ic('search', 'sm')}<input id="mapSearch" placeholder="${T('Выход, ключ, место, контейнер…')}" value="${esc(ui.map.q)}" style="width:100%"></label><div id="mapSearchRes" class="msr"></div></div>
          <div id="layerList" style="margin-top:12px"></div>
        </div>
        <div data-pane="tasks">
          <div id="mapRaidInfo"></div>
          <div class="hint neutral small" style="margin-top:12px">${ic('info', 'sm')}<div>${T('<b>PrtScn</b> в игре — показать, где вы.')}<br>${T('{0} по карте — своя метка.', S.remote ? T('Долгое нажатие') : T('Правая кнопка мыши'))}</div></div>
        </div>
      </div>
    </div>
    <div class="coords" id="coords"></div>
  </div>`;
}
function setSide(open, tab) {
  ui.map.side = open;
  if (tab) ui.map.tab = tab;
  const w = $('#mapwrap'); if (!w) return;
  w.classList.toggle('side-open', open);
  if (SMALL()) sheetBack(open);
  renderSide();
}
// Телефон: «Назад» закрывает панель, а не приложение. Закрыли иначе — запись в истории остаётся пустой и берётся снова
function sheetBack(open) {
  const s = history.state || {};
  if (open && !s.sheet) history[s.idle ? 'replaceState' : 'pushState']({ sheet: 1 }, '');
  else if (!open && s.sheet) history.replaceState({ idle: 1 }, '');
}
window.addEventListener('popstate', (e) => { if (view === 'map' && ui.map.side && SMALL() && !(e.state && (e.state.sheet || e.state.photo))) setSide(false); });
// всплывающие окна не должны прятаться под кнопками и панелью
const popWidth = () => (PHONE() ? 300 : SMALL() ? 520 : 340); // телефон боком: фото рядом с текстом, а не под ним
function popupMargins() {
  L.Popup.mergeOptions({ maxWidth: popWidth(), autoPanPaddingTopLeft: [12, PHONE() ? 70 : SMALL() ? 58 : 112], autoPanPaddingBottomRight: [PHONE() ? 12 : ui.map.side ? 424 : 70, 20] });
}
function renderSide() {
  popupMargins();
  const box = $('#sideBody'); if (!box) return;
  for (const p of box.children) p.classList.toggle('hidden', p.dataset.pane !== ui.map.tab);
  $('#sideTabs').innerHTML = mapTabs();
  const on = (id, v) => { const b = $(id); if (b) b.classList.toggle('on', v); };
  on('#lootBtn', lootOn());
  on('#layersBtn', ui.map.side && ui.map.tab === 'layers');
  on('#placesBtn', ui.map.side && ui.map.tab === 'places');
  Places.renderNear();
}
// Телефон: панель закрывается ещё и смахиванием вниз за верхний край.
function sheetSwipe() {
  const side = $('#mapside');
  let y0 = null, dy = 0;
  side.addEventListener('touchstart', (e) => { y0 = PHONE() && e.target.closest('.ms-grip, .ms-head') ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  side.addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    side.style.transition = 'none'; side.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  const end = () => { if (y0 === null) return; y0 = null; side.style.transition = side.style.transform = ''; if (dy > 70) setSide(false); };
  side.addEventListener('touchend', end); side.addEventListener('touchcancel', end);
}

// ---------- поиск лута ----------
const lootIds = () => Object.keys((S && S.progress.pool) || {}).filter((id) => B.items[id]);
// «Дорогой лут»: самые дорогие предметы, для которых известны места, — чтобы строить маршрут без своего списка
let topOf = null, topIds = [];
function lootTop() {
  if (topOf !== B) { topOf = B; topIds = B.lootIds.filter((id) => B.items[id] && !(B.items[id].t || []).includes('preset')).sort((a, b) => bestValue(B.items[b]) - bestValue(B.items[a])).slice(0, 60); }
  return topIds;
}
const searchIds = () => (ui.loot.top ? [...new Set([...lootIds(), ...lootTop()])] : lootIds());
const myPins = () => ui.loot.pins.filter((x) => mapGroup(ui.map.mapId).includes(x.m));
const lootOn = () => ui.loot.on && (searchIds().length > 0 || myPins().length > 0);
// Поиск лута общий для компьютера и телефона: список, маршрут, настройки и отметки «облутал» хранит программа на ПК.
// by — как выбирать места: 'chance' (самый высокий шанс) или 'near' (короче путь); top — «Дорогой лут»; pins — свои точки
const LOOT_KEYS = { on: true, route: false, count: 8, by: 'chance', top: false, pins: [], loose: true, cont: true, all: false, at: null };
function lootPull() {
  const p = S.progress;
  for (const [k, def] of Object.entries(LOOT_KEYS)) ui.loot[k] = p.loot && p.loot[k] !== undefined ? p.loot[k] : def;
  ui.loot.done = { ...p.lootDone };
}
const lootKey = () => JSON.stringify([lootIds(), Object.keys(LOOT_KEYS).map((k) => ui.loot[k]), Object.keys(ui.loot.done)]);
// Отправляет на ПК только то, что изменилось; extra — другие отметки тем же запросом.
function lootSave(extra = []) {
  const was = S.progress.loot || {}, done = S.progress.lootDone || {}, ops = [...extra];
  for (const [k, def] of Object.entries(LOOT_KEYS)) if (JSON.stringify(was[k] === undefined ? def : was[k]) !== JSON.stringify(ui.loot[k])) ops.push({ section: 'loot', key: k, value: ui.loot[k] });
  for (const k of Object.keys(ui.loot.done)) if (!done[k]) ops.push({ section: 'lootDone', key: k, value: 1 });
  for (const k of Object.keys(done)) if (!ui.loot.done[k]) ops.push({ section: 'lootDone', key: k, value: null });
  if (!ops.length) return Promise.resolve();
  if (!extra.length) poolSeen = lootKey(); // этот экран уже показывает новое — перерисовывать по ответу не нужно
  return setProgress(ops).catch(() => { lootPull(); if (view === 'map' && MapView.alive()) MapView.finderRefresh(); });
}
function poolSet(ids, on) {
  const ops = ids.filter((id) => !!S.progress.pool[id] !== on).map((id) => ({ section: 'pool', key: id, value: on || null }));
  if (on) ui.loot.on = true;
  if (!ops.length && MapView.alive()) MapView.finderRefresh();
  return lootSave(ops);
}
// Что нужно прямо сейчас: активные квесты и следующий уровень модулей убежища.
function lootNeedNow() {
  const out = [];
  for (const [id, n] of Object.entries(NEED || {})) {
    const q = n.quests.filter((x) => x.status === 'active').reduce((a, x) => a + x.count, 0);
    const h = n.hideout.filter((x) => x.level === (S.progress.hideout[x.station] || 0) + 1).reduce((a, x) => a + x.count, 0);
    if (q + h > (S.progress.have[id] || 0) && B.items[id] && LootFinder.known(B, id)) out.push({ id, v: (q ? 1000 : 0) + q + h, quest: q > 0 });
  }
  return out.sort((a, b) => b.v - a.v);
}
const poolBtn = (id, small = true) => (S.progress.pool[id]
  ? `<button class="${small ? 'small' : ''} on" data-act="poolDel" data-id="${id}" title="${T('Убрать из поиска лута')}">${ic('check', 'sm')} ${T('В поиске')}</button>`
  : `<button class="${small ? 'small' : ''}" data-act="poolAdd" data-id="${id}" title="${T('Показать на карте, где это может лежать')}">${ic('package-search', 'sm')} ${T('Искать')}</button>`);
function lootMaps() {
  const seen = new Set();
  return Object.values(B.maps).filter((m) => {
    if (!m.cfg || /tutorial|dark|21|night/.test(m.nn) || seen.has(m.nn)) return false;
    seen.add(m.nn); return true;
  }).map((m) => m.id);
}
function lootResults() {
  const q = ui.loot.q;
  if (q.trim().length < 2) return '';
  const res = searchItems(q, 60).filter((it) => !(it.t || []).includes('preset')).map((it) => [it, LootFinder.known(B, it.id)]).sort((a, b) => b[1] - a[1]).slice(0, 14);
  if (!res.length) return `<div class="muted small" style="padding:8px">${T('Такого предмета нет')}</div>`;
  return res.map(([it, ok]) => `<div class="msr-i ${ok ? '' : 'none'}" ${ok ? `data-act="${S.progress.pool[it.id] ? 'poolDel' : 'poolAdd'}" data-id="${it.id}"` : ''}>${iconImg(it, 'icon sm')}<span class="grow">${esc(it.n)}</span>${ok ? `<span class="padd ${S.progress.pool[it.id] ? 'on' : ''}">${ic(S.progress.pool[it.id] ? 'check' : 'plus', 'sm')}</span>` : `<span class="muted small">${T('мест не знаем')}</span>`}</div>`).join('');
}
function renderLootPane() {
  const box = $('#lootPane'); if (!box) return;
  if (!$('#lootQ')) {
    box.innerHTML = `<label class="search" style="display:block">${ic('search', 'sm')}<input id="lootQ" placeholder="${T('Что ищете? Болты, видеокарта…')}" autocomplete="off" value="${esc(ui.loot.q)}" style="width:100%"></label><div id="lootRes" class="msr"></div><div id="lootDyn"></div>`;
    const inp = $('#lootQ');
    inp.oninput = () => { ui.loot.q = inp.value; $('#lootRes').innerHTML = lootResults(); };
    inp.onkeydown = (e) => { if (e.key === 'Enter') { const f = $('#lootRes .msr-i[data-act=poolAdd]'); if (f) f.click(); inp.blur(); } };
  }
  $('#lootRes').innerHTML = lootResults();
  const ids = lootIds(), f = MapView.finder(), pins = myPins(), mid = ui.map.mapId;
  const need = lootNeedNow().filter((x) => !S.progress.pool[x.id]);
  const favs = Object.keys(S.progress.fav || {}).filter((id) => B.items[id] && LootFinder.known(B, id) && !S.progress.pool[id]);
  const quick = `${need.length ? `<button class="small" data-act="poolNeed">${ic('backpack', 'sm')} ${T('Нужное мне: {0}', Math.min(need.length, 25))}</button>` : ''}${favs.length ? `<button class="small" data-act="poolFav">${ic('star', 'sm')} ${T('Избранное: {0}', favs.length)}</button>` : ''}<button class="small ${ui.loot.top ? 'on' : ''}" data-act="lootTop" title="${T('Места, где бывают самые дорогие предметы')}">${ic(ui.loot.top ? 'check' : 'gem', 'sm')} ${T('Дорогой лут')}</button>`;
  if (!ids.length && !ui.loot.top && !pins.length) {
    $('#lootDyn').innerHTML = `<div class="row" style="margin-top:10px">${quick}</div><div class="hint neutral small" style="margin-top:12px">${ic('package-search', 'sm')}<div>${T('Добавьте один или несколько предметов. На карте останутся только места, где они могут лежать:')} ${T('{0} — шанс самый высокий, {1} — самый низкий. Потом можно построить маршрут.', `<b style="color:${LootFinder.color(1)}">${T('зелёный')}</b>`, `<b style="color:${LootFinder.color(0)}">${T('красный')}</b>`)}</div></div>`;
    renderSide(); return;
  }
  const cntOf = {};
  if (f) for (const x of f.all) for (const i of x.items) cntOf[i.id] = (cntOf[i.id] || 0) + 1;
  const chips = ids.map((id) => {
    const it = item(id);
    return `<span class="pchip ${f && !cntOf[id] ? 'none' : ''}" title="${esc(it.n)}">${iconImg(it, 'icon sm')}<span><b>${esc(it.s)}</b><small>${f ? (cntOf[id] ? cntOf[id] + ' ' + plural(cntOf[id], 'место', 'места', 'мест') : T('здесь нет')) : ''}</small></span><button data-act="poolDel" data-id="${id}" title="${T('Убрать')}">${ic('x', 'sm')}</button></span>`;
  }).join('');
  const perFloor = f ? MapView.floorCounts() : {}, floors = f ? MapView.floorList().filter((x) => perFloor[x]) : [];
  const fl = MapView.floorNow(), floorRow = floors.length > 1 || (floors.length && floors[0] !== fl)
    ? `<div class="legend-sect" style="margin-top:10px">${T('Этаж')}</div><div class="row floor-row">${floors.map((x) => `<button class="small ${x === fl ? 'on' : ''}" data-act="lootFloor" data-id="${x}">${esc(MapView.floorName(x))} <span class="cnt">${perFloor[x]}</span></button>`).join('')}</div>` : '';
  const stopFloor = (s) => { const o = MapView.floorOf(s.p); return o ? o.name + ' · ' : ''; };
  let main = '';
  if (f) {
    const rank = LootFinder.rankMaps(B, lootMaps(), searchIds(), { loose: ui.loot.loose, containers: ui.loot.cont });
    const here = rank.find((r) => mapGroup(mid).includes(r.id));
    const top = rank.filter((r) => !here || r.id !== here.id).slice(0, 3);
    const best = here && rank[0] && rank[0].id === here.id;
    const r = f.route;
    main = `<div class="legend-bar"><span>${T('низкий шанс')}</span><i style="background:linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((t) => LootFinder.color(t)).join(', ')})"></i><span>${T('высокий')}</span></div>
      <div class="row small" style="margin-top:8px"><label class="ck"><input type="checkbox" data-loot="cont" ${ui.loot.cont ? 'checked' : ''}> ${ic('box', 'sm')} ${T('Контейнеры')}</label><label class="ck"><input type="checkbox" data-loot="loose" ${ui.loot.loose ? 'checked' : ''}> ${ic('package', 'sm')} ${T('На полу')}</label><label class="ck"><input type="checkbox" data-loot="all" ${ui.loot.all ? 'checked' : ''}> ${T('Все места{0}', f.total > f.pts.length || ui.loot.all ? ` (${f.total})` : '')}</label></div>
      ${floorRow}
      ${f.pts.length || pins.length ? `<div class="row" style="margin-top:12px"><button class="primary grow" data-act="routeToggle">${ic('route', 'sm')} ${ui.loot.route ? T('Убрать маршрут') : T('Построить маршрут')}</button>
        <select data-loot="count" title="${T('Сколько мест обойти')}">${[5, 8, 12, 16].map((n) => `<option value="${n}" ${n === ui.loot.count ? 'selected' : ''}>${T('{0} мест', n)}</option>`).join('')}</select></div>
        <div class="seg" style="margin-top:8px">${[['chance', T('Самый высокий шанс')], ['near', T('Короче путь')]].map(([k, nm]) => `<button class="small ${ui.loot.by === k ? 'on' : ''}" data-act="routeBy" data-v="${k}">${nm}</button>`).join('')}</div>
        ${pins.length ? `<div class="small muted" style="margin-top:6px">${T('Своих точек в маршруте: {0}.', pins.length)} <a href="#" data-act="pinsClear">${T('Убрать')}</a></div>` : ''}` : `<div class="hint neutral small" style="margin-top:12px">${ic('info', 'sm')}<div>${T('На этой карте таких мест нет{0}.', ui.loot.cont && ui.loot.loose ? '' : ` ${T('(часть мест скрыта переключателями выше)')}`)}</div></div>`}
      ${r ? `<div class="small muted" style="margin:8px 0 4px">${T('{0} · {1} м по прямой', f.from ? T('От вашей позиции') : T('Нажмите PrtScn в рейде, и маршрут начнётся от вас'), Math.round(r.length))}</div>
        <div class="stops">${r.stops.map((s, i) => `<div class="stop-i" data-act="routeGo" data-i="${i}"><span class="n" style="background:${MapView.pointColor(s.pts[0])}">${i + 1}</span><span class="grow"><b>${esc(MapView.pointName(s.pts[0]))}${s.pts.length > 1 ? ` <span class="muted">+${s.pts.length - 1}</span>` : ''}</b><small>${esc(stopFloor(s))}<b style="color:${MapView.pointColor(s.pts[0])}">${MapView.pointChance(s.pts[0])}</b>${needKey(s)}${esc([...new Set(s.pts.flatMap((x) => x.items.map((q) => item(q.id).s)))].slice(0, 4).map((n, i) => (i ? ', ' : ' · ') + n).join(''))}</small></span><button class="small icon-btn" data-act="routeDone" data-i="${i}" title="${T('Облутал')}">${ic('check', 'sm')}</button></div>`).join('')}</div>` : ''}
      ${best ? `<div class="small good" style="margin-top:12px">${ic('circle-check', 'sm')} ${T('Это лучшая карта для вашего списка')}</div>` : ''}
      ${top.length ? `<div class="legend-sect" style="margin-top:12px">${T('Где ещё искать')}</div><div class="row">${top.map((x) => `<button class="small" data-act="lootMap" data-id="${x.id}">${esc(mapName(x.id))}${here && x.score > here.score * 1.25 ? ` <span class="good">${T('лучше в {0}×', (x.score / here.score).toFixed(1).replace('.0', '').replace('.', ','))}</span>` : ''}</button>`).join('')}</div>` : ''}`;
  }
  const done = Object.keys(ui.loot.done).length;
  $('#lootDyn').innerHTML = `<div class="pchips">${chips}</div>
    <div class="row" style="margin-top:8px">${quick}<button class="small" data-act="lootSwitch">${ic(ui.loot.on ? 'eye-off' : 'eye', 'sm')} ${ui.loot.on ? T('Пауза') : T('Включить поиск')}</button><button class="small" data-act="poolClear">${ic('trash-2', 'sm')} ${T('Очистить')}</button>${done ? `<button class="small" data-act="lootReset">${ic('rotate-ccw', 'sm')} ${T('Снять все отметки')}</button>` : ''}</div>
    ${main}
    <div class="muted small" style="margin-top:12px">${T('Шанс — оценка: он выше там, где контейнер стоит чаще и список возможных предметов короче. Показаны все возможные места, в рейде занята только часть. Точных цифр разработчики игры не публикуют.')}</div>`;
  renderSide();
}
// Строка внизу карты: следующая остановка и кнопка «Облутал» — чтобы не открывать панель на ходу.
const needKey = (s) => (s.pts[0].kind === 'room' ? ` ${T('· ключ «{0}»', esc(item(s.pts[0].key).s))}` : '');
function renderRouteBar() {
  const bar = $('#routeBar'); if (!bar) return;
  const f = MapView.finder(), s = f && f.route && f.route.stops[0];
  bar.classList.toggle('hidden', !s);
  const rb = $('#routeBtn'); if (rb) rb.classList.toggle('on', !!(ui.loot.route && f && f.route));
  const w = $('#mapwrap'); if (w) w.classList.toggle('has-route', !!s);
  Places.renderNear();
  if (!s) return;
  const from = f.from, d = from ? Math.round(LootFinder.dist(from, s.p)) : null;
  const fl = MapView.floorOf(s.p);
  bar.innerHTML = `<span class="n" style="background:${MapView.pointColor(s.pts[0])}">1</span><div class="grow" data-act="routeGo" data-i="0"><b>${esc(MapView.pointName(s.pts[0]))}${s.pts.length > 1 ? ` +${s.pts.length - 1}` : ''}</b><small>${fl ? esc(fl.name) + ' · ' : ''}${d !== null ? d + ` ${T('м ·')} ` : ''}${s.pts[0].kind === 'pin' || s.pts[0].sure ? '' : `${T('шанс')} `}${MapView.pointChance(s.pts[0])}${needKey(s)}</small></div>
    <button data-act="routeFit" class="icon-btn" title="${T('Весь маршрут')}">${ic('route')}</button><button class="primary" data-act="routeDone" data-i="0">${ic('check', 'sm')} ${T('Облутал')}</button>`;
}
function renderFollowBtn() { for (const id of ['#followBtn', '#followBtn2']) { const b = $(id); if (b) b.classList.toggle('on', ui.map.follow); } }
function renderMapInfo() {
  const box = $('#mapRaidInfo'); if (!box) return;
  const m = B.maps[ui.map.mapId]; if (!m) return;
  const plan = raidPlan(mapGroup(m.id));
  const q = S.squad;
  const mates = q && q.active ? q.members.filter((x) => mapGroup(m.id).includes(x.mapId)) : [];
  box.innerHTML = `${mates.length ? `<div class="legend-sect">${T('Отряд на этой карте')}</div>${mates.map((x) => `<div class="small row"><span class="dot" style="background:${x.color}"></span><b>${esc(x.name)}</b><span class="muted">${x.posTime ? esc(agoText(x.posTime)) : T('позиции нет')}</span></div>`).join('')}` : ''}<div class="legend-sect">${T('Ваши задачи здесь')}</div>${plan.tasks.length ? plan.tasks.map(({ t, objs }) => `<div class="small" style="margin-bottom:8px"><b>${esc(t.name)}</b>${objs.map((o) => `<div class="obj"><input type="checkbox" data-obj="${o.id}" data-count="${o.count || 1}" ${objComplete(o) ? 'checked' : ''}><span class="txt grow">${esc(o.description)}${objPoints(o, mapGroup(m.id)).length || !AT_PLACE.has(o.type) ? '' : ` <span class="muted no-pt">${T('· места на карте нет')}</span>`}</span>${objPoints(o, mapGroup(m.id)).length ? `<button class="small icon-btn" data-act="oMap" data-id="${o.id}" title="${T('На карте')}">${ic('map-pin', 'sm')}</button>` : ''}</div>`).join('')}</div>`).join('') : `<div class="muted small">${T('Нет активных задач на этой карте.')}</div>`}
    <div class="legend-sect">${T('Боссы')}</div>${m.bosses.filter((b) => b.chance > 0).map((b) => `<div class="small">${ic('skull', 'sm')} ${esc((B.mobs[b.mob] || {}).name || b.mob)} — ${Math.round(b.chance * 100)}%</div>`).join('') || `<div class="muted small">${T('нет')}</div>`}`;
}
function afterMap() {
  MapView.build(ui.map.mapId);
  renderMapInfo();
  $('#mapSel').onchange = (e) => {
    ui.map.mapId = e.target.value; ui.map.floor = null;
    api('/api/position', { mapId: e.target.value }).catch(() => {});
    render();
  };
  const ms = $('#mapSearch');
  const runSearch = () => {
    ui.map.q = ms.value;
    const res = MapView.search(ms.value);
    $('#mapSearchRes').innerHTML = ms.value.trim().length < 2 ? '' : res.length
      ? res.map((r) => `<div class="msr-i" data-act="mapGo" data-i="${r.i}">${r.sw}<span class="grow">${esc(r.label)}</span><span class="muted small">${esc(r.layer)}</span></div>`).join('')
      : `<div class="muted small" style="padding:6px">${T('Ничего не нашлось на этой карте')}</div>`;
  };
  ms.oninput = runSearch;
  ms.onkeydown = (e) => { if (e.key === 'Enter') { const first = $('#mapSearchRes .msr-i'); if (first) first.click(); } };
  if (ui.map.q) runSearch();
  sheetSwipe(); renderSide();
  $('#mapside').addEventListener('toggle', (e) => { const d = e.target; if (d.dataset && d.dataset.sect) { ui.map.open = ui.map.open || {}; ui.map.open[d.dataset.sect] = d.open; } }, true);
  $('#mapside').onchange = (e) => {
    const lk = e.target.dataset.loot;
    if (lk) { ui.loot[lk] = lk === 'count' ? Number(e.target.value) : e.target.checked; lootSave(); MapView.finderRefresh(); return; }
    const l = e.target.dataset.layer;
    if (l) { MapView.toggleLayer(l); MapView.renderLayerList(); }
    const o = e.target.dataset.obj;
    if (o) setProgress([{ section: 'objectives', key: o, value: e.target.checked ? Number(e.target.dataset.count) : null }]);
  };
}

// ---------- Отряд ----------
const PHASE_RU = { menu: T('в меню'), loading: T('загружается в рейд'), raid: T('в рейде') };
function sqTyping() { const a = document.activeElement; return !!(a && /^sq/.test(a.id || '')); }
function viewSquad() {
  const q = S.squad || { active: false };
  const how = `<div class="card"><h3 class="card-title">${ic('info')} ${T('Как это работает')}</h3>
    <div class="howto">
      <div class="n">1</div><div>${T('Один создаёт отряд и отправляет код друзьям (в Discord или Telegram). Остальные вводят код здесь же. У всех должен быть Raid Buddy.')}</div>
      <div class="n">2</div><div>${T('В рейде каждый жмёт <kbd>PrtScn</kbd> — позиция появляется на карте у всех. Цвет стрелки — цвет друга.')}</div>
      <div class="n">3</div><div>${T('Правая кнопка мыши по карте → «Показать отряду» — метка появится у всех (например, «лут тут», «снайпер»).')}</div>
      <div class="n">4</div><div>${T('Внизу видно общие квесты: их удобно делать вместе.')}</div>
    </div>
    <div class="muted small">${T('Своего сервера у Raid Buddy нет: сообщения идут через бесплатные публичные серверы-посредники, но зашифрованы кодом отряда — без кода их никто не прочитает. Передаётся только имя, карта, позиция по скриншоту, уровень и список взятых квестов.')}</div></div>`;
  if (!q.active) {
    if (S.remote) return `<div class="card" style="margin-bottom:14px">${ic('users')} ${T('Создать отряд или войти в него можно в приложении на компьютере. Когда вы в отряде, друзья будут видны и здесь, на карте телефона.')}</div>${how}`;
    return `<div class="grid cols2">
      <div class="card"><h3 class="card-title">${ic('user-plus')} ${T('Создать отряд')}</h3>
        <p class="muted small" style="margin-top:0">${T('Получите код и отправьте его друзьям.')}</p>
        <label class="col small">${T('Ваше имя в отряде')}<input id="sqName" maxlength="24" value="${esc(S.settings.squadName || '')}" placeholder="${T('Ник в игре')}"></label>
        <button class="primary" style="margin-top:12px" data-act="sqCreate">${ic('users', 'sm')} ${T('Создать отряд')}</button></div>
      <div class="card"><h3 class="card-title">${ic('link')} ${T('Войти по коду')}</h3>
        <p class="muted small" style="margin-top:0">${T('Друг уже создал отряд? Вставьте его код.')}</p>
        <label class="col small">${T('Код отряда')}<input id="sqCode" maxlength="20" placeholder="ABCD-EFGH-JKLM" style="text-transform:uppercase;letter-spacing:2px"></label>
        <label class="col small" style="margin-top:8px">${T('Ваше имя в отряде')}<input id="sqName2" maxlength="24" value="${esc(S.settings.squadName || '')}" placeholder="${T('Ник в игре')}"></label>
        <button class="primary" style="margin-top:12px" data-act="sqJoin">${ic('send', 'sm')} ${T('Войти')}</button></div>
    </div><div style="margin-top:14px">${how}</div>`;
  }
  const me = { id: q.me, name: S.settings.squadName || T('Вы'), color: '#ffd75e', mapId: S.raid.mapId, phase: S.raid.phase, level: S.settings.playerLevel,
    tasks: Object.keys(S.progress.tasks).filter((id) => S.progress.tasks[id] === 'active' && !isDeferred(id)), mode: S.settings.gameMode === 'pve' ? 'pve' : 'regular',
    pos: (S.raid.positions || []).length ? 1 : null, posTime: ((S.raid.positions || []).slice(-1)[0] || {}).time, self: true };
  const all = [me, ...q.members];
  // общие квесты: взяты хотя бы у двоих
  const byTask = {};
  for (const m of all) for (const id of m.tasks || []) if (B.tasks[id]) (byTask[id] = byTask[id] || []).push(m);
  const common = Object.entries(byTask).filter(([, ms]) => ms.length > 1).sort((a, b) => b[1].length - a[1].length);
  const link = q.links ? `<span class="pill live">${ic('wifi', 'sm')} ${T('связь есть')}</span>` : `<span class="pill warn">${ic('wifi', 'sm')} ${T('подключаюсь…')}</span>`;
  const memberCard = (m) => {
    const onMap = m.mapId && B.maps[m.mapId] ? B.maps[m.mapId].name : null;
    const myTasksHere = m.mapId ? (m.tasks || []).filter((id) => B.tasks[id] && objOnMapsAny(B.tasks[id], mapGroup(m.mapId))).length : 0;
    return `<div class="card sq-member" style="border-color:${m.color}55">
      <div class="row"><span class="sq-dot" style="background:${m.color}"></span><b class="grow">${esc(m.name)}${m.self ? ` <span class="muted small">${T('(вы)')}</span>` : ''}</b>${m.level ? `<span class="pill">${T('ур. {0}', m.level)}</span>` : ''}</div>
      <div class="small" style="margin-top:8px">${ic(m.phase === 'raid' ? 'crosshair' : 'map', 'sm')} ${esc(PHASE_RU[m.phase] || T('в меню'))}${onMap ? `: <b>${esc(onMap)}</b>` : ''}</div>
      <div class="small muted">${ic('map-pin', 'sm')} ${m.posTime ? `${T('позиция')} ` + esc(agoText(m.posTime)) : T('позиции пока нет — PrtScn в рейде')}</div>
      <div class="small muted">${ic('scroll-text', 'sm')} ${T('квестов в работе: {0}{1}', (m.tasks || []).length, myTasksHere ? T(', на этой карте: {0}', myTasksHere) : '')}</div>
      ${!m.self && m.mode !== (S.settings.gameMode === 'pve' ? 'pve' : 'regular') ? `<div class="small warn">${ic('triangle-alert', 'sm')} ${T('играет в {0}', m.mode === 'pve' ? 'PvE' : 'PvP')}</div>` : ''}
      ${!m.self && m.pos && m.mapId ? `<button class="small" style="margin-top:8px" data-act="sqShow" data-id="${esc(m.id)}">${ic('locate-fixed', 'sm')} ${T('Показать на карте')}</button>` : ''}
    </div>`;
  };
  return `<div class="card sq-head">
      <div class="row"><div class="grow"><div class="muted small">${T('Код отряда — отправьте друзьям')}</div><div class="sq-code">${esc(q.code)}</div></div>
        ${S.remote ? '' : `<button data-act="sqCopy">${ic('copy', 'sm')} ${T('Скопировать')}</button>`}${link}</div>
      ${S.remote ? '' : `<div class="row" style="margin-top:12px"><label class="row small">${T('Ваше имя:')} <input id="sqRename" maxlength="24" value="${esc(S.settings.squadName || '')}" placeholder="${T('Ник в игре')}" style="width:180px"></label>
        <span class="spacer"></span><button class="small" data-act="sqLeave">${ic('log-out', 'sm')} ${T('Выйти из отряда')}</button></div>`}
    </div>
    <div class="grid cols3" style="margin-top:14px">${all.map(memberCard).join('')}
      ${q.members.length ? '' : `<div class="card sq-wait">${ic('users')}<div><b>${T('Ждём друзей')}</b><div class="muted small">${T('Они появятся здесь через несколько секунд после того, как введут код.')}</div></div></div>`}
    </div>
    <div class="card" style="margin-top:14px"><h3 class="card-title">${ic('swords')} ${T('Общие квесты')}</h3>
      ${common.length ? common.map(([id, ms]) => { const t = B.tasks[id]; return `<div class="row sq-task"><div class="grow"><b>${esc(t.name)}</b> <span class="muted small">${esc(trader(t.trader).name)}${t.map ? ' · ' + esc(mapName(t.map)) : ''}</span></div>
        <div class="row" style="gap:4px">${ms.map((m) => `<span class="pill" style="border-color:${m.color};color:${m.color}">${esc(m.self ? T('вы') : m.name)}</span>`).join('')}</div></div>`; }).join('')
        : `<div class="muted small">${T('Пока нет квестов, взятых у двоих и больше.')}</div>`}
    </div>
    ${q.marks.length ? `<div class="card" style="margin-top:14px"><h3 class="card-title">${ic('flag')} ${T('Метки отряда')}</h3>${q.marks.map((mk) => `<div class="row small" style="margin-bottom:4px"><span class="sq-dot" style="background:${mk.mine ? '#ffd75e' : ((q.members.find((x) => x.id === mk.by) || {}).color || '#888')}"></span><b>${esc(mk.text || T('Метка'))}</b><span class="muted">${esc(mapName(mk.mapId))} · ${esc(agoText(mk.time))}</span><span class="spacer"></span><button class="small" data-act="sqMarkGo" data-id="${esc(mk.id)}">${ic('map-pin', 'sm')} ${T('На карте')}</button>${mk.mine ? `<button class="small ghost" data-act="sqDelMark" data-id="${esc(mk.id)}">${ic('x', 'sm')}</button>` : ''}</div>`).join('')}</div>` : ''}
    <div style="margin-top:14px">${how}</div>`;
}
function objOnMapsAny(t, ids) { return (t.map && ids.includes(t.map)) || t.objectives.some((o) => objOnMaps(o, t, ids)); }
function squadApi(body) {
  return api('/api/squad', body).then((r) => { if (r.squad) S.squad = r.squad; if (r.name !== undefined) S.settings.squadName = r.name; return r; });
}

// ---------- Квесты ----------
function viewQuests() {
  const f = ui.quests;
  const traders = [...new Set(Object.values(B.tasks).map((t) => t.trader))].map((id) => trader(id)).filter((t) => t.name);
  const maps = Object.values(B.maps).filter((m) => m.cfg && !/tutorial|night|21|dark/.test(m.nn));
  const q = f.q.trim().toLowerCase();
  const open = (st) => st !== 'done' && st !== 'failed';
  let list = Object.values(B.tasks).filter(factionOk).map((t) => ({ t, st: taskStatus(t.id), d: isDeferred(t.id) }));
  const counts = { active: 0, available: 0, locked: 0, deferred: 0, done: 0, failed: 0 };
  list.forEach((x) => { if (x.d && open(x.st)) counts.deferred++; else counts[x.st] = (counts[x.st] || 0) + 1; });
  list = list.filter(({ t, st, d }) => (f.status === 'all' || (f.status === 'deferred' ? d && open(st) : st === f.status && !(d && open(st))))
    && (!f.trader || t.trader === f.trader) && (!f.kappa || t.kappa)
    && (!f.map || t.objectives.some((o) => objOnMaps(o, t, mapGroup(f.map))))
    && (!q || t.name.toLowerCase().includes(q) || t.objectives.some((o) => (o.description || '').toLowerCase().includes(q))));
  list.sort((a, b) => (b.st === 'active' && taskReady(b.t)) - (a.st === 'active' && taskReady(a.t)) || a.t.lvl - b.t.lvl || a.t.name.localeCompare(b.t.name));
  const tabs = [['active', T('Активные')], ['available', T('Доступные')], ['locked', T('Закрытые')], ['deferred', T('Отложенные')], ['done', T('Выполненные')], ['all', T('Все')]];
  if (f.status === 'mark') return viewQuickMark();
  return `<div class="row" style="margin-bottom:12px">
      <div class="tabs" style="margin:0">${tabs.map(([k, n]) => `<button data-act="qStatus" data-v="${k}" class="${f.status === k ? 'on' : ''}">${n}${counts[k] !== undefined ? ` <span class="muted">${counts[k]}</span>` : ''}</button>`).join('')}</div>
      <button data-act="qStatus" data-v="mark" title="${T('Отметить квесты, которые вы взяли раньше')}">${ic('list-checks', 'sm')} ${T('Быстрая отметка')}</button>
      <span class="spacer"></span>
      <label class="search">${ic('search', 'sm')}<input data-input="qSearch" placeholder="${T('Поиск квеста или цели…')}" value="${esc(f.q)}" style="width:260px"></label>
    </div>
    <div class="row" style="margin-bottom:12px">
      <select data-input="qTrader"><option value="">${T('Все торговцы')}</option>${traders.map((t) => `<option value="${t.id}" ${f.trader === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <select data-input="qMap"><option value="">${T('Все карты')}</option>${maps.map((m) => `<option value="${m.id}" ${f.map === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
      <label class="row"><input type="checkbox" data-input="qKappa" ${f.kappa ? 'checked' : ''}> ${T('Только для Каппы')}</label>
      <span class="muted small">${T('Показано: {0}', list.length)}</span>
    </div>
    <div class="list">${list.slice(0, 300).map(({ t, st }) => taskCard(t, st)).join('') || `<div class="empty">${ic('scroll-text')}<div>${T('Здесь пусто.')}</div></div>`}</div>`;
}
// Квесты, взятые до установки Raid Buddy (или когда логи уже удалены), игра в логах не повторяет.
// Здесь их отмечают одним касанием; всё, что нужно было сделать до них, засчитывается само.
function viewQuickMark() {
  const f = ui.quests, q = f.q.trim().toLowerCase();
  const all = Object.values(B.tasks).filter(factionOk);
  const traders = [...new Set(all.map((t) => t.trader))].map((id) => trader(id)).filter((t) => t.name);
  const order = { active: 0, available: 1, locked: 2 };
  const list = all.map((t) => ({ t, st: taskStatus(t.id) })).filter(({ t, st }) => st in order && (!f.trader || t.trader === f.trader) && (!q || t.name.toLowerCase().includes(q)))
    .sort((a, b) => order[a.st] - order[b.st] || (a.t.lvl || 99) - (b.t.lvl || 99) || a.t.name.localeCompare(b.t.name));
  return `<div class="row" style="margin-bottom:12px"><button data-act="qStatus" data-v="active">${ic('chevron-right', 'sm back')} ${T('К списку квестов')}</button>
      <label class="search grow">${ic('search', 'sm')}<input data-input="qSearch" placeholder="${T('Название квеста…')}" value="${esc(f.q)}" style="width:100%"></label></div>
    <div class="hint neutral small" style="margin-bottom:12px">${ic('info', 'sm')}<div>${T('Откройте в игре «Персонаж → Задачи» и отметьте здесь то, что взято. Предыдущие квесты цепочки засчитаются сами. Новые квесты Raid Buddy отметит по логам.')}</div></div>
    <div class="qtraders"><button data-act="qmTrader" data-id="" class="${f.trader ? '' : 'on'}">${T('Все')}</button>${traders.map((t) => `<button data-act="qmTrader" data-id="${t.id}" class="${f.trader === t.id ? 'on' : ''}"><img src="${esc(t.img || '')}" alt="">${esc(t.name)}</button>`).join('')}</div>
    <div class="qmark">${list.map(({ t, st }) => `<button class="qm ${st}" data-act="qmToggle" data-id="${t.id}"><span class="box">${st === 'active' ? ic('check', 'sm') : ''}</span><span class="grow"><b>${esc(t.name)}</b><small>${taskSub(t, t.map && mapName(t.map))}${st === 'locked' ? ` ${T('· ещё закрыт')}` : ''}</small></span></button>`).join('') || `<div class="muted">${T('Ничего не нашлось')}</div>`}</div>`;
}
// Что о квестах сказали логи игры, новое сверху.
function logEvents() {
  return Object.entries(S.progress.questLog || {}).filter(([id]) => B.tasks[id]).map(([id, v]) => ({ id, ...v })).sort((a, b) => b.t.localeCompare(a.t));
}
function questCard() {
  const act = activeTasks(), st = S.status || {}, ev = logEvents().slice(0, 4);
  const word = { active: [T('взят'), 'plus'], done: [T('выполнен'), 'check'], failed: [T('провален'), 'x'] };
  const when = (t) => { const d = new Date(t.replace(' ', 'T')); return isNaN(d) ? '' : agoText(d.getTime()); };
  return `<div class="card"><div class="row"><h3 class="grow" style="margin:0">${ic('scroll-text', 'sm')} ${T('Активные задания: {0}', act.length)}</h3><button class="small" data-act="qQuick">${ic('list-checks', 'sm')} ${T('Отметить взятые')}</button></div>
    ${act.length ? `<div class="qchips" style="margin-top:10px">${act.slice(0, 14).map((t) => `<span class="qchip st-active click" data-act="gsGo" data-type="quest" data-id="${t.id}">${esc(t.name)}</span>`).join('')}${act.length > 14 ? `<span class="qchip">${T('ещё {0}', act.length - 14)}</span>` : ''}</div>` : `<div class="muted small" style="margin-top:8px">${T('Пока ни одного. Новые квесты отметятся сами, когда вы возьмёте их у торговца. Взятые раньше отметьте кнопкой справа — в логах игры их уже нет.')}</div>`}
    ${ev.length ? `<div class="legend-sect" style="margin-top:12px">${T('Из логов игры')}</div>${ev.map((e) => `<div class="small row" style="gap:6px">${ic(word[e.s][1], 'sm')}<span class="grow">${esc(B.tasks[e.id].name)} — ${word[e.s][0]}</span><span class="muted">${when(e.t)}</span></div>`).join('')}` : ''}
    ${S.remote || !st.logsFound ? '' : `<div class="row" style="margin-top:10px"><button class="small ghost" data-act="rescanLogs" title="${T('Прочитать все логи игры с начала. Статусы из логов заменят отмеченные вручную')}">${ic('history', 'sm')} ${T('Перечитать логи')}</button></div>`}</div>`;
}
// Квест сделан, осталось сдать его торговцу
const mustDo = (t) => t.objectives.filter((o) => !o.optional);
const taskReady = (t) => { const l = mustDo(t); return l.length > 0 && l.every(objComplete); };
const lvlText = (t) => (t.lvl > 1 ? T('ур. {0}', t.lvl) : '');
const taskSub = (t, ...more) => [trader(t.trader).name, lvlText(t), ...more].filter(Boolean).map(esc).join(' · ');
// Что нужно от торговцев: уровень лояльности или репутация. Их уровни программа не знает, поэтому просто пишем условие.
const SIGN = { '>=': '≥', '<=': '≤', '>': '>', '<': '<' };
const traderNeeds = (t) => (t.traderReq || []).filter((r) => B.traders[r.trader]).map((r) => (r.requirementType === 'level'
  ? T('{0} {1} уровня', esc(trader(r.trader).name), r.value) : T('{0}: репутация {1}', esc(trader(r.trader).name), esc((SIGN[r.compareMethod] || '') + ' ' + r.value))));
function taskCard(t, st) {
  const open = ui.quests.open[t.id];
  const tr = trader(t.trader);
  const must = mustDo(t), got = must.filter(objComplete).length, ready = st === 'active' && taskReady(t), needs = traderNeeds(t);
  const reqNames = t.req.map((r) => B.tasks[r.task] ? `${esc(B.tasks[r.task].name)}${(r.status || []).includes('complete') ? '' : ` ${T('(взят)')}`}` : '').filter(Boolean);
  return `<div class="task st-${st} ${open ? 'open' : ''}">
    <div class="head" data-act="qToggle" data-id="${t.id}">
      <img src="${esc(tr.img || '')}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
      <div class="grow"><div class="name"><b>${esc(t.name)}</b></div>
        <div class="muted small">${taskSub(t, t.map && mapName(t.map), STATUS_RU[st])}</div></div>
      ${ready ? `<span class="tag good-tag">${ic('check', 'sm')} ${T('можно сдать')}</span>` : st === 'active' && got ? `<span class="tag" title="${T('Сделано целей')}">${got}/${must.length}</span>` : ''}
      ${isDeferred(t.id) ? `<span class="tag">${ic('pause', 'sm')} ${T('отложен')}</span>` : ''}${t.kappa ? `<span class="tag kappa">${T('Каппа')}</span>` : ''}${t.lk ? `<span class="tag lk">${T('Смотритель')}</span>` : ''}${ic('chevron-right', 'chev')}
    </div>
    <div class="body">
      ${t.objectives.map((o) => objRow(o)).join('')}
      ${reqNames.length ? `<div class="muted small" style="margin-top:6px">${T('Нужно: {0}', reqNames.join(', '))}</div>` : ''}
      ${needs.length && st !== 'done' ? `<div class="muted small" style="margin-top:6px">${T('Торговцы: {0}', needs.join(', '))}</div>` : ''}
      ${t.rewards.items.length ? `<div class="small" style="margin-top:6px">${T('Награда: {0}{1}', t.rewards.items.slice(0, 8).map((r) => `${esc(item(r.item).s)}${r.count > 1 ? ' ×' + r.count.toLocaleString(I18N.locale) : ''}`).join(', '), t.xp ? ` ${T('· {0} опыта', t.xp.toLocaleString(I18N.locale))}` : '')}</div>` : ''}
      <div class="row" style="margin-top:10px">
        ${st !== 'active' ? `<button class="small" data-act="qSet" data-id="${t.id}" data-v="active">${ic('plus', 'sm')} ${T('Взял')}</button>` : ''}
        ${st !== 'done' ? `<button class="small primary" data-act="qSet" data-id="${t.id}" data-v="done">${ic('check', 'sm')} ${T('Выполнил')}</button>` : ''}
        ${st !== 'done' && st !== 'failed' ? `<button class="small" data-act="qDefer" data-id="${t.id}" title="${T('Отложенный квест не попадает в план рейда, на карту и в «Ключи для квестов»')}">${ic(isDeferred(t.id) ? 'play' : 'pause', 'sm')} ${isDeferred(t.id) ? T('Вернуть') : T('Отложить')}</button>` : ''}
        ${S.progress.tasks[t.id] ? `<button class="small" data-act="qSet" data-id="${t.id}" data-v="">${T('Сбросить')}</button>` : ''}
        ${t.objectives.some((o) => objPoints(o, allMapIds()).length) ? `<button class="small" data-act="qMap" data-id="${t.id}">${ic('map-pin', 'sm')} ${T('На карте')}</button>` : ''}
        ${t.wiki ? `<button class="small" data-act="url" data-url="${esc(t.wiki)}">${T('Вики')}</button>` : ''}
      </div>
    </div></div>`;
}
function objRow(o) {
  const done = objDone(o), cnt = o.count || 1;
  let extra = '';
  const items = (o.items || []).slice(0, 3).map(item);
  if (items.length && ['giveItem', 'plantItem', 'findItem', 'mark'].includes(o.type)) {
    extra = `<div class="row small" style="margin-top:2px">${items.map((it) => `${iconImg(it, 'icon sm')} ${esc(it.s)}`).join(' ')}${(o.items || []).length > 3 ? ` <span class="muted">${T('и ещё {0}', o.items.length - 3)}</span>` : ''}${o.foundInRaid ? ` <span class="tag fir">${T('найдено в рейде')}</span>` : ''}</div>`;
  }
  const ctl = cnt > 1
    ? `<span class="counter"><button class="small" data-act="oDec" data-id="${o.id}">−</button><span>${done}/${cnt}</span><button class="small" data-act="oInc" data-id="${o.id}" data-count="${cnt}">+</button></span>`
    : `<input type="checkbox" data-act="oCheck" data-id="${o.id}" ${done >= 1 ? 'checked' : ''}>`;
  return `<div class="obj ${done >= cnt ? 'done' : ''}">${ctl}<div>${objIc(o)}<span class="txt">${esc(o.description)}${o.optional ? ` <span class="muted">${T('(необязательно)')}</span>` : ''}</span>${extra}</div></div>`;
}

// ---------- Предметы ----------
function searchItems(q, limit = 60) {
  q = q.trim().toLowerCase();
  if (q.length < 2) return [];
  const words = q.split(/\s+/);
  const res = [];
  if (!B._search) B._search = Object.values(B.items).map((it) => [(it.n + ' ' + it.s + ' ' + it.nn).toLowerCase(), it]);
  for (const [hay, it] of B._search) {
    if (words.every((w) => hay.includes(w))) {
      const score = (it.s.toLowerCase() === q ? 0 : it.s.toLowerCase().startsWith(q) ? 1 : it.n.toLowerCase().startsWith(q) ? 2 : 3);
      res.push([score, it]);
    }
  }
  return res.sort((a, b) => a[0] - b[0] || a[1].n.length - b[1].n.length).slice(0, limit).map((x) => x[1]);
}
function needTags(id) {
  const n = NEED && NEED[id];
  if (!n) return '';
  const qc = n.quests.reduce((a, b) => a + b.count, 0), hc = n.hideout.reduce((a, b) => a + b.count, 0);
  const fir = n.quests.some((x) => x.fir) || n.hideout.some((x) => x.fir);
  return `${qc ? `<span class="tag quest">${T('квесты ×{0}', qc)}</span>` : ''}${hc ? `<span class="tag hide">${T('убежище ×{0}', hc)}</span>` : ''}${n.kappa ? `<span class="tag kappa">${T('Каппа')}</span>` : ''}${fir ? '<span class="tag fir">FIR</span>' : ''}`;
}
function itemRow(it, selId) {
  const slots = (it.w || 1) * (it.h || 1);
  const val = bestValue(it);
  return `<div class="li click item-row ${selId === it.id ? 'sel' : ''}" data-act="itemSel" data-id="${it.id}">
    ${iconImg(it)}
    <div class="grow" style="min-width:0"><div><b>${esc(it.n)}</b></div><div class="row small">${needTags(it.id)}</div></div>
    ${favBtn(it.id)}
    <div class="small item-prices">
      <div class="price">${T('Барахолка: <b>{0}</b>', fleaPrice(it) ? rub(fleaPrice(it)) : `<span class="muted">${T('нельзя')}</span>`)}</div>
      <div class="price">${it.sell ? `${esc(trader(it.sell.tr).name)}: <b>${rub(it.sell.p)}</b>` : ''}</div>
      <div class="price muted ${slots === 1 ? 'one-slot' : ''}">${T('{0} / слот', rub(val / slots))}</div>
    </div></div>`;
}
function itemDetail(it) {
  if (!it) return `<div class="card muted">${T('Выберите предмет, чтобы увидеть подробности.')}</div>`;
  const n = NEED && NEED[it.id];
  const fee = B.flea.fee || [0.05, 0.05];
  const flea = fleaPrice(it);
  return `<div class="card detail">
    <button class="small only-m detail-back" data-act="itemBack">${ic('chevron-right', 'sm back')} ${T('К списку')}</button>
    <div class="row">${iconImg(it, 'icon lg')}<div class="grow"><h3 style="margin:0">${esc(it.n)}</h3><div class="muted small">${T('{0} · {1}×{2} · {3} за клетку', esc(it.s), it.w, it.h, rub(perSlot(it)))}</div></div>${favBtn(it.id)}</div>
    <table class="tbl small" style="margin-top:10px">
      <tr><td>${T('Барахолка (сред. 24ч)')}</td><td class="price"><b>${flea ? rub(it.avg) : T('нельзя продать')}</b></td></tr>
      ${flea ? `<tr><td>${T('Последняя мин. цена')}</td><td class="price">${rub(it.low)}</td></tr>
      <tr><td>${T('Изменение за 48ч')}</td><td class="${it.chg >= 0 ? 'good' : 'bad'}">${pct(it.chg)}</td></tr>
      <tr><td>${T('Барахолка с уровня')}</td><td>${it.fleaLvl || B.flea.minLevel || 15}</td></tr>
      <tr><td>${T('Чистыми после комиссии ≈')}</td><td class="price">${rub(flea - flea * (fee[0] || 0.05) - (it.base || 0) * (fee[1] || 0.05))}</td></tr>` : ''}
      <tr><td>${T('Лучший торговец')}</td><td class="price">${it.sell ? `${esc(trader(it.sell.tr).name)} — <b>${rub(it.sell.p)}</b>` : '—'}</td></tr>
      ${it.buy.length ? `<tr><td>${T('Купить у')}</td><td>${it.buy.map((b) => T('{0} {1} ур. — {2}{3}', esc(trader(b.tr).name), b.lvl, rub(b.p), b.task ? ` ${T('(квест)')}` : '')).join('<br>')}</td></tr>` : ''}
    </table>
    ${it.ammo ? `<div class="small" style="margin-top:8px">${T('Урон <b>{0}</b>{1} · Пробитие <b>{2}</b> · Урон броне {3}% · Скорость {4} м/с', it.ammo.damage, it.ammo.projectileCount > 1 ? '×' + it.ammo.projectileCount : '', it.ammo.penetrationPower, it.ammo.armorDamage, it.ammo.initialSpeed)}</div>` : ''}
    <h3 style="margin-top:12px">${T('История цены (барахолка)')}</h3>
    <canvas class="chart" id="priceChart"></canvas>
    ${n ? `<h3 style="margin-top:12px">${T('Нужен для')}</h3><div class="small list">
      ${n.kappa ? `<div><span class="tag kappa">${T('Каппа')}</span> ${T('сдать «Коллекционеру» (найден в рейде)')}</div>` : ''}
      ${n.quests.map((x) => `<div>${ic('scroll-text', 'sm')} ${esc(B.tasks[x.task].name)} — ×${x.count} ${x.fir ? '<span class="tag fir">FIR</span>' : ''} <span class="muted">${STATUS_RU[x.status]}</span></div>`).join('')}
      ${n.hideout.map((x) => `<div>${ic('house', 'sm')} ${T('{0} ур. {1} — ×{2} {3}', esc(B.stations[x.station].name), x.level, x.count, x.fir ? '<span class="tag fir">FIR</span>' : '')}</div>`).join('')}
    </div>` : `<div class="muted small" style="margin-top:12px">${T('Для ваших оставшихся квестов и убежища не нужен.')}</div>`}
    <div class="row" style="margin-top:12px">${LootFinder.known(B, it.id) ? poolBtn(it.id) : ''}${it.wiki ? `<button class="small" data-act="url" data-url="${esc(it.wiki)}">${T('Вики')}</button>` : ''}<button class="small" data-act="url" data-url="https://tarkov.dev/item/${esc(it.nn)}">tarkov.dev</button></div>
  </div>`;
}
async function drawPriceChart(id) {
  const c = $('#priceChart');
  if (!c) return;
  let data = [];
  try { data = await api('/api/prices/' + id); } catch { /* нет истории */ }
  if (!$('#priceChart') || c !== $('#priceChart')) return;
  const since = Date.now() - 14 * 24 * 3600e3;
  const pts = data.filter((d) => d.timestamp >= since && d.price);
  const ctx = c.getContext('2d');
  const W = c.width = c.clientWidth * devicePixelRatio, H = c.height = c.clientHeight * devicePixelRatio;
  ctx.clearRect(0, 0, W, H);
  const css = getComputedStyle(document.body);
  ctx.fillStyle = css.getPropertyValue('--muted'); ctx.font = `${11 * devicePixelRatio}px sans-serif`;
  if (pts.length < 2) { ctx.fillText(T('Нет данных за 14 дней'), 10, 20 * devicePixelRatio); return; }
  const min = Math.min(...pts.map((p) => p.priceMin || p.price)), max = Math.max(...pts.map((p) => p.price));
  const t0 = pts[0].timestamp, t1 = pts[pts.length - 1].timestamp;
  const pad = 30 * devicePixelRatio;
  const X = (t) => pad + (t - t0) / (t1 - t0 || 1) * (W - pad - 6), Y = (v) => H - 16 * devicePixelRatio - (v - min) / (max - min || 1) * (H - 30 * devicePixelRatio);
  ctx.strokeStyle = css.getPropertyValue('--accent'); ctx.lineWidth = 2 * devicePixelRatio; ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(X(p.timestamp), Y(p.price)) : ctx.moveTo(X(p.timestamp), Y(p.price))));
  ctx.stroke();
  ctx.fillText(Math.round(max).toLocaleString(I18N.locale), 2, 12 * devicePixelRatio);
  ctx.fillText(Math.round(min).toLocaleString(I18N.locale), 2, H - 18 * devicePixelRatio);
  ctx.fillText(new Date(t0).toLocaleDateString(I18N.locale), pad, H - 2);
  const end = new Date(t1).toLocaleDateString(I18N.locale);
  ctx.fillText(end, W - ctx.measureText(end).width - 4, H - 2);
}
const ITEM_TABS = [['search', 'search', T('Поиск')], ['fav', 'star', T('Избранное')], ['top', 'gem', T('Дороже всего за клетку')], ['keys', 'key-round', T('Ключи')], ['ammo', 'crosshair', T('Патроны')]];
function viewItems() {
  const tab = ui.items.tab || 'search';
  const q = ui.items.q.trim().toLowerCase();
  let res;
  if (tab === 'search') res = searchItems(ui.items.q);
  else {
    let all = Object.values(B.items).filter((it) => !(it.t || []).includes('preset'));
    if (tab === 'fav') all = all.filter((it) => isFav(it.id));
    if (tab === 'keys') all = all.filter((it) => it.g === 'keys');
    if (tab === 'ammo') all = all.filter((it) => it.ammo);
    if (q) all = all.filter((it) => (it.n + ' ' + it.s).toLowerCase().includes(q));
    const key = tab === 'top' ? perSlot : bestValue;
    res = all.sort((a, b) => key(b) - key(a)).slice(0, 200);
  }
  const sel = ui.items.sel ? B.items[ui.items.sel] : null;
  const favN = Object.keys(S.progress.fav || {}).length;
  const recent = tab === 'search' && ui.items.q.trim().length < 2 ? recentItems() : [];
  return `<div class="split ${sel && ui.items.detail ? 'show-detail' : ''}"><div>
    <div class="tabs" style="margin-bottom:10px">${ITEM_TABS.map(([k, ico, n]) => `<button data-act="iTab" data-v="${k}" class="${tab === k ? 'on' : ''}">${ic(ico, 'sm')} ${n}${k === 'fav' && favN ? ` <span class="muted">${favN}</span>` : ''}</button>`).join('')}</div>
    <label class="search" style="display:block;margin-bottom:10px">${ic('search')}<input data-input="iSearch" placeholder="${tab === 'search' ? T('Название предмета: например «видеокарта», «LEDX», «БП»') : T('Фильтр по названию…')}" value="${esc(ui.items.q)}" style="font-size:16px" ${SMALL() ? '' : 'autofocus'}></label>
    ${tab === 'fav' && !favN ? `<div class="hint neutral">${ic('star')}<div>${T('Здесь будут предметы, за ценой которых вы следите. Нажмите звёздочку рядом с любым предметом.')}</div></div>` : ''}
    ${tab === 'search' && ui.items.q.trim().length < 2 ? `<div class="hint">${ic('lightbulb')}<div>${T('Введите хотя бы 2 буквы. Видно цену на барахолке, у торговцев, цену за слот и для каких квестов/убежища предмет нужен.')}<br><br>${T('Подсказка: в игре нажмите <b>{0}</b> — откроется маленькое окно поиска поверх игры.', esc(keyName(S.settings.hotkeySearch)))}</div></div>` : ''}
    ${recent.length ? `<h3 style="margin:16px 0 8px">${T('Недавно смотрели')}</h3>` : ''}
    <div class="list">${(recent.length ? recent : res).map((it) => itemRow(it, ui.items.sel)).join('')}</div>
  </div><div>${itemDetail(sel)}</div></div>`;
}
// Последние открытые предметы: у каждого устройства свои
const recentIds = () => { try { return JSON.parse(localStorage.getItem('rb_recent')) || []; } catch { return []; } };
const recentItems = () => recentIds().map((id) => B.items[id]).filter(Boolean);
function itemPick(id) {
  ui.items.sel = id; ui.items.detail = true;
  localStorage.setItem('rb_recent', JSON.stringify([id, ...recentIds().filter((x) => x !== id)].slice(0, 8)));
}
// Телефон: подробности открываются вместо списка. Раньше они были под ним, и после нажатия казалось, что ничего не произошло.
function itemOpenHere(id) {
  const v = $('#view'), first = !ui.items.detail;
  if (PHONE() && first) { ui.items.scroll = v.scrollTop; history.pushState({ item: 1 }, ''); }
  itemPick(id); render();
  if (PHONE()) v.scrollTop = 0;
}
function itemClose() { ui.items.detail = false; render(); $('#view').scrollTop = ui.items.scroll; }
window.addEventListener('popstate', (e) => {
  const s = e.state || {};
  if (!s.nav) navSheet(false);
  if (view === 'items' && ui.items.detail && !s.item && PHONE() && location.hash === '#items') itemClose();
});

// ---------- Нужно найти ----------
function viewNeeded() {
  const f = ui.needed;
  const rows = [];
  for (const [id, n] of Object.entries(NEED || {})) {
    const quests = f.scope === 'hideout' ? [] : n.quests.filter((x) => f.scope !== 'active' || x.status === 'active');
    const hide = f.scope === 'quests' || f.scope === 'active' ? [] : n.hideout;
    const total = quests.reduce((a, b) => a + b.count, 0) + hide.reduce((a, b) => a + b.count, 0);
    const kappa = n.kappa && (f.scope === 'all' || f.scope === 'kappa');
    if (f.scope === 'kappa' && !kappa) continue;
    if (!total && !kappa) continue;
    const fir = quests.some((x) => x.fir) || hide.some((x) => x.fir) || kappa;
    if (f.fir && !fir) continue;
    const it = item(id);
    if (f.q && !(it.n + it.s).toLowerCase().includes(f.q.toLowerCase())) continue;
    const have = S.progress.have[id] || 0;
    const need = f.scope === 'kappa' ? 1 : total + (kappa ? 1 : 0);
    if (f.hideDone && have >= need) continue;
    const now = quests.some((x) => x.status === 'active');
    rows.push({ it, quests: quests.slice().sort((a, b) => (b.status === 'active') - (a.status === 'active')), hide, kappa, need, have, fir, now });
  }
  // сверху то, что нужно для взятых квестов; деньги в рейде не ищут, поэтому они в самом конце
  rows.sort((a, b) => MONEY.has(a.it.id) - MONEY.has(b.it.id) || b.now - a.now || b.need - a.need || a.it.n.localeCompare(b.it.n));
  const tabs = [['all', T('Всё')], ['active', T('Активные квесты')], ['quests', T('Все квесты')], ['hideout', T('Убежище')], ['kappa', T('Каппа')]];
  return `<div class="row" style="margin-bottom:12px">
    <div class="tabs" style="margin:0">${tabs.map(([k, n]) => `<button data-act="nScope" data-v="${k}" class="${f.scope === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    <label class="row"><input type="checkbox" data-input="nFir" ${f.fir ? 'checked' : ''}> ${T('только «найдено в рейде»')}</label>
    <label class="row"><input type="checkbox" data-input="nHide" ${f.hideDone ? 'checked' : ''}> ${T('скрыть собранное')}</label>
    <span class="spacer"></span><label class="search">${ic('search', 'sm')}<input data-input="nSearch" placeholder="${T('Фильтр…')}" value="${esc(f.q)}"></label>
  </div>
  <div class="muted small" style="margin-bottom:8px">${T('Предметов: {0}. Отмечайте «есть», чтобы не забыть, что уже лежит в схроне. Предметы с пометкой FIR должны быть найдены в рейде — не продавайте их!', rows.length)}</div>
  <div class="list">${rows.map((r) => `<div class="li li-wide">
    ${iconImg(r.it)}
    <div class="grow" style="min-width:0"><b>${esc(r.it.n)}</b> ${r.fir ? '<span class="tag fir">FIR</span>' : ''}
      ${neededFor(r)}</div>
    <div class="price small muted">${rub(fleaPrice(r.it))}</div>
    ${LootFinder.known(B, r.it.id) ? poolBtn(r.it.id) : ''}
    <span class="counter"><button class="small" data-act="haveDec" data-id="${r.it.id}">−</button><label class="have ${r.have >= r.need ? 'good' : ''}" title="${T('Нажмите, чтобы ввести число')}"><input type="number" min="0" inputmode="numeric" data-have="${r.it.id}" value="${r.have}">/ ${num(r.need)}</label><button class="small" data-act="haveInc" data-id="${r.it.id}">+</button></span>
  </div>`).join('') || `<div class="empty">${ic('circle-check')}<div>${T('Здесь пусто.')}</div></div>`}</div>`;
}
const num = (n) => Number(n || 0).toLocaleString(I18N.locale);
const MONEY = new Set(['5449016a4bdc2d6f028b456f', '5696686a4bdc2da3298b456a', '569668774bdc2da2298b4568']);
// Для чего нужен предмет: первые три строки, остальное по кнопке
function neededFor(r) {
  const byTask = []; // «отдать» и «заложить» в одном квесте — одна строка с общим числом
  for (const x of r.quests) { const was = byTask.find((y) => y.task === x.task); if (was) was.count += x.count; else byTask.push({ ...x }); }
  const all = [r.kappa ? `<span>${ic('trophy', 'sm')} ${T('Каппа')}</span>` : '', ...byTask.map((x) => `<span class="${x.status === 'active' ? 'now' : ''}">${ic('scroll-text', 'sm')} ${esc(B.tasks[x.task].name)} ×${num(x.count)}</span>`),
    ...r.hide.map((x) => `<span>${ic('house', 'sm')} ${esc(B.stations[x.station].name)} ${x.level} ×${num(x.count)}</span>`)].filter(Boolean);
  const open = ui.needed.open[r.it.id], show = open || all.length <= 4 ? all : all.slice(0, 3);
  return `<div class="muted small uses">${show.join('')}${all.length > 4 ? `<button class="small ghost inline-btn" data-act="needMore" data-id="${r.it.id}">${open ? T('Свернуть') : T('ещё {0}', all.length - 3)}</button>` : ''}</div>`;
}

// ---------- Ключи для квестов ----------
function keyLocks(id) {
  const out = [];
  for (const m of Object.values(B.maps)) {
    if (!m.cfg) continue;
    for (const l of m.locks || []) if (l.key === id && l.position) out.push({ mapId: m.id, p: l.position });
  }
  return out;
}
function questKeys() {
  const idx = {};
  const add = (k, t, mapId) => {
    if (!k) return;
    const e = idx[k] = idx[k] || { id: k, tasks: new Set(), maps: new Set() };
    e.tasks.add(t.id);
    if (mapId && B.maps[mapId]) e.maps.add(B.maps[mapId].name);
  };
  for (const t of Object.values(B.tasks)) {
    if (!factionOk(t)) continue;
    for (const nk of t.neededKeys || []) for (const k of nk.keys || []) add(typeof k === 'string' ? k : k && k.id, t, nk.map);
    for (const o of t.objectives) {
      for (const alt of o.requiredKeys || []) (Array.isArray(alt) ? alt : [alt]).forEach((k) => add(typeof k === 'string' ? k : k && k.id, t, (o.maps || [])[0] || t.map));
    }
  }
  return Object.values(idx).map((e) => {
    const tasks = [...e.tasks].map((id) => B.tasks[id]).sort((a, b) => a.lvl - b.lvl);
    const open = tasks.filter((t) => !['done', 'failed'].includes(taskStatus(t.id)));
    const state = !open.length ? 'done' : open.every((t) => isDeferred(t.id)) ? 'deferred' : 'need';
    const minLvl = open.length ? Math.min(...open.map((t) => t.lvl)) : 99;
    return { id: e.id, tasks, open, state, minLvl, maps: [...e.maps] };
  });
}
function viewKeys() {
  const f = ui.keys;
  const all = questKeys();
  const counts = { need: 0, deferred: 0, done: 0, fav: 0, all: all.length };
  all.forEach((k) => { counts[k.state]++; if (isFav(k.id)) counts.fav++; });
  let list = all.filter((k) => f.tab === 'all' || (f.tab === 'fav' ? isFav(k.id) : k.state === f.tab));
  const q = f.q.trim().toLowerCase();
  if (q) list = list.filter((k) => { const it = item(k.id); return (it.n + ' ' + it.s).toLowerCase().includes(q) || k.tasks.some((t) => t.name.toLowerCase().includes(q)); });
  list.sort((a, b) => a.minLvl - b.minLvl || item(a.id).n.localeCompare(item(b.id).n));
  const tabs = [['need', T('Нужны')], ['deferred', T('Для отложенных')], ['done', T('Уже не нужны')], ['fav', T('Избранные')], ['all', T('Все')]];
  const total = list.filter((k) => k.state === 'need' && !(S.progress.have[k.id] > 0)).reduce((a, k) => a + (ammoPrice(item(k.id)) || 0), 0);
  return `<div class="row" style="margin-bottom:12px">
      <div class="tabs" style="margin:0">${tabs.map(([k, n]) => `<button data-act="kTab" data-v="${k}" class="${f.tab === k ? 'on' : ''}">${n} <span class="muted">${counts[k]}</span></button>`).join('')}</div>
      <span class="spacer"></span>
      <label class="search">${ic('search', 'sm')}<input data-input="kSearch" placeholder="${T('Ключ или квест…')}" value="${esc(f.q)}" style="width:220px"></label>
    </div>
    ${f.tab === 'need' && total ? `<div class="muted small" style="margin-bottom:8px">${T('Купить все недостающие ключи из списка ≈ <b>{0}</b>. Не спешите покупать всё сразу: берите ключ, когда дойдёте до квеста.', rub(total))}</div>` : ''}
    <div class="list">${list.slice(0, 300).map((k) => {
      const it = item(k.id);
      const have = S.progress.have[k.id] || 0;
      const price = ammoPrice(it);
      const locks = keyLocks(k.id);
      return `<div class="li li-wide key-row ${k.state}">
        ${iconImg(it)}
        <div class="grow" style="min-width:0"><div><b>${esc(it.n)}</b> ${have ? `<span class="tag good-tag">${ic('check', 'sm')} ${T('в схроне: {0}', have)}</span>` : ''}</div>
          <div class="qchips">${k.tasks.map((t) => { const st = taskStatus(t.id); return `<span class="qchip st-${st}${isDeferred(t.id) ? ' deferred' : ''}" title="${taskSub(t, STATUS_RU[st])}">${esc(t.name)} <span class="muted">${esc(trader(t.trader).name)}</span></span>`; }).join('')}</div>
          ${k.maps.length ? `<div class="muted small">${ic('map', 'sm')} ${k.maps.map(esc).join(', ')}</div>` : ''}</div>
        <div class="small" style="text-align:right;min-width:96px"><div class="price"><b>${price ? rub(price) : '—'}</b></div><div class="muted">${fleaPrice(it) ? T('барахолка') : it.buy && it.buy.length ? T('у торговца') : T('только найти')}</div></div>
        <span class="counter" title="${T('Сколько таких ключей у вас в схроне')}"><button class="small" data-act="haveDec" data-id="${k.id}">−</button><span>${have}</span><button class="small" data-act="haveInc" data-id="${k.id}">+</button></span>
        ${locks.length ? `<button class="icon-btn" data-act="keyMap" data-id="${k.id}" title="${T('Показать дверь на карте')}">${ic('map-pin')}</button>` : ''}
        ${favBtn(k.id)}
      </div>`;
    }).join('') || `<div class="empty">${ic('key-round')}<div>${f.tab === 'need' ? T('Сейчас для ваших квестов ключи не нужны. Возьмите квесты — нужные ключи появятся здесь.') : T('Здесь пусто.')}</div></div>`}</div>`;
}

// ---------- Тир-лист ----------
const TIER_CATS = [['all', T('Всё')], ['valuables', T('Ценности')], ['tech', T('Техника')], ['barter', T('Бартер')], ['keys', T('Ключи')], ['meds', T('Медицина')],
  ['injectors', T('Стимуляторы')], ['food', T('Еда и напитки')], ['bpdocs', T('Документы')], ['weapons', T('Оружие')], ['mods', T('Модули')], ['ammo', T('Патроны')],
  ['armor', T('Бронежилеты')], ['rigs', T('Разгрузки')], ['plates', T('Бронеплиты')], ['helmets', T('Шлемы')], ['headphones', T('Наушники')], ['backpacks', T('Рюкзаки')], ['containers', T('Кейсы')]];
const TIERS = [['S', 85000, '#e0534a'], ['A', 40000, '#f2a541'], ['B', 20000, '#e3c94f'], ['C', 10000, '#7fc06b'], ['D', 0, '#7c8a99']];
const TIERS_AMMO = [1500, 800, 400, 150, 0];
function viewTiers() {
  const cat = ui.tiers.cat;
  const ammo = cat === 'ammo';
  let list = Object.values(B.items).filter((it) => it.g && !(it.t || []).includes('preset') && bestValue(it) > 0
    && (cat === 'all' ? !['ammo', 'weapons', 'mods'].includes(it.g) : it.g === cat));
  if (ammo) list = list.filter((it) => it.ammo);
  const val = ammo ? bestValue : perSlot;
  const th = TIERS.map((t, i) => (ammo ? TIERS_AMMO[i] : t[1]));
  const rows = TIERS.map(([name, , color], i) => ({ name, color, min: th[i],
    items: list.filter((it) => { const v = val(it); return v >= th[i] && (i === 0 || v < th[i - 1]); }).sort((a, b) => val(b) - val(a)) }));
  return `<div class="tabs" style="flex-wrap:wrap">${TIER_CATS.map(([k, n]) => `<button data-act="tCat" data-v="${k}" class="${cat === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div class="muted small" style="margin-bottom:10px">${T('{0} Наведите на иконку, чтобы увидеть название, нажмите — откроется цена и история.', ammo ? T('Для патронов — цена за 1 штуку.') : T('Цена за одну клетку инвентаря: дорогой, но большой предмет может оказаться ниже маленького.'))}</div>
    ${rows.map((r) => `<div class="tier">
      <div class="tier-l" style="background:${r.color}"><b>${r.name}</b><small>${r.min ? `${T('от')} ` + kRub(r.min) + ' ₽' : T('дешевле')}</small></div>
      <div class="tier-items">${r.items.slice(0, 140).map((it) => `<div class="tile" data-act="itemOpen" data-id="${it.id}" title="${esc(it.n)} — ${rub(val(it))}${ammo ? '' : ` ${T('за клетку')}`}">${iconImg(it, '')}<span>${kRub(val(it))}</span></div>`).join('')}${r.items.length > 140 ? `<div class="tile more">+${r.items.length - 140}</div>` : ''}${r.items.length ? '' : `<span class="muted small" style="padding:10px">${T('нет')}</span>`}</div>
    </div>`).join('')}`;
}

// ---------- Торговцы ----------
function viewTraders() {
  const byTr = {};
  for (const t of Object.values(B.tasks)) { if (!factionOk(t)) continue; (byTr[t.trader] = byTr[t.trader] || []).push(t); }
  const list = Object.values(B.traders).filter((tr) => (byTr[tr.id] || []).length || tr.reset)
    .sort((a, b) => (byTr[b.id] || []).length - (byTr[a.id] || []).length);
  return `<div class="grid cols3">${list.map((tr) => {
    const tasks = byTr[tr.id] || [];
    const st = tasks.map((t) => taskStatus(t.id));
    const done = st.filter((x) => x === 'done').length, act = st.filter((x) => x === 'active').length;
    const avail = tasks.filter((t) => taskStatus(t.id) === 'available').sort((a, b) => traderNeeds(a).length - traderNeeds(b).length || a.lvl - b.lvl);
    return `<div class="card trader-card click" data-act="traderQuests" data-id="${tr.id}">
      <div class="row" style="align-items:flex-start;gap:12px">
        <img class="trader-img" src="${esc(tr.img || '')}" alt="" loading="lazy">
        <div class="grow" style="min-width:0"><h2 style="margin:0 0 4px">${esc(tr.name)}</h2>
          ${tr.reset ? `<div class="small">${ic('timer', 'sm')} ${T('Новые товары через')} <b class="countdown" data-t="${tr.reset}">${untilText(tr.reset)}</b></div>` : ''}
          ${tasks.length ? `<div class="small" style="margin-top:4px">${T('Квесты: <b>{0} / {1}</b>', done, tasks.length)}${act ? ` · <span class="accent-t">${T('{0} в работе', act)}</span>` : ''}${avail.length ? ` ${T('· {0} можно взять', avail.length)}` : ''}</div>
          <div class="bar" style="margin-top:6px"><div style="width:${done / tasks.length * 100}%"></div></div>` : ''}
        </div>
      </div>
      ${avail.length ? `<div class="small" style="margin-top:10px"><div class="muted">${T('Можно взять сейчас:')}</div>${avail.slice(0, 3).map((t) => `<div>${ic('chevron-right', 'sm')} ${esc(t.name)} <span class="muted">${lvlText(t)}</span></div>`).join('')}${avail.length > 3 ? `<div class="muted">${T('и ещё {0}', avail.length - 3)}</div>` : ''}</div>` : ''}
    </div>`;
  }).join('')}</div>
  <div class="muted small" style="margin-top:10px">${T('Таймер показывает, когда торговец обновит ассортимент: в это время появляются дефицитные патроны и броня.')}</div>`;
}

// ---------- Общий поиск ----------
function gsResults(q) {
  q = q.trim().toLowerCase();
  if (q.length < 2) return '';
  const words = q.split(/\s+/);
  const match = (txt) => words.every((w) => txt.includes(w));
  const quests = Object.values(B.tasks).filter((t) => factionOk(t) && match(t.name.toLowerCase())).slice(0, 5);
  const items = searchItems(q, 7);
  const maps = Object.values(B.maps).filter((m) => m.cfg && !/tutorial|night|21|dark/.test(m.nn) && match(m.name.toLowerCase())).slice(0, 3);
  const trs = Object.values(B.traders).filter((t) => t.name && match(t.name.toLowerCase())).slice(0, 3);
  const sec = (title, rows) => (rows.length ? `<div class="gs-h">${title}</div>${rows.join('')}` : '');
  const html = sec(T('Карты'), maps.map((m) => `<div class="gs-i" data-act="gsGo" data-type="map" data-id="${m.id}">${ic('map', 'sm')}<span class="grow">${esc(m.name)}</span></div>`))
    + sec(T('Торговцы'), trs.map((t) => `<div class="gs-i" data-act="gsGo" data-type="trader" data-id="${t.id}"><img class="icon sm" src="${esc(t.img || '')}" alt=""><span class="grow">${esc(t.name)}</span><span class="muted small">${T('квесты')}</span></div>`))
    + sec(T('Квесты'), quests.map((t) => `<div class="gs-i" data-act="gsGo" data-type="quest" data-id="${t.id}">${ic('scroll-text', 'sm')}<span class="grow">${esc(t.name)}</span><span class="muted small">${esc(trader(t.trader).name)} · ${STATUS_RU[taskStatus(t.id)]}</span></div>`))
    + sec(T('Предметы'), items.map((it) => `<div class="gs-i" data-act="gsGo" data-type="item" data-id="${it.id}">${iconImg(it, 'icon sm')}<span class="grow">${esc(it.n)}</span><span class="muted small price">${rub(bestValue(it))}</span></div>`));
  return html || `<div class="muted small" style="padding:10px 12px">${T('Ничего не найдено')}</div>`;
}
function gsClose() { const r = $('#gsRes'); if (r) r.classList.add('hidden'); const i = $('#gsInput'); if (i) { i.value = ''; i.blur(); } }
function gsGo(type, id) {
  gsClose();
  const go = (h) => { if (view === h) render(); else location.hash = h; };
  if (type === 'map') { ui.map.mapId = id; ui.map.floor = null; go('map'); }
  if (type === 'trader') { Object.assign(ui.quests, { trader: id, status: 'all', map: '', kappa: false, q: '' }); go('quests'); }
  if (type === 'quest') { const t = B.tasks[id]; Object.assign(ui.quests, { status: 'all', trader: '', map: '', kappa: false, q: t.name }); ui.quests.open[id] = true; go('quests'); }
  if (type === 'item') { itemPick(id); ui.items.tab = 'search'; ui.items.q = item(id).s || item(id).n; go('items'); }
}
function initGlobalSearch() {
  if ($('#gs') || QUICK) return;
  $('#topbar').insertAdjacentHTML('afterbegin', `<div class="gs" id="gs"><label class="search">${ic('search', 'sm')}<input id="gsInput" placeholder="${T('Поиск: квест, предмет…')}" autocomplete="off"></label><div class="gs-res hidden" id="gsRes"></div></div>`);
  const inp = $('#gsInput'), res = $('#gsRes');
  inp.oninput = () => { const h = gsResults(inp.value); res.innerHTML = h; res.classList.toggle('hidden', !h); };
  inp.onfocus = () => { if (inp.value.trim().length >= 2) res.classList.remove('hidden'); };
  inp.onblur = () => setTimeout(() => res.classList.add('hidden'), 180);
  inp.onkeydown = (e) => {
    if (e.key === 'Enter') { const f = res.querySelector('.gs-i'); if (f) f.click(); }
    if (e.key === 'Escape') gsClose();
  };
  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '');
    if ((e.ctrlKey && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) { e.preventDefault(); inp.focus(); inp.select(); }
  });
}

// ---------- Убежище ----------
function viewHideout() {
  const st = Object.values(B.stations).sort((a, b) => a.name.localeCompare(b.name));
  return `<div class="muted small" style="margin-bottom:10px">${T('Выставьте текущие уровни модулей — список «Нужно найти» пересчитается сам.')}</div>
  <div class="grid cols2">${st.map((s) => {
    const built = S.progress.hideout[s.id] || 0;
    const next = s.levels.find((l) => l.level === built + 1);
    return `<div class="card"><div class="row"><img src="${esc(s.img || '')}" class="icon" alt=""><h3 class="grow" style="margin:0">${esc(s.name)}</h3>
      <select data-input="hLevel" data-id="${s.id}">${[0, ...s.levels.map((l) => l.level)].map((l) => `<option value="${l}" ${l === built ? 'selected' : ''}>${l ? `${T('ур.')} ` + l : T('не построен')}</option>`).join('')}</select></div>
      ${next ? `<div class="small" style="margin-top:8px"><b>${T('Для уровня {0}:', next.level)}</b>
        <div class="row" style="margin-top:6px">${next.items.map((r) => { const it = item(r.item); const have = S.progress.have[r.item] || 0; return `<span class="pill" title="${esc(it.n)}">${iconImg(it, 'icon sm')} ${esc(it.s)} <b class="${have >= r.count ? 'good' : ''}">${r.count.toLocaleString(I18N.locale)}</b>${r.fir ? ' <span class="tag fir">FIR</span>' : ''}</span>`; }).join('') || `<span class="muted">${T('предметы не нужны')}</span>`}</div>
        ${next.stations.length ? `<div class="muted" style="margin-top:6px">${T('Нужно: {0}', next.stations.map((x) => esc((B.stations[x.station] || {}).name) + ' ' + x.level).join(', '))}</div>` : ''}
        ${next.traders.length ? `<div class="muted">${T('Торговцы: {0}', next.traders.map((x) => esc(trader(x.trader).name) + ' ' + x.value).join(', '))}</div>` : ''}
      </div>` : `<div class="good small" style="margin-top:8px">${T('Максимальный уровень')}</div>`}
    </div>`;
  }).join('')}</div>`;
}

// ---------- Каппа ----------
function viewKappa() {
  const col = B.tasks[B.collectorTask];
  const objs = col ? col.objectives.filter((o) => o.type === 'giveItem') : [];
  const got = objs.filter((o) => S.progress.kappa[o.items[0]] || objComplete(o)).length;
  const kappaTasks = Object.values(B.tasks).filter((t) => t.kappa && factionOk(t));
  const left = kappaTasks.filter((t) => taskStatus(t.id) !== 'done');
  return `<div class="grid cols2" style="margin-bottom:14px">
    <div class="card"><h3>${T('Предметы «Коллекционера»: {0} / {1}', got, objs.length)}</h3><div class="bar"><div style="width:${objs.length ? got / objs.length * 100 : 0}%"></div></div>
      <div class="muted small" style="margin-top:6px">${T('Все предметы должны быть найдены в рейде. Нажмите на карточку, когда предмет у вас.')}</div></div>
    <div class="card"><h3>${T('Квесты для Каппы: {0} / {1}', kappaTasks.length - left.length, kappaTasks.length)}</h3><div class="bar"><div style="width:${kappaTasks.length ? (kappaTasks.length - left.length) / kappaTasks.length * 100 : 0}%"></div></div>
      ${col ? `<div class="muted small" style="margin-top:6px">${T('Чтобы взять «Коллекционера»: {0}.', [col.lvl > 1 ? T('уровень {0}', col.lvl) : '', ...traderNeeds(col)].filter(Boolean).join(', '))}</div>` : ''}
      <div class="row" style="margin-top:8px"><button class="small" data-act="kappaQuests">${T('Показать оставшиеся квесты')}</button></div></div>
  </div>
  <div class="kappa-grid">${objs.map((o) => { const it = item(o.items[0]); const on = S.progress.kappa[it.id] || objComplete(o); return `<div class="kappa-item ${on ? 'got' : ''}" data-act="kappaToggle" data-id="${it.id}" title="${esc(it.n)}">${ic('circle-check', 'tick')}${iconImg(it, '')}<div>${esc(it.s)}</div><div class="muted">${rub(fleaPrice(it))}</div></div>`; }).join('')}</div>`;
}

// ---------- Боссы ----------
// в данных части тела стоят в винительном падеже: «попадание в левую руку»
const PART = { голову: 'голова', 'левую руку': 'левая рука', 'левую ногу': 'левая нога', 'правую руку': 'правая рука', 'правую ногу': 'правая нога' };
function viewBosses() {
  const byMob = {};
  for (const m of Object.values(B.maps)) {
    if (/tutorial/.test(m.nn)) continue;
    for (const b of m.bosses) {
      if (!b.chance || !(/^boss/i.test(b.mob) || b.mob === 'sectantPriest')) continue;
      (byMob[b.mob] = byMob[b.mob] || []).push({ m, b });
    }
  }
  const cards = Object.entries(byMob).map(([id, list]) => ({ mob: B.mobs[id] || { name: id, health: 0, parts: [], gear: [] }, list }))
    .sort((a, b) => b.mob.health - a.mob.health);
  return `<div class="grid cols2">${cards.map(({ mob, list }) => `<div class="card boss">
    <img src="${esc(mob.img || '')}" alt="" loading="lazy">
    <div class="grow"><h3>${esc(mob.name)}</h3>
      <div class="small">${T('<b>Здоровье:</b> {0}', mob.health || '?')} ${mob.parts.length ? `<span class="muted">(${mob.parts.map((p) => `${esc(PART[p.part] || p.part)} ${p.max}`).join(', ')})</span>` : ''}</div>
      <div class="small" style="margin-top:6px">${list.map(({ m, b }) => `<div>${ic('map', 'sm')} <b>${esc(m.name)}</b> — ${Math.round(b.chance * 100)}%${b.locs.some((l) => l.name) ? ` <span class="muted">(${[...new Set(b.locs.map((l) => esc(l.name)).filter(Boolean))].slice(0, 5).join(', ')})</span>` : ''}${b.escorts.length ? ` ${T('· охрана: {0}', b.escorts.map((e) => esc((B.mobs[e.mob] || {}).name || e.mob)).join(', '))}` : ''}</div>`).join('')}</div>
      ${mob.gear.length ? `<div class="row small" style="margin-top:6px">${mob.gear.slice(0, 8).map((g) => iconImg(item(g), 'icon sm')).join('')}</div>` : ''}
    </div></div>`).join('')}</div>`;
}

// ---------- Патроны ----------
const CALIBERS = {
  Caliber9x18PM: T('9x18 ПМ'), Caliber9x19PARA: '9x19', Caliber9x21: '9x21', Caliber9x33R: '.357 Magnum', Caliber46x30: '4.6x30',
  Caliber57x28: '5.7x28', Caliber762x25TT: T('7.62x25 ТТ'), Caliber1143x23ACP: '.45 ACP', Caliber545x39: '5.45x39', Caliber556x45NATO: '5.56x45',
  Caliber762x39: '7.62x39', Caliber762x51: '7.62x51', Caliber762x54R: '7.62x54R', Caliber366TKM: T('.366 ТКМ'), Caliber9x39: '9x39',
  Caliber127x55: '12.7x55', Caliber86x70: '.338 Lapua', Caliber12g: '12/70', Caliber20g: '20/70', Caliber23x75: '23x75',
  Caliber40x46: T('40x46 ВОГ'), Caliber30x29: '30x29', Caliber762x35: '.300 BLK', Caliber68x51: '6.8x51', Caliber127x99: '12.7x99',
  Caliber93x64: '9.3x64', Caliber127x33: '.50 AE', Caliber784x49: '.308 ME', Caliber58x42: '5.8x42', Caliber40mmRU: T('40мм'), Caliber725: '7.25', Caliber26x75: T('Сигнальные'), Caliber20x1mm: T('20x1мм'),
};
function armorRating(pen, cls) {
  const d = pen - cls * 10;
  return d >= 15 ? 6 : d >= 10 ? 5 : d >= 5 ? 4 : d >= 0 ? 3 : d >= -5 ? 2 : d >= -10 ? 1 : 0;
}
function viewAmmo() {
  const ammo = Object.values(B.items).filter((it) => it.ammo && it.ammo.caliber && it.ammo.ammoType !== 'grenade' && !/pack/.test(it.nn));
  const cals = [...new Set(ammo.map((a) => a.ammo.caliber))].sort((a, b) => (CALIBERS[a] || a).localeCompare(CALIBERS[b] || b));
  if (!ui.ammo.caliber || !cals.includes(ui.ammo.caliber)) ui.ammo.caliber = cals.includes('Caliber545x39') ? 'Caliber545x39' : cals[0];
  const sortKey = ui.ammo.sort;
  const list = ammo.filter((a) => a.ammo.caliber === ui.ammo.caliber).sort((a, b) => {
    const v = (x) => sortKey === 'dmg' ? x.ammo.damage * (x.ammo.projectileCount || 1) : sortKey === 'price' ? -(ammoPrice(x) || 1e9) : x.ammo.penetrationPower;
    return v(b) - v(a);
  });
  return `<select class="only-m ammo-sel" data-input="ammoCal" title="${T('Калибр')}">${cals.map((c) => `<option value="${c}" ${c === ui.ammo.caliber ? 'selected' : ''}>${esc(CALIBERS[c] || c.replace('Caliber', ''))}</option>`).join('')}</select>
  <div class="tabs not-m">${cals.map((c) => `<button data-act="ammoCal" data-v="${c}" class="${c === ui.ammo.caliber ? 'on' : ''}">${esc(CALIBERS[c] || c.replace('Caliber', ''))}</button>`).join('')}</div>
  <div class="tbl-x"><table class="tbl"><thead><tr><th>${T('Патрон')}</th><th data-act="ammoSort" data-v="dmg">${T('Урон ▾')}</th><th data-act="ammoSort" data-v="pen">${T('Пробитие ▾')}</th><th>${T('Урон броне')}</th><th>${T('Фрагм.')}</th><th>${T('Скорость')}</th><th title="${T('Приблизительная эффективность против класса брони 1–6')}">${T('Класс брони 1-6')}</th><th data-act="ammoSort" data-v="price">${T('Цена ▾')}</th></tr></thead>
  <tbody>${list.map((a) => { const p = a.ammo; return `<tr data-act="ammoItem" data-id="${a.id}">
    <td><div class="row">${iconImg(a, 'icon sm')}<span>${esc(a.s)}</span>${p.tracer ? `<span class="tag">${T('трассер')}</span>` : ''}</div></td>
    <td>${p.damage}${p.projectileCount > 1 ? '×' + p.projectileCount : ''}</td>
    <td><span class="pen ac${Math.min(6, Math.floor(p.penetrationPower / 10))}">${p.penetrationPower}</span></td>
    <td>${p.armorDamage}%</td><td>${Math.round((p.fragmentationChance || 0) * 100)}%</td><td>${p.initialSpeed || ''}</td>
    <td>${[1, 2, 3, 4, 5, 6].map((c) => `<span class="ac ac${armorRating(p.penetrationPower, c)}">${armorRating(p.penetrationPower, c)}</span>`).join('')}</td>
    <td class="price">${rub(ammoPrice(a))}</td></tr>`; }).join('')}</tbody></table></div>
  <div class="muted small" style="margin-top:8px">${T('Оценка 0–6 против класса брони приблизительная: 6 — пробивает почти сразу, 0 — почти не пробивает.')}</div>`;
}
function ammoPrice(a) {
  const tr = (a.buy || []).map((b) => b.p).filter(Boolean);
  const fl = fleaPrice(a);
  return Math.min(...[...tr, fl || Infinity]) === Infinity ? null : Math.min(...[...tr, fl || Infinity]);
}

// ---------- Настройки ----------
let phoneCache = null;
function viewSettings() {
  const s = S.settings;
  const st = S.status || {};
  if (S.remote) return `<div class="grid"><div class="card">${T('Настройки меняются в приложении на компьютере.')}</div>${appUpdateCard()}</div>`;
  return `<div class="grid cols2">
  <div class="card"><h3>${T('Игра')}</h3>
    <div class="list">
      <label class="row">${ic('languages', 'sm')} ${T('Язык:')} <select data-set="lang">${Object.entries(I18N.LANGS).map(([k, n]) => `<option value="${k}" ${k === I18N.lang ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="row">${T('Режим:')} <select data-set="gameMode"><option value="regular" ${s.gameMode !== 'pve' ? 'selected' : ''}>PvP</option><option value="pve" ${s.gameMode === 'pve' ? 'selected' : ''}>PvE</option></select></label>
      <label class="row"><input type="checkbox" data-set="autoGameMode" ${s.autoGameMode ? 'checked' : ''}> ${T('Определять режим по логам игры')}</label>
      <label class="row">${T('Фракция:')} <select data-set="faction"><option value="any" ${s.faction === 'any' ? 'selected' : ''}>${T('Не важно')}</option><option value="bear" ${s.faction === 'bear' ? 'selected' : ''}>BEAR</option><option value="usec" ${s.faction === 'usec' ? 'selected' : ''}>USEC</option></select></label>
      <label class="row">${T('Тема:')} <select data-set="theme">${[['olive', T('Олива')], ['black', T('Чёрный')], ['metal', T('Металл')], ['sand', T('Песок')]].map(([k, n]) => `<option value="${k}" ${s.theme === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="row"><input type="checkbox" data-set="autoFloor" ${s.autoFloor ? 'checked' : ''}> ${T('Автоматически переключать этаж по высоте')}</label>
      <label class="row"><input type="checkbox" data-set="deleteScreenshots" ${s.deleteScreenshots ? 'checked' : ''}> ${T('Удалять скриншоты после чтения позиции')}</label>
      <label class="row"><input type="checkbox" data-set="closeToTray" ${s.closeToTray ? 'checked' : ''}> ${T('Крестик сворачивает в трей (у часов)')}</label>
      <label class="row"><input type="checkbox" data-set="autoStart" ${s.autoStart ? 'checked' : ''}> ${T('Запускать вместе с Windows')}</label>
      <label class="row"><input type="checkbox" data-set="startMinimized" ${s.startMinimized ? 'checked' : ''}> ${T('При автозапуске сразу сворачивать в трей')}</label>
    </div>
    <h3 style="margin-top:16px" id="folders">${T('Папки')}</h3>
    <div class="list small folders">
      <div class="folder-box">
        <div class="folder-head">${ic('image', 'sm')} <b>${T('Скриншоты')}</b> <span class="muted">${T('— по ним ставится ваша точка на карте')}</span></div>
        <div class="folder-now"><span class="dot ${st.shotsFound ? 'good' : 'warn'}"></span> ${st.shotsCustom ? T('Своя папка') : T('Авто')}: <b>${esc(st.screenshotsPath || '')}</b>${st.shotsFound ? '' : st.shotsCustom ? ` <span class="warn-text">${T('— такой папки нет')}</span>` : ` <span class="muted">${T('— пока не создана')}</span>`}</div>
        <div class="row"><input data-set="screenshotsPath" placeholder="${T('Авто: Документы\\Escape from Tarkov\\Screenshots')}" value="${esc(s.screenshotsPath)}" class="grow" spellcheck="false">
          <button class="small" data-act="pick" data-v="screenshotsPath">${ic('folder-open', 'sm')} ${T('Выбрать…')}</button>
          ${s.screenshotsPath ? `<button class="small ghost" data-act="folderAuto" data-v="screenshotsPath" title="${T('Снова искать папку автоматически')}">${T('Авто')}</button>` : ''}</div>
        <div class="muted">${T('Игра создаёт эту папку только после <b>первого скриншота</b> (<kbd>PrtScn</kbd> в рейде) — до этого её в «Документах» нет, и это нормально. Если «Документы» перенесены в OneDrive или на другой диск, Raid Buddy ищет и там. Не находит — нажмите «Выбрать…» или вставьте путь в поле и нажмите Enter. Можно выбрать и саму папку «Escape from Tarkov»: «Screenshots» внутри подставится сама.')}</div>
      </div>
      <div class="folder-box">
        <div class="folder-head">${ic('file-text', 'sm')} <b>${T('Логи игры')}</b> <span class="muted">${T('— по ним видно карту и взятые квесты')}</span></div>
        <div class="folder-now"><span class="dot ${st.logsFound ? 'good' : 'bad'}"></span> ${s.logsPath ? T('Своя папка') : T('Авто')}: <b>${esc(st.logsPath || T('не найдены'))}</b></div>
        <div class="row"><input data-set="logsPath" placeholder="${T('Авто: из реестра Windows')}" value="${esc(s.logsPath)}" class="grow" spellcheck="false">
          <button class="small" data-act="pick" data-v="logsPath">${ic('folder-open', 'sm')} ${T('Выбрать…')}</button>
          ${s.logsPath ? `<button class="small ghost" data-act="folderAuto" data-v="logsPath" title="${T('Снова искать папку автоматически')}">${T('Авто')}</button>` : ''}</div>
        <div class="muted">${T('Обычно это папка игры, например <code>C:\\Battlestate Games\\EFT\\Logs</code>. Можно выбрать саму папку игры — «Logs» найдётся внутри.')}</div>
      </div>
    </div>
    <h3 style="margin-top:16px">${T('Горячие клавиши')}</h3>
    <div class="list small">
      <label class="row">${T('Быстрый поиск предмета:')} <input data-set="hotkeySearch" value="${esc(s.hotkeySearch)}"></label>
      <label class="row">${T('Показать / скрыть окно:')} <input data-set="hotkeyShow" value="${esc(s.hotkeyShow)}"></label>
      <div class="muted">${T('Формат: CommandOrControl+Shift+F, Alt+Q, F8 и т.п.')}</div>

    </div>
  </div>
  <div class="grid" style="align-content:start">
    <div class="card"><h3 class="card-title">${ic('smartphone')} ${T('Телефон')}</h3>
      <label class="row"><input type="checkbox" data-set="phoneAccess" ${s.phoneAccess ? 'checked' : ''}> ${T('Открывать Raid Buddy с телефона (та же Wi-Fi сеть)')}</label>
      <div id="phoneBox" class="small" style="margin-top:10px">${s.phoneAccess ? T('Загружаю QR-код…') : `<span class="muted">${T('Включите, отсканируйте QR-код камерой телефона — откроется карта с вашей позицией и все вкладки. Windows может спросить разрешение для сети: разрешите для частных сетей.')}</span>`}</div>
    </div>
    <div class="card"><h3>${T('Обновления')}</h3>
      <div class="small">${T('Версия: <b>{0}</b>', esc(S.version || ''))}</div>
      <label class="row" style="margin-top:6px"><input type="checkbox" data-set="autoUpdate" ${s.autoUpdate !== false ? 'checked' : ''}> ${T('Автоматически скачивать и ставить новые версии')}</label>
      <div class="row" style="margin-top:8px"><button class="small" data-act="checkUpdate">${T('Проверить сейчас')}</button><span class="small muted" id="updText">${updateText()}</span></div>
    </div>
    <div class="card"><h3>${T('Данные')}</h3>
      <div class="small muted">${T('Данные игры и цены берутся из открытого API tarkov.dev и обновляются автоматически (цены — раз в 30 минут). Схемы карт: tarkov-dev-svg-maps (Shebuka и участники), лицензия CC BY-NC-SA 4.0. Последнее обновление: {0}.', new Date(B.updated).toLocaleString(I18N.locale))}</div>
      <div class="row" style="margin-top:10px"><button data-act="refresh">${T('Обновить сейчас')}</button><button data-act="resetProgress">${T('Сбросить прогресс ({0})', s.gameMode === 'pve' ? 'PvE' : 'PvP')}</button></div>
      ${S.undo ? `<div class="hint neutral small" style="margin-top:10px">${ic('rotate-ccw', 'sm')}<div>${T('Прежний прогресс ещё хранится ({0}, {1}).', S.undo.mode === 'pve' ? 'PvE' : S.undo.mode === 'all' ? 'PvP + PvE' : 'PvP', agoText(S.undo.t))}<br><button class="small" style="margin-top:6px" data-act="undoProgress">${T('Вернуть его')}</button></div></div>` : ''}
    </div>
    <div class="card"><h3>${T('Копия прогресса')}</h3>
      <div class="small muted">${T('Квесты, убежище, ключи, Каппа, метки и сборки в одном файле, PvP и PvE вместе. Пригодится при переустановке Windows или переходе на другой компьютер.')}</div>
      <div class="row" style="margin-top:10px"><button data-act="backupSave">${ic('download', 'sm')} ${T('Сохранить в файл')}</button><button data-act="backupLoad">${ic('folder-open', 'sm')} ${T('Загрузить из файла')}</button><input type="file" id="backupFile" accept=".json,application/json" class="hidden"></div>
    </div>
    <div class="card"><h3>${T('Журнал')}</h3><div class="logbox" id="logbox">${(S.logs || []).map(esc).join('\n')}</div></div>
  </div></div>`;
}
async function afterSettings() {
  if (!S.settings.phoneAccess || S.remote) return;
  try {
    phoneCache = await api('/api/phone');
    const box = $('#phoneBox'); if (!box) return;
    box.innerHTML = phoneCache.urls.length
      ? `<div class="row" style="align-items:flex-start"><img class="qr" src="${phoneCache.qr}" alt="QR"><div class="grow">${T('Наведите камеру телефона на код.')}<br>${T('Или откройте вручную:')}<br>${phoneCache.urls.map((u) => `<code>${esc(u)}</code>`).join('<br>')}<br><br><button class="small" data-act="resetToken">${T('Сменить ключ доступа')}</button></div></div>`
      : T('Компьютер не подключён к локальной сети.');
  } catch (e) { toast(e.message); }
}

// ---------- Гид новичка ----------
const GUIDE = () => [
  ['sparkles', T('Как пользоваться Raid Buddy'), `
    <div class="howto">
      <div class="n">1</div><div>${T('Запустите Raid Buddy и игру. Программа сама найдёт логи игры и папку скриншотов. Зелёные точки «Логи» и «Скриншоты» вверху — значит, всё на месте.')}</div>
      <div class="n">2</div><div>${T('Берите квесты у торговцев в игре — они сами появятся во вкладке «Квесты» и на карте. Ничего не нужно вводить руками.')}</div>
      <div class="n">3</div><div>${T('В рейде нажмите <kbd>PrtScn</kbd>. Игра сохранит скриншот с координатами в имени файла, а Raid Buddy сразу покажет вашу точку и направление взгляда на карте — на ПК и на телефоне.')}</div>
      <div class="n">4</div><div>${T('Перед рейдом откройте «Обзор»: там видно, на какой карте больше всего ваших задач, что взять с собой и где выходы.')}</div>
      <div class="n">5</div><div>${T('Играете с друзьями? Вкладка «Отряд»: создайте отряд и отправьте код. Позиции друзей и общие метки будут на вашей карте.')}</div>
      <div class="n">6</div><div>${T('Не знаете, что поставить на оружие? «Сборка оружия» покажет, какие детали подходят, как они меняют отдачу и сколько стоит сборка.')}</div>
    </div>
    <div class="hint neutral">${ic('keyboard')}<div>${T('Клавишу скриншота можно переназначить в игре: <b>Настройки → Управление → «Скриншот»</b>. Удобно повесить её на боковую кнопку мыши, чтобы отмечаться на карте, не отпуская оружие.')}</div></div>`],
  ['target', T('Суть рейда'), `<ul>
    <li>${T('Вы заходите на карту со своим снаряжением, собираете лут, выполняете задания и <b>выходите через выход</b> до конца таймера.')}</li>
    <li>${T('Если погибли или не успели выйти — теряете всё, что было на персонаже. Сохраняется только то, что лежит в <b>защищённом контейнере</b> (маленькая сетка в инвентаре), и застрахованные вещи, если их никто не забрал.')}</li>
    <li>${T('Опыт новичка: не берите в рейд то, что жалко потерять. Сначала учите карты и выходы.')}</li></ul>`],
  ['door-open', T('Выходы'), `<ul>
    <li>${T('Список выходов виден в игре по двойному нажатию <kbd>O</kbd>, но <b>без карты</b> — поэтому Raid Buddy и рисует их на карте.')}</li>
    <li><span class="tag" style="color:#86c46f">${T('ЧВК')}</span> ${T('выходы для вашего персонажа,')} <span class="tag" style="color:#e3c94f">${T('Дикий')}</span> ${T('— для забега за Дикого,')} <span class="tag" style="color:#b88ce6">${T('общие')}</span> ${T('— для всех.')}</li>
    <li>${T('Некоторые выходы с условием: платный (рубли), только без рюкзака, нужен сигнальный огонь или включённое электричество. Читайте подсказку при клике по выходу.')}</li></ul>`],
  ['map', T('С каких карт начать'), `<ul>
    <li>${T('<b>Таможня</b> — много квестов первого торговца (Прапор, Терапевт), понятные ориентиры.')}</li>
    <li>${T('<b>Лес</b> — большая открытая карта, много квестов, проще избегать драк.')}</li>
    <li>${T('<b>Завод</b> — маленький и быстрый, но очень жёсткий. Хорош, чтобы потренировать стрельбу.')}</li>
    <li>${T('Вкладка «Обзор» сама подскажет, на какой карте больше всего ваших текущих задач.')}</li></ul>`],
  ['scroll-text', T('Квесты и торговцы'), `<ul>
    <li>${T('Квесты дают деньги, опыт и, главное, открывают уровни торговцев и новые товары.')}</li>
    <li>${T('Пометка')} <span class="tag fir">FIR</span> ${T('(«найдено в рейде») — предмет нужно найти самому в рейде и вынести. Купленный на барахолке не подойдёт.')}</li>
    <li>${T('Не продавайте сразу всё подряд: во вкладке «Цены» видно, нужен ли предмет для квестов, убежища или Каппы.')}</li></ul>`],
  ['coins', T('Барахолка и продажа'), `<ul>
    <li>${T('Барахолка открывается не сразу, а с определённого уровня персонажа')}${B && B.flea && B.flea.minLevel ? ` ${T('(сейчас — с <b>{0}</b>)', B.flea.minLevel)}` : ''}${T('. До этого продавайте торговцам.')}</li>
    <li>${T('Raid Buddy показывает, кому из торговцев выгоднее продать, и цену за одну клетку инвентаря — так проще решить, что брать в рюкзак.')}</li>
    <li>${T('Быстрый поиск цены прямо поверх игры: <kbd>{0}</kbd> (игра должна быть в режиме экрана «Без рамки»).', esc(keyName(S.settings.hotkeySearch)))}</li></ul>`],
  ['house', T('Убежище'), `<ul>
    <li>${T('Убежище — ваша база. Модули дают бонусы: быстрее лечение, крафт, доход от биткоин-фермы.')}</li>
    <li>${T('Отметьте уровни модулей во вкладке «Убежище» — тогда «Нужно найти» покажет всё, что ещё нужно собрать.')}</li></ul>`],
  ['medal', T('Что брать в рюкзак'), `<ul>
    <li>${T('Места мало, поэтому считайте цену <b>за одну клетку</b>. Во вкладке «Тир-лист лута» всё разложено от S (берите всегда) до D (можно оставить).')}</li>
    <li>${T('На карте в «Слоях» включите «Лут на полу» и «Контейнеры»: видно, где могут лежать ценности, техника, ключи и сейфы.')}</li>
    <li>${T('Ключи для ваших квестов собраны во вкладке «Ключи для квестов»: цена, для какого квеста и кнопка «показать дверь на карте».')}</li></ul>`],
  ['user', T('Забег за Дикого'), `<ul>
    <li>${T('Дикий — бесплатный персонаж со случайным снаряжением. Ничего не теряете, а лут можно вынести себе. После забега есть перезарядка.')}</li>
    <li>${T('Отличный способ учить карты и зарабатывать без риска.')}</li></ul>`],
  ['crosshair', T('Патроны и броня'), `<ul>
    <li>${T('В Таркове важнее <b>пробитие</b>, чем урон: если патрон не пробивает броню противника, бой почти не выиграть.')}</li>
    <li>${T('Во вкладке «Патроны» таблица по классам брони: зелёная ячейка — пробивает уверенно, красная — почти никогда.')}</li></ul>`],
  ['skull', T('Боссы'), `<ul>
    <li>${T('Боссы ходят с охраной и хорошо экипированы. Новичку лучше их обходить.')}</li>
    <li>${T('На карте Raid Buddy показаны места их появления и шанс, во вкладке «Боссы» — подробности.')}</li></ul>`],
];
function viewGuide() {
  return `<div class="col" style="max-width:900px">
    ${GUIDE().map(([icon, title, body], i) => `<details class="guide-sect" ${i === 0 ? 'open' : ''}><summary><span class="gi">${ic(icon)}</span><b>${title}</b>${ic('chevron-right', 'chev')}</summary><div class="gbody">${body}</div></details>`).join('')}
    <div class="row"><button data-act="wizOpen">${ic('rotate-ccw', 'sm')} ${T('Пройти первую настройку ещё раз')}</button></div>
  </div>`;
}

// ---------- Мастер первого запуска ----------
const wiz = { step: 0 };
function renderWizard() {
  let box = $('#wizard');
  const show = !QUICK && S && !S.remote && (wiz.open || !S.settings.onboarded);
  if (!show) { if (box) box.remove(); return; }
  if (!box) { box = document.createElement('div'); box.id = 'wizard'; box.className = 'modal-back'; document.body.appendChild(box); }
  const s = S.settings;
  const steps = [
    () => `<h2>${T('Привет! Это Raid Buddy')}</h2>
      <p class="muted">${T('Карта с вашей позицией, квесты, цены и подсказки для Escape from Tarkov. Настроим за минуту.')}</p>
      <div class="langs">${ic('languages')}${Object.entries(I18N.LANGS).map(([k, n]) => `<button class="small ${k === I18N.lang ? 'primary on' : ''}" lang="${k}" data-act="wizSet" data-k="lang" data-v="${k}">${n}</button>`).join('')}</div>
      <h3 style="margin-top:16px">${T('В каком режиме играете?')}</h3>
      <div class="big-choice">
        <button data-act="wizSet" data-k="gameMode" data-v="regular" class="${s.gameMode !== 'pve' ? 'primary on' : ''}">${ic('swords')}<b>PvP</b><small>${T('Обычный Тарков с живыми игроками')}</small></button>
        <button data-act="wizSet" data-k="gameMode" data-v="pve" class="${s.gameMode === 'pve' ? 'primary on' : ''}">${ic('shield')}<b>PvE</b><small>${T('Против ботов, отдельный прогресс и цены')}</small></button>
      </div>
      <label class="row">${T('Ваш уровень в игре:')} <input type="number" min="1" max="79" value="${s.playerLevel || 1}" id="wizLvl" style="width:70px"> <span class="muted small">${T('новый персонаж — 1')}</span></label>`,
    () => `<h2>${T('За кого играете?')}</h2>
      <p class="muted">${T('У BEAR и USEC немного разные квесты. Это можно поменять потом в настройках.')}</p>
      <div class="big-choice">
        <button data-act="wizSet" data-k="faction" data-v="bear" class="${s.faction === 'bear' ? 'primary on' : ''}"><b>BEAR</b><small>${T('Русская ЧВК')}</small></button>
        <button data-act="wizSet" data-k="faction" data-v="usec" class="${s.faction === 'usec' ? 'primary on' : ''}"><b>USEC</b><small>${T('Американская ЧВК')}</small></button>
      </div>
      <button class="ghost small" data-act="wizSet" data-k="faction" data-v="any">${T('Ещё не выбрал — показывать всё')}</button>`,
    () => `<h2>${T('Как увидеть себя на карте')}</h2>
      <div class="howto">
        <div class="n">1</div><div>${T('Зайдите в рейд. Raid Buddy сам поймёт, на какой вы карте.')}</div>
        <div class="n">2</div><div>${T('Нажмите <kbd>PrtScn</kbd> — клавишу скриншота в игре.')}</div>
        <div class="n">3</div><div>${T('Через секунду на карте появится ваша точка со стрелкой взгляда и выберется нужный этаж. На телефоне — тоже.')}</div>
      </div>
      <div class="hint neutral">${ic('keyboard')}<div>${T('Совет: в игре <b>Настройки → Управление → «Скриншот»</b> можно назначить на боковую кнопку мыши.')}</div></div>
      <div class="small folder-now" style="margin-top:12px"><span class="dot ${(S.status || {}).shotsFound ? 'good' : 'warn'}"></span> ${T('Скриншоты ищу в: <b>{0}</b>{1}', esc((S.status || {}).screenshotsPath || ''), (S.status || {}).shotsFound ? '' : ` <span class="muted">${T('(игра создаст папку после первого скриншота)')}</span>`)}
        <button class="small ghost inline-btn" data-act="pick" data-v="screenshotsPath">${ic('folder-open', 'sm')} ${T('Другая папка…')}</button></div>
      <label class="row" style="margin-top:8px"><input type="checkbox" data-set="posSound" ${s.posSound !== false ? 'checked' : ''}> ${T('Короткий звук, когда позиция получена (слышно прямо в игре)')}</label>
      <label class="row"><input type="checkbox" data-set="deleteScreenshots" ${s.deleteScreenshots ? 'checked' : ''}> ${T('Удалять эти скриншоты, чтобы не копились')}</label>`,
    () => `<h2>${T('Карта на телефоне')}</h2>
      <p class="muted">${T('Удобно держать телефон рядом с клавиатурой: нажали PrtScn — и видите себя на карте, не сворачивая игру.')}</p>
      <div class="howto">
        <div class="n">1</div><div>${T('Установите на Android приложение <b>Raid Buddy</b> (файл <code>RaidBuddy-Android.apk</code> на странице релиза). Или просто откройте ссылку из QR-кода в браузере телефона.')}</div>
        <div class="n">2</div><div>${T('Телефон и компьютер должны быть в одной Wi-Fi сети.')}</div>
        <div class="n">3</div><div>${T('Включите доступ ниже и отсканируйте QR-код в приложении.')}</div>
      </div>
      <label class="row"><input type="checkbox" data-set="phoneAccess" ${s.phoneAccess ? 'checked' : ''}> ${T('Разрешить доступ с телефона')}</label>
      <div id="wizPhone" class="small" style="margin-top:10px"></div>`,
    () => `<h2>${T('Готово!')}</h2>
      <p class="muted">${T('Всё основное настроено. Если что-то непонятно — откройте «Гид новичка» в меню слева, там коротко о главном в Таркове.')}</p>
      <div class="howto">
        <div class="n">${ic('compass', 'sm')}</div><div>${T('<b>Обзор</b> — куда идти и что взять в рейд.')}</div>
        <div class="n">${ic('map', 'sm')}</div><div>${T('<b>Карта</b> — вы, выходы, цели квестов, боссы.')}</div>
        <div class="n">${ic('coins', 'sm')}</div><div>${T('<b>Цены</b> — продать или оставить. В игре: <kbd>{0}</kbd>.', esc(keyName(s.hotkeySearch)))}</div>
      </div>`,
  ];
  const n = steps.length;
  wiz.step = Math.max(0, Math.min(n - 1, wiz.step));
  box.innerHTML = `<div class="modal">
    <div class="steps">${steps.map((_, i) => `<span class="${i <= wiz.step ? 'on' : ''}"></span>`).join('')}</div>
    ${steps[wiz.step]()}
    <div class="foot">
      ${wiz.step > 0 ? `<button data-act="wizBack">${ic('chevron-right', 'sm')} ${T('Назад')}</button>` : `<button class="ghost" data-act="wizDone">${T('Пропустить')}</button>`}
      <span class="spacer"></span>
      ${wiz.step < n - 1 ? `<button class="primary" data-act="wizNext">${T('Дальше')}</button>` : `<button data-act="wizGuide">${ic('graduation-cap', 'sm')} ${T('Гид новичка')}</button><button class="primary" data-act="wizDone">${T('Начать')}</button>`}
    </div></div>`;
  const back = box.querySelector('[data-act=wizBack] .i'); if (back) back.style.transform = 'rotate(180deg)';
  const lvl = $('#wizLvl'); if (lvl) lvl.onchange = () => setSettings({ playerLevel: Math.max(1, Math.min(79, Number(lvl.value) || 1)) });
  if (wiz.step === 3 && s.phoneAccess) api('/api/phone').then((ph) => { const el = $('#wizPhone'); if (el && ph.urls.length) el.innerHTML = `<div class="row" style="align-items:flex-start"><img class="qr" src="${ph.qr}" alt="QR"><div class="grow">${T('Отсканируйте в приложении Raid Buddy на телефоне.')}<br><br>${T('Или откройте в браузере телефона:')}<br>${ph.urls.map((u) => `<code>${esc(u)}</code>`).join('<br>')}</div></div>`; }).catch(() => {});
}
function wizClose(goGuide) {
  wiz.open = false; wiz.step = 0;
  setSettings({ onboarded: true }).then(() => { buildNeed(); renderWizard(); if (goGuide) location.hash = 'guide'; else render(); });
}

// ---------- Позиция получена: звук на ПК, вибрация на телефоне ----------
let audioCtx = null;
function beep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    [880, 1320].forEach((f, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i * 0.09); g.gain.exponentialRampToValueAtTime(0.18, t + i * 0.09 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.12);
      o.connect(g).connect(audioCtx.destination); o.start(t + i * 0.09); o.stop(t + i * 0.09 + 0.14);
    });
  } catch { /* звук не критичен */ }
}
function positionFeedback() {
  if (S.remote) { if (navigator.vibrate) navigator.vibrate([60, 40, 60]); }
  else if (S.settings.posSound !== false) beep();
}

// ---------- быстрый поиск (окно поверх игры) ----------
function viewQuick() {
  const res = searchItems(ui.quick.q, 12);
  return `<div class="quick-head"><label class="search">${ic('search')}<input id="quickInput" placeholder="${T('Предмет… (Esc — закрыть)')}" value="${esc(ui.quick.q)}"></label><button class="icon-btn" data-act="closeQuick" title="${T('Закрыть')}">${ic('x')}</button></div>
  <div class="list">${res.map((it) => itemRow(it)).join('')}</div>
  ${ui.quick.q.length >= 2 && !res.length ? `<div class="empty">${ic('search')}<div>${T('Ничего не найдено')}</div></div>` : ''}`;
}
window.focusQuick = () => { const i = $('#quickInput'); if (i) { i.focus(); i.select(); } };

// ---------- общий рендер ----------
function render() {
  if (!B || !S) return;
  if (QUICK) {
    document.body.classList.add('quick');
    $('#view').innerHTML = viewQuick();
    const inp = $('#quickInput');
    inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
    inp.oninput = () => { ui.quick.q = inp.value; const pos = inp.selectionStart; render(); const i2 = $('#quickInput'); i2.setSelectionRange(pos, pos); };
    return;
  }
  renderNav(); renderTop();
  const v = $('#view');
  v.classList.toggle('full', view === 'map');
  document.body.classList.toggle('on-map', view === 'map'); // на телефоне карте нужен весь экран: поиск и режим прячем
  const fn = { overview: viewOverview, map: viewMap, quests: viewQuests, items: viewItems, needed: viewNeeded, hideout: viewHideout,
    kappa: viewKappa, bosses: viewBosses, ammo: viewAmmo, settings: viewSettings, guide: viewGuide, keys: viewKeys, tiers: viewTiers, traders: viewTraders, squad: viewSquad, builder: viewBuilder, sources: Places.viewSources }[view] || viewOverview;
  const switched = render.last !== view;
  render.last = view;
  const scroll = switched ? 0 : v.scrollTop;
  v.classList.toggle('enter', switched);
  v.innerHTML = (view === 'map' ? '' : pageHead(view)) + fn();
  v.scrollTop = scroll;
  if (PHONE()) tabsToView(v);
  if (view === 'map') afterMap();
  if (view === 'items' && ui.items.sel) drawPriceChart(ui.items.sel);
  if (view === 'settings') afterSettings();
  if (view === 'builder') afterBuilder();
}
// Телефон: вкладки стоят в одну строку и листаются вбок, выбранная должна быть на виду
function tabsToView(root) {
  for (const box of root.querySelectorAll('.tabs, .qtraders')) {
    const on = box.querySelector('.on');
    if (on && box.scrollWidth > box.clientWidth) box.scrollLeft = on.offsetLeft - box.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
  }
}
// перерисовка с сохранением фокуса в поле ввода
function rerenderKeepFocus() {
  const a = document.activeElement;
  const key = a && a.dataset && a.dataset.input;
  const pos = a && a.selectionStart;
  render();
  if (key) { const el = document.querySelector(`[data-input="${key}"]`); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch { /* select */ } } }
}

let poolSeen = '';
function onProgress() {
  buildNeed(); lootPull();
  if (view === 'map' && MapView.alive()) {
    MapView.refreshQuests(); renderMapInfo();
    const p = lootKey(); // поиск мог поменяться и на другом устройстве
    if (p !== poolSeen) { poolSeen = p; MapView.finderRefresh(); }
    renderNav();
  } else render();
}

// ---------- события ----------
document.addEventListener('click', (e) => {
  // нажали на раздел, который уже открыт: возвращаемся к его началу
  const same = e.target.closest('#nav a.active');
  if (same && view !== 'map') { e.preventDefault(); if (view === 'items' && ui.items.detail && PHONE()) { if ((history.state || {}).item) history.back(); else itemClose(); } else $('#view').scrollTo({ top: 0, behavior: 'smooth' }); return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act, id, v } = el.dataset;
  const A = {
    navMore: () => navSheet(!$('#navSheet')),
    navClose: () => { if ((history.state || {}).nav) history.back(); else navSheet(false); },
    // запись истории с меню заменяем разделом, чтобы «Назад» вернул туда, где меню открыли
    navGo: () => { navSheet(false); if (view === v) { if ((history.state || {}).nav) history.back(); } else location.replace('#' + v); },
    headMore: () => el.classList.toggle('full'),
    hintHide: () => { localStorage.setItem('rb_nohint', '1'); $('#mapEmpty').classList.add('hidden'); },
    itemBack: () => { if ((history.state || {}).item) history.back(); else itemClose(); },
    needMore: () => { ui.needed.open[id] = !ui.needed.open[id]; render(); },
    backupSave: () => api('/api/backup').then((b) => {
      const a = document.createElement('a'), d = new Date();
      a.href = URL.createObjectURL(new Blob([JSON.stringify(b, null, 1)], { type: 'application/json' }));
      a.download = `RaidBuddy-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }).catch((e) => toast(e.message, 'circle-alert', 3500)),
    backupLoad: () => {
      const f = $('#backupFile');
      f.onchange = async () => {
        const file = f.files[0]; f.value = '';
        if (!file) return;
        try {
          let restore;
          try { restore = JSON.parse(await file.text()); } catch { throw new Error(T('Это не копия прогресса Raid Buddy')); }
          progressSwap(await api('/api/progress', { restore }), T('Прогресс загружен из файла'));
        } catch (e) { toast(e.message, 'circle-alert', 3500); }
      };
      f.click();
    },
    undoProgress: () => api('/api/progress', { undo: true }).then((r) => progressSwap(r, T('Прежний прогресс возвращён'))).catch((e) => toast(e.message, 'circle-alert', 3500)),
    openMap: () => { ui.map.mapId = id; ui.map.floor = null; location.hash = 'map'; },
    pickPlan: () => { ui.overview.map = id; render(); },
    qStatus: () => { ui.quests.status = v; render(); },
    qQuick: () => { Object.assign(ui.quests, { status: 'mark', q: '', trader: '' }); location.hash = 'quests'; },
    qmTrader: () => { ui.quests.trader = id; render(); },
    qmToggle: () => {
      const before = { ...S.progress.tasks }, undo = ui.quests.undo;
      if (taskStatus(id) === 'active') {
        // сняли случайную отметку — возвращаем и цепочку, которая засчиталась вместе с ней
        const back = (undo[id] || []).map((k) => ({ section: 'tasks', key: k, value: null }));
        delete undo[id];
        return setProgress([{ section: 'tasks', key: id, value: null }, ...back]).catch(() => {});
      }
      return setProgress([{ section: 'tasks', key: id, value: 'active' }]).then(() => { undo[id] = Object.keys(S.progress.tasks).filter((k) => k !== id && !before[k]); }).catch(() => {});
    },
    rescanLogs: () => { toast(T('Читаю логи игры…')); api('/api/action', { type: 'rescanLogs' }).then((r) => toast(r.applied ? T('Записей о квестах в логах: {0}', r.applied) : T('В логах нет записей о квестах'), 'history', 3500)).catch((e) => toast(e.message, 'circle-alert', 3500)); },
    qToggle: () => { ui.quests.open[id] = !ui.quests.open[id]; render(); },
    qSet: () => setProgress([{ section: 'tasks', key: id, value: v || null }]),
    // показываем то, что ещё не сделано; если цели на разных картах — сначала на той, что открыта
    qMap: () => {
      const t = B.tasks[id], open = t.objectives.filter((o) => !objComplete(o)), here = mapGroup(ui.map.mapId);
      const pts = (list, ids) => list.flatMap((o) => objPoints(o, ids));
      const x = pts(open, here)[0] || pts(open, allMapIds())[0] || pts(t.objectives, allMapIds())[0];
      if (taskStatus(id) !== 'active') toast(T('На карте показываются цели только активных квестов — отметьте «Взял»'));
      else if (isDeferred(id)) toast(T('Квест отложен, поэтому его целей на карте нет. Нажмите «Вернуть»'));
      if (x) goPoint(x);
    },
    oMap: () => { const x = objPoints(findObj(id), mapGroup(ui.map.mapId))[0]; if (x) { if (PHONE()) setSide(false); goPoint(x); } },
    oCheck: () => setProgress([{ section: 'objectives', key: id, value: el.checked ? true : null }]),
    oInc: () => { const o = findObj(id); setProgress([{ section: 'objectives', key: id, value: Math.min(o.count || 1, objDone(o) + 1) }]); },
    oDec: () => { const o = findObj(id); setProgress([{ section: 'objectives', key: id, value: Math.max(0, objDone(o) - 1) || null }]); },
    url: () => openUrl(el.dataset.url),
    itemSel: () => { if (QUICK) { ui.items.sel = id; return; } itemOpenHere(id); },
    nScope: () => { ui.needed.scope = v; render(); },
    haveInc: () => setProgress([{ section: 'have', key: id, value: (S.progress.have[id] || 0) + 1 }]),
    haveDec: () => setProgress([{ section: 'have', key: id, value: Math.max(0, (S.progress.have[id] || 0) - 1) || null }]),
    kappaToggle: () => setProgress([{ section: 'kappa', key: id, value: !S.progress.kappa[id] || null }]),
    kappaQuests: () => { Object.assign(ui.quests, { kappa: true, status: 'all' }); location.hash = 'quests'; },
    ammoCal: () => { ui.ammo.caliber = v; render(); },
    ammoSort: () => { ui.ammo.sort = v; render(); },
    ammoItem: () => { itemPick(id); ui.items.tab = 'search'; ui.items.q = B.items[id].s; location.hash = 'items'; },
    mapStyle: () => {
      const next = mapStyle() === 'sat' ? 'svg' : 'sat';
      if (!S.remote) return setSettings({ mapStyle: next }).then(render);
      localStorage.setItem('rb_style', next); render();
    },
    centre: () => { MapView.centre(); renderFollowBtn(); },
    zoomIn: () => MapView.zoom(1), zoomOut: () => MapView.zoom(-1),
    mapGo: () => MapView.goto(Number(el.dataset.i)),
    layersAll: () => MapView.setAll(v === '1'),
    sideTab: () => setSide(true, v),
    openSide: () => setSide(!(ui.map.side && ui.map.tab === v), v),
    poolAdd: () => poolSet([id], true).then(() => { if (view !== 'map') toast(T('Добавлено в поиск лута — откройте карту'), 'package-search', 1800); }).catch(() => {}),
    poolDel: () => poolSet([id], false).catch(() => {}),
    poolNeed: () => poolSet(lootNeedNow().slice(0, 25).map((x) => x.id), true).catch(() => {}),
    poolFav: () => poolSet(Object.keys(S.progress.fav || {}).filter((x) => B.items[x] && LootFinder.known(B, x)), true).catch(() => {}),
    poolClear: () => { ui.loot.top = false; ui.loot.pins = []; const p = poolSet(lootIds(), false); MapView.finderRefresh(); p.catch(() => {}); },
    lootTop: () => { ui.loot.top = !ui.loot.top; ui.loot.on = true; lootSave(); MapView.finderRefresh(); },
    routeBy: () => { ui.loot.by = v; lootSave(); MapView.finderRefresh(); if (ui.loot.route) MapView.routeStart(); },
    routePin: () => MapView.pinToggle(id),
    pinsClear: () => { ui.loot.pins = []; lootSave(); MapView.finderRefresh(); },
    // одна кнопка на карте: есть список — маршрут по нему, нет — по дорогому луту
    routeQuick: () => {
      const f = MapView.finder(), was = ui.loot.route && f && f.route;
      if (!was && !searchIds().length && !myPins().length) { ui.loot.top = true; toast(T('Маршрут по дорогому луту. Свои предметы добавьте в «Лут»'), 'route', 3200); }
      ui.loot.on = true; ui.loot.route = !was; lootSave(); MapView.finderRefresh();
      if (!was) { if (PHONE()) setSide(false); MapView.routeStart(); }
    },
    lootSwitch: () => { ui.loot.on = !ui.loot.on; lootSave(); MapView.finderRefresh(); },
    lootReset: () => { ui.loot.done = {}; lootSave(); MapView.finderRefresh(); },
    lootDone: () => MapView.lootDone(id.split(',')),
    lootUndo: () => MapView.lootDone(id.split(','), null, true),
    finderZoom: () => MapView.finderZoom(id),
    lootMap: () => { ui.map.mapId = id; ui.map.floor = null; render(); },
    routeToggle: () => { ui.loot.route = !ui.loot.route; lootSave(); MapView.finderRefresh(); if (ui.loot.route) { if (PHONE()) setSide(false); MapView.routeStart(); } },
    lootFloor: () => MapView.setFloor(id === 'null' ? null : Number(id)),
    routeFit: () => MapView.routeFit(),
    routeGo: () => { const f = MapView.finder(), s = f && f.route && f.route.stops[Number(el.dataset.i)]; if (s) { if (PHONE()) setSide(false); MapView.showPoint(s.p); } },
    routeDone: () => { const f = MapView.finder(), s = f && f.route && f.route.stops[Number(el.dataset.i)]; if (s) MapView.lootDone(s.pts.map((x) => LootFinder.keyOf(x.p)), s.p); },
    ruler: () => { const on = MapView.rulerToggle(); el.classList.toggle('on', on); toast(on ? T('Линейка: кликайте по карте. Нажмите «Линейка» ещё раз, чтобы убрать.') : T('Линейка убрана'), 'ruler', 2200); },
    mapFull: () => {
      const w = $('.mapwrap');
      if (document.fullscreenElement) document.exitFullscreen();
      else if (w && w.requestFullscreen) w.requestFullscreen().then(() => setTimeout(MapView.invalidate, 200)).catch(() => toast(T('Полный экран недоступен')));
    },
    sqCreate: () => squadApi({ type: 'create', name: ($('#sqName') || {}).value || '' }).then(() => { render(); toast(T('Отряд создан. Скопируйте код и отправьте друзьям'), 'users', 3500); }).catch((er) => toast(er.message)),
    sqJoin: () => squadApi({ type: 'join', code: ($('#sqCode') || {}).value || '', name: ($('#sqName2') || {}).value || '' }).then(() => { render(); toast(T('Вы в отряде'), 'users'); }).catch((er) => toast(er.message, 'circle-alert', 4000)),
    sqLeave: () => {
      if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = T('Точно выйти? Нажмите ещё раз'); return; }
      squadApi({ type: 'leave' }).then(() => { render(); toast(T('Вы вышли из отряда')); });
    },
    sqCopy: () => copyText(S.squad.code).then(() => toast(`${T('Код скопирован:')} ` + S.squad.code, 'copy')),
    sqShow: () => {
      const m = S.squad.members.find((x) => x.id === id); if (!m || !m.pos) return;
      ui.map.mapId = m.mapId; ui.map.floor = null; ui.map.focus = { mapId: m.mapId, p: m.pos, layer: 'squad' }; location.hash = 'map';
      if (view === 'map') render();
    },
    sqMarkGo: () => {
      const m = S.squad.marks.find((x) => x.id === id); if (!m) return;
      ui.map.mapId = m.mapId; ui.map.floor = null; ui.map.focus = { mapId: m.mapId, p: m, layer: 'squad' }; location.hash = 'map';
      if (view === 'map') render();
    },
    sqDelMark: () => squadApi({ type: 'delMark', id }).then(() => { if (view === 'map') MapView.drawSquad(); }),
    favToggle: () => setProgress([{ section: 'fav', key: id, value: !isFav(id) || null }]),
    qDefer: () => setProgress([{ section: 'deferred', key: id, value: !isDeferred(id) || null }]).then(() => toast(isDeferred(id) ? T('Квест отложен: он не будет мешать в плане рейда и на карте') : T('Квест возвращён'), 'pause', 2200)),
    iTab: () => { ui.items.tab = v; ui.items.detail = false; render(); },
    kTab: () => { ui.keys.tab = v; render(); },
    keyMap: () => {
      const k = keyLocks(id)[0];
      if (!k) return toast(T('Где находится дверь от этого ключа, неизвестно'));
      ui.map.mapId = k.mapId; ui.map.floor = null; ui.map.focus = { mapId: k.mapId, p: k.p, layer: 'keys' }; location.hash = 'map';
      if (view === 'map') render();
    },
    itemOpen: () => { itemPick(id); ui.items.tab = 'search'; ui.items.q = item(id).s || item(id).n; location.hash = 'items'; if (view === 'items') render(); },
    tCat: () => { ui.tiers.cat = v; render(); },
    traderQuests: () => { Object.assign(ui.quests, { trader: id, status: 'all', map: '', kappa: false, q: '' }); location.hash = 'quests'; },
    gsGo: () => gsGo(el.dataset.type, id),
    wizNext: () => { wiz.step++; renderWizard(); },
    wizBack: () => { wiz.step--; renderWizard(); },
    wizSet: () => setSettings({ [el.dataset.k]: el.dataset.v }).then(() => { buildNeed(); renderWizard(); }),
    wizDone: () => wizClose(false),
    wizGuide: () => wizClose(true),
    wizOpen: () => { wiz.open = true; wiz.step = 0; renderWizard(); },
    appFindPc: () => { keepNow(); location.href = 'http://localhost/?wait=1'; },
    linkHide: () => Link.hide(),
    appUpdate: () => APP.install(),
    appCheck: () => APP.check(true),
    appChangePc: () => { location.href = 'http://localhost/?change=1'; },
    toggleSide: () => setSide(!ui.map.side),
    nearExit: () => { if (SMALL()) setSide(false); MapView.nearExit(); },
    pick: async () => {
      const r = await api('/api/action', { type: 'pickFolder', what: v });
      if (!r.path) return;
      await setSettings({ [v]: r.path });
      S.status = await api('/api/state').then((x) => x.status).catch(() => S.status);
      if ($('#wizard')) renderWizard(); else render();
      if (v === 'screenshotsPath') toast(r.tarkovShots ? T('Папка выбрана. Скриншотов Таркова в ней: {0}', r.tarkovShots) : T('Папка выбрана. Нажмите PrtScn в рейде — точка появится на карте'), 'folder-open', 3500);
      else toast(T('Папка выбрана'), 'check', 1600);
    },
    folderAuto: async () => {
      await setSettings({ [v]: '' });
      S.status = await api('/api/state').then((x) => x.status).catch(() => S.status);
      render(); toast(T('Папка снова ищется автоматически'), 'check', 1800);
    },
    refresh: async () => { toast(T('Обновляю данные…')); try { await api('/api/refresh', {}, 120000); } catch (e) { toast(T('Не удалось обновить данные: {0}', e.message), 'wifi-off', 3500); } },
    resetProgress: () => {
      if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = T('Точно сбросить? Нажмите ещё раз'); return; }
      api('/api/progress', { reset: true }).then((r) => progressSwap(r, T('Прогресс сброшен. Вернуть можно здесь же, в «Настройках»')));
    },
    resetToken: () => api('/api/action', { type: 'resetToken' }).then(() => { toast(T('Ключ сменён — отсканируйте QR заново')); render(); }),
    closeQuick: () => api('/api/action', { type: 'closeQuick' }),
    checkUpdate: () => api('/api/action', { type: 'checkUpdate' }).catch((e) => toast(e.message)),
    installUpdate: () => { toast(T('Перезапускаю для обновления…')); api('/api/action', { type: 'installUpdate' }); },
  };
  if (A[act]) { if (act !== 'oCheck') e.preventDefault(); A[act](); return; }
  if (act.startsWith('bd') && builderAct(act, el)) e.preventDefault();
  if (/^p[lv][A-Z]/.test(act) && Places.act(act, el)) e.preventDefault();
});
function progressSwap(r, msg) { S.progress = r.progress; S.undo = r.undo; onProgress(); toast(msg, 'check', 3500); }
// Открыть карту на точке цели. Дневную карту на ночную не меняем: места там те же.
function goPoint(x) {
  const same = mapGroup(ui.map.mapId).includes(x.map);
  ui.map.focus = { mapId: x.map, p: x.p, layer: 'quests' };
  if (!same) { ui.map.mapId = x.map; ui.map.floor = null; }
  if (view === 'map') render(); else location.hash = 'map';
}
function findObj(id) { for (const t of Object.values(B.tasks)) for (const o of t.objectives) if (o.id === id) return o; return { id, count: 1 }; }

document.addEventListener('input', (e) => {
  const k = e.target.dataset.input;
  if (!k) return;
  const val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  const map = {
    qSearch: () => { ui.quests.q = val; }, qTrader: () => { ui.quests.trader = val; }, qMap: () => { ui.quests.map = val; }, qKappa: () => { ui.quests.kappa = val; },
    iSearch: () => { ui.items.q = val; ui.items.detail = false; }, kSearch: () => { ui.keys.q = val; }, nFir: () => { ui.needed.fir = val; }, nHide: () => { ui.needed.hideDone = val; }, nSearch: () => { ui.needed.q = val; },
    ammoCal: () => { ui.ammo.caliber = val; },
    hLevel: () => { setProgress([{ section: 'hideout', key: e.target.dataset.id, value: Number(val) || null }]); },
  };
  if (map[k]) { map[k](); if (k !== 'hLevel') { clearTimeout(rerenderKeepFocus.t); rerenderKeepFocus.t = setTimeout(rerenderKeepFocus, k.endsWith('Search') ? 120 : 0); } }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'sqRename') { squadApi({ type: 'name', name: e.target.value }).then(() => toast(T('Имя сохранено'), 'check', 1400)); return; }
  if (e.target.dataset.have) { setProgress([{ section: 'have', key: e.target.dataset.have, value: Math.max(0, Math.round(Number(e.target.value) || 0)) || null }]).catch(() => {}); return; }
  const k = e.target.dataset.set;
  if (!k) return;
  let val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  setSettings({ [k]: val }).then(() => {
    if (['gameMode', 'theme', 'phoneAccess', 'faction'].includes(k)) { buildNeed(); render(); }
    if (k === 'screenshotsPath' || k === 'logsPath') api('/api/state').then((x) => { S.status = x.status; Object.assign(S.settings, x.settings); render(); }).catch(() => {});
    if ($('#wizard')) renderWizard(); else toast(T('Сохранено'), 'check', 1400);
  });
});
document.addEventListener('keydown', (e) => {
  if (QUICK && e.key === 'Escape') api('/api/action', { type: 'closeQuick' });
});
window.addEventListener('hashchange', () => {
  const h = location.hash.slice(1);
  if (QUICK) return;
  const next = NAV.some((n) => n[0] === h) ? h : 'overview';
  if (view === 'items' && next !== 'items') { ui.items.detail = false; ui.items.scroll = 0; }
  view = next; navSheet(false);
  render();
});

// картинки, которые не загрузились, просто скрываем
document.addEventListener('error', (e) => { if (e.target && e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);

function applyTheme() { document.body.className = (QUICK ? 'quick ' : '') + 'theme-' + (S.settings.theme || 'olive'); document.body.classList.toggle('on-map', view === 'map'); }

async function loadBundle() {
  $('#loading').classList.remove('hidden');
  $('#loadingText').textContent = T('Загружаю данные игры (первый раз может занять до минуты)…');
  for (let attempt = 0; ; attempt++) {
    try {
      B = await api('/api/bundle?mode=' + (S.settings.gameMode || 'regular'), null, 120000);
      break;
    } catch (e) {
      $('#loadingText').textContent = T('Не удалось загрузить данные: {0}. Пробую ещё раз…', e.message);
      await new Promise((r) => setTimeout(r, Math.min(15000, 2000 * (attempt + 1))));
    }
  }
  $('#loading').classList.add('hidden');
}

// ---------- связь с компьютером ----------
// Телефон засыпает, Wi-Fi отваливается, Raid Buddy перезапускают — соединение при этом часто не закрывается,
// а молча умирает. Поэтому следим за пульсом сервера, переподключаемся сами и каждый раз сверяем всё состояние.
const Link = (() => {
  const SILENCE = 20000; // пульс идёт раз в 8 секунд
  let offlineStart = false, hidden = false, lastFind = 0, finds = 0; // только приложение на телефоне
  let es = null, heard = 0, tick = Date.now(), state = 'ok', downAt = 0, tries = 0, timer = 0, openedAt = 0;

  function set(next) {
    if (next === 'ok') { downAt = 0; tries = 0; } else if (!downAt) downAt = Date.now();
    if (NET) NET.down = next !== 'ok';
    if (state !== next) { state = next; if (S && B && !QUICK) renderTop(); }
    bar();
  }
  function bar() {
    const el = $('#linkBar');
    if (!el || QUICK) return;
    const show = state === 'key' || (state === 'wait' && (offlineStart || Date.now() - downAt > 4000) && !hidden);
    el.classList.toggle('hidden', !show);
    if (!show) return;
    const html = state === 'key'
      ? `${ic('wifi-off', 'sm')}<span class="grow">${T('Ключ доступа сменили на компьютере. Отсканируйте QR-код заново.')}</span>${IN_APP ? `<button class="small" data-act="appChangePc">${T('Сканировать')}</button>` : ''}`
      : NET ? `${ic('wifi-off', 'sm')}<span class="grow">${T('Без компьютера. Данные {0}', agoText(NET.savedAt))}</span><button class="small" data-act="appFindPc">${T('Подключить')}</button><button class="small icon-btn" data-act="linkHide" title="${T('Скрыть')}">${ic('x', 'sm')}</button>`
      : `<span class="spin"></span><span class="grow">${S.remote ? T('Нет связи с компьютером — подключаюсь снова…') : T('Программа не отвечает — подключаюсь снова…')}</span>${IN_APP ? `<button class="small" data-act="appFindPc">${T('Найти ПК')}</button>` : ''}`;
    if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; }
  }
  function close() { clearTimeout(timer); if (es) { es.close(); es = null; } }
  function open() {
    close();
    heard = openedAt = Date.now();
    es = new EventSource(NET ? NET.url('/api/events') : '/api/events');
    es.addEventListener('hello', () => { heard = Date.now(); resync(); });
    es.addEventListener('ping', () => { heard = Date.now(); });
    for (const [name, fn] of Object.entries(EVENTS)) {
      es.addEventListener(name, (e) => { heard = Date.now(); fn(JSON.parse(e.data)); keepSoon(); });
    }
    es.onerror = () => { set(state === 'key' ? 'key' : 'wait'); retry(); };
  }
  // Повторяем с растущей паузой, но не реже раза в 8 секунд.
  function retry() {
    close();
    timer = setTimeout(async () => {
      // 403 означает, что ключ сменили: сколько ни пробуй, не пустит
      const st = await api('/api/state', null, 5000).then(() => 200, (e) => e.status || 0);
      if (st === 403) set('key');
      if (st === 200) open(); else retry();
    }, Math.min(NET && downAt && Date.now() - downAt > 180e3 ? 25000 : 8000, 700 * 1.6 ** tries++)); // компьютер выключен надолго — бережём батарею
  }
  // Всё, что случилось, пока связи не было: позиции, карта рейда, квесты, настройки, новые цены.
  async function resync() {
    let st;
    try {
      st = await api('/api/state', null, 8000);
      if (NET && await NET.flush(st)) st = await api('/api/state', null, 8000); // сначала отдаём то, что отметили без связи
    } catch (e) { set(e.status === 403 ? 'key' : 'wait'); retry(); return; }
    const old = S;
    if (S.remote && old.version && st.version !== old.version) { location.reload(); return; } // программу обновили — берём новый интерфейс
    S = st;
    if (langCheck()) return;
    set('ok'); hidden = offlineStart = false; finds = 0; keepSoon(); fillLater();
    if (QUICK) return;
    applyTheme();
    const same = (k) => JSON.stringify(old[k]) === JSON.stringify(S[k]);
    const modeChanged = old.settings.gameMode !== S.settings.gameMode;
    const was = B;
    if (modeChanged || (S.dataRev && B.updated && S.dataRev !== B.updated)) {
      try { B = await api('/api/bundle?mode=' + (S.settings.gameMode || 'regular'), null, 60000); } catch { /* останутся прежние данные */ }
    } else if (['progress', 'raid', 'settings', 'squad', 'status'].every(same)) { renderTop(); return; }
    lootPull(); buildNeed();
    const moved = S.raid.mapId && S.raid.mapId !== old.raid.mapId;
    if (view === 'map' && moved) { ui.map.mapId = S.raid.mapId; ui.map.floor = null; }
    if (view === 'map' && MapView.alive() && !moved && !modeChanged) {
      if (B !== was) MapView.rebuild();
      renderTop(); onProgress(); MapView.drawSquad(); MapView.drawPlayer(!same('raid'));
    } else if (!sqTyping()) rerenderKeepFocus();
  }
  // Экран включили, вернулись в приложение, появилась сеть: старому соединению не верим.
  function wake() {
    if (Date.now() - openedAt < 1500) return;
    tries = 0; if (downAt) downAt = Date.now(); // время сна — не время обрыва
    open();
  }
  // Схемы карт и данные сборщика заранее ложатся в память телефона, чтобы без компьютера открывалось всё
  let filled = false;
  function fillLater() {
    if (!NET || filled) return;
    filled = true;
    setTimeout(() => NET.prefetch([builderPath(), ...new Set(Object.values(B.maps).filter((m) => m.cfg && m.cfg.svgPath).map((m) => '/api/svg?url=' + encodeURIComponent(m.cfg.svgPath)))]), 6000);
  }
  function start() {
    if (NET && NET.down) { offlineStart = true; set('wait'); retry(); } else open();
    if (NET) document.addEventListener('visibilitychange', () => { if (document.hidden) keepNow(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
    document.addEventListener('resume', wake); // событие приложения для Android
    window.addEventListener('pageshow', (e) => { if (e.persisted) wake(); });
    window.addEventListener('online', wake);
    setInterval(() => {
      const now = Date.now(), slept = now - tick > 7000;
      tick = now;
      if (document.hidden) return;
      if (slept) { wake(); return; }
      if (es && now - heard > SILENCE) { set('wait'); tries = 0; retry(); }
      bar();
      // долго нет связи — вдруг у компьютера новый адрес: страница подключения умеет его найти и вернётся сюда сама
      if (NET) {
        // ищем всё реже: перебор адресов сети тоже тратит батарею
        if (state === 'wait' && now - Math.max(downAt, lastFind) > 30000 * 2 ** Math.min(finds, 5)) { lastFind = now; finds++; NET.find().then((ok) => { if (ok) wake(); }); }
      } else if (IN_APP && state === 'wait' && now - downAt > 45000) location.href = 'http://localhost/';
    }, 2000);
  }
  return { start, state: () => state, hide: () => { hidden = true; bar(); } };
})();

const EVENTS = {
  position: (p) => {
    S.raid.positions = [...(S.raid.positions || []), p].slice(-200);
    if (QUICK) return;
    positionFeedback();
    if (p.mapId && view === 'map' && ui.map.mapId !== p.mapId && !mapGroup(ui.map.mapId).includes(p.mapId)) { ui.map.mapId = p.mapId; ui.map.floor = null; render(); return; }
    if (view === 'map' && MapView.alive()) MapView.drawPlayer(true);
    else if (S.remote) { ui.map.mapId = p.mapId || ui.map.mapId; ui.map.follow = true; location.hash = 'map'; }
    else toast(T('Позиция получена — она уже на карте'), 'map-pin');
  },
  raid: (r) => {
    const mapChanged = r.mapId && r.mapId !== S.raid.mapId;
    if (mapChanged || (r.phase !== S.raid.phase && r.phase === 'loading')) ui.overview.map = null; // новый рейд — план его карты
    S.raid = r;
    if (QUICK) return;
    if (mapChanged && view === 'map') { ui.map.mapId = r.mapId; ui.map.floor = null; render(); } else if (view === 'map' && MapView.alive()) { renderTop(); MapView.drawPlayer(false); } else render();
  },
  progress: (d) => { S.progress = d.progress; onProgress(); },
  status: (st) => {
    if (JSON.stringify(st) === JSON.stringify(S.status)) return; // ничего не поменялось — не перерисовываем
    S.status = st;
    if (QUICK) return;
    if (view === 'overview') render();
    else if (view === 'settings' && !(document.activeElement && document.activeElement.matches('input, select'))) render();
    else renderTop();
  },
  settings: (d) => {
    const was = JSON.stringify(S.settings);
    Object.assign(S.settings, d.settings);
    if (langCheck()) return;
    applyTheme();
    // поменяли на другом устройстве: уровень, сторона и вид карты должны примениться и здесь
    if (QUICK || Date.now() - ownSettings < 3000 || was === JSON.stringify(S.settings)) return;
    buildNeed();
    if (!(document.activeElement && document.activeElement.matches('input, select, textarea'))) render();
  },
  mode: async () => {
    S = await api('/api/state'); applyTheme();
    await loadBundle(); buildNeed(); render();
  },
  update: (u) => {
    S.update = u;
    if (QUICK) return;
    renderTop();
    const t = $('#updText'); if (t) t.innerHTML = updateText();
  },
  data: async () => {
    try {
      B = await api('/api/bundle?mode=' + (S.settings.gameMode || 'regular'));
      buildNeed();
      if (QUICK) return;
      if (view === 'map' && MapView.alive()) MapView.rebuild(); else if (!sqTyping()) rerenderKeepFocus();
    } catch { /* попробуем в следующий раз */ }
  },
  squad: (q) => {
    S.squad = q;
    if (QUICK) return;
    if (view === 'map' && MapView.alive()) { MapView.drawSquad(); renderMapInfo(); renderNav(); } else if (view === 'squad' && !sqTyping()) render(); else renderNav();
  },
  phones: (d) => { S.phones = d.count; if (!QUICK) renderTop(); },
  log: (line) => {
    S.logs = [...(S.logs || []), line].slice(-60);
    const box = $('#logbox'); if (box) { box.textContent = S.logs.join('\n'); box.scrollTop = box.scrollHeight; }
  },
};

if (APP) APP.onchange = () => {
  if (!S || !B || QUICK) return;
  renderTop();
  const card = $('#appUpd'); if (card) card.outerHTML = appUpdateCard();
};

(async function init() {
  $('#loadingText').textContent = T('Загружаю данные игры…');
  if (NET) localStorage.setItem('rb_lang', I18N.lang); // на нём же откроется страница подключения
  // без компьютера: прошлый рейд и отряд уже неактуальны, остальное показываем как было
  const last = NET && NET.down && await NET.lastState();
  if (last) S = { ...last, raid: { ...last.raid, phase: 'menu', positions: [] }, squad: { ...last.squad, active: false } };
  while (!S) {
    try { S = await api('/api/state', null, 8000); break; } catch { await new Promise((r) => setTimeout(r, 1500)); }
  }
  if (sessionStorage.getItem('rb_wiz')) { wiz.open = true; sessionStorage.removeItem('rb_wiz'); }
  applyTheme();
  const h = location.hash.slice(1);
  if (!QUICK && NAV.some((n) => n[0] === h)) view = h;
  await loadBundle();
  lootPull();
  buildNeed();
  initGlobalSearch();
  render();
  renderWizard();
  Link.start();
})();
