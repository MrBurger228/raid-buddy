/* Raid Buddy — сборщик оружия. Данные и картинки — tarkov.dev (оригинальные изображения предметов из игры). */
'use strict';

let BD = null;          // данные сборщика: { weapons, mods, presets }
let BD_MODE = null;
let bdLoading = null;
const BU = { weapon: null, mods: {}, pick: null, pickQ: '', sort: 'rec', q: '', cat: '', avail: true, name: '' };

const IMG = (id, kind) => `https://assets.tarkov.dev/${id}-${kind}.webp`;
const WEAPON_CATS = [
  ['assault-rifle', T('Штурмовые винтовки')], ['assault-carbine', T('Карабины')], ['smg', T('Пистолеты-пулемёты')], ['marksman-rifle', T('Пехотные винтовки')],
  ['sniper-rifle', T('Снайперские винтовки')], ['shotgun', T('Дробовики')], ['machinegun', T('Пулемёты')], ['handgun', T('Пистолеты')], ['revolver', T('Револьверы')],
  ['grenade-launcher', T('Гранатомёты')], ['special-weapon', T('Особое')],
];
const FIRE_RU = { single: T('одиночный'), fullauto: T('автомат'), burst: T('очередь'), 'semiauto': T('полуавтомат'), doublet: T('двойной') };
const CAL_RU = (c) => (c === 'Caliber12g' ? T('12 калибр') : c === 'Caliber20g' ? T('20 калибр') : CALIBERS[c] || String(c || '').replace(/^Caliber/, ''));
const plainX = (s) => s.toLowerCase().replace(/(\d)\s*[xх×*]\s*(?=\d)/g, '$1x').replace(/(\d),(\d)/g, '$1.$2'); // «5,45х39» с русскими буквой и запятой — то же самое

// в адресе есть язык: телефон хранит ответ у себя, и после смены языка нужен другой
const builderPath = (mode = S.settings.gameMode || 'regular') => `/api/builder?mode=${mode}&lang=${I18N.lang}`;
async function loadBuilder() {
  const mode = S.settings.gameMode || 'regular';
  if (BD && BD_MODE === mode) return BD;
  if (!bdLoading) {
    bdLoading = api(builderPath(mode)).then((d) => { BD = d; BD_MODE = mode; return d; }).finally(() => { bdLoading = null; });
  }
  return bdLoading;
}

// ---------- цены ----------
function priceOf(id) {
  const it = B.items[id];
  if (!it) return null;
  const flea = fleaPrice(it);
  const tr = (it.buy || []).reduce((a, b) => (!a || b.p < a.p ? b : a), null);
  if (tr && (!flea || tr.p <= flea)) return { p: tr.p, src: trader(tr.tr).name + ` ${T('ур.')} ` + tr.lvl + (tr.task ? ` ${T('(после квеста)')}` : '') };
  if (flea) return { p: flea, src: T('барахолка') };
  return null;
}

// ---------- модель сборки ----------
// Сборка = { путь из id слотов: id предмета }. Путь «слот/слот» — слот внутри детали, стоящей в первом слоте.
function nodeOf(id) { return (BD.weapons[id] || BD.mods[id] || {}); }
function installed(build = BU) { return Object.values(build.mods); }
function walk(build, fn) {
  const go = (id, prefix, depth) => {
    for (const sl of nodeOf(id).slots || []) {
      const path = prefix ? prefix + '/' + sl.id : sl.id;
      const mid = build.mods[path];
      fn(sl, path, mid, depth);
      if (mid && depth < 12) go(mid, path, depth + 1);
    }
  };
  if (build.weapon) go(build.weapon, '', 0);
}
function cleanBuild(build) {
  // убрать детали, у которых больше нет «родителя» (сменили деталь выше по дереву)
  const keep = {};
  walk(build, (sl, path, mid) => { if (mid) keep[path] = mid; });
  build.mods = keep;
}
function stats(build = BU) {
  const w = BD.weapons[build.weapon];
  let ergo = 0, rec = 0, wt = w.wt || 0, price = 0, missing = 0, cap = null;
  const req = [];
  walk(build, (sl, path, mid) => {
    if (!mid) { if (sl.req) req.push(sl.n); return; }
    const m = BD.mods[mid] || {};
    ergo += m.ergo || 0; rec += m.rec || 0; wt += m.wt || 0;
    if (m.cap && path.split('/').length === 1) cap = m.cap;
    const pr = priceOf(mid);
    if (pr) price += pr.p; else missing++;
  });
  const wp = priceOf(build.weapon);
  if (wp) price += wp.p; else missing++;
  return {
    ergo: Math.max(0, Math.min(100, w.ergo + ergo)), rv: Math.round(w.rv * (1 + rec)), rh: Math.round(w.rh * (1 + rec)),
    rec, wt, price, missing, req, cap,
  };
}
function conflictWith(id, build = BU, ignorePath = null) {
  const m = BD.mods[id] || {};
  for (const [path, other] of Object.entries(build.mods)) {
    if (ignorePath && (path === ignorePath || path.startsWith(ignorePath + '/'))) continue;
    if ((m.conf || []).includes(other) || ((BD.mods[other] || {}).conf || []).includes(id)) return other;
  }
  return null;
}

// Разложить плоский список деталей пресета по слотам.
function fitParts(weaponId, parts) {
  const pool = [...parts];
  const mods = {};
  const go = (id, prefix, depth) => {
    for (const sl of nodeOf(id).slots || []) {
      const i = pool.findIndex((p) => sl.items.includes(p));
      if (i < 0) continue;
      const mid = pool.splice(i, 1)[0];
      const path = prefix ? prefix + '/' + sl.id : sl.id;
      mods[path] = mid;
      if (depth < 12) go(mid, path, depth + 1);
    }
  };
  go(weaponId, '', 0);
  return mods;
}
function matchingPreset(build = BU) {
  const w = BD.weapons[build.weapon];
  if (!w) return null;
  const mine = installed(build).sort().join(',');
  return (w.presets || []).find((pid) => BD.presets[pid] && [...BD.presets[pid].parts].sort().join(',') === mine) || null;
}

// ---------- авто-сборка: минимум отдачи или максимум эргономики ----------
function autoBuild(goal) {
  const avail = (id) => !BU.avail || !!priceOf(id);
  const val = (m) => (goal === 'ergo' ? (m.ergo || 0) - (m.rec || 0) * 5 : -(m.rec || 0) * 100 + (m.ergo || 0) * 0.05);
  const memo = new Map();
  const best = (id, stack) => {
    if (memo.has(id)) return memo.get(id);
    if (stack.has(id) || stack.size > 10) return 0;
    stack.add(id);
    let total = 0;
    for (const sl of nodeOf(id).slots || []) {
      const opts = sl.items.filter((c) => BD.mods[c] && avail(c) && !BD.mods[c].sight).map((c) => val(BD.mods[c]) + best(c, stack));
      const top = opts.length ? Math.max(...opts) : 0;
      total += sl.req ? (opts.length ? top : 0) : Math.max(0, top);
    }
    stack.delete(id);
    memo.set(id, total);
    return total;
  };
  const build = { weapon: BU.weapon, mods: {} };
  const go = (id, prefix, depth) => {
    // сначала слоты, где выигрыш больше: так конфликт (например, ДТК против приклада) решается в пользу важной детали
    const slots = (nodeOf(id).slots || []).map((sl) => {
      // магазин: не меньше патронов, чем в нынешнем (или 30), иначе «на отдачу» встаёт магазин на 10 патронов
      const caps = sl.items.map((c) => (BD.mods[c] && avail(c) && BD.mods[c].cap) || 0);
      const path0 = prefix ? prefix + '/' + sl.id : sl.id;
      const curCap = (BD.mods[BU.mods[path0]] || {}).cap || 0;
      const minCap = Math.max(...caps, 0) ? Math.min(curCap || 30, Math.max(...caps)) : 0;
      const opts = sl.items.filter((c) => BD.mods[c] && avail(c) && !BD.mods[c].sight && (!BD.mods[c].cap || BD.mods[c].cap >= minCap))
        .map((c) => ({ c, v: val(BD.mods[c]) + best(c, new Set()) })).sort((a, b) => b.v - a.v);
      return { sl, opts, top: opts.length ? opts[0].v : 0 };
    }).sort((a, b) => b.top - a.top);
    for (const { sl, opts } of slots) {
      const path = prefix ? prefix + '/' + sl.id : sl.id;
      const keepSight = BU.mods[path] && (BD.mods[BU.mods[path]] || {}).sight ? BU.mods[path] : null;
      let pickId = null;
      if (keepSight && !conflictWith(keepSight, build)) pickId = keepSight; // свой прицел оставляем
      else {
        for (const o of opts) {
          if (!sl.req && o.v <= 0) break;
          if (!conflictWith(o.c, build)) { pickId = o.c; break; }
        }
      }
      if (pickId) { build.mods[path] = pickId; if (depth < 12) go(pickId, path, depth + 1); }
    }
  };
  go(BU.weapon, '', 0);
  BU.mods = build.mods;
}

// ---------- код сборки (поделиться с отрядом) ----------
function buildCode() {
  const json = JSON.stringify({ w: BU.weapon, m: BU.mods });
  return 'RB1:' + btoa(unescape(encodeURIComponent(json))).replace(/=+$/, '');
}
function readCode(code) {
  const m = /^RB1:([A-Za-z0-9+/]+)$/.exec(String(code || '').trim());
  if (!m) return null;
  try {
    const d = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
    if (!BD.weapons[d.w] || typeof d.m !== 'object') return null;
    const mods = {};
    for (const [k, v] of Object.entries(d.m)) if (/^[A-Za-z0-9_/]{1,400}$/.test(k) && BD.mods[v]) mods[k] = v;
    return { weapon: d.w, mods };
  } catch { return null; }
}

// ---------- вид ----------
function viewBuilder() {
  if (!BD || BD_MODE !== (S.settings.gameMode || 'regular')) {
    loadBuilder().then(() => { if (view === 'builder') render(); }).catch((e) => { const b = $('#bdLoad'); if (b) b.innerHTML = `${ic('circle-alert')}<div>${T('Не удалось загрузить данные: {0}', esc(e.message))}</div><button class="small" data-act="bdRetry">${T('Ещё раз')}</button>`; });
    return `<div class="empty" id="bdLoad"><div class="spinner"></div><div>${T('Загружаю оружие и детали…')}</div></div>`;
  }
  if (!BU.weapon || !BD.weapons[BU.weapon]) return weaponPicker();
  return builderMain();
}

function weaponImg(id) {
  const w = BD.weapons[id];
  const pid = w && (w.def || (w.presets || [])[0]);
  return IMG(pid || id, '512');
}

function weaponPicker() {
  const q = plainX(BU.q.trim());
  const saved = Object.values(S.progress.builds || {}).filter((b) => BD.weapons[b.weapon]).sort((a, b) => b.t - a.t);
  const list = Object.keys(BD.weapons).map((id) => ({ id, it: B.items[id], w: BD.weapons[id] }))
    .filter((x) => x.it && (x.w.slots || []).length)
    .filter((x) => !BU.cat || x.w.cat === BU.cat)
    .filter((x) => !q || plainX(x.it.n + ' ' + x.it.s + ' ' + CAL_RU(x.w.cal)).includes(q))
    .sort((a, b) => (WEAPON_CATS.findIndex((c) => c[0] === a.w.cat) - WEAPON_CATS.findIndex((c) => c[0] === b.w.cat)) || a.it.s.localeCompare(b.it.s, I18N.lang));
  const cats = WEAPON_CATS.filter(([k]) => Object.values(BD.weapons).some((w) => w.cat === k));
  return `${saved.length ? `<div class="card" style="margin-bottom:14px"><h3 class="card-title">${ic('bookmark')} ${T('Мои сборки')}</h3>
      <div class="bd-saved">${saved.map((b) => { const it = item(b.weapon); return `<div class="bd-saved-i click" data-act="bdOpen" data-id="${esc(b.id)}">
        <img src="${esc(it.icon || '')}" alt="" loading="lazy"><div class="grow"><b>${esc(b.name || it.s)}</b><div class="muted small">${T('{0} · {1} деталей', esc(it.s), Object.keys(b.mods || {}).length)}</div></div>
        <button class="icon-btn ghost" data-act="bdDelSaved" data-id="${esc(b.id)}" title="${T('Удалить сборку')}">${ic('trash-2')}</button></div>`; }).join('')}</div></div>` : ''}
    <div class="row" style="margin-bottom:12px">
      <label class="search grow" style="max-width:420px">${ic('search', 'sm')}<input id="bdSearch" placeholder="${T('Найти оружие: АК, M4, калибр 5.45…')}" value="${esc(BU.q)}"></label>
      <button class="small ${BU.codeOpen ? 'on' : ''}" data-act="bdPaste" title="${T('Вставить код сборки, который прислал друг')}">${ic('link', 'sm')} ${T('Открыть по коду')}</button>
    </div>
    ${BU.codeOpen ? `<div class="row" style="margin-bottom:12px;max-width:620px"><input id="bdCode" class="grow" placeholder="${T('Вставьте код сборки: RB1:…')}"><button class="small primary" data-act="bdCodeGo">${T('Открыть')}</button></div>` : ''}
    <div class="tabs" style="margin-bottom:14px"><button class="${!BU.cat ? 'on' : ''}" data-act="bdCat" data-v="">${T('Всё')}</button>${cats.map(([k, n]) => `<button class="${BU.cat === k ? 'on' : ''}" data-act="bdCat" data-v="${k}">${n}</button>`).join('')}</div>
    <div class="bd-weapons">${list.map(({ id, it, w }) => `<div class="bd-wcard click" data-act="bdWeapon" data-id="${id}">
      <div class="bd-wimg"><img src="${esc(weaponImg(id))}" alt="" loading="lazy" onerror="this.src='${esc(it.icon || '')}'"></div>
      <div class="bd-wname"><b>${esc(it.s)}</b><span class="muted small">${esc(CAL_RU(w.cal))}</span></div>
      <div class="bd-wstats small muted">${T('эрг. {0} · отдача {1}/{2}', Math.round(w.ergo), Math.round(w.rv), Math.round(w.rh))}</div>
    </div>`).join('') || `<div class="empty">${ic('search')}<div>${T('Ничего не нашлось')}</div></div>`}</div>`;
}

function statBar(label, val, max, better, base, fmt = (v) => Math.round(v)) {
  const d = Math.round(val - base);
  const good = better === 'up' ? d > 0 : d < 0;
  return `<div class="bd-stat"><div class="row"><span class="muted">${label}</span><span class="spacer"></span><b>${fmt(val)}</b>${d ? `<span class="small ${good ? 'good' : 'bad'}">${d > 0 ? '+' : ''}${d}</span>` : ''}</div>
    <div class="bar"><div style="width:${Math.max(2, Math.min(100, val / max * 100))}%"></div></div></div>`;
}

function modChip(mid) {
  const it = item(mid), m = BD.mods[mid] || {};
  const bits = [];
  if (m.ergo) bits.push(`<span class="${m.ergo > 0 ? 'good' : 'bad'}">${T('эрг {0}{1}', m.ergo > 0 ? '+' : '', m.ergo)}</span>`);
  if (m.rec) bits.push(`<span class="${m.rec < 0 ? 'good' : 'bad'}">${T('отдача {0}{1}%', m.rec > 0 ? '+' : '', Math.round(m.rec * 100))}</span>`);
  if (m.cap) bits.push(`<span>${T('{0} патр.', m.cap)}</span>`);
  if (m.zoom && m.zoom.length) bits.push(`<span>×${m.zoom.join('/')}</span>`);
  return { it, bits: bits.join(' · ') };
}

function builderMain() {
  const w = BD.weapons[BU.weapon], wit = item(BU.weapon);
  const st = stats();
  const preset = matchingPreset();
  const img = preset ? IMG(preset, '512') : IMG(BU.weapon, '512');
  const rows = [];
  walk(BU, (sl, path, mid, depth) => rows.push({ sl, path, mid, depth }));
  const presets = (w.presets || []).filter((p) => BD.presets[p]);
  return `<div class="bd-layout">
    <div class="bd-left">
      <div class="card bd-hero">
        <div class="row"><button class="small ghost" data-act="bdBack">${ic('chevron-right', 'sm flip')} ${T('Всё оружие')}</button><span class="spacer"></span>
          <button class="small" data-act="itemOpen" data-id="${BU.weapon}" title="${T('Цена оружия')}">${ic('coins', 'sm')}</button></div>
        <div class="bd-img" id="bdImg" data-act="bdZoom" data-id="${preset || BU.weapon}" title="${T('Нажмите, чтобы рассмотреть в деталях')}">
          <div class="bd-tilt"><img src="${esc(img)}" alt="" draggable="false" onerror="this.src='${esc(IMG(BU.weapon, 'base-image'))}'"><span class="bd-glare"></span></div>
          <span class="bd-zoom-hint">${ic('search', 'sm')} ${T('рассмотреть')}</span>
        </div>
        <h2>${esc(wit.n)}</h2>
        <div class="muted small">${esc(CAL_RU(w.cal))}${w.rate ? ` ${T('· {0} выстр/мин', w.rate)}` : ''}${(w.modes || []).length ? ' · ' + w.modes.map((m) => FIRE_RU[m] || m).join(', ') : ''}</div>
        <div class="muted small" style="margin-top:4px">${preset ? `${ic('image', 'sm')} ${T('Картинка — заводская сборка «{0}»', esc(item(preset).s || item(preset).n))}` : `${ic('image', 'sm')} ${T('Картинка — оружие без ваших деталей (детали показаны справа)')}`}</div>
      </div>
      <div class="card">
        ${statBar(T('Эргономика'), st.ergo, 100, 'up', w.ergo)}
        ${statBar(T('Отдача вертикальная'), st.rv, Math.max(w.rv, 1) * 1.2, 'down', w.rv)}
        ${statBar(T('Отдача горизонтальная'), st.rh, Math.max(w.rh, 1) * 1.2, 'down', w.rh)}
        <div class="row small" style="margin-top:10px;gap:14px">
          <span>${ic('weight', 'sm')} ${T('{0} кг', st.wt.toFixed(2))}</span>
          ${st.cap ? `<span>${ic('package', 'sm')} ${T('{0} патронов', st.cap)}</span>` : ''}
          <span class="spacer"></span><span class="price">${ic('coins', 'sm')} <b>${rub(st.price)}</b></span>
        </div>
        ${st.missing ? `<div class="muted small" style="margin-top:4px">${T('{0} {1} нельзя купить — только найти в рейде.', st.missing, plural(st.missing, 'деталь', 'детали', 'деталей'))}</div>` : ''}
        ${st.req.length ? `<div class="hint" style="margin-top:10px;background:rgba(242,180,90,.1);border-color:rgba(242,180,90,.3)">${ic('triangle-alert')}<div>${T('Без этих деталей оружие не будет стрелять: <b>{0}</b>', st.req.map(esc).join(', '))}</div></div>` : ''}
      </div>
      <div class="card">
        <h3 class="card-title">${ic('wand-sparkles')} ${T('Собрать за меня')}</h3>
        <div class="row"><button class="small" data-act="bdAuto" data-v="rec">${ic('crosshair', 'sm')} ${T('Минимум отдачи')}</button><button class="small" data-act="bdAuto" data-v="ergo">${ic('hand', 'sm')} ${T('Максимум эргономики')}</button></div>
        <label class="row small" style="margin-top:8px"><input type="checkbox" id="bdAvail" ${BU.avail ? 'checked' : ''}> ${T('Только детали, которые можно купить')}</label>
        <div class="muted small" style="margin-top:4px">${T('Прицел остаётся ваш: поставьте его сами в слот прицела.')}</div>
        ${presets.length ? `<h3 class="card-title" style="margin-top:14px">${ic('package')} ${T('Заводские сборки')}</h3><div class="row">${presets.map((p) => `<button class="small ${preset === p ? 'on' : ''}" data-act="bdPreset" data-id="${p}">${esc(item(p).s || item(p).n)}</button>`).join('')}</div>` : ''}
        <h3 class="card-title" style="margin-top:14px">${ic('save')} ${T('Сохранить и поделиться')}</h3>
        <div class="row"><input id="bdName" placeholder="${T('Название, например «АК на отдачу»')}" maxlength="40" value="${esc(BU.name)}" class="grow">
          <button class="small primary" data-act="bdSave">${ic('save', 'sm')} ${T('Сохранить')}</button></div>
        <div class="row" style="margin-top:8px"><button class="small" data-act="bdCopy">${ic('copy', 'sm')} ${T('Скопировать код сборки')}</button><button class="small" data-act="bdClear">${ic('rotate-ccw', 'sm')} ${T('Снять все детали')}</button></div>
      </div>
    </div>
    <div class="card bd-tree">
      <h3 class="card-title">${ic('list-tree')} ${T('Детали')} <span class="muted small" style="text-transform:none;letter-spacing:0">${T('нажмите на слот, чтобы выбрать')}</span></h3>
      ${rows.map(({ sl, path, mid, depth }) => {
        const open = BU.pick === path;
        const chip = mid ? modChip(mid) : null;
        return `<div class="bd-slot ${open ? 'open' : ''} ${!mid && sl.req ? 'need' : ''}" style="margin-left:${depth * 18}px">
          <div class="bd-slot-h click" data-act="bdPick" data-v="${esc(path)}">
            ${mid ? `<img class="icon sm" src="${esc(chip.it.icon || '')}" alt="" loading="lazy">` : `<span class="bd-empty">${ic('plus', 'sm')}</span>`}
            <div class="grow"><div class="small muted">${esc(sl.n)}${sl.req ? ` <span class="warn">${T('· обязательно')}</span>` : ''}</div>
              <div class="bd-slot-name">${mid ? esc(chip.it.n) : `<span class="dim">${T('пусто')}</span>`}</div>
              ${mid && chip.bits ? `<div class="small bd-bits">${chip.bits}</div>` : ''}</div>
            ${mid ? `<button class="icon-btn ghost" data-act="bdZoom" data-id="${mid}" title="${T('Рассмотреть деталь')}">${ic('search', 'sm')}</button><span class="price small muted">${priceOf(mid) ? kRub(priceOf(mid).p) : '—'}</span><button class="icon-btn ghost" data-act="bdRemove" data-v="${esc(path)}" title="${T('Снять')}">${ic('x')}</button>` : ''}
            ${ic(open ? 'chevron-down' : 'chevron-right', 'sm')}
          </div>
          ${open ? `<div class="bd-picker" id="bdPicker">${pickerHtml(sl, path)}</div>` : ''}
        </div>`;
      }).join('') || `<div class="muted">${T('У этого оружия нет слотов для деталей.')}</div>`}
    </div>
  </div>`;
}

function pickerHtml(sl, path) {
  const q = BU.pickQ.trim().toLowerCase();
  const cur = BU.mods[path];
  const opts = sl.items.filter((id) => BD.mods[id] && B.items[id]).map((id) => {
    const m = BD.mods[id], it = B.items[id];
    return { id, m, it, pr: priceOf(id), conf: conflictWith(id, BU, path) };
  }).filter((o) => !q || (o.it.n + ' ' + o.it.s).toLowerCase().includes(q));
  const key = { rec: (o) => (o.m.rec || 0) - (o.m.ergo || 0) / 1000, ergo: (o) => -(o.m.ergo || 0), price: (o) => (o.pr ? o.pr.p : 1e12) };
  opts.sort((a, b) => key[BU.sort](a) - key[BU.sort](b));
  return `<div class="row" style="margin-bottom:8px">
      <label class="search grow">${ic('search', 'sm')}<input id="bdPickQ" placeholder="${T('Поиск детали')}" value="${esc(BU.pickQ)}"></label>
      <div class="tabs">${[['rec', T('Отдача')], ['ergo', T('Эргономика')], ['price', T('Цена')]].map(([k, n]) => `<button class="${BU.sort === k ? 'on' : ''}" data-act="bdSort" data-v="${k}">${n}</button>`).join('')}</div>
    </div>
    <div class="bd-opts">${opts.map((o) => {
      const chip = modChip(o.id);
      const sub = (o.m.slots || []).length;
      return `<div class="bd-opt ${cur === o.id ? 'on' : ''} ${o.conf ? 'off' : 'click'}" ${o.conf ? `title="${T('Не ставится вместе с: {0}', esc(item(o.conf).n))}"` : `data-act="bdSet" data-id="${o.id}" data-v="${esc(path)}"`}>
        <img class="icon" src="${esc(IMG(o.id, 'grid-image'))}" alt="" loading="lazy" onerror="this.src='${esc(o.it.icon || '')}'">
        <div class="grow"><b>${esc(o.it.n)}</b><div class="small bd-bits">${chip.bits || `<span class="muted">${T('без изменений характеристик')}</span>`}${sub ? ` · <span class="muted">${sub} ${plural(sub, 'слот', 'слота', 'слотов')}</span>` : ''}</div>
          ${o.conf ? `<div class="small bad">${ic('ban', 'sm')} ${T('мешает: {0}', esc(item(o.conf).s || item(o.conf).n))}</div>` : ''}</div>
        <div class="price small" style="text-align:right">${o.pr ? `<b>${rub(o.pr.p)}</b><div class="muted">${esc(o.pr.src)}</div>` : `<span class="muted">${T('только найти')}</span>`}</div>
      </div>`;
    }).join('') || `<div class="muted small">${T('Ничего не нашлось')}</div>`}</div>`;
}

function refreshPicker() {
  const box = $('#bdPicker');
  if (!box || !BU.pick) return;
  let found = null;
  walk(BU, (sl, path) => { if (path === BU.pick) found = sl; });
  if (!found) return;
  box.innerHTML = pickerHtml(found, BU.pick);
  bindPicker();
}
function bindPicker() {
  const pq = $('#bdPickQ');
  if (pq) pq.oninput = () => { BU.pickQ = pq.value; const pos = pq.selectionStart; refreshPicker(); const n = $('#bdPickQ'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } };
}

function afterBuilder() {
  const c = $('#bdCode'); if (c) c.onkeydown = (e) => { if (e.key === 'Enter') builderAct('bdCodeGo', c); };
  const s = $('#bdSearch');
  if (s) s.oninput = () => { BU.q = s.value; clearTimeout(afterBuilder.t); afterBuilder.t = setTimeout(() => { const pos = s.selectionStart; render(); const n = $('#bdSearch'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }, 120); };
  const a = $('#bdAvail'); if (a) a.onchange = () => { BU.avail = a.checked; };
  const nm = $('#bdName'); if (nm) nm.oninput = () => { BU.name = nm.value; };
  bindPicker();
  bindTilt($('#bdImg'));
  const op = document.querySelector('.bd-slot.open');
  if (op && afterBuilder.scroll) { afterBuilder.scroll = false; op.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
}

// Объёмный вид: картинка наклоняется за курсором (или пальцем), с бликом и тенью.
function bindTilt(box) {
  if (!box) return;
  const card = box.querySelector('.bd-tilt');
  const move = (x, y) => {
    const r = box.getBoundingClientRect();
    const px = (x - r.left) / r.width - 0.5, py = (y - r.top) / r.height - 0.5;
    card.style.transform = `rotateY(${px * 26}deg) rotateX(${-py * 18}deg) translateZ(18px)`;
    card.style.setProperty('--gx', `${(px + 0.5) * 100}%`);
    card.style.setProperty('--gy', `${(py + 0.5) * 100}%`);
    box.classList.add('tilting');
  };
  const reset = () => { card.style.transform = ''; box.classList.remove('tilting'); };
  box.onmousemove = (e) => move(e.clientX, e.clientY);
  box.onmouseleave = reset;
  box.ontouchmove = (e) => { const t = e.touches[0]; if (t) move(t.clientX, t.clientY); };
  box.ontouchend = reset;
}

// Просмотр в большом разрешении (картинка 8x с tarkov.dev): колесо — масштаб, перетаскивание — сдвиг.
function openZoom(id) {
  const old = $('#bdLightbox'); if (old) old.remove();
  const it = item(id);
  const lb = document.createElement('div');
  lb.id = 'bdLightbox'; lb.className = 'bd-lightbox';
  lb.innerHTML = `<div class="bd-lb-top"><b>${esc(it.n || '')}</b><span class="muted small">${T('колесо мыши или щипок — масштаб, перетаскивание — сдвиг')}</span><span class="spacer"></span><button class="icon-btn" id="bdLbClose" title="${T('Закрыть (Esc)')}">${ic('x')}</button></div>
    <div class="bd-lb-stage"><img id="bdLbImg" src="${esc(IMG(id, '8x'))}" alt="" draggable="false" onerror="this.onerror=null;this.src='${esc(IMG(id, '512'))}'"></div>`;
  document.body.appendChild(lb);
  const img = $('#bdLbImg'), stage = lb.querySelector('.bd-lb-stage');
  let k = 1, x = 0, y = 0, drag = null, pinch = null;
  const apply = () => { img.style.transform = `translate(${x}px, ${y}px) scale(${k})`; };
  const zoomAt = (f, cx, cy) => {
    const r = stage.getBoundingClientRect();
    const ox = cx - r.left - r.width / 2 - x, oy = cy - r.top - r.height / 2 - y;
    const nk = Math.max(1, Math.min(8, k * f));
    x -= ox * (nk / k - 1); y -= oy * (nk / k - 1); k = nk;
    if (k === 1) { x = 0; y = 0; }
    apply();
  };
  stage.onwheel = (e) => { e.preventDefault(); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX, e.clientY); };
  stage.onmousedown = (e) => { drag = { sx: e.clientX - x, sy: e.clientY - y }; stage.classList.add('drag'); };
  window.addEventListener('mousemove', (e) => { if (drag) { x = e.clientX - drag.sx; y = e.clientY - drag.sy; apply(); } });
  window.addEventListener('mouseup', () => { drag = null; stage.classList.remove('drag'); });
  stage.ondblclick = (e) => zoomAt(k > 1.5 ? 1 / k : 2.5, e.clientX, e.clientY);
  stage.ontouchstart = (e) => {
    if (e.touches.length === 2) pinch = { d: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY) };
    else drag = { sx: e.touches[0].clientX - x, sy: e.touches[0].clientY - y };
  };
  stage.ontouchmove = (e) => {
    e.preventDefault();
    if (pinch && e.touches.length === 2) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      zoomAt(d / pinch.d, (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2); pinch.d = d;
    } else if (drag) { x = e.touches[0].clientX - drag.sx; y = e.touches[0].clientY - drag.sy; apply(); }
  };
  stage.ontouchend = () => { drag = null; pinch = null; };
  const close = () => { lb.remove(); document.removeEventListener('keydown', esc1); };
  const esc1 = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc1);
  $('#bdLbClose').onclick = close;
  lb.onclick = (e) => { if (e.target === lb) close(); };
}

function setWeapon(id, mods = null) {
  BU.weapon = id; BU.pick = null; BU.pickQ = ''; BU.name = '';
  const w = BD.weapons[id];
  const def = w && w.def && BD.presets[w.def];
  BU.mods = mods || (def ? fitParts(id, def.parts) : {});
}

function builderAct(act, el) {
  const { id, v } = el.dataset;
  const A = {
    bdRetry: () => render(),
    bdZoom: () => openZoom(id),
    bdCat: () => { BU.cat = v; render(); },
    bdWeapon: () => { setWeapon(id); render(); $('#view').scrollTop = 0; },
    bdBack: () => { BU.weapon = null; render(); },
    bdPick: () => { BU.pick = BU.pick === v ? null : v; BU.pickQ = ''; afterBuilder.scroll = true; render(); },
    bdSort: () => { BU.sort = v; refreshPicker(); },
    bdSet: () => {
      for (const k of Object.keys(BU.mods)) if (k.startsWith(v + '/')) delete BU.mods[k];
      BU.mods[v] = id; BU.pick = null; cleanBuild(BU); render();
    },
    bdRemove: () => { delete BU.mods[v]; cleanBuild(BU); render(); },
    bdClear: () => { BU.mods = {}; BU.pick = null; render(); },
    bdPreset: () => { BU.mods = fitParts(BU.weapon, BD.presets[id].parts); BU.pick = null; render(); },
    bdAuto: () => { autoBuild(v); BU.pick = null; render(); toast(v === 'ergo' ? T('Собрано на максимум эргономики') : T('Собрано на минимум отдачи'), 'wand-sparkles', 2000); },
    bdSave: () => {
      const bid = BU.saveId && (S.progress.builds || {})[BU.saveId] && (S.progress.builds[BU.saveId].weapon === BU.weapon) ? BU.saveId : Date.now().toString(36);
      BU.saveId = bid;
      const name = BU.name.trim() || item(BU.weapon).s;
      setProgress([{ section: 'builds', key: bid, value: { id: bid, name, weapon: BU.weapon, mods: { ...BU.mods }, t: Date.now() } }]).then(() => toast(T('Сборка сохранена'), 'save', 1800));
    },
    bdOpen: () => { const b = S.progress.builds[id]; if (!b) return; setWeapon(b.weapon, { ...b.mods }); cleanBuild(BU); BU.name = b.name; BU.saveId = b.id; render(); },
    bdDelSaved: () => {
      if (el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.classList.add('on'); el.title = T('Нажмите ещё раз, чтобы удалить'); toast(T('Нажмите ещё раз, чтобы удалить сборку'), 'trash-2', 1800); return; }
      setProgress([{ section: 'builds', key: id, value: null }]);
    },
    bdCopy: () => copyText(buildCode()).then(() => toast(T('Код сборки скопирован — отправьте его другу'), 'copy')),
    bdPaste: () => { BU.codeOpen = !BU.codeOpen; render(); const c = $('#bdCode'); if (c) c.focus(); },
    bdCodeGo: () => {
      const box = $('#bdCode');
      const b = readCode(box && box.value);
      if (!b) { toast(T('Это не код сборки. Он начинается с RB1:'), 'link', 3000); if (box) box.focus(); return; }
      BU.codeOpen = false; setWeapon(b.weapon, b.mods); cleanBuild(BU); render();
    },
  };
  if (A[act]) { A[act](); return true; }
  return false;
}

function copyText(t) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t).catch(() => fallbackCopy(t));
  return Promise.resolve(fallbackCopy(t));
}
function fallbackCopy(t) {
  const ta = document.createElement('textarea');
  ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } catch { /* ignore */ }
  ta.remove();
}
