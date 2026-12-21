/* Raid Buddy — интерфейс. Работает и в окне приложения, и в браузере телефона. */
'use strict';

const QUICK = location.hash === '#quick';
const IN_APP = /RaidBuddyApp/.test(navigator.userAgent); // открыто в приложении для Android
let B = null;          // игровые данные (бандл)
let S = null;          // состояние: settings, progress, raid, status, logs
let NEED = null;       // индекс «что для чего нужно»
let view = 'overview';
const ui = {
  quests: { status: 'active', trader: '', map: '', kappa: false, q: '', open: {} },
  items: { q: '', sel: null, tab: 'search' },
  keys: { tab: 'need', q: '' },
  tiers: { cat: 'all' },
  needed: { scope: 'all', fir: false, q: '', hideDone: true },
  ammo: { caliber: '', sort: 'pen' },
  overview: { map: null },
  map: { mapId: null, layers: null, floor: null, side: window.innerWidth > 760, follow: true, focus: null, q: '' },
  quick: { q: '' },
};

// ---------- утилиты ----------
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rub = (n) => (n || n === 0) ? Math.round(n).toLocaleString('ru-RU') + ' ₽' : '—';
const pct = (n) => (n > 0 ? '+' : '') + (n || 0).toFixed(1) + '%';
const plural = (n, one, few, many) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
};
function toast(msg, icon = 'info', ms = 2800) {
  const t = $('#toast'); t.innerHTML = ic(icon) + '<span>' + esc(msg) + '</span>'; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms);
}
async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  return res.json();
}
const setProgress = (ops) => api('/api/progress', { ops }).then((r) => { S.progress = r.progress; onProgress(); });
const setSettings = (patch) => api('/api/settings', patch).then((r) => { if (r.settings) Object.assign(S.settings, r.settings); applyTheme(); });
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
const kRub = (n) => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + ' млн' : n >= 1e3 ? Math.round(n / 1e3) + 'к' : String(Math.round(n || 0));
// Время в Таркове идёт в 7 раз быстрее реального; вторые часы — на 12 часов позже.
function tarkovTime(second) {
  const d = new Date((3 * 3600e3 + Date.now() * 7 + (second ? 12 * 3600e3 : 0)) % 86400e3);
  return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
}
function untilText(t) {
  let s = Math.round((t - Date.now()) / 1000);
  if (s <= 0) return 'обновился';
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  return h ? `${h} ч ${String(m).padStart(2, '0')} мин` : `${m}:${String(s).padStart(2, '0')}`;
}
function agoText(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'только что';
  if (m < 60) return `${m} мин назад`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} ч назад` : `${Math.round(h / 24)} дн назад`;
}
const favBtn = (id) => `<button class="icon-btn star ${isFav(id) ? 'on' : ''}" data-act="favToggle" data-id="${id}" title="${isFav(id) ? 'Убрать из избранного' : 'В избранное'}">${ic('star')}</button>`;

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
const STATUS_RU = { active: 'Активен', done: 'Выполнен', failed: 'Провален', available: 'Доступен', locked: 'Закрыт' };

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
  visit: 'Посетить место', mark: 'Пометить маркером', plantItem: 'Заложить предмет', plantQuestItem: 'Заложить предмет', findQuestItem: 'Найти квестовый предмет',
  giveQuestItem: 'Отдать квестовый предмет', giveItem: 'Сдать предметы', findItem: 'Найти предметы', shoot: 'Убить', extract: 'Выжить и выйти',
  experience: 'Опыт', skill: 'Навык', traderLevel: 'Уровень торговца', taskStatus: 'Квест', buildWeapon: 'Собрать оружие', useItem: 'Использовать предмет',
  sellItem: 'Продать', traderStanding: 'Репутация торговца',
};
const objIc = (o) => `<span class="oi" title="${OBJ_RU[o.type] || ''}">${ic(OBJ_ICON[o.type] || 'circle', 'sm')}</span>`;

// Ссылаются ли цели квеста на карту.
function mapGroup(mapId) {
  const m = B.maps[mapId];
  if (!m) return [mapId];
  const base = m.nn.replace(/^night-/, '').replace(/-21$/, '').replace(/-dark$/, '').replace(/-tutorial$/, '');
  return Object.values(B.maps).filter((x) => x.nn.replace(/^night-/, '').replace(/-21$/, '').replace(/-dark$/, '').replace(/-tutorial$/, '') === base).map((x) => x.id);
}
function objOnMaps(o, t, ids) {
  if (o.maps && o.maps.length) return o.maps.some((m) => ids.includes(m));
  return !!(t.map && ids.includes(t.map));
}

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

// ---------- карта: дерево отрисовки ----------
const MapView = (() => {
  let map = null, mapId = null, cfg = null, svgEl = null, baseTiles = null, floorTiles = null;
  let groups = {}, playerMarker = null, markersMeta = [], canvas = null, squadMeta = [];
  let counts = {}, sidx = [], contLayers = [], ruler = null;
  // [ключ, название, цвет, включён по умолчанию, раздел]
  const LAYERS = [
    ['pmc', 'Выходы ЧВК', '#7fc06b', true, 'main'], ['scav', 'Выходы Дикого', '#e3c94f', true, 'main'], ['shared', 'Общие / совместные', '#b58be0', true, 'main'],
    ['transits', 'Переходы на другие карты', '#5fd0d6', true, 'main'], ['quests', 'Цели квестов', '#ff8c3a', true, 'main'],
    ['squad', 'Отряд и его метки', '#ff7ab6', true, 'main'], ['custom', 'Мои метки', '#4fb3ff', true, 'main'], ['trail', 'Мой путь', '#ffd75e', true, 'main'], ['labels', 'Названия мест', '#ffffff', true, 'main'],
    ['bosses', 'Боссы', '#e0534a', true, 'danger'], ['hazards', 'Опасные зоны', '#d9433a', true, 'danger'], ['snipers', 'Снайперы-Дикие', '#d36bd3', false, 'danger'],
    ['stationary', 'Станковые пулемёты', '#9a9a9a', false, 'danger'], ['spawns', 'Спавны игроков', '#eeeeee', false, 'danger'],
    ['keys', 'Запертые двери (ключи)', '#c9c9c9', false, 'doors'], ['switches', 'Рубильники и кнопки', '#f2a541', false, 'doors'],
    ['l_valuables', 'Ценности', '#f0c75e', false, 'loot'], ['l_tech', 'Техника и электроника', '#6fc3ff', false, 'loot'], ['l_keys', 'Ключи и карты доступа', '#e7e2c4', false, 'loot'],
    ['l_meds', 'Медицина и стимуляторы', '#ff7b7b', false, 'loot'], ['l_bpdocs', 'Документы', '#9fd0a0', false, 'loot'],
    ['l_flyer', 'Плакаты и фигурки', '#d79bff', false, 'loot'], ['l_other', 'Прочий лут', '#a9a68f', false, 'loot'],
  ];
  const SECTIONS = [['main', 'Основное'], ['danger', 'Опасности'], ['doors', 'Двери и рубильники'], ['loot', 'Лут на полу (где может лежать)'], ['cont', 'Контейнеры']];
  const ALWAYS = ['quests', 'custom', 'trail', 'labels'];
  const LAYER_IC = { squad: 'users', pmc: 'door-open', scav: 'door-open', shared: 'door-open', transits: 'arrow-left-right', quests: 'target', bosses: 'skull',
    keys: 'key-round', hazards: 'triangle-alert', labels: 'info', custom: 'star', trail: 'footprints', spawns: 'user', stationary: 'crosshair',
    snipers: 'crosshair', switches: 'zap', l_valuables: 'gem', l_tech: 'cpu', l_keys: 'key-round', l_meds: 'pill', l_bpdocs: 'file-text',
    l_flyer: 'image', l_other: 'package' };
  const LOOT_LAYER = { valuables: 'l_valuables', tech: 'l_tech', keys: 'l_keys', meds: 'l_meds', injectors: 'l_meds', bpdocs: 'l_bpdocs', flyer: 'l_flyer' };
  const allLayers = () => LAYERS.concat(contLayers);
  const layerIc = (k) => LAYER_IC[k] || (k.startsWith('c_') ? 'box' : 'circle');
  function contColor(name) {
    const n = (name || '').toLowerCase();
    if (/сейф|касс|safe|register/.test(n)) return '#f0c75e';
    if (/оруж|weapon|grenade|гранат|ammo|патрон/.test(n)) return '#e0534a';
    if (/мед|аптеч|med/.test(n)) return '#ff7b7b';
    if (/пк|компьют|pc|server|сервер/.test(n)) return '#6fc3ff';
    if (/тайник|схрон|stash|бочк|buried/.test(n)) return '#7fc06b';
    return '#b08a5e';
  }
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

  function onFloor(y, p) {
    const f = ui.map.floor;
    if (f === null || f === undefined || !cfg || !cfg.layers || !cfg.layers[f]) return true;
    const layer = cfg.layers[f];
    if (!layer.extents) return true;
    for (const ext of layer.extents) {
      if (y >= ext.height[0] && y < ext.height[1]) {
        if (!ext.bounds) return true;
        for (const b of ext.bounds) if (getBounds(b).contains(pos(p))) return true;
      }
    }
    return false;
  }
  function floorFor(p) {
    if (!cfg || !cfg.layers) return null;
    for (let i = 0; i < cfg.layers.length; i++) {
      const layer = cfg.layers[i];
      if (!layer.extents) continue;
      for (const ext of layer.extents) {
        if (p.y >= ext.height[0] && p.y < ext.height[1]) {
          if (!ext.bounds) return i;
          for (const b of ext.bounds) if (getBounds(b).contains(pos(p))) return i;
        }
      }
    }
    return null;
  }

  function dot(color, size = 14, text = '') {
    return L.divIcon({ className: '', iconSize: [size, size], iconAnchor: [size / 2, size / 2],
      html: `<div class="mk" style="width:${size}px;height:${size}px;background:${color}">${ICONS[text] ? ic(text) : text}</div>` });
  }
  function addMarker(group, p, color, popup, { size = 14, text = '', label = '', search = '' } = {}) {
    const m = L.marker(pos(p), { icon: dot(color, size, text), riseOnHover: true });
    if (popup) m.bindPopup(popup);
    if (label) m.bindTooltip(esc(label), { permanent: false, direction: 'top', offset: [0, -6] });
    m.addTo(groups[group]);
    markersMeta.push({ m, p });
    counts[group] = (counts[group] || 0) + 1;
    const st = search || label;
    if (st) sidx.push({ txt: st.toLowerCase(), label: label || st, g: group, p, ref: m });
    return m;
  }
  function flash(p) {
    if (!map) return;
    const c = L.circleMarker(pos(p), { radius: 24, color: '#fff', weight: 3, fill: false, interactive: false, className: 'map-flash' }).addTo(map);
    setTimeout(() => c.remove(), 2600);
  }
  function showPoint(p) {
    if (p.y !== undefined && cfg && cfg.layers) { const f = floorFor(p); if (f !== ui.map.floor) setFloor(f); }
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
    return out.slice(0, 40).map((i) => ({ i, label: sidx[i].label, g: sidx[i].g, layer: (L2[sidx[i].g] || [])[1] || '', ic: layerIc(sidx[i].g), color: (L2[sidx[i].g] || [])[2] }));
  }
  function goto(i) {
    const e = sidx[i];
    if (!e || !map) return;
    if (!layersState()[e.g]) { toggleLayer(e.g); renderLayerList(); }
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
      if (i) L.marker(pt, { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="ruler-tip ${i === ruler.pts.length - 1 ? 'last' : ''}">${Math.round(total)} м</div>` }) }).addTo(ruler.layer);
    });
  }
  function layerListHtml() {
    const st = layersState();
    const sect = (key) => allLayers().filter((l) => l[4] === key && (counts[l[0]] || ALWAYS.includes(l[0])));
    return `<div class="row" style="gap:6px;margin-bottom:6px"><button class="small grow" data-act="layersAll" data-v="1">${ic('eye', 'sm')} Показать всё</button><button class="small grow" data-act="layersAll" data-v="0">${ic('eye-off', 'sm')} Скрыть всё</button></div>` +
      SECTIONS.map(([key, name]) => {
        const list = sect(key);
        if (!list.length) return '';
        const on = list.filter((l) => st[l[0]]).length;
        const open = key === 'main' || key === 'danger' || on > 0 || (ui.map.open && ui.map.open[key]);
        return `<details class="lsect" data-sect="${key}" ${open ? 'open' : ''}><summary class="legend-sect">${name} <span class="muted">${on}/${list.length}</span></summary>${list.map(([k, nm, color]) => `<label class="layer-toggle"><input type="checkbox" data-layer="${k}" ${st[k] ? 'checked' : ''}><span class="sw" style="background:${color}">${ic(layerIc(k))}</span><span class="grow">${esc(nm)}</span>${counts[k] ? `<span class="cnt">${counts[k]}</span>` : ''}</label>`).join('')}</details>`;
      }).join('');
  }
  function renderLayerList() { const box = $('#layerList'); if (box) box.innerHTML = layerListHtml(); }
  function setAll(on) {
    const st = layersState();
    for (const [k] of allLayers()) {
      if (['labels', 'custom', 'trail'].includes(k)) continue;
      if (!counts[k] && !ALWAYS.includes(k)) continue;
      st[k] = on;
      if (map && groups[k]) { if (on) groups[k].addTo(map); else groups[k].remove(); }
    }
    localStorage.setItem('rb_layers', JSON.stringify(st));
    renderLayerList();
  }
  function addOutline(group, outline, color, popup) {
    if (!outline || outline.length < 3) return;
    const poly = L.polygon(outline.map(pos), { color, weight: 1.5, fillOpacity: 0.12, interactive: !!popup });
    if (popup) poly.bindPopup(popup);
    poly.addTo(groups[group]);
  }

  function refreshFloorFade() {
    for (const { m, p } of markersMeta) {
      const el = m.getElement && m.getElement();
      if (!el || p.y === undefined) continue;
      const mk = el.querySelector('.mk');
      if (mk) mk.classList.toggle('off', !onFloor(p.y, p));
    }
  }

  function setFloor(i) {
    ui.map.floor = i;
    if (svgEl && svgEl.children[0]) {
      const want = i === null ? null : cfg.layers[i].svgLayer;
      for (const g of svgEl.children[0].children) {
        if (!g.classList.contains('overlay-layer')) continue;
        g.classList.toggle('hidden-layer', g.id !== want);
      }
      const show = i !== null && cfg.layers[i].show;
      svgEl.classList.toggle('off-level', i !== null && !show);
    }
    if (floorTiles) { map.removeLayer(floorTiles); floorTiles = null; }
    if (baseTiles) baseTiles.setOpacity(i === null ? 1 : 0.35);
    if (baseTiles && i !== null && cfg.layers[i].tilePath) {
      floorTiles = L.tileLayer(cfg.layers[i].tilePath, {
        tileSize: cfg.tileSize || 256, bounds: getBounds(cfg.bounds), maxZoom: Math.max(7, cfg.maxZoom), maxNativeZoom: cfg.maxZoom,
      }).addTo(map);
    }
    document.querySelectorAll('.floors button').forEach((b) => b.classList.toggle('on', String(i) === b.dataset.floor || (i === null && b.dataset.floor === 'null')));
    refreshFloorFade();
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
      list.slice(0, -1).forEach((p) => L.circleMarker(pos(p.position), { renderer: canvas, radius: 4, color: '#000', weight: 1, fillColor: '#ffd75e', fillOpacity: 1 }).addTo(groups.trail));
    }
    playerMarker = L.marker(pos(last.position), { icon: playerIcon(last.rotation), zIndexOffset: 2000 })
      .bindPopup(`<b>Вы здесь</b><br>x ${last.position.x.toFixed(1)}, z ${last.position.z.toFixed(1)}, высота ${last.position.y.toFixed(1)}<br><span class="muted">${new Date(last.time).toLocaleTimeString('ru-RU')}</span>`)
      .addTo(map);
    if (S.settings.autoFloor) {
      const f = floorFor(last.position);
      if (f !== ui.map.floor) setFloor(f);
    }
    if (centre && ui.map.follow) map.setView(pos(last.position), Math.max(map.getZoom(), (cfg.minZoom || 1) + 2), { animate: true });
  }

  function questMarkers() {
    const ids = mapGroup(mapId);
    counts.quests = 0; sidx = sidx.filter((e) => e.g !== 'quests');
    for (const t of Object.values(B.tasks)) {
      if (taskStatus(t.id) !== 'active' || isDeferred(t.id)) continue;
      for (const o of t.objectives) {
        if (objComplete(o)) continue;
        const popup = `<b>${esc(t.name)}</b><br>${ic(OBJ_ICON[o.type] || 'circle', 'sm')} ${esc(o.description)}<br><span class="muted">${esc(trader(t.trader).name)}</span>`;
        for (const z of o.zones || []) {
          if (!ids.includes(z.map) || !z.position) continue;
          addMarker('quests', { ...z.position, y: z.position.y }, '#ff8c3a', popup, { size: 22, text: 'target', label: t.name, search: t.name + ' ' + (o.description || '') });
          addOutline('quests', z.outline, '#ff8c3a');
        }
        for (const loc of o.possibleLocations || []) {
          if (!ids.includes(loc.map)) continue;
          for (const p of loc.positions || []) addMarker('quests', p, '#ffb13a', popup + '<br><i>возможное место предмета</i>', { size: 18, text: 'circle-help', label: t.name });
        }
      }
    }
  }

  function build(id) {
    mapId = id;
    const m = B.maps[id];
    cfg = m && m.cfg;
    const host = $('#leaflet');
    if (map) { map.remove(); map = null; }
    groups = {}; markersMeta = []; playerMarker = null; svgEl = null; baseTiles = null; floorTiles = null;
    counts = {}; sidx = []; ruler = null;
    const ctypes = {};
    for (const c of (m && m.containers) || []) ctypes[c.c] = (ctypes[c.c] || 0) + 1;
    contLayers = Object.keys(ctypes).map((cid) => { const nm = B.containerNames[cid] || 'Контейнер'; return ['c_' + cid, nm, contColor(nm), false, 'cont']; })
      .sort((a, b) => ctypes[b[0].slice(2)] - ctypes[a[0].slice(2)]);
    if (!cfg) { host.innerHTML = '<div class="empty">' + ic('map') + '<div>Для этой карты нет интерактивной схемы.</div></div>'; return; }
    const maxZoom = Math.max(7, cfg.maxZoom || 6);
    canvas = L.canvas({ padding: 0.3 });
    map = L.map(host, {
      crs: makeCRS(cfg), zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 80, wheelDebounceTime: 15, attributionControl: false,
      zoomAnimation: true, fadeAnimation: true, markerZoomAnimation: true, inertia: true,
      minZoom: cfg.minZoom || 1, maxZoom, maxBounds: scaledBounds(cfg.bounds, 1.5), zoomControl: false,
    });
    const bounds = getBounds(cfg.bounds);
    const useSat = S.settings.mapStyle === 'sat' && cfg.tilePath;
    if (useSat || !cfg.svgPath) {
      baseTiles = L.tileLayer(cfg.tilePath, { tileSize: cfg.tileSize || 256, bounds, maxZoom, maxNativeZoom: cfg.maxZoom }).addTo(map);
    } else {
      svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      L.svgOverlay(svgEl, cfg.svgBounds ? getBounds(cfg.svgBounds) : bounds, { className: 'svg-map' }).addTo(map);
      fetch('/api/svg?url=' + encodeURIComponent(cfg.svgPath)).then((r) => r.text()).then((txt) => {
        if (mapId !== id) return;
        svgEl.innerHTML = txt;
        const root = svgEl.children[0];
        if (!root) return;
        svgEl.setAttribute('viewBox', root.getAttribute('viewBox'));
        for (const g of root.children) {
          if (g.nodeName !== 'g' || !g.id) continue;
          if (g.id === cfg.svgLayer || (g.dataset && g.dataset.keepWithGroup === cfg.svgLayer)) g.classList.add('base-layer');
          else g.classList.add('hidden-layer', 'overlay-layer');
        }
        setFloor(ui.map.floor ?? null);
      }).catch(() => toast('Не удалось загрузить схему карты'));
    }
    map.fitBounds(bounds);

    for (const [k] of allLayers()) {
      groups[k] = L.layerGroup();
      if (layersState()[k]) groups[k].addTo(map);
    }

    for (const e of m.extracts) {
      const g = e.faction === 'pmc' ? 'pmc' : e.faction === 'scav' ? 'scav' : 'shared';
      const color = { pmc: '#7fc06b', scav: '#e3c94f', shared: '#b58be0' }[g];
      addMarker(g, e.position, color, `<b>${esc(e.name)}</b><br>Выход: ${{ pmc: 'ЧВК', scav: 'Дикий', shared: 'общий / совместный' }[g]}`, { size: 24, text: 'door-open', label: e.name, search: e.name + ' выход' });
    }
    for (const t of m.transits) addMarker('transits', t.position, '#5fd0d6', `<b>${esc(t.name)}</b><br>Переход на: ${esc(mapName(t.to))}`, { size: 24, text: 'arrow-left-right', label: t.name });
    for (const l of m.locks) {
      const it = item(l.key);
      addMarker('keys', l.position, '#c9c9c9', `<b>${esc(it.n)}</b><br>${iconImg(it, 'icon sm')} ${rub(fleaPrice(it))}${l.power ? '<br>' + ic('zap', 'sm') + ' нужно электричество' : ''}`, { size: 18, text: 'key-round', search: it.n + ' ' + (it.s || ''), label: it.n });
    }
    for (const h of m.hazards) {
      if (h.position) addMarker('hazards', h.position, '#d9433a', `<b>${esc(h.name || h.hazardType)}</b>`, { size: 18, text: 'triangle-alert', search: (h.name || h.hazardType || '') + ' опасн' });
      addOutline('hazards', h.outline, '#d9433a');
    }
    for (const b of m.bosses) {
      const mob = B.mobs[b.mob];
      for (const l of b.locs) {
        if (!l.pos) continue;
        addMarker('bosses', l.pos, '#e0534a', `<b>${esc(mob ? mob.name : b.mob)}</b><br>Шанс появления: ${Math.round(b.chance * 100)}%<br>${esc(l.name)} (${Math.round((l.chance || 0) * 100)}%)`, { size: 26, text: 'skull', search: (mob ? mob.name : b.mob) + ' босс ' + l.name, label: mob ? mob.name : b.mob });
      }
    }
    // мелких точек бывают тысячи — рисуем их на canvas, это намного быстрее DOM-маркеров
    const dotOn = (g, p, color, popup, r = 4, txt = '', label = '') => {
      const c = L.circleMarker(pos(p), { renderer: canvas, radius: r, color: '#000', weight: 1, fillColor: color, fillOpacity: 0.9 })
        .bindPopup(popup).addTo(groups[g]);
      counts[g] = (counts[g] || 0) + 1;
      if (txt) sidx.push({ txt: txt.toLowerCase(), label: label || txt, g, p, ref: c });
      return c;
    };
    const SIDE_RU = { pmc: 'ЧВК', scav: 'Дикие', all: 'все' };
    for (const s of m.spawns) dotOn('spawns', s.position, '#eeeeee', `Спавн: ${esc((s.sides || []).map((x) => SIDE_RU[x] || x).join(', '))}`);
    for (const c of m.containers) {
      const nm = B.containerNames[c.c] || 'Контейнер';
      dotOn('c_' + c.c, c.position, contColor(nm), `<b>${esc(nm)}</b>`, 4.5, nm);
    }
    for (const s of m.stationary) dotOn('stationary', s.position, '#9a9a9a', 'Станковый пулемёт', 5);
    for (const s of m.snipers || []) dotOn('snipers', s.position, '#d36bd3', '<b>Снайпер-Дикий</b><br>Стоит на возвышенности и стреляет издалека', 6, 'снайпер');
    for (const w of m.switches || []) dotOn('switches', w.position, '#f2a541', `<b>Рубильник / кнопка</b><br><span class="muted small">${esc(w.name.replace(/_/g, ' ').slice(0, 60))}</span>`, 5.5, 'рубильник кнопка', 'Рубильник');
    const loosePopup = (l) => `<b>Здесь может лежать</b><div class="loose-list">${l.items.map((id) => { const it = item(id); return `<div class="row small">${iconImg(it, 'icon sm')}<span class="grow">${esc(it.n)}</span><b class="price">${kRub(bestValue(it))}</b></div>`; }).join('')}</div>`;
    for (const l of m.loose || []) {
      const lays = [...new Set((l.gs || []).map((g) => LOOT_LAYER[g]).filter(Boolean))];
      if (!lays.length) lays.push('l_other');
      const names = l.items.map((id) => { const it = item(id); return it.n + ' ' + (it.s || ''); }).join(' | ');
      const top = item(l.items[0]);
      for (const g of lays) dotOn(g, l.position, (LAYERS.find((x) => x[0] === g) || [])[2], () => loosePopup(l), 4.5, names, top.n);
    }
    for (const lab of cfg.labels || []) {
      const p = { x: lab.position[0], z: lab.position[1], y: lab.position[2] ?? (lab.top !== undefined ? (lab.top + lab.bottom) / 2 : undefined) };
      const size = Math.max(10, Math.min(18, (lab.size || 100) / 8));
      const mk = L.marker(pos(p), { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0],
        html: `<div class="map-label" style="font-size:${size}px;transform:translate(-50%,-50%) rotate(${lab.rotation || 0}deg)">${esc(lab.text)}</div>` }) });
      mk.addTo(groups.labels);
      sidx.push({ txt: String(lab.text).toLowerCase(), label: lab.text, g: 'labels', p, ref: mk });
    }
    questMarkers();
    drawCustom();
    drawSquad();

    map.on('mousemove', (e) => { const c = $('#coords'); if (c) c.textContent = `x ${e.latlng.lng.toFixed(0)}  z ${e.latlng.lat.toFixed(0)}`; });
    map.on('contextmenu', (e) => addCustomPrompt(e.latlng));
    map.on('click', (e) => { if (ruler) rulerAdd(e.latlng); });
    map.on('dragstart', () => { ui.map.follow = false; renderFollowBtn(); });
    map.on('zoomend moveend', refreshFloorFade);
    map.on('layeradd', () => setTimeout(refreshFloorFade, 0));
    const f = ui.map.focus && mapGroup(id).includes(ui.map.focus.mapId) ? ui.map.focus : null;
    if (f) { ui.map.focus = null; ui.map.follow = false; renderFollowBtn(); }
    drawPlayer(true);
    renderFloors();
    if (f) {
      if (f.layer && !layersState()[f.layer]) toggleLayer(f.layer);
      if (f.p.y !== undefined && cfg.layers) setFloor(floorFor(f.p));
      map.setView(pos(f.p), (cfg.minZoom || 1) + 2.5, { animate: false });
      flash(f.p);
    }
    renderLayerList();
  }

  function drawCustom() {
    if (!groups.custom) return;
    groups.custom.clearLayers();
    counts.custom = 0; sidx = sidx.filter((e) => e.g !== 'custom');
    for (const mk of (S.progress.markers[mapId] || [])) {
      const m = addMarker('custom', mk, mk.color || '#4fb3ff', `<b>${esc(mk.text || 'Метка')}</b><br><button class="small" data-act="delMarker" data-id="${esc(mk.id)}">Удалить</button>`, { size: 22, text: 'star', label: mk.text });
      m.on('popupopen', (ev) => {
        const btn = ev.popup.getElement().querySelector('[data-act=delMarker]');
        if (btn) btn.onclick = () => {
          const list = (S.progress.markers[mapId] || []).filter((x) => x.id !== mk.id);
          setProgress([{ section: 'markers', key: mapId, value: list.length ? list : null }]);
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
    const nameOf = (by) => (by === q.me ? 'Вы' : ((q.members.find((m) => m.id === by) || {}).name || 'Боец'));
    for (const mem of q.members) {
      if (!mem.pos || !here.includes(mem.mapId)) continue;
      const ago = mem.posTime ? agoText(mem.posTime) : '';
      const mk = L.marker(pos(mem.pos), { icon: squadArrow(mem.color, mem.pos.r, mem.name), zIndexOffset: 1500 })
        .bindPopup(`<b>${esc(mem.name)}</b><br>Позиция по скриншоту${ago ? ', ' + esc(ago) : ''}<br><span class="muted">высота ${mem.pos.y.toFixed(1)}</span>`)
        .addTo(groups.squad);
      markersMeta.push({ m: mk, p: mem.pos }); squadMeta.push(mk); counts.squad++;
      sidx.push({ txt: mem.name.toLowerCase() + ' отряд', label: mem.name, g: 'squad', p: mem.pos, ref: mk });
    }
    for (const mk of q.marks) {
      if (!here.includes(mk.mapId)) continue;
      const m = addMarker('squad', mk, colorOf(mk.by), `<b>${esc(mk.text || 'Метка отряда')}</b><br><span class="muted">поставил(а): ${esc(nameOf(mk.by))}</span>${mk.mine ? `<br><button class="small" data-act="sqDelMark" data-id="${esc(mk.id)}">Удалить</button>` : ''}`, { size: 22, text: 'flag', label: (mk.text || 'Метка') + ' · ' + nameOf(mk.by) });
      squadMeta.push(m);
    }
    refreshFloorFade();
  }

  function addCustomPrompt(latlng) {
    const sq = S.squad && S.squad.active;
    const html = `<div style="display:flex;flex-direction:column;gap:6px;min-width:200px"><b>Новая метка</b>
      <input id="mkText" placeholder="Например: тайник, ключ, засада" maxlength="60">
      ${sq ? `<label class="row small"><input type="checkbox" id="mkSquad" checked> ${ic('users', 'sm')} Показать отряду</label>` : ''}
      <div class="row">${['#4fb3ff', '#7fc06b', '#e3c94f', '#e0534a', '#b58be0'].map((c, i) => `<label><input type="radio" name="mkc" value="${c}" ${i === 0 ? 'checked' : ''}><span class="dot" style="background:${c}"></span></label>`).join('')}</div>
      <button class="primary" id="mkSave">Сохранить</button></div>`;
    const popup = L.popup().setLatLng(latlng).setContent(html).openOn(map);
    const el = popup.getElement();
    const input = el.querySelector('#mkText');
    setTimeout(() => input.focus(), 50);
    const save = () => {
      const color = (el.querySelector('input[name=mkc]:checked') || {}).value;
      const last = (S.raid.positions || []).slice(-1)[0];
      const mk = { id: Date.now().toString(36), x: latlng.lng, z: latlng.lat, y: last ? last.position.y : undefined, text: input.value.trim(), color };
      const toSquad = el.querySelector('#mkSquad');
      if (toSquad && toSquad.checked) {
        api('/api/squad', { type: 'mark', mapId, x: mk.x, z: mk.z, y: mk.y, text: mk.text })
          .then(() => toast('Метка отправлена отряду', 'flag', 1800)).catch((e) => toast(e.message));
        map.closePopup();
        return;
      }
      setProgress([{ section: 'markers', key: mapId, value: [...(S.progress.markers[mapId] || []), mk] }]);
      map.closePopup();
    };
    el.querySelector('#mkSave').onclick = save;
    input.onkeydown = (e) => { if (e.key === 'Enter') save(); };
  }

  function renderFloors() {
    const box = $('#floors');
    if (!box) return;
    if (!cfg || !cfg.layers || !cfg.layers.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<button data-floor="null" class="${ui.map.floor === null || ui.map.floor === undefined ? 'on' : ''}">Земля</button>` +
      cfg.layers.map((l, i) => (l.svgLayer || l.tilePath) ? `<button data-floor="${i}" class="${ui.map.floor === i ? 'on' : ''}">${esc(FLOOR_RU[l.name] || l.name)}</button>` : '').join('');
    box.onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      setFloor(b.dataset.floor === 'null' ? null : Number(b.dataset.floor));
    };
  }

  function toggleLayer(k) {
    if (!groups[k] && map) return;
    const st = layersState();
    st[k] = !st[k];
    localStorage.setItem('rb_layers', JSON.stringify(st));
    if (map && groups[k]) { if (st[k]) groups[k].addTo(map); else groups[k].remove(); }
    if (k === 'trail') drawPlayer(false);
  }

  return {
    LAYERS, LAYER_IC, build, search, goto, rulerToggle, setAll, renderLayerList, rulerOn: () => !!ruler, zoom: (d) => map && (d > 0 ? map.zoomIn() : map.zoomOut()), drawPlayer, toggleLayer, layersState, setFloor,
    current: () => mapId, alive: () => !!map && document.body.contains(map.getContainer()),
    drawSquad: () => { if (map) drawSquad(); },
    refreshQuests: () => { if (!map) return; groups.quests.clearLayers(); markersMeta = markersMeta.filter((x) => x.m._map); questMarkers(); drawCustom(); refreshFloorFade(); },
    centre: () => { ui.map.follow = true; drawPlayer(true); },
    invalidate: () => map && map.invalidateSize(),
  };
})();
const FLOOR_RU = {
  '2nd Floor': '2 этаж', '3rd Floor': '3 этаж', '4th Floor': '4 этаж', '5th Floor': '5 этаж', Underground: 'Подземка',
  Bunkers: 'Бункеры', Tunnels: 'Тоннели', Garage: 'Гараж', 'Second Level': '2 уровень', Technical: 'Техэтаж',
};

// ---------- общие куски интерфейса ----------
const NAV = [
  ['overview', 'compass', 'Обзор', 'Рейд'], ['map', 'map', 'Карта'], ['squad', 'users', 'Отряд'], ['quests', 'scroll-text', 'Квесты'], ['keys', 'key-round', 'Ключи для квестов'], ['traders', 'store', 'Торговцы'],
  ['items', 'coins', 'Цены', 'Лут'], ['tiers', 'medal', 'Тир-лист лута'], ['needed', 'backpack', 'Нужно найти'], ['hideout', 'house', 'Убежище'], ['kappa', 'trophy', 'Каппа'],
  ['guide', 'graduation-cap', 'Гид новичка', 'Справка'], ['bosses', 'skull', 'Боссы'], ['ammo', 'crosshair', 'Патроны'], ['builder', 'wrench', 'Сборка оружия'],
  ['settings', 'settings', 'Настройки', ''],
];
// Заголовок и пояснение для каждой страницы — чтобы новичку было понятно, что это и зачем.
const PAGES = {
  overview: ['compass', 'Обзор', 'С чего начать рейд: на какой карте больше всего ваших задач, что взять с собой и где выходы.'],
  squad: ['users', 'Отряд', 'Играете с друзьями? Создайте отряд и отправьте им код — вы увидите друг друга на карте (по скриншотам PrtScn), общие квесты и метки.'],
  builder: ['wrench', 'Сборка оружия', 'Соберите оружие из настоящих деталей: что куда ставится, как меняются отдача и эргономика и сколько стоит сборка.'],
  quests: ['scroll-text', 'Квесты', 'Все задания торговцев. Взятые в игре квесты отмечаются сами по логам. Раскройте квест, чтобы увидеть цели и отметить прогресс.'],
  items: ['coins', 'Цены предметов', 'Сколько стоит предмет на барахолке и у торговцев, и нужен ли он для квестов, убежища или Каппы. Продавать или оставить — видно сразу.'],
  keys: ['key-round', 'Ключи для квестов', 'Какие ключи нужны для ваших квестов, сколько стоят и где дверь. Отмечайте, сколько ключей уже лежит в схроне — тогда не купите лишний.'],
  traders: ['store', 'Торговцы', 'Когда у торговца обновятся товары и сколько его квестов вы уже сделали. Нажмите на торговца, чтобы увидеть его квесты.'],
  tiers: ['medal', 'Тир-лист лута', 'Что брать в рюкзак в первую очередь. S — самое ценное за одну клетку инвентаря, D — почти ничего не стоит. Цена — лучшая из барахолки и торговцев.'],
  needed: ['backpack', 'Нужно найти', 'Список всего, что нужно для ваших квестов и убежища. Метка FIR — предмет должен быть найден в рейде, купленный не подойдёт.'],
  hideout: ['house', 'Убежище', 'Укажите текущий уровень каждого модуля — список «Нужно найти» сам посчитает, что ещё нужно для следующих уровней.'],
  kappa: ['trophy', 'Каппа', 'Самый ценный контейнер игры. Нужно выполнить квесты для Каппы и сдать Коллекционеру предметы ниже. Нажмите на предмет, когда он у вас.'],
  guide: ['graduation-cap', 'Гид новичка', 'Коротко о главном в Таркове и о том, как Raid Buddy помогает в каждом рейде.'],
  bosses: ['skull', 'Боссы', 'Кто где появляется, с каким шансом, и чем опасен. Если видите босса — лучше обойти, если вы только начинаете.'],
  ammo: ['crosshair', 'Патроны', 'Пробитие и урон патронов. Цифры 1–6 — шанс пробить броню этого класса: зелёный — пробивает уверенно, красный — почти никогда.'],
  settings: ['settings', 'Настройки', 'Папки игры, горячие клавиши, телефон и обновления.'],
};
const pageHead = (k) => { const p = PAGES[k]; return p ? `<div class="page-head"><div class="hicon">${ic(p[0], 'lg')}</div><div><h1>${p[1]}</h1><p>${p[2]}</p></div></div>` : ''; };
function renderNav() {
  const act = B ? Object.values(B.tasks).filter((t) => taskStatus(t.id) === 'active').length : 0;
  $('#nav').innerHTML = `<div class="logo"><img src="/static/icon.png" alt=""><div><b>RAID BUDDY</b><small>помощник для Таркова</small></div></div>` +
    NAV.map(([k, ico, name, sect]) => `${sect !== undefined ? (sect ? `<div class="sect">${sect}</div>` : '<div class="sect"></div>') : ''}<a href="#${k}" class="${view === k ? 'active' : ''}">${ic(ico)}<span>${name}</span>${k === 'quests' && act ? `<span class="badge">${act}</span>` : ''}${k === 'squad' && S.squad && S.squad.active ? `<span class="badge">${S.squad.members.length + 1}</span>` : ''}</a>`).join('') +
    `<div class="nav-foot">${S.version ? 'v' + esc(S.version) + ' · ' : ''}данные tarkov.dev</div>`;
  const nav = $('#nav'), a = nav.querySelector('a.active');
  if (a && nav.scrollWidth > nav.clientWidth + 4) { // телефон: меню прокручивается вбок
    const target = a.offsetLeft - (nav.clientWidth - a.offsetWidth) / 2;
    nav.scrollLeft = Math.max(0, Math.min(target, nav.scrollWidth - nav.clientWidth));
  }
}

function raidTimer() {
  const r = S.raid;
  if (r.phase !== 'raid' || !r.startedAt || !r.mapId || !B.maps[r.mapId]) return '';
  const total = (B.maps[r.mapId].duration || 0) * 60;
  const left = Math.max(0, total - Math.floor((Date.now() - r.startedAt) / 1000));
  const mm = String(Math.floor(left / 60)).padStart(2, '0'), ss = String(left % 60).padStart(2, '0');
  return `<span class="pill ${left < 300 ? 'warn' : ''}" title="Сколько осталось до конца рейда">${ic('timer', 'sm')} <span class="timer" id="raidTimer">${mm}:${ss}</span></span>`;
}
function updateBanner() {
  const u = S.update;
  if (!u || S.remote) return '';
  if (u.state === 'downloading') return `<span class="pill accent">${ic('download', 'sm')} Обновление ${esc(u.version || '')}: ${u.percent || 0}%</span>`;
  if (u.state === 'ready') return `<button class="small primary" data-act="installUpdate">${ic('refresh-cw', 'sm')} Обновить до ${esc(u.version)}</button>`;
  if (u.state === 'manual') return `<button class="small primary" data-act="url" data-url="${esc(u.url)}">${ic('download', 'sm')} Новая версия ${esc(u.version)}</button>`;
  return '';
}
function updateText() {
  const u = S.update || {};
  return { idle: '', checking: 'Проверяю…', latest: 'У вас последняя версия.', dev: 'Режим разработки — обновления выключены.',
    downloading: `Скачиваю версию ${esc(u.version || '')}: ${u.percent || 0}%`, ready: `Версия ${esc(u.version)} скачана — нажмите «Обновить» вверху или просто перезапустите программу.`,
    manual: `Есть версия ${esc(u.version)} — портативную версию нужно скачать заново.`, error: `Не удалось проверить: ${esc(u.error || '')}` }[u.state] || '';
}
function renderTop() {
  const st = S.status || {};
  const phase = { menu: 'В меню', loading: 'Загрузка рейда', raid: 'В рейде' }[S.raid.phase] || '';
  const mapTxt = S.raid.mapId ? mapName(S.raid.mapId) : 'карта не определена';
  $('#topL').innerHTML = `
    <select id="modeSel" title="Режим игры">
      <option value="regular" ${S.settings.gameMode !== 'pve' ? 'selected' : ''}>PvP</option>
      <option value="pve" ${S.settings.gameMode === 'pve' ? 'selected' : ''}>PvE</option>
    </select>
    <label class="pill hide-m" title="Ваш уровень в игре — от него зависит, какие квесты доступны">Уровень <input id="lvlInput" type="number" min="1" max="79" value="${S.settings.playerLevel}" style="width:58px;padding:2px 6px"></label>
    <span class="pill accent mapPill">${ic(S.raid.phase === 'raid' ? 'crosshair' : 'map', 'sm')} <span class="ell">${phase ? phase + ': ' : ''}${esc(mapTxt)}</span></span>
    ${raidTimer()}
    <span class="pill hide-m" title="Время в Таркове: левое и правое — те же два варианта, что при выборе времени рейда">${ic('clock', 'sm')} <b class="tt1">${tarkovTime(false)}</b><span class="muted">·</span><b class="tt2">${tarkovTime(true)}</b></span>
    <span class="spacer"></span>
    <span class="pill hide-m" title="${esc(st.logsPath || 'Логи игры не найдены')}"><span class="dot ${st.logsFound ? 'good' : 'bad'}"></span>Логи</span>
    <span class="pill hide-m" title="${esc(st.screenshotsPath || '')}"><span class="dot ${st.shotsFound ? 'good' : 'warn'}"></span>Скриншоты</span>
    ${S.remote ? `<span class="pill live pcLink" title="Связь с ПК есть">${ic('wifi', 'sm')} <span class="lbl">связь с ПК</span></span>${IN_APP ? `<button class="icon-btn pcBtn" data-act="appChangePc" title="Подключиться к другому компьютеру">${ic('monitor')}</button>` : ''}` : `${S.phones ? `<span class="pill live hide-m" title="Телефон открыт и получает вашу позицию">${ic('smartphone', 'sm')} телефон на связи</span>` : ''}<a class="icon-btn" href="#guide" title="Гид новичка">${ic('circle-help')}</a>`}
    ${updateBanner()}`;
  $('#modeSel').onchange = (e) => setSettings({ gameMode: e.target.value, autoGameMode: false }).then(() => toast('Режим переключён. Автоопределение по логам выключено, включить можно в настройках.'));
  $('#lvlInput').onchange = (e) => setSettings({ playerLevel: Math.max(1, Math.min(79, Number(e.target.value) || 1)) }).then(() => { buildNeed(); render(); });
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
  const sel = ui.overview.map ? ranks.find((r) => r.map.id === ui.overview.map) : ranks[0];
  const act = activeTasks().length;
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
    plan = `<div class="card"><div class="row"><h2 class="grow">План рейда: ${esc(m.name)}</h2>
      <button data-act="openMap" data-id="${m.id}">Открыть карту</button></div>
      <div class="muted small" style="margin-bottom:10px">Рейд ${m.duration} мин · игроков ${esc(m.players || '?')} ${m.bosses.length ? '· боссы: ' + m.bosses.filter((b) => b.chance > 0).map((b) => `${esc((B.mobs[b.mob] || {}).name || b.mob)} ${Math.round(b.chance * 100)}%`).join(', ') : ''}</div>
      ${p.tasks.length ? '' : `<div class="hint neutral">${ic('info')}<div>Активных задач на этой карте нет. Возьмите квесты у торговцев в игре — они появятся здесь сами. Или отметьте их вручную во вкладке «Квесты».</div></div>`}
      <div class="list">${p.tasks.map(({ t, objs }) => `<div class="li" style="flex-direction:column;align-items:stretch">
        <div class="row"><b class="grow">${esc(t.name)}</b><span class="muted small">${esc(trader(t.trader).name)}</span>${t.kappa ? '<span class="tag kappa">Каппа</span>' : ''}</div>
        ${objs.map((o) => `<div class="obj small">${objIc(o)}<span class="txt">${esc(o.description)}${o.count > 1 ? ` (${objDone(o)}/${o.count})` : ''}</span></div>`).join('')}
      </div>`).join('')}</div>
      ${Object.keys(p.bring).length ? `<h3 style="margin-top:14px">Взять с собой</h3><div class="row">${Object.entries(p.bring).map(([id, n]) => `<span class="pill">${iconImg(item(id), 'icon sm')} ${esc(item(id).s)} ×${n}</span>`).join('')}</div>` : ''}
      ${p.keys.length ? `<h3 style="margin-top:14px">Ключи</h3><div class="row">${p.keys.map((id) => `<span class="pill">${iconImg(item(id), 'icon sm')} ${esc(item(id).n)} <span class="muted">${rub(fleaPrice(item(id)))}</span></span>`).join('')}</div>` : ''}
      <h3 style="margin-top:14px">Выходы</h3>
      <div class="small">${['pmc', 'scav', 'shared'].map((f) => {
        const list = m.extracts.filter((e) => (f === 'shared' ? !['pmc', 'scav'].includes(e.faction) : e.faction === f));
        return list.length ? `<div style="margin-bottom:4px"><b>${{ pmc: 'ЧВК', scav: 'Дикий', shared: 'Общие' }[f]}:</b> ${list.map((e) => esc(e.name)).join(' · ')}</div>` : '';
      }).join('')}</div></div>`;
  }
  const goons = (B.goons || []).filter((g) => g.t && B.maps[g.map]).sort((a, b) => b.t - a.t);
  const top = `<div class="grid cols3" style="margin-bottom:14px">
    <div class="card"><h3>${ic('clock', 'sm')} Время в Таркове</h3>
      <div class="tclock"><div><b class="tt1">${tarkovTime(false)}</b><span>левое</span></div><div><b class="tt2">${tarkovTime(true)}</b><span>правое</span></div></div>
      <div class="muted small">Это два варианта времени, которые игра предлагает перед рейдом. Ночью очень темно — новичку лучше днём (с 6:00 до 21:00).</div></div>
    <div class="card"><h3>${ic('users', 'sm')} Кочевники (Goons)</h3>
      ${goons.length ? `<div class="big-line">${esc(mapName(goons[0].map))}</div><div class="muted small">Видели ${agoText(goons[0].t)} — по сообщениям игроков на tarkov.dev</div>${goons.slice(1, 4).map((g) => `<div class="small">${esc(mapName(g.map))} <span class="muted">${agoText(g.t)}</span></div>`).join('')}`
        : '<div class="muted small">Свежих сообщений нет. Это тройка опасных боссов, которые ходят между Маяком, Берегом, Лесом и Таможней. Слышите тяжёлый бой с пулемётом — лучше уйти.</div>'}</div>
    <div class="card"><h3>${ic('trophy', 'sm')} Каппа</h3>
      <div class="big-line">${kappaDone} / ${kappaTasks.length} <span class="muted small">квестов</span></div>
      <div class="bar"><div style="width:${kappaTasks.length ? (kappaDone / kappaTasks.length * 100) : 0}%"></div></div>
      <div class="muted small" style="margin-top:6px">Предметов «Коллекционера»: ${colGot} / ${colItems}</div>
      <div class="row" style="margin-top:8px"><a class="btn-link" href="#kappa">Открыть ${ic('chevron-right', 'sm')}</a></div></div>
  </div>`;
  return top + `<div class="grid cols2">
    <div class="grid" style="align-content:start">
      <div class="card">
        <h3>Состояние</h3>
        <div class="list small">
          <div><span class="dot ${st.logsFound ? 'good' : 'bad'}"></span> Логи игры: ${st.logsFound ? esc(st.logsPath) : 'не найдены (укажите папку в настройках, если игра уже установлена)'}</div>
          <div><span class="dot ${st.shotsFound ? 'good' : 'warn'}"></span> Папка скриншотов: ${esc(st.screenshotsPath || '')}${st.shotsFound ? '' : st.shotsCustom ? ' (такой папки нет)' : ' (игра создаст её после первого скриншота)'}
            ${S.remote ? '' : `<button class="small ghost inline-btn" data-act="pick" data-v="screenshotsPath">${ic('folder-open', 'sm')} ${st.shotsFound ? 'Изменить' : 'Указать папку'}</button>`}</div>
          <div>Активных квестов: <b>${act}</b> · Каппа-квестов выполнено: <b>${kappaDone}/${kappaTasks.length}</b> · Предметов «Коллекционера»: <b>${colGot}/${colItems}</b></div>
        </div>
        <div class="bar" style="margin-top:8px" title="Прогресс квестов Каппы"><div style="width:${kappaTasks.length ? (kappaDone / kappaTasks.length * 100) : 0}%"></div></div>
      </div>
      <div class="card"><h3>Куда идти: карты по числу ваших задач</h3>
        <div class="list">${ranks.map((r, i) => `<div class="map-rank ${sel && r.map.id === sel.map.id ? 'sel' : ''}" data-act="pickPlan" data-id="${r.map.id}">
          <div class="num">${r.tasks}</div><div class="grow"><b>${esc(r.map.name)}</b><div class="muted small">${r.tasks} ${plural(r.tasks, 'квест', 'квеста', 'квестов')}, ${r.objs} ${plural(r.objs, 'цель', 'цели', 'целей')}</div></div>${i === 0 && r.tasks ? '<span class="tag kappa">лучший выбор</span>' : ''}</div>`).join('')}</div>
      </div>
      <div class="hint">${ic('lightbulb')}<div>
        <b>Как увидеть себя на карте.</b> В рейде нажмите клавишу скриншота (по умолчанию <b>PrtScn</b>). Игра сама пишет координаты в имя файла, а Raid Buddy сразу ставит вашу точку и направление взгляда на карту и выбирает этаж.
        Чтобы окно быстрого поиска (<b>${esc(keyName(S.settings.hotkeySearch))}</b>) было поверх игры, включите в игре режим экрана <b>«Без рамки»</b>.
        Квесты подхватываются из логов игры, когда вы берёте или сдаёте их у торговца.
      </div></div>
    </div>
    <div>${plan}</div>
  </div>`;
}

// ---------- Карта ----------
function viewMap() {
  const maps = Object.values(B.maps).filter((m) => m.cfg && !/tutorial/.test(m.nn));
  const cur = ui.map.mapId || S.raid.mapId || S.settings.lastMapId || (maps.find((m) => m.nn === 'customs') || maps[0]).id;
  ui.map.mapId = cur;
  return `<div class="mapwrap">
    <div id="leaflet"></div>
    <div class="maptools">
      <select id="mapSel">${maps.map((m) => `<option value="${m.id}" ${m.id === cur ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
      ${B.maps[cur] && B.maps[cur].cfg && B.maps[cur].cfg.tilePath && B.maps[cur].cfg.svgPath ? `<button data-act="mapStyle" title="Переключить вид карты">${ic('layers', 'sm')} ${S.settings.mapStyle === 'sat' ? 'Схема' : 'Спутник'}</button>` : ''}
      <button data-act="centre" id="followBtn" class="${ui.map.follow ? 'on' : ''}" title="Держать карту на вашей позиции">${ic('locate-fixed', 'sm')} За мной</button>
      <button data-act="ruler" id="rulerBtn" title="Линейка: кликайте по карте, чтобы измерить расстояние в метрах">${ic('ruler', 'sm')} Линейка</button>
      <button data-act="mapFull" title="Карта на весь экран">${ic('maximize', 'sm')}</button>
      <button data-act="toggleSide" title="Слои и поиск по карте">${ic('layers', 'sm')} Слои</button>
    </div>
    <div class="floors" id="floors"></div>
    <div class="zoombox"><button data-act="zoomIn" title="Приблизить">${ic('plus')}</button><button data-act="zoomOut" title="Отдалить">${ic('minus')}</button></div>
    <div class="map-empty" id="mapEmpty">${ic('camera')}<div><b>Где я?</b> В рейде нажмите <kbd>PrtScn</kbd> — через секунду здесь появится ваша точка и направление взгляда${S.remote ? '' : ', а на телефоне — то же самое'}.</div></div>
    <div class="mapside ${ui.map.side ? '' : 'hidden'}" id="mapside">
      <div><label class="search" style="display:block">${ic('search', 'sm')}<input id="mapSearch" placeholder="Найти: выход, ключ, предмет, место…" value="${esc(ui.map.q)}" style="width:100%"></label><div id="mapSearchRes" class="msr"></div></div>
      <div id="layerList"></div>
      <div class="hint neutral small">${ic('info', 'sm')}<div><b>PrtScn</b> в игре — показать, где вы.<br>${S.remote ? 'Долгое нажатие' : 'Правая кнопка мыши'} по карте — своя метка.<br><b>Линейка</b> — сколько метров до выхода.</div></div>
      <div id="mapRaidInfo"></div>
    </div>
    <div class="coords" id="coords"></div>
  </div>`;
}
function renderFollowBtn() { const b = $('#followBtn'); if (b) b.classList.toggle('on', ui.map.follow); }
function renderMapInfo() {
  const box = $('#mapRaidInfo'); if (!box) return;
  const m = B.maps[ui.map.mapId]; if (!m) return;
  const plan = raidPlan(mapGroup(m.id));
  const q = S.squad;
  const mates = q && q.active ? q.members.filter((x) => mapGroup(m.id).includes(x.mapId)) : [];
  box.innerHTML = `${mates.length ? `<div class="legend-sect">Отряд на этой карте</div>${mates.map((x) => `<div class="small row"><span class="dot" style="background:${x.color}"></span><b>${esc(x.name)}</b><span class="muted">${x.posTime ? esc(agoText(x.posTime)) : 'позиции нет'}</span></div>`).join('')}` : ''}<div class="legend-sect">Ваши задачи здесь</div>${plan.tasks.length ? plan.tasks.map(({ t, objs }) => `<div class="small" style="margin-bottom:8px"><b>${esc(t.name)}</b>${objs.map((o) => `<div class="obj"><input type="checkbox" data-obj="${o.id}" data-count="${o.count || 1}" ${objComplete(o) ? 'checked' : ''}><span class="txt">${esc(o.description)}</span></div>`).join('')}</div>`).join('') : '<div class="muted small">Нет активных задач на этой карте.</div>'}
    <div class="legend-sect">Боссы</div>${m.bosses.filter((b) => b.chance > 0).map((b) => `<div class="small">${ic('skull', 'sm')} ${esc((B.mobs[b.mob] || {}).name || b.mob)} — ${Math.round(b.chance * 100)}%</div>`).join('') || '<div class="muted small">нет</div>'}`;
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
      ? res.map((r) => `<div class="msr-i" data-act="mapGo" data-i="${r.i}"><span class="sw" style="background:${r.color || '#888'}">${ic(r.ic)}</span><span class="grow">${esc(r.label)}</span><span class="muted small">${esc(r.layer)}</span></div>`).join('')
      : '<div class="muted small" style="padding:6px">Ничего не нашлось на этой карте</div>';
  };
  ms.oninput = runSearch;
  ms.onkeydown = (e) => { if (e.key === 'Enter') { const first = $('#mapSearchRes .msr-i'); if (first) first.click(); } };
  if (ui.map.q) runSearch();
  $('#mapside').addEventListener('toggle', (e) => { const d = e.target; if (d.dataset && d.dataset.sect) { ui.map.open = ui.map.open || {}; ui.map.open[d.dataset.sect] = d.open; } }, true);
  $('#mapside').onchange = (e) => {
    const l = e.target.dataset.layer;
    if (l) { MapView.toggleLayer(l); MapView.renderLayerList(); }
    const o = e.target.dataset.obj;
    if (o) setProgress([{ section: 'objectives', key: o, value: e.target.checked ? Number(e.target.dataset.count) : null }]);
  };
}

// ---------- Отряд ----------
const PHASE_RU = { menu: 'в меню', loading: 'загружается в рейд', raid: 'в рейде' };
function sqTyping() { const a = document.activeElement; return !!(a && /^sq/.test(a.id || '')); }
function viewSquad() {
  const q = S.squad || { active: false };
  const how = `<div class="card"><h3 class="card-title">${ic('info')} Как это работает</h3>
    <div class="howto">
      <div class="n">1</div><div>Один создаёт отряд и отправляет код друзьям (в Discord или Telegram). Остальные вводят код здесь же. У всех должен быть Raid Buddy.</div>
      <div class="n">2</div><div>В рейде каждый жмёт <kbd>PrtScn</kbd> — позиция появляется на карте у всех. Цвет стрелки — цвет друга.</div>
      <div class="n">3</div><div>Правая кнопка мыши по карте → «Показать отряду» — метка появится у всех (например, «лут тут», «снайпер»).</div>
      <div class="n">4</div><div>Внизу видно общие квесты: их удобно делать вместе.</div>
    </div>
    <div class="muted small">Своего сервера у Raid Buddy нет: сообщения идут через бесплатные публичные серверы-посредники, но зашифрованы кодом отряда — без кода их никто не прочитает. Передаётся только имя, карта, позиция по скриншоту, уровень и список взятых квестов.</div></div>`;
  if (!q.active) {
    if (S.remote) return `<div class="card">${ic('users')} Создать отряд или войти в него можно в приложении на компьютере. Когда вы в отряде, друзья будут видны и здесь, на карте телефона.</div>${how}`;
    return `<div class="grid cols2">
      <div class="card"><h3 class="card-title">${ic('user-plus')} Создать отряд</h3>
        <p class="muted small" style="margin-top:0">Получите код и отправьте его друзьям.</p>
        <label class="col small">Ваше имя в отряде<input id="sqName" maxlength="24" value="${esc(S.settings.squadName || '')}" placeholder="Ник в игре"></label>
        <button class="primary" style="margin-top:12px" data-act="sqCreate">${ic('users', 'sm')} Создать отряд</button></div>
      <div class="card"><h3 class="card-title">${ic('link')} Войти по коду</h3>
        <p class="muted small" style="margin-top:0">Друг уже создал отряд? Вставьте его код.</p>
        <label class="col small">Код отряда<input id="sqCode" maxlength="20" placeholder="ABCD-EFGH-JKLM" style="text-transform:uppercase;letter-spacing:2px"></label>
        <label class="col small" style="margin-top:8px">Ваше имя в отряде<input id="sqName2" maxlength="24" value="${esc(S.settings.squadName || '')}" placeholder="Ник в игре"></label>
        <button class="primary" style="margin-top:12px" data-act="sqJoin">${ic('send', 'sm')} Войти</button></div>
    </div><div style="margin-top:14px">${how}</div>`;
  }
  const me = { id: q.me, name: S.settings.squadName || 'Вы', color: '#ffd75e', mapId: S.raid.mapId, phase: S.raid.phase, level: S.settings.playerLevel,
    tasks: Object.keys(S.progress.tasks).filter((id) => S.progress.tasks[id] === 'active' && !isDeferred(id)), mode: S.settings.gameMode === 'pve' ? 'pve' : 'regular',
    pos: (S.raid.positions || []).length ? 1 : null, posTime: ((S.raid.positions || []).slice(-1)[0] || {}).time, self: true };
  const all = [me, ...q.members];
  // общие квесты: взяты хотя бы у двоих
  const byTask = {};
  for (const m of all) for (const id of m.tasks || []) if (B.tasks[id]) (byTask[id] = byTask[id] || []).push(m);
  const common = Object.entries(byTask).filter(([, ms]) => ms.length > 1).sort((a, b) => b[1].length - a[1].length);
  const link = q.links ? `<span class="pill live">${ic('wifi', 'sm')} связь есть</span>` : `<span class="pill warn">${ic('wifi', 'sm')} подключаюсь…</span>`;
  const memberCard = (m) => {
    const onMap = m.mapId && B.maps[m.mapId] ? B.maps[m.mapId].name : null;
    const myTasksHere = m.mapId ? (m.tasks || []).filter((id) => B.tasks[id] && objOnMapsAny(B.tasks[id], mapGroup(m.mapId))).length : 0;
    return `<div class="card sq-member" style="border-color:${m.color}55">
      <div class="row"><span class="sq-dot" style="background:${m.color}"></span><b class="grow">${esc(m.name)}${m.self ? ' <span class="muted small">(вы)</span>' : ''}</b>${m.level ? `<span class="pill">ур. ${m.level}</span>` : ''}</div>
      <div class="small" style="margin-top:8px">${ic(m.phase === 'raid' ? 'crosshair' : 'map', 'sm')} ${esc(PHASE_RU[m.phase] || 'в меню')}${onMap ? `: <b>${esc(onMap)}</b>` : ''}</div>
      <div class="small muted">${ic('map-pin', 'sm')} ${m.posTime ? 'позиция ' + esc(agoText(m.posTime)) : 'позиции пока нет — PrtScn в рейде'}</div>
      <div class="small muted">${ic('scroll-text', 'sm')} квестов в работе: ${(m.tasks || []).length}${myTasksHere ? `, на этой карте: ${myTasksHere}` : ''}</div>
      ${!m.self && m.mode !== (S.settings.gameMode === 'pve' ? 'pve' : 'regular') ? `<div class="small warn">${ic('triangle-alert', 'sm')} играет в ${m.mode === 'pve' ? 'PvE' : 'PvP'}</div>` : ''}
      ${!m.self && m.pos && m.mapId ? `<button class="small" style="margin-top:8px" data-act="sqShow" data-id="${esc(m.id)}">${ic('locate-fixed', 'sm')} Показать на карте</button>` : ''}
    </div>`;
  };
  return `<div class="card sq-head">
      <div class="row"><div class="grow"><div class="muted small">Код отряда — отправьте друзьям</div><div class="sq-code">${esc(q.code)}</div></div>
        ${S.remote ? '' : `<button data-act="sqCopy">${ic('copy', 'sm')} Скопировать</button>`}${link}</div>
      ${S.remote ? '' : `<div class="row" style="margin-top:12px"><label class="row small">Ваше имя: <input id="sqRename" maxlength="24" value="${esc(S.settings.squadName || '')}" placeholder="Ник в игре" style="width:180px"></label>
        <span class="spacer"></span><button class="small" data-act="sqLeave">${ic('log-out', 'sm')} Выйти из отряда</button></div>`}
    </div>
    <div class="grid cols3" style="margin-top:14px">${all.map(memberCard).join('')}
      ${q.members.length ? '' : `<div class="card sq-wait">${ic('users')}<div><b>Ждём друзей</b><div class="muted small">Они появятся здесь через несколько секунд после того, как введут код.</div></div></div>`}
    </div>
    <div class="card" style="margin-top:14px"><h3 class="card-title">${ic('swords')} Общие квесты</h3>
      ${common.length ? common.map(([id, ms]) => { const t = B.tasks[id]; return `<div class="row sq-task"><div class="grow"><b>${esc(t.name)}</b> <span class="muted small">${esc(trader(t.trader).name)}${t.map ? ' · ' + esc(mapName(t.map)) : ''}</span></div>
        <div class="row" style="gap:4px">${ms.map((m) => `<span class="pill" style="border-color:${m.color};color:${m.color}">${esc(m.self ? 'вы' : m.name)}</span>`).join('')}</div></div>`; }).join('')
        : '<div class="muted small">Пока нет квестов, взятых у двоих и больше.</div>'}
    </div>
    ${q.marks.length ? `<div class="card" style="margin-top:14px"><h3 class="card-title">${ic('flag')} Метки отряда</h3>${q.marks.map((mk) => `<div class="row small" style="margin-bottom:4px"><span class="sq-dot" style="background:${mk.mine ? '#ffd75e' : ((q.members.find((x) => x.id === mk.by) || {}).color || '#888')}"></span><b>${esc(mk.text || 'Метка')}</b><span class="muted">${esc(mapName(mk.mapId))} · ${esc(agoText(mk.time))}</span><span class="spacer"></span><button class="small" data-act="sqMarkGo" data-id="${esc(mk.id)}">${ic('map-pin', 'sm')} На карте</button>${mk.mine ? `<button class="small ghost" data-act="sqDelMark" data-id="${esc(mk.id)}">${ic('x', 'sm')}</button>` : ''}</div>`).join('')}</div>` : ''}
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
  list.sort((a, b) => a.t.lvl - b.t.lvl || a.t.name.localeCompare(b.t.name));
  const tabs = [['active', 'Активные'], ['available', 'Доступные'], ['locked', 'Закрытые'], ['deferred', 'Отложенные'], ['done', 'Выполненные'], ['all', 'Все']];
  return `<div class="row" style="margin-bottom:12px">
      <div class="tabs" style="margin:0">${tabs.map(([k, n]) => `<button data-act="qStatus" data-v="${k}" class="${f.status === k ? 'on' : ''}">${n}${counts[k] !== undefined ? ` <span class="muted">${counts[k]}</span>` : ''}</button>`).join('')}</div>
      <span class="spacer"></span>
      <label class="search">${ic('search', 'sm')}<input data-input="qSearch" placeholder="Поиск квеста или цели…" value="${esc(f.q)}" style="width:260px"></label>
    </div>
    <div class="row" style="margin-bottom:12px">
      <select data-input="qTrader"><option value="">Все торговцы</option>${traders.map((t) => `<option value="${t.id}" ${f.trader === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <select data-input="qMap"><option value="">Все карты</option>${maps.map((m) => `<option value="${m.id}" ${f.map === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
      <label class="row"><input type="checkbox" data-input="qKappa" ${f.kappa ? 'checked' : ''}> Только для Каппы</label>
      <span class="muted small">Показано: ${list.length}</span>
    </div>
    <div class="list">${list.slice(0, 300).map(({ t, st }) => taskCard(t, st)).join('')}</div>`;
}
function taskCard(t, st) {
  const open = ui.quests.open[t.id];
  const tr = trader(t.trader);
  const reqNames = t.req.map((r) => B.tasks[r.task] ? `${esc(B.tasks[r.task].name)}${(r.status || []).includes('complete') ? '' : ' (взят)'}` : '').filter(Boolean);
  return `<div class="task st-${st} ${open ? 'open' : ''}">
    <div class="head" data-act="qToggle" data-id="${t.id}">
      <img src="${esc(tr.img || '')}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
      <div class="grow"><div class="name"><b>${esc(t.name)}</b></div>
        <div class="muted small">${esc(tr.name)} · ур. ${t.lvl}${t.map ? ' · ' + esc(mapName(t.map)) : ''} · ${STATUS_RU[st]}</div></div>
      ${isDeferred(t.id) ? `<span class="tag">${ic('pause', 'sm')} отложен</span>` : ''}${t.kappa ? '<span class="tag kappa">Каппа</span>' : ''}${t.lk ? '<span class="tag lk">Смотритель</span>' : ''}${ic('chevron-right', 'chev')}
    </div>
    <div class="body">
      ${t.objectives.map((o) => objRow(o)).join('')}
      ${reqNames.length ? `<div class="muted small" style="margin-top:6px">Нужно: ${reqNames.join(', ')}</div>` : ''}
      ${t.rewards.items.length ? `<div class="small" style="margin-top:6px">Награда: ${t.rewards.items.slice(0, 8).map((r) => `${esc(item(r.item).s)}${r.count > 1 ? ' ×' + r.count.toLocaleString('ru-RU') : ''}`).join(', ')}${t.xp ? ` · ${t.xp.toLocaleString('ru-RU')} опыта` : ''}</div>` : ''}
      <div class="row" style="margin-top:10px">
        ${st !== 'active' ? `<button class="small" data-act="qSet" data-id="${t.id}" data-v="active">${ic('plus', 'sm')} Взял</button>` : ''}
        ${st !== 'done' ? `<button class="small primary" data-act="qSet" data-id="${t.id}" data-v="done">${ic('check', 'sm')} Выполнил</button>` : ''}
        ${st !== 'done' && st !== 'failed' ? `<button class="small" data-act="qDefer" data-id="${t.id}" title="Отложенный квест не попадает в план рейда, на карту и в «Ключи для квестов»">${ic(isDeferred(t.id) ? 'play' : 'pause', 'sm')} ${isDeferred(t.id) ? 'Вернуть' : 'Отложить'}</button>` : ''}
        ${S.progress.tasks[t.id] ? `<button class="small" data-act="qSet" data-id="${t.id}" data-v="">Сбросить</button>` : ''}
        ${t.objectives.some((o) => (o.zones || []).length || (o.possibleLocations || []).length) ? `<button class="small" data-act="qMap" data-id="${t.id}">${ic('map-pin', 'sm')} На карте</button>` : ''}
        ${t.wiki ? `<button class="small" data-act="url" data-url="${esc(t.wiki)}">Вики</button>` : ''}
      </div>
    </div></div>`;
}
function objRow(o) {
  const done = objDone(o), cnt = o.count || 1;
  let extra = '';
  const items = (o.items || []).slice(0, 3).map(item);
  if (items.length && ['giveItem', 'plantItem', 'findItem', 'mark'].includes(o.type)) {
    extra = `<div class="row small" style="margin-top:2px">${items.map((it) => `${iconImg(it, 'icon sm')} ${esc(it.s)}`).join(' ')}${(o.items || []).length > 3 ? ` <span class="muted">и ещё ${o.items.length - 3}</span>` : ''}${o.foundInRaid ? ' <span class="tag fir">найдено в рейде</span>' : ''}</div>`;
  }
  const ctl = cnt > 1
    ? `<span class="counter"><button class="small" data-act="oDec" data-id="${o.id}">−</button><span>${done}/${cnt}</span><button class="small" data-act="oInc" data-id="${o.id}" data-count="${cnt}">+</button></span>`
    : `<input type="checkbox" data-act="oCheck" data-id="${o.id}" ${done >= 1 ? 'checked' : ''}>`;
  return `<div class="obj ${done >= cnt ? 'done' : ''}">${ctl}<div>${objIc(o)}<span class="txt">${esc(o.description)}${o.optional ? ' <span class="muted">(необязательно)</span>' : ''}</span>${extra}</div></div>`;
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
  return `${qc ? `<span class="tag quest">квесты ×${qc}</span>` : ''}${hc ? `<span class="tag hide">убежище ×${hc}</span>` : ''}${n.kappa ? '<span class="tag kappa">Каппа</span>' : ''}${fir ? '<span class="tag fir">FIR</span>' : ''}`;
}
function itemRow(it, selId) {
  const slots = (it.w || 1) * (it.h || 1);
  const val = bestValue(it);
  return `<div class="li click ${selId === it.id ? 'sel' : ''}" data-act="itemSel" data-id="${it.id}">
    ${iconImg(it)}
    <div class="grow" style="min-width:0"><div><b>${esc(it.n)}</b></div><div class="row small">${needTags(it.id)}</div></div>
    ${favBtn(it.id)}
    <div style="text-align:right" class="small">
      <div class="price">Барахолка: <b>${fleaPrice(it) ? rub(fleaPrice(it)) : '<span class="muted">нельзя</span>'}</b></div>
      <div class="price">${it.sell ? `${esc(trader(it.sell.tr).name)}: <b>${rub(it.sell.p)}</b>` : ''}</div>
      <div class="price muted">${rub(val / slots)} / слот</div>
    </div></div>`;
}
function itemDetail(it) {
  if (!it) return '<div class="card muted">Выберите предмет, чтобы увидеть подробности.</div>';
  const n = NEED && NEED[it.id];
  const fee = B.flea.fee || [0.05, 0.05];
  const flea = fleaPrice(it);
  return `<div class="card detail">
    <div class="row">${iconImg(it, 'icon lg')}<div class="grow"><h3 style="margin:0">${esc(it.n)}</h3><div class="muted small">${esc(it.s)} · ${it.w}×${it.h} · ${rub(perSlot(it))} за клетку</div></div>${favBtn(it.id)}</div>
    <table class="tbl small" style="margin-top:10px">
      <tr><td>Барахолка (сред. 24ч)</td><td class="price"><b>${flea ? rub(it.avg) : 'нельзя продать'}</b></td></tr>
      ${flea ? `<tr><td>Последняя мин. цена</td><td class="price">${rub(it.low)}</td></tr>
      <tr><td>Изменение за 48ч</td><td class="${it.chg >= 0 ? 'good' : 'bad'}">${pct(it.chg)}</td></tr>
      <tr><td>Барахолка с уровня</td><td>${it.fleaLvl || B.flea.minLevel || 15}</td></tr>
      <tr><td>Чистыми после комиссии ≈</td><td class="price">${rub(flea - flea * (fee[0] || 0.05) - (it.base || 0) * (fee[1] || 0.05))}</td></tr>` : ''}
      <tr><td>Лучший торговец</td><td class="price">${it.sell ? `${esc(trader(it.sell.tr).name)} — <b>${rub(it.sell.p)}</b>` : '—'}</td></tr>
      ${it.buy.length ? `<tr><td>Купить у</td><td>${it.buy.map((b) => `${esc(trader(b.tr).name)} ${b.lvl} ур. — ${rub(b.p)}${b.task ? ' (квест)' : ''}`).join('<br>')}</td></tr>` : ''}
    </table>
    ${it.ammo ? `<div class="small" style="margin-top:8px">Урон <b>${it.ammo.damage}</b>${it.ammo.projectileCount > 1 ? '×' + it.ammo.projectileCount : ''} · Пробитие <b>${it.ammo.penetrationPower}</b> · Урон броне ${it.ammo.armorDamage}% · Скорость ${it.ammo.initialSpeed} м/с</div>` : ''}
    <h3 style="margin-top:12px">История цены (барахолка)</h3>
    <canvas class="chart" id="priceChart"></canvas>
    ${n ? `<h3 style="margin-top:12px">Нужен для</h3><div class="small list">
      ${n.kappa ? '<div><span class="tag kappa">Каппа</span> сдать «Коллекционеру» (найден в рейде)</div>' : ''}
      ${n.quests.map((x) => `<div>${ic('scroll-text', 'sm')} ${esc(B.tasks[x.task].name)} — ×${x.count} ${x.fir ? '<span class="tag fir">FIR</span>' : ''} <span class="muted">${STATUS_RU[x.status]}</span></div>`).join('')}
      ${n.hideout.map((x) => `<div>${ic('house', 'sm')} ${esc(B.stations[x.station].name)} ур. ${x.level} — ×${x.count} ${x.fir ? '<span class="tag fir">FIR</span>' : ''}</div>`).join('')}
    </div>` : '<div class="muted small" style="margin-top:12px">Для ваших оставшихся квестов и убежища не нужен.</div>'}
    <div class="row" style="margin-top:12px">${it.wiki ? `<button class="small" data-act="url" data-url="${esc(it.wiki)}">Вики</button>` : ''}<button class="small" data-act="url" data-url="https://tarkov.dev/item/${esc(it.nn)}">tarkov.dev</button></div>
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
  if (pts.length < 2) { ctx.fillText('Нет данных за 14 дней', 10, 20 * devicePixelRatio); return; }
  const min = Math.min(...pts.map((p) => p.priceMin || p.price)), max = Math.max(...pts.map((p) => p.price));
  const t0 = pts[0].timestamp, t1 = pts[pts.length - 1].timestamp;
  const pad = 30 * devicePixelRatio;
  const X = (t) => pad + (t - t0) / (t1 - t0 || 1) * (W - pad - 6), Y = (v) => H - 16 * devicePixelRatio - (v - min) / (max - min || 1) * (H - 30 * devicePixelRatio);
  ctx.strokeStyle = css.getPropertyValue('--accent'); ctx.lineWidth = 2 * devicePixelRatio; ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(X(p.timestamp), Y(p.price)) : ctx.moveTo(X(p.timestamp), Y(p.price))));
  ctx.stroke();
  ctx.fillText(Math.round(max).toLocaleString('ru-RU'), 2, 12 * devicePixelRatio);
  ctx.fillText(Math.round(min).toLocaleString('ru-RU'), 2, H - 18 * devicePixelRatio);
  ctx.fillText(new Date(t0).toLocaleDateString('ru-RU'), pad, H - 2);
  const end = new Date(t1).toLocaleDateString('ru-RU');
  ctx.fillText(end, W - ctx.measureText(end).width - 4, H - 2);
}
const ITEM_TABS = [['search', 'search', 'Поиск'], ['fav', 'star', 'Избранное'], ['top', 'gem', 'Дороже всего за клетку'], ['keys', 'key-round', 'Ключи'], ['ammo', 'crosshair', 'Патроны']];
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
  return `<div class="split"><div>
    <div class="tabs" style="margin-bottom:10px">${ITEM_TABS.map(([k, ico, n]) => `<button data-act="iTab" data-v="${k}" class="${tab === k ? 'on' : ''}">${ic(ico, 'sm')} ${n}${k === 'fav' && favN ? ` <span class="muted">${favN}</span>` : ''}</button>`).join('')}</div>
    <label class="search" style="display:block;margin-bottom:10px">${ic('search')}<input data-input="iSearch" placeholder="${tab === 'search' ? 'Название предмета: например «видеокарта», «LEDX», «БП»' : 'Фильтр по названию…'}" value="${esc(ui.items.q)}" style="font-size:16px" autofocus></label>
    ${tab === 'fav' && !favN ? `<div class="hint neutral">${ic('star')}<div>Здесь будут предметы, за ценой которых вы следите. Нажмите звёздочку рядом с любым предметом.</div></div>` : ''}
    ${tab === 'search' && ui.items.q.trim().length < 2 ? `<div class="hint">${ic('lightbulb')}<div>Введите хотя бы 2 буквы. Видно цену на барахолке, у торговцев, цену за слот и для каких квестов/убежища предмет нужен.<br><br>Подсказка: в игре нажмите <b>${esc(keyName(S.settings.hotkeySearch))}</b> — откроется маленькое окно поиска поверх игры.</div></div>` : ''}
    <div class="list">${res.map((it) => itemRow(it, ui.items.sel)).join('')}</div>
  </div><div>${itemDetail(sel)}</div></div>`;
}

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
    rows.push({ it, quests, hide, kappa, need, have, fir });
  }
  rows.sort((a, b) => b.need - a.need || a.it.n.localeCompare(b.it.n));
  const tabs = [['all', 'Всё'], ['active', 'Активные квесты'], ['quests', 'Все квесты'], ['hideout', 'Убежище'], ['kappa', 'Каппа']];
  return `<div class="row" style="margin-bottom:12px">
    <div class="tabs" style="margin:0">${tabs.map(([k, n]) => `<button data-act="nScope" data-v="${k}" class="${f.scope === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    <label class="row"><input type="checkbox" data-input="nFir" ${f.fir ? 'checked' : ''}> только «найдено в рейде»</label>
    <label class="row"><input type="checkbox" data-input="nHide" ${f.hideDone ? 'checked' : ''}> скрыть собранное</label>
    <span class="spacer"></span><label class="search">${ic('search', 'sm')}<input data-input="nSearch" placeholder="Фильтр…" value="${esc(f.q)}"></label>
  </div>
  <div class="muted small" style="margin-bottom:8px">Предметов: ${rows.length}. Отмечайте «есть», чтобы не забыть, что уже лежит в схроне. Предметы с пометкой FIR должны быть найдены в рейде — не продавайте их!</div>
  <div class="list">${rows.map((r) => `<div class="li">
    ${iconImg(r.it)}
    <div class="grow" style="min-width:0"><b>${esc(r.it.n)}</b> ${r.fir ? '<span class="tag fir">FIR</span>' : ''}
      <div class="muted small">${[...r.quests.map((x) => ic('scroll-text', 'sm') + ' ' + esc(B.tasks[x.task].name) + ' ×' + x.count), ...r.hide.map((x) => ic('house', 'sm') + ' ' + esc(B.stations[x.station].name) + ' ' + x.level + ' ×' + x.count), r.kappa ? ic('trophy', 'sm') + ' Каппа' : ''].filter(Boolean).join(' · ')}</div></div>
    <div class="price small muted">${rub(fleaPrice(r.it))}</div>
    <span class="counter"><button class="small" data-act="haveDec" data-id="${r.it.id}">−</button><span class="${r.have >= r.need ? 'good' : ''}">${r.have}/${r.need}</span><button class="small" data-act="haveInc" data-id="${r.it.id}">+</button></span>
  </div>`).join('')}</div>`;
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
  const tabs = [['need', 'Нужны'], ['deferred', 'Для отложенных'], ['done', 'Уже не нужны'], ['fav', 'Избранные'], ['all', 'Все']];
  const total = list.filter((k) => k.state === 'need' && !(S.progress.have[k.id] > 0)).reduce((a, k) => a + (ammoPrice(item(k.id)) || 0), 0);
  return `<div class="row" style="margin-bottom:12px">
      <div class="tabs" style="margin:0">${tabs.map(([k, n]) => `<button data-act="kTab" data-v="${k}" class="${f.tab === k ? 'on' : ''}">${n} <span class="muted">${counts[k]}</span></button>`).join('')}</div>
      <span class="spacer"></span>
      <label class="search">${ic('search', 'sm')}<input data-input="kSearch" placeholder="Ключ или квест…" value="${esc(f.q)}" style="width:220px"></label>
    </div>
    ${f.tab === 'need' && total ? `<div class="muted small" style="margin-bottom:8px">Купить все недостающие ключи из списка ≈ <b>${rub(total)}</b>. Не спешите покупать всё сразу: берите ключ, когда дойдёте до квеста.</div>` : ''}
    <div class="list">${list.slice(0, 300).map((k) => {
      const it = item(k.id);
      const have = S.progress.have[k.id] || 0;
      const price = ammoPrice(it);
      const locks = keyLocks(k.id);
      return `<div class="li key-row ${k.state}">
        ${iconImg(it)}
        <div class="grow" style="min-width:0"><div><b>${esc(it.n)}</b> ${have ? `<span class="tag good-tag">${ic('check', 'sm')} в схроне: ${have}</span>` : ''}</div>
          <div class="qchips">${k.tasks.map((t) => { const st = taskStatus(t.id); return `<span class="qchip st-${st}${isDeferred(t.id) ? ' deferred' : ''}" title="${esc(trader(t.trader).name)} · ур. ${t.lvl} · ${STATUS_RU[st]}">${esc(t.name)} <span class="muted">${esc(trader(t.trader).name)}</span></span>`; }).join('')}</div>
          ${k.maps.length ? `<div class="muted small">${ic('map', 'sm')} ${k.maps.map(esc).join(', ')}</div>` : ''}</div>
        <div class="small" style="text-align:right;min-width:96px"><div class="price"><b>${price ? rub(price) : '—'}</b></div><div class="muted">${fleaPrice(it) ? 'барахолка' : it.buy && it.buy.length ? 'у торговца' : 'только найти'}</div></div>
        <span class="counter" title="Сколько таких ключей у вас в схроне"><button class="small" data-act="haveDec" data-id="${k.id}">−</button><span>${have}</span><button class="small" data-act="haveInc" data-id="${k.id}">+</button></span>
        ${locks.length ? `<button class="icon-btn" data-act="keyMap" data-id="${k.id}" title="Показать дверь на карте">${ic('map-pin')}</button>` : ''}
        ${favBtn(k.id)}
      </div>`;
    }).join('') || `<div class="empty">${ic('key-round')}<div>${f.tab === 'need' ? 'Сейчас для ваших квестов ключи не нужны. Возьмите квесты — нужные ключи появятся здесь.' : 'Здесь пусто.'}</div></div>`}</div>`;
}

// ---------- Тир-лист ----------
const TIER_CATS = [['all', 'Всё'], ['valuables', 'Ценности'], ['tech', 'Техника'], ['barter', 'Бартер'], ['keys', 'Ключи'], ['meds', 'Медицина'],
  ['injectors', 'Стимуляторы'], ['food', 'Еда и напитки'], ['bpdocs', 'Документы'], ['weapons', 'Оружие'], ['mods', 'Модули'], ['ammo', 'Патроны'],
  ['armor', 'Бронежилеты'], ['rigs', 'Разгрузки'], ['plates', 'Бронеплиты'], ['helmets', 'Шлемы'], ['headphones', 'Наушники'], ['backpacks', 'Рюкзаки'], ['containers', 'Кейсы']];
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
    <div class="muted small" style="margin-bottom:10px">${ammo ? 'Для патронов — цена за 1 штуку.' : 'Цена за одну клетку инвентаря: дорогой, но большой предмет может оказаться ниже маленького.'} Наведите на иконку, чтобы увидеть название, нажмите — откроется цена и история.</div>
    ${rows.map((r) => `<div class="tier">
      <div class="tier-l" style="background:${r.color}"><b>${r.name}</b><small>${r.min ? 'от ' + kRub(r.min) + ' ₽' : 'дешевле'}</small></div>
      <div class="tier-items">${r.items.slice(0, 140).map((it) => `<div class="tile" data-act="itemOpen" data-id="${it.id}" title="${esc(it.n)} — ${rub(val(it))}${ammo ? '' : ' за клетку'}">${iconImg(it, '')}<span>${kRub(val(it))}</span></div>`).join('')}${r.items.length > 140 ? `<div class="tile more">+${r.items.length - 140}</div>` : ''}${r.items.length ? '' : '<span class="muted small" style="padding:10px">нет</span>'}</div>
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
    const avail = tasks.filter((t) => taskStatus(t.id) === 'available').sort((a, b) => a.lvl - b.lvl);
    return `<div class="card trader-card click" data-act="traderQuests" data-id="${tr.id}">
      <div class="row" style="align-items:flex-start;gap:12px">
        <img class="trader-img" src="${esc(tr.img || '')}" alt="" loading="lazy">
        <div class="grow" style="min-width:0"><h2 style="margin:0 0 4px">${esc(tr.name)}</h2>
          ${tr.reset ? `<div class="small">${ic('timer', 'sm')} Новые товары через <b class="countdown" data-t="${tr.reset}">${untilText(tr.reset)}</b></div>` : ''}
          ${tasks.length ? `<div class="small" style="margin-top:4px">Квесты: <b>${done} / ${tasks.length}</b>${act ? ` · <span class="accent-t">${act} в работе</span>` : ''}${avail.length ? ` · ${avail.length} можно взять` : ''}</div>
          <div class="bar" style="margin-top:6px"><div style="width:${done / tasks.length * 100}%"></div></div>` : ''}
        </div>
      </div>
      ${avail.length ? `<div class="small" style="margin-top:10px"><div class="muted">Можно взять сейчас:</div>${avail.slice(0, 3).map((t) => `<div>${ic('chevron-right', 'sm')} ${esc(t.name)} <span class="muted">ур. ${t.lvl}</span></div>`).join('')}${avail.length > 3 ? `<div class="muted">и ещё ${avail.length - 3}</div>` : ''}</div>` : ''}
    </div>`;
  }).join('')}</div>
  <div class="muted small" style="margin-top:10px">Таймер показывает, когда торговец обновит ассортимент: в это время появляются дефицитные патроны и броня.</div>`;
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
  const html = sec('Карты', maps.map((m) => `<div class="gs-i" data-act="gsGo" data-type="map" data-id="${m.id}">${ic('map', 'sm')}<span class="grow">${esc(m.name)}</span></div>`))
    + sec('Торговцы', trs.map((t) => `<div class="gs-i" data-act="gsGo" data-type="trader" data-id="${t.id}"><img class="icon sm" src="${esc(t.img || '')}" alt=""><span class="grow">${esc(t.name)}</span><span class="muted small">квесты</span></div>`))
    + sec('Квесты', quests.map((t) => `<div class="gs-i" data-act="gsGo" data-type="quest" data-id="${t.id}">${ic('scroll-text', 'sm')}<span class="grow">${esc(t.name)}</span><span class="muted small">${esc(trader(t.trader).name)} · ${STATUS_RU[taskStatus(t.id)]}</span></div>`))
    + sec('Предметы', items.map((it) => `<div class="gs-i" data-act="gsGo" data-type="item" data-id="${it.id}">${iconImg(it, 'icon sm')}<span class="grow">${esc(it.n)}</span><span class="muted small price">${rub(bestValue(it))}</span></div>`));
  return html || '<div class="muted small" style="padding:10px 12px">Ничего не найдено</div>';
}
function gsClose() { const r = $('#gsRes'); if (r) r.classList.add('hidden'); const i = $('#gsInput'); if (i) { i.value = ''; i.blur(); } }
function gsGo(type, id) {
  gsClose();
  const go = (h) => { if (view === h) render(); else location.hash = h; };
  if (type === 'map') { ui.map.mapId = id; ui.map.floor = null; go('map'); }
  if (type === 'trader') { Object.assign(ui.quests, { trader: id, status: 'all', map: '', kappa: false, q: '' }); go('quests'); }
  if (type === 'quest') { const t = B.tasks[id]; Object.assign(ui.quests, { status: 'all', trader: '', map: '', kappa: false, q: t.name }); ui.quests.open[id] = true; go('quests'); }
  if (type === 'item') { ui.items.sel = id; ui.items.tab = 'search'; ui.items.q = item(id).s || item(id).n; go('items'); }
}
function initGlobalSearch() {
  if ($('#gs') || QUICK) return;
  $('#topbar').insertAdjacentHTML('afterbegin', `<div class="gs" id="gs"><label class="search">${ic('search', 'sm')}<input id="gsInput" placeholder="Поиск: квест, предмет, карта…" autocomplete="off"></label><div class="gs-res hidden" id="gsRes"></div></div>`);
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
  return `<div class="muted small" style="margin-bottom:10px">Выставьте текущие уровни модулей — список «Нужно найти» пересчитается сам.</div>
  <div class="grid cols2">${st.map((s) => {
    const built = S.progress.hideout[s.id] || 0;
    const next = s.levels.find((l) => l.level === built + 1);
    return `<div class="card"><div class="row"><img src="${esc(s.img || '')}" class="icon" alt=""><h3 class="grow" style="margin:0">${esc(s.name)}</h3>
      <select data-input="hLevel" data-id="${s.id}">${[0, ...s.levels.map((l) => l.level)].map((l) => `<option value="${l}" ${l === built ? 'selected' : ''}>${l ? 'ур. ' + l : 'не построен'}</option>`).join('')}</select></div>
      ${next ? `<div class="small" style="margin-top:8px"><b>Для уровня ${next.level}:</b>
        <div class="row" style="margin-top:6px">${next.items.map((r) => { const it = item(r.item); const have = S.progress.have[r.item] || 0; return `<span class="pill" title="${esc(it.n)}">${iconImg(it, 'icon sm')} ${esc(it.s)} <b class="${have >= r.count ? 'good' : ''}">${r.count.toLocaleString('ru-RU')}</b>${r.fir ? ' <span class="tag fir">FIR</span>' : ''}</span>`; }).join('') || '<span class="muted">предметы не нужны</span>'}</div>
        ${next.stations.length ? `<div class="muted" style="margin-top:6px">Нужно: ${next.stations.map((x) => esc((B.stations[x.station] || {}).name) + ' ' + x.level).join(', ')}</div>` : ''}
        ${next.traders.length ? `<div class="muted">Торговцы: ${next.traders.map((x) => esc(trader(x.trader).name) + ' ' + x.value).join(', ')}</div>` : ''}
      </div>` : '<div class="good small" style="margin-top:8px">Максимальный уровень</div>'}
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
    <div class="card"><h3>Предметы «Коллекционера»: ${got} / ${objs.length}</h3><div class="bar"><div style="width:${objs.length ? got / objs.length * 100 : 0}%"></div></div>
      <div class="muted small" style="margin-top:6px">Все предметы должны быть найдены в рейде. Нажмите на карточку, когда предмет у вас.</div></div>
    <div class="card"><h3>Квесты для Каппы: ${kappaTasks.length - left.length} / ${kappaTasks.length}</h3><div class="bar"><div style="width:${kappaTasks.length ? (kappaTasks.length - left.length) / kappaTasks.length * 100 : 0}%"></div></div>
      <div class="row" style="margin-top:8px"><button class="small" data-act="kappaQuests">Показать оставшиеся квесты</button></div></div>
  </div>
  <div class="kappa-grid">${objs.map((o) => { const it = item(o.items[0]); const on = S.progress.kappa[it.id] || objComplete(o); return `<div class="kappa-item ${on ? 'got' : ''}" data-act="kappaToggle" data-id="${it.id}" title="${esc(it.n)}">${ic('circle-check', 'tick')}${iconImg(it, '')}<div>${esc(it.s)}</div><div class="muted">${rub(fleaPrice(it))}</div></div>`; }).join('')}</div>`;
}

// ---------- Боссы ----------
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
      <div class="small"><b>Здоровье:</b> ${mob.health || '?'} ${mob.parts.length ? `<span class="muted">(${mob.parts.map((p) => `${esc(p.part)} ${p.max}`).join(', ')})</span>` : ''}</div>
      <div class="small" style="margin-top:6px">${list.map(({ m, b }) => `<div>${ic('map', 'sm')} <b>${esc(m.name)}</b> — ${Math.round(b.chance * 100)}%${b.locs.length ? ` <span class="muted">(${b.locs.map((l) => esc(l.name)).slice(0, 5).join(', ')})</span>` : ''}${b.escorts.length ? ` · охрана: ${b.escorts.map((e) => esc((B.mobs[e.mob] || {}).name || e.mob)).join(', ')}` : ''}</div>`).join('')}</div>
      ${mob.gear.length ? `<div class="row small" style="margin-top:6px">${mob.gear.slice(0, 8).map((g) => iconImg(item(g), 'icon sm')).join('')}</div>` : ''}
    </div></div>`).join('')}</div>`;
}

// ---------- Патроны ----------
const CALIBERS = {
  Caliber9x18PM: '9x18 ПМ', Caliber9x19PARA: '9x19', Caliber9x21: '9x21', Caliber9x33R: '.357 Magnum', Caliber46x30: '4.6x30',
  Caliber57x28: '5.7x28', Caliber762x25TT: '7.62x25 ТТ', Caliber1143x23ACP: '.45 ACP', Caliber545x39: '5.45x39', Caliber556x45NATO: '5.56x45',
  Caliber762x39: '7.62x39', Caliber762x51: '7.62x51', Caliber762x54R: '7.62x54R', Caliber366TKM: '.366 ТКМ', Caliber9x39: '9x39',
  Caliber127x55: '12.7x55', Caliber86x70: '.338 Lapua', Caliber12g: '12/70', Caliber20g: '20/70', Caliber23x75: '23x75',
  Caliber40x46: '40x46 ВОГ', Caliber30x29: '30x29', Caliber762x35: '.300 BLK', Caliber68x51: '6.8x51', Caliber127x99: '12.7x99',
  Caliber93x64: '9.3x64', Caliber40mmRU: '40мм', Caliber725: '7.25', Caliber26x75: 'Сигнальные', Caliber20x1mm: '20x1мм',
};
function armorRating(pen, cls) {
  const d = pen - cls * 10;
  return d >= 15 ? 6 : d >= 10 ? 5 : d >= 5 ? 4 : d >= 0 ? 3 : d >= -5 ? 2 : d >= -10 ? 1 : 0;
}
function viewAmmo() {
  const ammo = Object.values(B.items).filter((it) => it.ammo && it.ammo.caliber && it.ammo.ammoType !== 'grenade' && !/pack|пачк/i.test(it.n));
  const cals = [...new Set(ammo.map((a) => a.ammo.caliber))].sort((a, b) => (CALIBERS[a] || a).localeCompare(CALIBERS[b] || b));
  if (!ui.ammo.caliber || !cals.includes(ui.ammo.caliber)) ui.ammo.caliber = cals.includes('Caliber545x39') ? 'Caliber545x39' : cals[0];
  const sortKey = ui.ammo.sort;
  const list = ammo.filter((a) => a.ammo.caliber === ui.ammo.caliber).sort((a, b) => {
    const v = (x) => sortKey === 'dmg' ? x.ammo.damage * (x.ammo.projectileCount || 1) : sortKey === 'price' ? -(ammoPrice(x) || 1e9) : x.ammo.penetrationPower;
    return v(b) - v(a);
  });
  return `<div class="tabs">${cals.map((c) => `<button data-act="ammoCal" data-v="${c}" class="${c === ui.ammo.caliber ? 'on' : ''}">${esc(CALIBERS[c] || c.replace('Caliber', ''))}</button>`).join('')}</div>
  <table class="tbl"><thead><tr><th>Патрон</th><th data-act="ammoSort" data-v="dmg">Урон ▾</th><th data-act="ammoSort" data-v="pen">Пробитие ▾</th><th>Урон броне</th><th>Фрагм.</th><th>Скорость</th><th title="Приблизительная эффективность против класса брони 1–6">Класс брони 1-6</th><th data-act="ammoSort" data-v="price">Цена ▾</th></tr></thead>
  <tbody>${list.map((a) => { const p = a.ammo; return `<tr data-act="ammoItem" data-id="${a.id}">
    <td><div class="row">${iconImg(a, 'icon sm')}<span>${esc(a.s)}</span>${p.tracer ? '<span class="tag">трассер</span>' : ''}</div></td>
    <td>${p.damage}${p.projectileCount > 1 ? '×' + p.projectileCount : ''}</td>
    <td><span class="pen ac${Math.min(6, Math.floor(p.penetrationPower / 10))}">${p.penetrationPower}</span></td>
    <td>${p.armorDamage}%</td><td>${Math.round((p.fragmentationChance || 0) * 100)}%</td><td>${p.initialSpeed || ''}</td>
    <td>${[1, 2, 3, 4, 5, 6].map((c) => `<span class="ac ac${armorRating(p.penetrationPower, c)}">${armorRating(p.penetrationPower, c)}</span>`).join('')}</td>
    <td class="price">${rub(ammoPrice(a))}</td></tr>`; }).join('')}</tbody></table>
  <div class="muted small" style="margin-top:8px">Оценка 0–6 против класса брони приблизительная: 6 — пробивает почти сразу, 0 — почти не пробивает.</div>`;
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
  if (S.remote) return `<div class="card">Настройки меняются в приложении на компьютере.</div>`;
  return `<div class="grid cols2">
  <div class="card"><h3>Игра</h3>
    <div class="list">
      <label class="row">Режим: <select data-set="gameMode"><option value="regular" ${s.gameMode !== 'pve' ? 'selected' : ''}>PvP</option><option value="pve" ${s.gameMode === 'pve' ? 'selected' : ''}>PvE</option></select></label>
      <label class="row"><input type="checkbox" data-set="autoGameMode" ${s.autoGameMode ? 'checked' : ''}> Определять режим по логам игры</label>
      <label class="row">Фракция: <select data-set="faction"><option value="any" ${s.faction === 'any' ? 'selected' : ''}>Не важно</option><option value="bear" ${s.faction === 'bear' ? 'selected' : ''}>BEAR</option><option value="usec" ${s.faction === 'usec' ? 'selected' : ''}>USEC</option></select></label>
      <label class="row">Тема: <select data-set="theme">${[['olive', 'Олива'], ['black', 'Чёрный'], ['metal', 'Металл'], ['sand', 'Песок']].map(([k, n]) => `<option value="${k}" ${s.theme === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="row"><input type="checkbox" data-set="autoFloor" ${s.autoFloor ? 'checked' : ''}> Автоматически переключать этаж по высоте</label>
      <label class="row"><input type="checkbox" data-set="deleteScreenshots" ${s.deleteScreenshots ? 'checked' : ''}> Удалять скриншоты после чтения позиции</label>
      <label class="row"><input type="checkbox" data-set="closeToTray" ${s.closeToTray ? 'checked' : ''}> Крестик сворачивает в трей (у часов)</label>
      <label class="row"><input type="checkbox" data-set="autoStart" ${s.autoStart ? 'checked' : ''}> Запускать вместе с Windows</label>
      <label class="row"><input type="checkbox" data-set="startMinimized" ${s.startMinimized ? 'checked' : ''}> При автозапуске сразу сворачивать в трей</label>
    </div>
    <h3 style="margin-top:16px" id="folders">Папки</h3>
    <div class="list small folders">
      <div class="folder-box">
        <div class="folder-head">${ic('image', 'sm')} <b>Скриншоты</b> <span class="muted">— по ним ставится ваша точка на карте</span></div>
        <div class="folder-now"><span class="dot ${st.shotsFound ? 'good' : 'warn'}"></span> ${st.shotsCustom ? 'Своя папка' : 'Авто'}: <b>${esc(st.screenshotsPath || '')}</b>${st.shotsFound ? '' : st.shotsCustom ? ' <span class="warn-text">— такой папки нет</span>' : ' <span class="muted">— пока не создана</span>'}</div>
        <div class="row"><input data-set="screenshotsPath" placeholder="Авто: Документы\\Escape from Tarkov\\Screenshots" value="${esc(s.screenshotsPath)}" class="grow" spellcheck="false">
          <button class="small" data-act="pick" data-v="screenshotsPath">${ic('folder-open', 'sm')} Выбрать…</button>
          ${s.screenshotsPath ? `<button class="small ghost" data-act="folderAuto" data-v="screenshotsPath" title="Снова искать папку автоматически">Авто</button>` : ''}</div>
        <div class="muted">Игра создаёт эту папку только после <b>первого скриншота</b> (<kbd>PrtScn</kbd> в рейде) — до этого её в «Документах» нет, и это нормально. Если «Документы» перенесены в OneDrive или на другой диск, Raid Buddy ищет и там. Не находит — нажмите «Выбрать…» или вставьте путь в поле и нажмите Enter. Можно выбрать и саму папку «Escape from Tarkov»: «Screenshots» внутри подставится сама.</div>
      </div>
      <div class="folder-box">
        <div class="folder-head">${ic('file-text', 'sm')} <b>Логи игры</b> <span class="muted">— по ним видно карту и взятые квесты</span></div>
        <div class="folder-now"><span class="dot ${st.logsFound ? 'good' : 'bad'}"></span> ${s.logsPath ? 'Своя папка' : 'Авто'}: <b>${esc(st.logsPath || 'не найдены')}</b></div>
        <div class="row"><input data-set="logsPath" placeholder="Авто: из реестра Windows" value="${esc(s.logsPath)}" class="grow" spellcheck="false">
          <button class="small" data-act="pick" data-v="logsPath">${ic('folder-open', 'sm')} Выбрать…</button>
          ${s.logsPath ? `<button class="small ghost" data-act="folderAuto" data-v="logsPath" title="Снова искать папку автоматически">Авто</button>` : ''}</div>
        <div class="muted">Обычно это папка игры, например <code>C:\\Battlestate Games\\EFT\\Logs</code>. Можно выбрать саму папку игры — «Logs» найдётся внутри.</div>
      </div>
    </div>
    <h3 style="margin-top:16px">Горячие клавиши</h3>
    <div class="list small">
      <label class="row">Быстрый поиск предмета: <input data-set="hotkeySearch" value="${esc(s.hotkeySearch)}"></label>
      <label class="row">Показать / скрыть окно: <input data-set="hotkeyShow" value="${esc(s.hotkeyShow)}"></label>
      <div class="muted">Формат: CommandOrControl+Shift+F, Alt+Q, F8 и т.п.</div>

    </div>
  </div>
  <div class="grid" style="align-content:start">
    <div class="card"><h3 class="card-title">${ic('smartphone')} Телефон</h3>
      <label class="row"><input type="checkbox" data-set="phoneAccess" ${s.phoneAccess ? 'checked' : ''}> Открывать Raid Buddy с телефона (та же Wi-Fi сеть)</label>
      <div id="phoneBox" class="small" style="margin-top:10px">${s.phoneAccess ? 'Загружаю QR-код…' : '<span class="muted">Включите, отсканируйте QR-код камерой телефона — откроется карта с вашей позицией и все вкладки. Windows может спросить разрешение для сети: разрешите для частных сетей.</span>'}</div>
    </div>
    <div class="card"><h3>Обновления</h3>
      <div class="small">Версия: <b>${esc(S.version || '')}</b></div>
      <label class="row" style="margin-top:6px"><input type="checkbox" data-set="autoUpdate" ${s.autoUpdate !== false ? 'checked' : ''}> Автоматически скачивать и ставить новые версии</label>
      <div class="row" style="margin-top:8px"><button class="small" data-act="checkUpdate">Проверить сейчас</button><span class="small muted" id="updText">${updateText()}</span></div>
    </div>
    <div class="card"><h3>Данные</h3>
      <div class="small muted">Данные игры и цены берутся из открытого API tarkov.dev и обновляются автоматически (цены — раз в 30 минут). Последнее обновление: ${new Date(B.updated).toLocaleString('ru-RU')}.</div>
      <div class="row" style="margin-top:10px"><button data-act="refresh">Обновить сейчас</button><button data-act="resetProgress">Сбросить прогресс (${s.gameMode === 'pve' ? 'PvE' : 'PvP'})</button></div>
    </div>
    <div class="card"><h3>Журнал</h3><div class="logbox" id="logbox">${(S.logs || []).map(esc).join('\n')}</div></div>
  </div></div>`;
}
async function afterSettings() {
  if (!S.settings.phoneAccess || S.remote) return;
  try {
    phoneCache = await api('/api/phone');
    const box = $('#phoneBox'); if (!box) return;
    box.innerHTML = phoneCache.urls.length
      ? `<div class="row" style="align-items:flex-start"><img class="qr" src="${phoneCache.qr}" alt="QR"><div class="grow">Наведите камеру телефона на код.<br>Или откройте вручную:<br>${phoneCache.urls.map((u) => `<code>${esc(u)}</code>`).join('<br>')}<br><br><button class="small" data-act="resetToken">Сменить ключ доступа</button></div></div>`
      : 'Компьютер не подключён к локальной сети.';
  } catch (e) { toast(e.message); }
}

// ---------- Гид новичка ----------
const GUIDE = () => [
  ['sparkles', 'Как пользоваться Raid Buddy', `
    <div class="howto">
      <div class="n">1</div><div>Запустите Raid Buddy и игру. Программа сама найдёт логи игры и папку скриншотов. Зелёные точки «Логи» и «Скриншоты» вверху — значит, всё на месте.</div>
      <div class="n">2</div><div>Берите квесты у торговцев в игре — они сами появятся во вкладке «Квесты» и на карте. Ничего не нужно вводить руками.</div>
      <div class="n">3</div><div>В рейде нажмите <kbd>PrtScn</kbd>. Игра сохранит скриншот с координатами в имени файла, а Raid Buddy сразу покажет вашу точку и направление взгляда на карте — на ПК и на телефоне.</div>
      <div class="n">4</div><div>Перед рейдом откройте «Обзор»: там видно, на какой карте больше всего ваших задач, что взять с собой и где выходы.</div>
      <div class="n">5</div><div>Играете с друзьями? Вкладка «Отряд»: создайте отряд и отправьте код. Позиции друзей и общие метки будут на вашей карте.</div>
      <div class="n">6</div><div>Не знаете, что поставить на оружие? «Сборка оружия» покажет, какие детали подходят, как они меняют отдачу и сколько стоит сборка.</div>
    </div>
    <div class="hint neutral">${ic('keyboard')}<div>Клавишу скриншота можно переназначить в игре: <b>Настройки → Управление → «Скриншот»</b>. Удобно повесить её на боковую кнопку мыши, чтобы отмечаться на карте, не отпуская оружие.</div></div>`],
  ['target', 'Суть рейда', `<ul>
    <li>Вы заходите на карту со своим снаряжением, собираете лут, выполняете задания и <b>выходите через выход</b> до конца таймера.</li>
    <li>Если погибли или не успели выйти — теряете всё, что было на персонаже. Сохраняется только то, что лежит в <b>защищённом контейнере</b> (маленькая сетка в инвентаре), и застрахованные вещи, если их никто не забрал.</li>
    <li>Опыт новичка: не берите в рейд то, что жалко потерять. Сначала учите карты и выходы.</li></ul>`],
  ['door-open', 'Выходы', `<ul>
    <li>Список выходов виден в игре по двойному нажатию <kbd>O</kbd>, но <b>без карты</b> — поэтому Raid Buddy и рисует их на карте.</li>
    <li><span class="tag" style="color:#86c46f">ЧВК</span> выходы для вашего персонажа, <span class="tag" style="color:#e3c94f">Дикий</span> — для забега за Дикого, <span class="tag" style="color:#b88ce6">общие</span> — для всех.</li>
    <li>Некоторые выходы с условием: платный (рубли), только без рюкзака, нужен сигнальный огонь или включённое электричество. Читайте подсказку при клике по выходу.</li></ul>`],
  ['map', 'С каких карт начать', `<ul>
    <li><b>Таможня</b> — много квестов первого торговца (Прапор, Терапевт), понятные ориентиры.</li>
    <li><b>Лес</b> — большая открытая карта, много квестов, проще избегать драк.</li>
    <li><b>Завод</b> — маленький и быстрый, но очень жёсткий. Хорош, чтобы потренировать стрельбу.</li>
    <li>Вкладка «Обзор» сама подскажет, на какой карте больше всего ваших текущих задач.</li></ul>`],
  ['scroll-text', 'Квесты и торговцы', `<ul>
    <li>Квесты дают деньги, опыт и, главное, открывают уровни торговцев и новые товары.</li>
    <li>Пометка <span class="tag fir">FIR</span> («найдено в рейде») — предмет нужно найти самому в рейде и вынести. Купленный на барахолке не подойдёт.</li>
    <li>Не продавайте сразу всё подряд: во вкладке «Цены» видно, нужен ли предмет для квестов, убежища или Каппы.</li></ul>`],
  ['coins', 'Барахолка и продажа', `<ul>
    <li>Барахолка открывается не сразу, а с определённого уровня персонажа${B && B.flea && B.flea.minLevel ? ` (сейчас — с <b>${B.flea.minLevel}</b>)` : ''}. До этого продавайте торговцам.</li>
    <li>Raid Buddy показывает, кому из торговцев выгоднее продать, и цену за одну клетку инвентаря — так проще решить, что брать в рюкзак.</li>
    <li>Быстрый поиск цены прямо поверх игры: <kbd>${esc(keyName(S.settings.hotkeySearch))}</kbd> (игра должна быть в режиме экрана «Без рамки»).</li></ul>`],
  ['house', 'Убежище', `<ul>
    <li>Убежище — ваша база. Модули дают бонусы: быстрее лечение, крафт, доход от биткоин-фермы.</li>
    <li>Отметьте уровни модулей во вкладке «Убежище» — тогда «Нужно найти» покажет всё, что ещё нужно собрать.</li></ul>`],
  ['medal', 'Что брать в рюкзак', `<ul>
    <li>Места мало, поэтому считайте цену <b>за одну клетку</b>. Во вкладке «Тир-лист лута» всё разложено от S (берите всегда) до D (можно оставить).</li>
    <li>На карте в «Слоях» включите «Лут на полу» и «Контейнеры»: видно, где могут лежать ценности, техника, ключи и сейфы.</li>
    <li>Ключи для ваших квестов собраны во вкладке «Ключи для квестов»: цена, для какого квеста и кнопка «показать дверь на карте».</li></ul>`],
  ['user', 'Забег за Дикого', `<ul>
    <li>Дикий — бесплатный персонаж со случайным снаряжением. Ничего не теряете, а лут можно вынести себе. После забега есть перезарядка.</li>
    <li>Отличный способ учить карты и зарабатывать без риска.</li></ul>`],
  ['crosshair', 'Патроны и броня', `<ul>
    <li>В Таркове важнее <b>пробитие</b>, чем урон: если патрон не пробивает броню противника, бой почти не выиграть.</li>
    <li>Во вкладке «Патроны» таблица по классам брони: зелёная ячейка — пробивает уверенно, красная — почти никогда.</li></ul>`],
  ['skull', 'Боссы', `<ul>
    <li>Боссы ходят с охраной и хорошо экипированы. Новичку лучше их обходить.</li>
    <li>На карте Raid Buddy показаны места их появления и шанс, во вкладке «Боссы» — подробности.</li></ul>`],
];
function viewGuide() {
  return `<div class="col" style="max-width:900px">
    ${GUIDE().map(([icon, title, body], i) => `<details class="guide-sect" ${i === 0 ? 'open' : ''}><summary><span class="gi">${ic(icon)}</span><b>${title}</b>${ic('chevron-right', 'chev')}</summary><div class="gbody">${body}</div></details>`).join('')}
    <div class="row"><button data-act="wizOpen">${ic('rotate-ccw', 'sm')} Пройти первую настройку ещё раз</button></div>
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
    () => `<h2>Привет! Это Raid Buddy</h2>
      <p class="muted">Карта с вашей позицией, квесты, цены и подсказки для Escape from Tarkov. Настроим за минуту.</p>
      <h3 style="margin-top:16px">В каком режиме играете?</h3>
      <div class="big-choice">
        <button data-act="wizSet" data-k="gameMode" data-v="regular" class="${s.gameMode !== 'pve' ? 'primary on' : ''}">${ic('swords')}<b>PvP</b><small>Обычный Тарков с живыми игроками</small></button>
        <button data-act="wizSet" data-k="gameMode" data-v="pve" class="${s.gameMode === 'pve' ? 'primary on' : ''}">${ic('shield')}<b>PvE</b><small>Против ботов, отдельный прогресс и цены</small></button>
      </div>
      <label class="row">Ваш уровень в игре: <input type="number" min="1" max="79" value="${s.playerLevel || 1}" id="wizLvl" style="width:70px"> <span class="muted small">новый персонаж — 1</span></label>`,
    () => `<h2>За кого играете?</h2>
      <p class="muted">У BEAR и USEC немного разные квесты. Это можно поменять потом в настройках.</p>
      <div class="big-choice">
        <button data-act="wizSet" data-k="faction" data-v="bear" class="${s.faction === 'bear' ? 'primary on' : ''}"><b>BEAR</b><small>Русская ЧВК</small></button>
        <button data-act="wizSet" data-k="faction" data-v="usec" class="${s.faction === 'usec' ? 'primary on' : ''}"><b>USEC</b><small>Американская ЧВК</small></button>
      </div>
      <button class="ghost small" data-act="wizSet" data-k="faction" data-v="any">Ещё не выбрал — показывать всё</button>`,
    () => `<h2>Как увидеть себя на карте</h2>
      <div class="howto">
        <div class="n">1</div><div>Зайдите в рейд. Raid Buddy сам поймёт, на какой вы карте.</div>
        <div class="n">2</div><div>Нажмите <kbd>PrtScn</kbd> — клавишу скриншота в игре.</div>
        <div class="n">3</div><div>Через секунду на карте появится ваша точка со стрелкой взгляда и выберется нужный этаж. На телефоне — тоже.</div>
      </div>
      <div class="hint neutral">${ic('keyboard')}<div>Совет: в игре <b>Настройки → Управление → «Скриншот»</b> можно назначить на боковую кнопку мыши.</div></div>
      <div class="small folder-now" style="margin-top:12px"><span class="dot ${(S.status || {}).shotsFound ? 'good' : 'warn'}"></span> Скриншоты ищу в: <b>${esc((S.status || {}).screenshotsPath || '')}</b>${(S.status || {}).shotsFound ? '' : ' <span class="muted">(игра создаст папку после первого скриншота)</span>'}
        <button class="small ghost inline-btn" data-act="pick" data-v="screenshotsPath">${ic('folder-open', 'sm')} Другая папка…</button></div>
      <label class="row" style="margin-top:8px"><input type="checkbox" data-set="posSound" ${s.posSound !== false ? 'checked' : ''}> Короткий звук, когда позиция получена (слышно прямо в игре)</label>
      <label class="row"><input type="checkbox" data-set="deleteScreenshots" ${s.deleteScreenshots ? 'checked' : ''}> Удалять эти скриншоты, чтобы не копились</label>`,
    () => `<h2>Карта на телефоне</h2>
      <p class="muted">Удобно держать телефон рядом с клавиатурой: нажали PrtScn — и видите себя на карте, не сворачивая игру.</p>
      <div class="howto">
        <div class="n">1</div><div>Установите на Android приложение <b>Raid Buddy</b> (файл <code>RaidBuddy-Android.apk</code> на странице релиза). Или просто откройте ссылку из QR-кода в браузере телефона.</div>
        <div class="n">2</div><div>Телефон и компьютер должны быть в одной Wi-Fi сети.</div>
        <div class="n">3</div><div>Включите доступ ниже и отсканируйте QR-код в приложении.</div>
      </div>
      <label class="row"><input type="checkbox" data-set="phoneAccess" ${s.phoneAccess ? 'checked' : ''}> Разрешить доступ с телефона</label>
      <div id="wizPhone" class="small" style="margin-top:10px"></div>`,
    () => `<h2>Готово!</h2>
      <p class="muted">Всё основное настроено. Если что-то непонятно — откройте «Гид новичка» в меню слева, там коротко о главном в Таркове.</p>
      <div class="howto">
        <div class="n">${ic('compass', 'sm')}</div><div><b>Обзор</b> — куда идти и что взять в рейд.</div>
        <div class="n">${ic('map', 'sm')}</div><div><b>Карта</b> — вы, выходы, цели квестов, боссы.</div>
        <div class="n">${ic('coins', 'sm')}</div><div><b>Цены</b> — продать или оставить. В игре: <kbd>${esc(keyName(s.hotkeySearch))}</kbd>.</div>
      </div>`,
  ];
  const n = steps.length;
  wiz.step = Math.max(0, Math.min(n - 1, wiz.step));
  box.innerHTML = `<div class="modal">
    <div class="steps">${steps.map((_, i) => `<span class="${i <= wiz.step ? 'on' : ''}"></span>`).join('')}</div>
    ${steps[wiz.step]()}
    <div class="foot">
      ${wiz.step > 0 ? `<button data-act="wizBack">${ic('chevron-right', 'sm')} Назад</button>` : `<button class="ghost" data-act="wizDone">Пропустить</button>`}
      <span class="spacer"></span>
      ${wiz.step < n - 1 ? `<button class="primary" data-act="wizNext">Дальше</button>` : `<button data-act="wizGuide">${ic('graduation-cap', 'sm')} Гид новичка</button><button class="primary" data-act="wizDone">Начать</button>`}
    </div></div>`;
  const back = box.querySelector('[data-act=wizBack] .i'); if (back) back.style.transform = 'rotate(180deg)';
  const lvl = $('#wizLvl'); if (lvl) lvl.onchange = () => setSettings({ playerLevel: Math.max(1, Math.min(79, Number(lvl.value) || 1)) });
  if (wiz.step === 3 && s.phoneAccess) api('/api/phone').then((ph) => { const el = $('#wizPhone'); if (el && ph.urls.length) el.innerHTML = `<div class="row" style="align-items:flex-start"><img class="qr" src="${ph.qr}" alt="QR"><div class="grow">Отсканируйте в приложении Raid Buddy на телефоне.<br><br>Или откройте в браузере телефона:<br>${ph.urls.map((u) => `<code>${esc(u)}</code>`).join('<br>')}</div></div>`; }).catch(() => {});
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
  return `<div class="quick-head"><label class="search">${ic('search')}<input id="quickInput" placeholder="Предмет… (Esc — закрыть)" value="${esc(ui.quick.q)}"></label><button class="icon-btn" data-act="closeQuick" title="Закрыть">${ic('x')}</button></div>
  <div class="list">${res.map((it) => itemRow(it)).join('')}</div>
  ${ui.quick.q.length >= 2 && !res.length ? `<div class="empty">${ic('search')}<div>Ничего не найдено</div></div>` : ''}`;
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
  const fn = { overview: viewOverview, map: viewMap, quests: viewQuests, items: viewItems, needed: viewNeeded, hideout: viewHideout,
    kappa: viewKappa, bosses: viewBosses, ammo: viewAmmo, settings: viewSettings, guide: viewGuide, keys: viewKeys, tiers: viewTiers, traders: viewTraders, squad: viewSquad, builder: viewBuilder }[view] || viewOverview;
  const switched = render.last !== view;
  render.last = view;
  const scroll = switched ? 0 : v.scrollTop;
  v.classList.toggle('enter', switched);
  v.innerHTML = (view === 'map' ? '' : pageHead(view)) + fn();
  v.scrollTop = scroll;
  if (view === 'map') afterMap();
  if (view === 'items' && ui.items.sel) drawPriceChart(ui.items.sel);
  if (view === 'settings') afterSettings();
  if (view === 'builder') afterBuilder();
}
// перерисовка с сохранением фокуса в поле ввода
function rerenderKeepFocus() {
  const a = document.activeElement;
  const key = a && a.dataset && a.dataset.input;
  const pos = a && a.selectionStart;
  render();
  if (key) { const el = document.querySelector(`[data-input="${key}"]`); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch { /* select */ } } }
}

function onProgress() {
  buildNeed();
  if (view === 'map' && MapView.alive()) { MapView.refreshQuests(); renderMapInfo(); } else render();
}

// ---------- события ----------
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const { act, id, v } = el.dataset;
  const A = {
    openMap: () => { ui.map.mapId = id; ui.map.floor = null; location.hash = 'map'; },
    pickPlan: () => { ui.overview.map = id; render(); },
    qStatus: () => { ui.quests.status = v; render(); },
    qToggle: () => { ui.quests.open[id] = !ui.quests.open[id]; render(); },
    qSet: () => setProgress([{ section: 'tasks', key: id, value: v || null }]),
    qMap: () => {
      const t = B.tasks[id];
      const o = t.objectives.find((x) => (x.zones || []).length || (x.possibleLocations || []).length);
      const m = o && ((o.zones && o.zones[0] && o.zones[0].map) || (o.possibleLocations && o.possibleLocations[0].map));
      if (taskStatus(id) !== 'active') toast('На карте показываются цели только активных квестов — отметьте «Взял»');
      if (m) { ui.map.mapId = m; ui.map.floor = null; location.hash = 'map'; }
    },
    oCheck: () => setProgress([{ section: 'objectives', key: id, value: el.checked ? true : null }]),
    oInc: () => { const o = findObj(id); setProgress([{ section: 'objectives', key: id, value: Math.min(o.count || 1, objDone(o) + 1) }]); },
    oDec: () => { const o = findObj(id); setProgress([{ section: 'objectives', key: id, value: Math.max(0, objDone(o) - 1) || null }]); },
    url: () => openUrl(el.dataset.url),
    itemSel: () => { if (QUICK) { ui.items.sel = id; return; } ui.items.sel = id; render(); },
    nScope: () => { ui.needed.scope = v; render(); },
    haveInc: () => setProgress([{ section: 'have', key: id, value: (S.progress.have[id] || 0) + 1 }]),
    haveDec: () => setProgress([{ section: 'have', key: id, value: Math.max(0, (S.progress.have[id] || 0) - 1) || null }]),
    kappaToggle: () => setProgress([{ section: 'kappa', key: id, value: !S.progress.kappa[id] || null }]),
    kappaQuests: () => { Object.assign(ui.quests, { kappa: true, status: 'all' }); location.hash = 'quests'; },
    ammoCal: () => { ui.ammo.caliber = v; render(); },
    ammoSort: () => { ui.ammo.sort = v; render(); },
    ammoItem: () => { ui.items.sel = id; ui.items.q = B.items[id].s; location.hash = 'items'; },
    mapStyle: () => setSettings({ mapStyle: S.settings.mapStyle === 'sat' ? 'svg' : 'sat' }).then(render),
    centre: () => { MapView.centre(); renderFollowBtn(); },
    zoomIn: () => MapView.zoom(1), zoomOut: () => MapView.zoom(-1),
    mapGo: () => MapView.goto(Number(el.dataset.i)),
    layersAll: () => MapView.setAll(v === '1'),
    ruler: () => { const on = MapView.rulerToggle(); el.classList.toggle('on', on); toast(on ? 'Линейка: кликайте по карте. Нажмите «Линейка» ещё раз, чтобы убрать.' : 'Линейка убрана', 'ruler', 2200); },
    mapFull: () => {
      const w = $('.mapwrap');
      if (document.fullscreenElement) document.exitFullscreen();
      else if (w && w.requestFullscreen) w.requestFullscreen().then(() => setTimeout(MapView.invalidate, 200)).catch(() => toast('Полный экран недоступен'));
    },
    sqCreate: () => squadApi({ type: 'create', name: ($('#sqName') || {}).value || '' }).then(() => { render(); toast('Отряд создан. Скопируйте код и отправьте друзьям', 'users', 3500); }).catch((er) => toast(er.message)),
    sqJoin: () => squadApi({ type: 'join', code: ($('#sqCode') || {}).value || '', name: ($('#sqName2') || {}).value || '' }).then(() => { render(); toast('Вы в отряде', 'users'); }).catch((er) => toast(er.message, 'circle-alert', 4000)),
    sqLeave: () => {
      if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'Точно выйти? Нажмите ещё раз'; return; }
      squadApi({ type: 'leave' }).then(() => { render(); toast('Вы вышли из отряда'); });
    },
    sqCopy: () => copyText(S.squad.code).then(() => toast('Код скопирован: ' + S.squad.code, 'copy')),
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
    qDefer: () => setProgress([{ section: 'deferred', key: id, value: !isDeferred(id) || null }]).then(() => toast(isDeferred(id) ? 'Квест отложен: он не будет мешать в плане рейда и на карте' : 'Квест возвращён', 'pause', 2200)),
    iTab: () => { ui.items.tab = v; render(); },
    kTab: () => { ui.keys.tab = v; render(); },
    keyMap: () => {
      const k = keyLocks(id)[0];
      if (!k) return toast('Где находится дверь от этого ключа, неизвестно');
      ui.map.mapId = k.mapId; ui.map.floor = null; ui.map.focus = { mapId: k.mapId, p: k.p, layer: 'keys' }; location.hash = 'map';
      if (view === 'map') render();
    },
    itemOpen: () => { ui.items.sel = id; ui.items.tab = 'search'; ui.items.q = item(id).s || item(id).n; location.hash = 'items'; if (view === 'items') render(); },
    tCat: () => { ui.tiers.cat = v; render(); },
    traderQuests: () => { Object.assign(ui.quests, { trader: id, status: 'all', map: '', kappa: false, q: '' }); location.hash = 'quests'; },
    gsGo: () => gsGo(el.dataset.type, id),
    wizNext: () => { wiz.step++; renderWizard(); },
    wizBack: () => { wiz.step--; renderWizard(); },
    wizSet: () => setSettings({ [el.dataset.k]: el.dataset.v }).then(() => { buildNeed(); renderWizard(); }),
    wizDone: () => wizClose(false),
    wizGuide: () => wizClose(true),
    wizOpen: () => { wiz.open = true; wiz.step = 0; renderWizard(); },
    appChangePc: () => { location.href = 'http://localhost/?change=1'; },
    toggleSide: () => { ui.map.side = !ui.map.side; $('#mapside').classList.toggle('hidden', !ui.map.side); MapView.invalidate(); },
    pick: async () => {
      const r = await api('/api/action', { type: 'pickFolder', what: v });
      if (!r.path) return;
      await setSettings({ [v]: r.path });
      S.status = await api('/api/state').then((x) => x.status).catch(() => S.status);
      if ($('#wizard')) renderWizard(); else render();
      if (v === 'screenshotsPath') toast(r.tarkovShots ? `Папка выбрана. Скриншотов Таркова в ней: ${r.tarkovShots}` : 'Папка выбрана. Нажмите PrtScn в рейде — точка появится на карте', 'folder-open', 3500);
      else toast('Папка выбрана', 'check', 1600);
    },
    folderAuto: async () => {
      await setSettings({ [v]: '' });
      S.status = await api('/api/state').then((x) => x.status).catch(() => S.status);
      render(); toast('Папка снова ищется автоматически', 'check', 1800);
    },
    refresh: async () => { toast('Обновляю данные…'); await api('/api/refresh', {}); },
    resetProgress: () => {
      if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.textContent = 'Точно сбросить? Нажмите ещё раз'; return; }
      api('/api/progress', { reset: true }).then((r) => { S.progress = r.progress; onProgress(); toast('Прогресс сброшен'); });
    },
    resetToken: () => api('/api/action', { type: 'resetToken' }).then(() => { toast('Ключ сменён — отсканируйте QR заново'); render(); }),
    closeQuick: () => api('/api/action', { type: 'closeQuick' }),
    checkUpdate: () => api('/api/action', { type: 'checkUpdate' }).catch((e) => toast(e.message)),
    installUpdate: () => { toast('Перезапускаю для обновления…'); api('/api/action', { type: 'installUpdate' }); },
  };
  if (A[act]) { if (act !== 'oCheck') e.preventDefault(); A[act](); return; }
  if (act.startsWith('bd') && builderAct(act, el)) e.preventDefault();
});
function findObj(id) { for (const t of Object.values(B.tasks)) for (const o of t.objectives) if (o.id === id) return o; return { id, count: 1 }; }

document.addEventListener('input', (e) => {
  const k = e.target.dataset.input;
  if (!k) return;
  const val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  const map = {
    qSearch: () => { ui.quests.q = val; }, qTrader: () => { ui.quests.trader = val; }, qMap: () => { ui.quests.map = val; }, qKappa: () => { ui.quests.kappa = val; },
    iSearch: () => { ui.items.q = val; }, kSearch: () => { ui.keys.q = val; }, nFir: () => { ui.needed.fir = val; }, nHide: () => { ui.needed.hideDone = val; }, nSearch: () => { ui.needed.q = val; },
    hLevel: () => { setProgress([{ section: 'hideout', key: e.target.dataset.id, value: Number(val) || null }]); },
  };
  if (map[k]) { map[k](); if (k !== 'hLevel') { clearTimeout(rerenderKeepFocus.t); rerenderKeepFocus.t = setTimeout(rerenderKeepFocus, k.endsWith('Search') ? 120 : 0); } }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'sqRename') { squadApi({ type: 'name', name: e.target.value }).then(() => toast('Имя сохранено', 'check', 1400)); return; }
  const k = e.target.dataset.set;
  if (!k) return;
  let val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  setSettings({ [k]: val }).then(() => {
    if (['gameMode', 'theme', 'phoneAccess', 'faction'].includes(k)) { buildNeed(); render(); }
    if (k === 'screenshotsPath' || k === 'logsPath') api('/api/state').then((x) => { S.status = x.status; Object.assign(S.settings, x.settings); render(); }).catch(() => {});
    if ($('#wizard')) renderWizard(); else toast('Сохранено', 'check', 1400);
  });
});
document.addEventListener('keydown', (e) => {
  if (QUICK && e.key === 'Escape') api('/api/action', { type: 'closeQuick' });
});
window.addEventListener('hashchange', () => {
  const h = location.hash.slice(1);
  if (QUICK) return;
  view = NAV.some((n) => n[0] === h) ? h : 'overview';
  render();
});

// картинки, которые не загрузились, просто скрываем
document.addEventListener('error', (e) => { if (e.target && e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);

function applyTheme() { document.body.className = (QUICK ? 'quick ' : '') + 'theme-' + (S.settings.theme || 'olive'); }

async function loadBundle() {
  $('#loading').classList.remove('hidden');
  $('#loadingText').textContent = 'Загружаю данные игры (первый раз может занять до минуты)…';
  for (let attempt = 0; ; attempt++) {
    try {
      B = await api('/api/bundle?mode=' + (S.settings.gameMode || 'regular'));
      break;
    } catch (e) {
      $('#loadingText').textContent = `Не удалось загрузить данные: ${e.message}. Пробую ещё раз…`;
      await new Promise((r) => setTimeout(r, Math.min(15000, 2000 * (attempt + 1))));
    }
  }
  $('#loading').classList.add('hidden');
}

function connectEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('position', (e) => {
    const p = JSON.parse(e.data);
    S.raid.positions = [...(S.raid.positions || []), p].slice(-200);
    if (p.mapId && view === 'map' && ui.map.mapId !== p.mapId && !mapGroup(ui.map.mapId).includes(p.mapId)) { ui.map.mapId = p.mapId; ui.map.floor = null; render(); return; }
    if (QUICK) return;
    positionFeedback();
    if (view === 'map' && MapView.alive()) MapView.drawPlayer(true);
    else if (S.remote) { ui.map.mapId = p.mapId || ui.map.mapId; ui.map.follow = true; location.hash = 'map'; }
    else toast('Позиция получена — она уже на карте', 'map-pin');
  });
  es.addEventListener('raid', (e) => {
    const r = JSON.parse(e.data);
    const mapChanged = r.mapId && r.mapId !== S.raid.mapId;
    S.raid = r;
    if (QUICK) return;
    if (mapChanged && view === 'map') { ui.map.mapId = r.mapId; ui.map.floor = null; render(); } else if (view === 'map' && MapView.alive()) { renderTop(); MapView.drawPlayer(false); } else render();
  });
  es.addEventListener('progress', (e) => { S.progress = JSON.parse(e.data).progress; onProgress(); });
  es.addEventListener('status', (e) => {
    if (e.data === JSON.stringify(S.status)) return; // ничего не поменялось — не перерисовываем
    S.status = JSON.parse(e.data);
    if (QUICK) return;
    if (view === 'overview') render();
    else if (view === 'settings' && !(document.activeElement && document.activeElement.matches('input, select'))) render();
    else renderTop();
  });
  es.addEventListener('settings', (e) => { Object.assign(S.settings, JSON.parse(e.data).settings); applyTheme(); });
  es.addEventListener('mode', async () => {
    const st = await api('/api/state'); S = st; applyTheme();
    await loadBundle(); buildNeed(); render();
  });
  es.addEventListener('update', (e) => {
    S.update = JSON.parse(e.data);
    if (QUICK) return;
    renderTop();
    const t = $('#updText'); if (t) t.innerHTML = updateText();
  });
  es.addEventListener('data', async () => {
    try {
      B = await api('/api/bundle?mode=' + (S.settings.gameMode || 'regular'));
      buildNeed();
      if (view !== 'map' && !QUICK) render();
    } catch { /* попробуем в следующий раз */ }
  });
  es.addEventListener('squad', (e) => {
    S.squad = JSON.parse(e.data);
    if (QUICK) return;
    if (view === 'map' && MapView.alive()) { MapView.drawSquad(); renderMapInfo(); renderNav(); } else if (view === 'squad' && !sqTyping()) render(); else renderNav();
  });
  es.addEventListener('phones', (e) => { S.phones = JSON.parse(e.data).count; if (!QUICK) renderTop(); });
  es.addEventListener('log', (e) => {
    S.logs = [...(S.logs || []), JSON.parse(e.data)].slice(-60);
    const box = $('#logbox'); if (box) { box.textContent = S.logs.join('\n'); box.scrollTop = box.scrollHeight; }
  });
  es.onerror = () => { /* EventSource сам переподключится */ };
}

(async function init() {
  for (;;) {
    try { S = await api('/api/state'); break; } catch { await new Promise((r) => setTimeout(r, 1500)); }
  }
  applyTheme();
  const h = location.hash.slice(1);
  if (!QUICK && NAV.some((n) => n[0] === h)) view = h;
  await loadBundle();
  buildNeed();
  initGlobalSearch();
  render();
  renderWizard();
  connectEvents();
})();
