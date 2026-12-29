/* Места с фото: где лежат ключи и документы, какие двери открывают ключи, как выглядит место квеста.
   Данные — B.places (tools/update-places.js). Здесь список и карточка в панели карты, просмотр фото и экран «Источники». */
'use strict';

const Places = (() => {
  // [вид, название, значок, показан сразу]
  const KINDS = [['key', T('Где лежат ключи'), 'key-round', true], ['door', T('Двери под ключ'), 'lock', true], ['doc', T('Документы'), 'file-text', true], ['quest', T('Квесты'), 'scroll-text', false]];
  const st = { q: '', kinds: Object.fromEntries(KINDS.map((k) => [k[0], k[3]])), group: null, entry: null, view: '', i: 0, first: null, near: false }; // first — место, с которого открыли карточку; near — открыта из «Рядом»
  const ALSO = { '6582dbf0b8d7830efc45016f': T('ключ от комнаты отдыха') }; // как ключ называют игроки — для поиска
  const WIKI = { en: 'https://escapefromtarkov.fandom.com/wiki/', ru: 'https://escapefromtarkov.fandom.com/ru/wiki/' };
  // Страница фото. l: 'ru' — оно лежит в русской вики, остальные в английской
  const fileUrl = (f, p) => WIKI[(p && p.l) || 'en'] + 'File:' + encodeURIComponent(f.replace(/ /g, '_'));
  const WIKI_NAME = 'Escape from Tarkov Wiki', wikiName = (p) => WIKI_NAME + (p && p.l === 'ru' ? ` ${T('(русская)')}` : '');
  const wikiUrl = (lang, title) => WIKI[lang] + encodeURIComponent(title.replace(/ /g, '_'));
  const baseName = (nn) => nn.replace(/^night-/, '').replace(/-21$/, '').replace(/-dark$/, '');
  const dbOf = (mapId) => (B.places && B.maps[mapId] && B.places[baseName(B.maps[mapId].nn)]) || null;
  const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
  // высота бывает неизвестна (точка с карты вики): тогда её нет, и метка видна на всех этажах
  const xyz = (p) => (p[1] === null ? { x: p[0], z: p[2] } : { x: p[0], y: p[1], z: p[2] });
  const date = (s) => new Date(s + 'T00:00').toLocaleDateString(I18N.locale);
  const link = (url, text) => `<a href="${esc(url)}" data-act="url" data-url="${esc(url)}">${text}</a>`;

  // ---------- что есть на карте ----------
  let cache = null;
  function data(mapId = ui.map.mapId) {
    if (cache && cache.id === mapId && cache.b === B) return cache;
    const db = dbOf(mapId);
    if (!db) return null;
    const entries = new Map(), pts = [];
    const add = (e) => { entries.set(e.id, e); return e; };
    const at = (kind, e, n, p, b) => pts.push({ kind, e: e.id, n, p: p || null, b });
    for (const k of db.keys) {
      const it = item(k.k), e = add({ id: 'k:' + k.k, item: k.k, name: it.n, rec: k, kinds: [], txt: [it.n, it.s, k.w, k.wr, ALSO[k.k], k.door && k.door.t, k.spawn && k.spawn.t].filter(Boolean).join(' ') }); // на вики ключ бывает назван иначе, чем в игре
      if (k.spawn) { e.kinds.push('key'); k.spawn.pts.forEach((s, n) => at('key', e, n, s.p, s.b)); }
      if (k.door) { e.kinds.push('door'); if (k.door.pts.length) k.door.pts.forEach((s, n) => at('door', e, n, s.p, k.door.b)); else at('door', e, 0, null, k.door.b); }
      e.txt += [k.door && k.door.b, ...(k.spawn ? k.spawn.pts.map((s) => s.b) : [])].map((b) => ' ' + (db.buildings[b] || '')).join('');
    }
    for (const id of new Set(db.docs.map((d) => d.i))) {
      const list = db.docs.filter((d) => d.i === id), it = item(id), e = add({ id: 'd:' + id, item: id, name: it.n, docs: list, kinds: ['doc'], txt: it.n + ' ' + it.s });
      list.forEach((d, n) => at('doc', e, n, d.p, d.b));
    }
    const ids = mapGroup(mapId);
    for (const [id, q] of Object.entries(db.quests)) {
      const t = B.tasks[id];
      if (!t) continue;
      const where = [];
      for (const o of t.objectives) {
        for (const z of o.zones || []) if (ids.includes(z.map) && z.position) where.push({ o, p: z.position });
        for (const l of o.possibleLocations || []) if (ids.includes(l.map)) for (const p of l.positions || []) where.push({ o, p, may: true });
      }
      const e = add({ id: 'q:' + id, task: id, name: t.name, quest: q, where, kinds: ['quest'], txt: t.name + ' ' + q.w });
      where.forEach((w, n) => at('quest', e, n, [w.p.x, w.p.y, w.p.z]));
    }
    // Одно здание — одна метка. Точки без известного здания прибавляем к ближайшей метке в пределах 15 м
    const groups = [], byB = {};
    for (const x of pts) if (x.b !== undefined) (byB[x.b] = byB[x.b] || groups[groups.push({ name: db.buildings[x.b], pts: [] }) - 1]).pts.push(x);
    for (const x of pts) if (x.b === undefined && x.p) {
      let best = null, d = 15;
      for (const g of groups) for (const y of g.pts) if (y.p && flat(x.p, y.p) < d) { d = flat(x.p, y.p); best = g; }
      if (best) best.pts.push(x); else groups.push({ name: '', pts: [x] });
    }
    groups.forEach((g, i) => {
      const own = g.pts.filter((x) => x.p);
      g.i = i;
      if (!own.length) return;
      const sum = (a) => own.reduce((s, c) => s + flat(a.p, c.p), 0), mid = own.reduce((a, c) => (sum(c) < sum(a) ? c : a)).p;
      g.p = { x: mid[0], z: mid[2] }; // без высоты: метка здания видна на всех этажах
    });
    return (cache = { id: mapId, b: B, db, entries, groups });
  }
  const shown = (g) => g.pts.filter((x) => st.kinds[x.kind] && match(cache.entries.get(x.e)));
  const words = () => st.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const match = (e) => { const t = e.txt.toLowerCase(); return words().every((w) => t.includes(w)); };
  const uniq = (l) => [...new Set(l.map((x) => x.e))];
  // Метки для карты: здание, сколько в нём разных ключей, документов и квестов
  function marks(mapId) {
    const d = data(mapId);
    if (!d) return [];
    return d.groups.filter((g) => g.p).map((g) => ({ i: g.i, p: g.p, list: shown(g) })).filter((m) => m.list.length).map((m) => {
      const names = uniq(m.list).map((id) => d.entries.get(id).name), kinds = new Set(m.list.map((x) => x.kind));
      return { i: m.i, p: m.p, n: names.length, ic: kinds.size === 1 ? KINDS.find((k) => kinds.has(k[0]))[2] : 'camera', label: d.groups[m.i].name || names[0] };
    });
  }
  // Для поиска по карте
  function searchList(mapId) {
    const d = data(mapId);
    if (!d) return [];
    return [...d.entries.values()].map((e) => ({ e, x: d.groups.flatMap((g) => g.pts).find((x) => x.e === e.id && x.p) })).filter((r) => r.x)
      .map(({ e, x }) => ({ txt: e.txt + ` ${T('фото')}`, label: e.name, p: xyz(x.p), open: () => open(e.id, x.kind) }));
  }

  // ---------- фото ----------
  const ready = new Map(); // фото, прочитанные из памяти телефона: файл -> адрес blob
  const info = (f) => { for (const m of Object.values(B.places)) if (m.photos[f]) return m.photos[f]; return null; };
  const keyOf = (f) => 'photo:' + info(f).v + ':' + f;
  const cdn = (p) => `https://static.wikia.nocookie.net/escapefromtarkov_${p.l === 'ru' ? 'ru_' : ''}gamepedia/images/${p.u}/revision/latest/scale-to-width-down/1280?cb=${p.v}`;
  const mapNow = () => (B.maps[ui.map.mapId] ? baseName(B.maps[ui.map.mapId].nn) : '');
  const apiPath = (f) => `/api/photo?m=${mapNow()}&f=${encodeURIComponent(f)}`;
  // Приложение на телефоне: фото берём с компьютера, а без него — прямо с вики, и храним у себя
  const failed = async (r) => { const e = await r.json().catch(() => ({})); return Object.assign(new Error('HTTP ' + r.status), { blocked: !!e.blocked || r.status === 403 || r.status === 429 }); };
  async function save(f) {
    const r = await (NET.down ? fetch(cdn(info(f)), { referrerPolicy: 'no-referrer' }) : fetch(NET.url(apiPath(f))));
    if (!r.ok) throw await failed(r);
    const b = await r.blob();
    await NET.put(keyOf(f), b);
    return b;
  }
  async function src(f) {
    if (!NET) return apiPath(f);
    if (ready.has(f)) return ready.get(f);
    const url = URL.createObjectURL(await NET.get(keyOf(f)) || await save(f));
    ready.set(f, url);
    if (ready.size > 40) { const [old, u] = ready.entries().next().value; ready.delete(old); URL.revokeObjectURL(u); }
    return url;
  }
  function show(img) {
    const f = img.dataset.photo, box = img.parentElement;
    if (!f || img.dataset.on) return;
    img.dataset.on = '1'; box.classList.remove('fail');
    pending.add(img); watch();
    img.onload = () => { pending.delete(img); box.classList.add('ok'); };
    const bad = (e) => {
      pending.delete(img);
      box.classList.add('fail'); delete img.dataset.on;
      const el = $('.pg-fail', box); if (el) el.innerHTML = failHtml(f, e && e.blocked);
      fillNote();
    };
    // на компьютере фото грузит сама картинка, поэтому причину отказа спрашиваем отдельно
    img.onerror = (e) => { e.stopPropagation(); if (NET) bad(); else fetch(apiPath(f)).then(async (r) => bad(r.ok ? null : await failed(r)), () => bad()); };
    src(f).then((u) => { img.style.visibility = ''; img.src = u; }, bad);
  }
  // Первое фото карты ждёт, пока компьютер скачает архив со всеми её фото: показываем, сколько осталось
  const pending = new Set();
  let timer = 0, pack = { map: '', now: null, saved: false, size: 0 };
  async function askPack() {
    if (NET && NET.down) return;
    const map = mapNow(), path = '/api/photo-state?m=' + map;
    const r = await fetch(NET ? NET.url(path) : path).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (!r) return; // на компьютере старая версия программы
    pack = { map, ...r };
    const text = pack.now ? T('Скачиваю фото карты: {0}% из {1}', Math.min(99, Math.round(pack.now.got / pack.now.size * 100)), mb(pack.now.size)) : '';
    for (const img of pending) { if (!img.isConnected) pending.delete(img); else if (img.parentElement) img.parentElement.dataset.wait = text; }
    fillNote();
  }
  const mb = (n) => Math.max(1, Math.round(n / 1e6)) + ` ${T('МБ')}`;
  function watch() {
    if (timer) return;
    timer = setInterval(() => { if (!pending.size && !job) { clearInterval(timer); timer = 0; } askPack(); }, 1000);
  }
  const failHtml = (f, blocked) => (blocked
    ? `${ic('image')}<span>${T('Вики не отдаёт фото программам. Его можно посмотреть на сайте')}</span>`
    : `${ic('wifi-off')}<span>${T('Фото не загрузилось. Нажмите, чтобы попробовать ещё раз')}</span>`)
    + `<button class="small" data-act="url" data-url="${esc(fileUrl(f, info(f)))}">${ic('external-link', 'sm')} ${T('Открыть на вики')}</button>`;
  const photoImg = (f, alt) => `<img data-photo="${esc(f)}" alt="${esc(alt || '')}" draggable="false">`;

  // Все фото карты заранее. Телефон делает это сам, пока рядом компьютер; на компьютере — по кнопке.
  let job = null;
  const savedKey = (d) => `rb_photos_${d.db.map}`, savedSign = (d) => Object.values(d.db.photos).map((p) => p.v).sort().pop() + '/' + Object.keys(d.db.photos).length;
  const allSaved = (d) => localStorage.getItem(savedKey(d)) === savedSign(d);
  async function fill(mapId = ui.map.mapId) {
    const d = data(mapId);
    // открыли другую карту — сохраняем её фото, а прежняя докачается, когда к ней вернутся
    if (!d || mapId !== ui.map.mapId || (job && job.map === d.db.map) || (NET && allSaved(d)) || (NET && NET.down)) return;
    const list = NET ? Object.keys(d.db.photos) : Object.keys(d.db.photos).slice(0, 1), me = (job = { map: d.db.map, n: 0, of: list.length });
    let bad = 0;
    watch();
    const have = new Set(NET ? await NET.get('photoList') || [] : []);
    for (const f of list) {
      if (job !== me || (NET && NET.down)) { bad++; break; }
      try {
        if (!NET) await fetch(apiPath(f)).then(async (r) => { if (!r.ok) throw await failed(r); return r.blob(); });
        else if (!have.has(keyOf(f))) { await save(f); have.add(keyOf(f)); await new Promise((r) => setTimeout(r, 60)); }
      } catch (e) { bad++; if (e.blocked || bad > 8) break; }
      me.n++;
      if (me.n % 10 === 0) { if (NET) NET.put('photoList', [...have]); fillNote(); }
    }
    if (NET) await NET.put('photoList', [...have]);
    if (job !== me) return;
    job = null;
    if (!bad && NET) localStorage.setItem(savedKey(d), savedSign(d));
    if (NET) fillNote(); else askPack();
  }
  function fillHtml() {
    const d = data();
    if (!d) return '';
    const all = Object.keys(d.db.photos).length, own = !NET && !S.remote, here = pack.map === d.db.map, bar = (k) => `<div class="bar" style="margin-top:6px"><div style="width:${k * 100}%"></div></div>`;
    if (NET ? allSaved(d) : here && pack.saved) return `<div class="small good">${ic('circle-check', 'sm')} ${T('Все фото этой карты сохранены {0}: {1}.{2}', own ? T('на компьютере') : NET ? T('на телефоне') : T('на компьютере'), all, own || NET ? ` ${T('Интернет не нужен.')}` : '')}</div>`;
    if (here && pack.now) return `<div class="small muted">${ic('download', 'sm')} ${T('{0} фото карты: {1} из {2}', own ? T('Скачиваю') : T('Компьютер скачивает'), mb(pack.now.got), mb(pack.now.size))}</div>${bar(pack.now.got / pack.now.size)}`;
    if (NET && job && job.map === d.db.map) return `<div class="small muted">${ic('download', 'sm')} ${T('Сохраняю фото на телефон: {0} из {1}', job.n, job.of)}</div>${bar(job.n / job.of)}`;
    if (NET) return `<div class="small muted">${ic('info', 'sm')} ${T('Фото сохраняются на телефон сами, когда включён компьютер. Уже открытые видны и без интернета.')}</div>`;
    if (S.remote) return '';
    return `<button class="small" data-act="plSave">${ic('download', 'sm')} ${T('Скачать все фото карты: {0}{1}', all, here && pack.size ? ', ' + mb(pack.size) : '')}</button><div class="muted small" style="margin-top:6px">${T('Они скачаются и сами, когда вы откроете первое фото. Дальше интернет не нужен.')}</div>`;
  }
  const fillNote = () => { const el = $('#plFill'); if (el) el.innerHTML = fillHtml(); };

  // ---------- карточка ----------
  const STATUS = { 2: ['good', 'circle-check', T('Два источника'), T('Точка есть и в данных tarkov.dev, и на карте вики, и они совпадают')], 1: ['muted', 'circle-dot', T('Один источник'), T('Второго независимого подтверждения для этой точки нет')] };
  const chip = (cls, icon, text, title = '') => `<span class="pl-chip ${cls}" title="${esc(title)}">${ic(icon, 'sm')} ${esc(text)}</span>`;
  // Порядок мест: то, с которого открыли, потом это здание, потом ближние к вам. Без позиции — по зданиям, без фото — в конце
  function sorted(list, here) {
    const me = MapView.here(), far = (x) => (me && x.p ? LootFinder.dist(me, xyz(x.p)) : 0);
    const rank = (o) => [o.n === st.first ? 0 : 1, here && here.has(o.n) ? 0 : 1, me && !o.x.p ? 1 : 0, far(o.x), o.x.ph ? 0 : 1, o.x.b ?? 99, o.n];
    return list.map((x, n) => ({ x, n })).map((o) => ({ x: o.x, r: rank(o) })).sort((a, b) => { const i = a.r.findIndex((v, k) => v !== b.r[k]); return i < 0 ? 0 : a.r[i] - b.r[i]; }).map((o) => o.x);
  }
  // Кадры карточки: { f, c, en, p, s, place, b, note }
  function slides(d, e, view) {
    const out = [], put = (ph, x) => (ph && ph.length ? ph.forEach(([f, c, en]) => out.push({ f, c, en, ...x })) : out.push({ ...x }));
    if (view === 'key') {
      const s = e.rec.spawn, here = st.group === null ? null : new Set(d.groups[st.group].pts.filter((x) => x.e === e.id && x.kind === 'key').map((x) => x.n));
      sorted(s.pts, here).forEach((x, i) => put(x.ph, { p: x.p, s: x.s, w: x.w, place: i + 1, b: x.b, m: x.m, cont: x.c, t: x.t, en: x.en }));
      for (const [f, c, en] of s.ph || []) out.push({ f, c, en, note: T('Общий вид, не точка') });
    } else if (view === 'door') {
      const r = e.rec.door, one = r.pts.length === 1 ? r.pts[0] : null;
      const base = { p: one && one.p, s: one && one.s, b: r.b };
      put(r.ph, { ...base, note: T('Дверь и путь к ней') });
      for (const [f, c, en] of r.in || []) out.push({ f, c, en, ...base, note: T('За дверью') });
    } else if (view === 'doc') {
      const here = st.group === null ? null : new Set(d.groups[st.group].pts.filter((x) => x.e === e.id).map((x) => x.n));
      sorted(e.docs, here).forEach((x, i) => put(x.ph, { p: x.p, s: x.s, w: x.w, place: i + 1, b: x.b, m: x.m, t: x.t, en: x.en }));
    } else put(e.quest.ph, {});
    return out;
  }
  let cur = null; // { d, e, view, list } — открытая карточка
  const TITLES = { key: (e) => T('Где лежит ({0})', e.rec.spawn.pts.length), door: () => T('Что открывает') };
  function open(id, view, group = null, first = null) {
    const d = data(), e = d && d.entries.get(id);
    if (!e) return;
    Object.assign(st, { entry: id, view: e.kinds.includes(view) ? view : e.kinds[0], group, i: 0, first, near: first !== null });
    setSide(true, 'places'); renderPane();
    if (!SMALL()) MapView.pinsFit(group === null ? null : d.groups[group].pts.filter((x) => x.e === id && x.p).map((x) => xyz(x.p)));
  }
  function openGroup(i) {
    const d = data(), ids = uniq(shown(d.groups[i]));
    if (ids.length === 1) { const x = shown(d.groups[i])[0]; open(x.e, x.kind, i); return; }
    Object.assign(st, { group: i, entry: null, first: null, near: false });
    setSide(true, 'places'); renderPane();
  }
  const iconOf = (e) => (e.item ? iconImg(item(e.item), 'icon sm') : `<span class="pl-ico">${ic('scroll-text', 'sm')}</span>`);
  function sub(e, only) {
    const p = [], n = (l) => l.length;
    if (e.rec) {
      if (e.rec.spawn && (!only || only.key)) p.push(T('может лежать: {0} {1}', only ? only.key : n(e.rec.spawn.pts), plural(only ? only.key : n(e.rec.spawn.pts), 'место', 'места', 'мест')));
      if (e.rec.door && (!only || only.door)) p.push(T('дверь'));
    } else if (e.docs) p.push(`${only ? only.doc : n(e.docs)} ${plural(only ? only.doc : n(e.docs), 'место', 'места', 'мест')}`); else p.push(esc(trader(B.tasks[e.task].trader).name));
    const x = e.rec ? (e.rec.door && e.rec.door.x) || (e.rec.spawn && e.rec.spawn.x) : e.quest && e.quest.x;
    return p.join(' · ') + (x ? ` · <span class="warn">${T('источники расходятся')}</span>` : '');
  }
  const row = (e, view, group, only) => `<div class="msr-i pl-row" data-act="plOpen" data-id="${e.id}" data-v="${view}" data-g="${group ?? ''}">${iconOf(e)}<span class="grow"><b>${esc(e.name)}</b><small>${sub(e, only)}</small></span>${ic('chevron-right', 'sm')}</div>`;
  function rows(d, g) {
    const by = {};
    for (const x of shown(g)) { const r = (by[x.e] = by[x.e] || {}); r[x.kind] = (r[x.kind] || 0) + 1; }
    return Object.entries(by).map(([id, only]) => row(d.entries.get(id), KINDS.find((k) => only[k[0]])[0], g.i, only)).join('');
  }
  const back = `<button class="icon-btn pl-back" data-act="plBack" title="${T('Назад')}">${ic('undo-2')}</button>`;

  function listHtml() {
    const d = data();
    if (!d) return `<div class="hint neutral small">${ic('camera', 'sm')}<div>${T('Для этой карты на вики нет фото мест.')}</div></div>`;
    const groups = d.groups.map((g) => ({ g, n: uniq(shown(g)).length })).filter((x) => x.n).sort((a, b) => !a.g.name - !b.g.name || b.n - a.n);
    const named = groups.filter((x) => x.g.name), rest = groups.filter((x) => !x.g.name);
    const count = (k) => new Set(d.groups.flatMap((g) => g.pts.filter((x) => x.kind === k).map((x) => x.e))).size;
    return `<div class="pl-kinds">${KINDS.map(([k, nm, icon]) => `<button class="small ${st.kinds[k] ? 'on' : ''}" data-act="plKind" data-v="${k}">${ic(icon, 'sm')} ${nm} <span class="cnt">${count(k)}</span></button>`).join('')}</div>
      ${named.map(({ g, n }) => `<details class="pl-b" ${words().length || named.length < 4 ? 'open' : ''}><summary>${ic('house', 'sm')}<span class="grow">${esc(g.name)}</span><span class="cnt">${n}</span></summary>${rows(d, g)}</details>`).join('')}
      ${rest.length ? `<div class="legend-sect" style="margin-top:12px">${T('Отдельные места')}</div>${[...new Map(rest.flatMap(({ g }) => shown(g).map((x) => [x.e, g]))).entries()].map(([id]) => { const e = d.entries.get(id); return row(e, e.kinds.find((k) => st.kinds[k]), null); }).join('')}` : ''}
      ${groups.length ? '' : `<div class="muted small" style="padding:12px 2px">${words().length ? T('Ничего не найдено. Попробуйте часть названия ключа или здания.') : T('Включите хотя бы один вид мест выше.')}</div>`}
      <div id="plFill" style="margin-top:14px">${fillHtml()}</div>
      <div class="muted small" style="margin-top:12px">${T('Шанс появления пишем, только если его называет источник.')} ${`<a href="#sources">${T('Откуда данные')}</a>`}</div>`;
  }
  function groupHtml(d, g) {
    return `<div class="pl-title">${back}<div class="grow"><b>${esc(g.name || T('Рядом друг с другом'))}</b><small>${T('Выберите, что показать')}</small></div></div><div style="margin-top:8px">${rows(d, g)}</div>`;
  }
  function cardHtml() {
    const { d, e, view, list } = cur, many = list.length > 1, photos = list.filter((x) => x.f).length;
    const t = e.task && B.tasks[e.task];
    const text = view === 'door' ? e.rec.door : view === 'key' ? e.rec.spawn : view === 'quest' ? e.quest : {};
    return `<div class="pl-title">${back}${iconOf(e)}<div class="grow"><b>${esc(e.name)}</b>${e.item && e.rec ? `<small>${fleaPrice(item(e.item)) ? rub(fleaPrice(item(e.item))) + ` ${T('на барахолке')}` : T('на барахолке не продаётся')}</small>` : t ? `<small>${T('Квест · {0}', esc(trader(t.trader).name))}</small>` : ''}</div><button class="icon-btn pl-back only-m" data-act="toggleSide" title="${T('Закрыть')}">${ic('x')}</button></div>
      ${e.kinds.length > 1 ? `<div class="seg" style="margin-top:10px">${e.kinds.map((k) => `<button class="small ${k === view ? 'on' : ''}" data-act="plView" data-v="${k}">${esc(TITLES[k](e))}</button>`).join('')}</div>` : ''}
      <div class="pg"><div class="pg-track" id="pgTrack">${list.map((x, i) => `<div class="pg-s" ${x.f ? `data-act="plZoom" data-i="${i}"` : ''}>${x.f ? photoImg(x.f, x.c) + `<span class="pg-fail"></span>` : `<span class="pg-none">${ic('image')}${T('Фото этого места нет')}</span>`}</div>`).join('')}</div>
        ${many ? `<button class="pg-a l" data-act="plMove" data-v="-1" title="${T('Предыдущее')}">${ic('chevron-right')}</button><button class="pg-a r" data-act="plMove" data-v="1" title="${T('Следующее')}">${ic('chevron-right')}</button>` : ''}
        ${photos ? `<span class="pg-z">${ic('maximize', 'sm')}</span>` : ''}<span class="pg-n" id="pgN"></span><div class="pg-way" id="pgWay"></div></div>
      <div id="plInfo"></div><div class="pl-bar" id="plBar"></div>
      ${text.t && !(view === 'key' && text.pts.length === 1 && text.pts[0].t === text.t) ? `<div class="pl-text">${view === 'door' ? `<b>${T('Что открывает.')}</b> ` : ''}${esc(text.t)}${text.en ? ` <span class="muted">${T('(на английском: перевода нет)')}</span>` : ''}</div>` : ''}
      ${view === 'door' && e.rec.door.pts.length > 1 ? `<div class="row small" style="margin-top:8px"><span class="muted">${T('Дверей: {0}', e.rec.door.pts.length)}</span>${e.rec.door.pts.map((p, i) => `<button class="small" data-act="plGo" data-i="${i}">${ic('map-pin', 'sm')} ${i + 1}</button>`).join('')}</div>` : ''}
      ${view === 'quest' && e.where.length ? `<div class="legend-sect" style="margin-top:12px">${T('Точки на карте')}</div>${e.where.slice(0, 12).map((w, i) => `<div class="msr-i" data-act="plGo" data-i="${i}">${ic(w.may ? 'circle-help' : 'map-pin', 'sm')}<span class="grow" title="${esc(w.o.description)}">${esc(w.o.description)}${w.may ? ` <span class="muted">${T('(возможное место)')}</span>` : ''}</span></div>`).join('')}` : ''}
      ${text.x ? `<div class="pl-x">${ic('triangle-alert', 'sm')}<div>${T('<b>Источники расходятся.</b> {0}.', esc(text.x[0].toUpperCase() + text.x.slice(1)))}</div></div>` : ''}
      <div class="pl-src">${sourceLine(d, e, view)}</div>`;
  }
  function sourceLine(d, e, view) {
    const r = e.rec || e.quest || {}, links = [];
    if (r.wr) links.push(link(wikiUrl('ru', r.wr), T('вики на русском')));
    if (r.w) links.push(link(wikiUrl('en', r.w), T('вики на английском')));
    if (view === 'doc') links.push(link(wikiUrl('en', 'Map:' + d.db.title), T('карта вики')));
    links.push(link('https://tarkov.dev/map/' + d.db.map, 'tarkov.dev'));
    return T('Источники: {0}. Проверено {1}, игра {2}.', links.join(', '), date(d.db.checked), esc(d.db.game));
  }
  // Подпись под фото и точка на карте для текущего кадра
  function sync(fromMap) {
    const { d, e, view, list } = cur, x = list[st.i] || {}, box = $('#plInfo');
    if (!box) return;
    $('#pgN').textContent = `${st.i + 1}/${list.length}`;
    const imgs = document.querySelectorAll('#pgTrack .pg-s img');
    for (const im of imgs) if (Math.abs(Number(im.parentElement.dataset.i) - st.i) <= 1) show(im);
    const fl = x.p && x.p[1] !== null && MapView.floorOf(xyz(x.p)), places = view === 'key' ? e.rec.spawn.pts.length : view === 'doc' ? e.docs.length : 0;
    const where = x.b !== undefined && x.b !== null ? d.db.buildings[x.b] : '';
    const ph = x.f && d.db.photos[x.f];
    const way = x.p && MapView.wayTo(xyz(x.p)), told = x.t && x.t !== x.c ? `${esc(x.t)}${x.en ? ` <span class="muted">${T('(на английском: перевода нет)')}</span>` : ''}` : '';
    // расстояние и этаж — прямо на фото: их видно одним взглядом
    $('#pgWay').innerHTML = way || fl ? `${way ? wayHtml(way) : ''}${fl ? `<em>${esc(fl.f === null ? T('этаж «Земля»') : fl.name)}</em>` : ''}` : '';
    box.innerHTML = `${x.c ? `<div class="pl-cap">${esc(x.c)}</div>` : ''}${told ? `<div class="${x.c ? 'pl-told' : 'pl-cap'}">${told}</div>` : ''}
      ${where ? `<div class="pl-where">${ic('map-pin', 'sm')}<span>${esc(where)}</span></div>` : ''}
      <div class="row pl-chips">${x.place && places > 1 ? chip('', 'list-checks', T('Место {0} из {1}', x.place, places)) : ''}${x.note ? chip('', 'image', x.note) : ''}${x.w ? chip('warn', 'circle-help', T('Примерная точка с карты вики'), T('В данных tarkov.dev этой точки нет')) : x.p ? chip(...STATUS[x.s]) : x.place || (view === 'door' && !e.rec.door.pts.length) ? chip('warn', 'circle-help', T('Точная точка не подтверждена'), T('Известно только здание: координат в источниках нет')) : ''}${x.cont ? chip('', 'box', `${T('Внутри:')} ` + (B.containerNames[x.cont] || T('контейнер'))) : ''}${x.m ? chip('warn', 'info', { pvp: T('Только в PvP'), pve: T('Только в PvE'), 21: T('Только на Эпицентре 21+') }[x.m]) : ''}</div>
      ${x.p ? `<div class="row" style="margin-top:8px"><button class="small not-m" data-act="plShow">${ic('map-pin', 'sm')} ${T('На карте')}</button>${MapView.pinBtn(xyz(x.p), e.name, view === 'door' ? 'lock' : e.docs ? 'file-text' : 'key-round')}</div>` : ''}
      ${ph ? `<div class="pl-by">${T('Фото: {0}, {1}, {2}. Снимок игры © Battlestate Games', link(fileUrl(x.f, ph), esc(ph.by)), date(ph.d), wikiName(ph))}</div>` : ''}`;
    bar(x);
    MapView.pins(pinsOf(), x.p || null, !fromMap);
  }
  const wayHtml = (w) => `<svg class="way" viewBox="0 0 24 24" style="transform:rotate(${w.a}deg)"><path d="M12 2 20 21 12 16.5 4 21Z"/></svg><b class="way-m">${T('{0} м', w.m)}</b>`;
  // Главные кнопки карточки: отметить место и перейти к следующему одним касанием
  function bar(x) {
    const el = $('#plBar'), k = x.p && LootFinder.keyOf(xyz(x.p)), was = k && ui.loot.done[k];
    const two = cur.e.kinds.length > 1 ? cur.e.kinds.find((v) => v !== cur.view) : '';
    const other = two ? `<button class="only-m pl-two" data-act="plView" data-v="${two}">${ic(two === 'door' ? 'lock' : 'key-round', 'sm')}<small>${two === 'door' ? T('Дверь') : T('Ключ')}</small></button>` : '';
    el.innerHTML = other + (!x.p || cur.view === 'quest' ? '' : was
      ? `<button data-act="plUndo">${ic('undo-2', 'sm')} ${T('Вернуть')}</button><button class="primary" data-act="plNext">${T('Дальше')} ${ic('chevron-right', 'sm')}</button>`
      : `<button data-act="plNext">${T('Дальше')} ${ic('chevron-right', 'sm')}</button><button class="primary" data-act="plDone">${ic('check', 'sm')} ${T('Осмотрел')}</button>`);
  }
  // Следующее место: из «Рядом» — ближайшее другое, иначе следующее место этого же ключа
  function next() {
    const x = cur.list[st.i] || {}, fresh = (y) => y.p && !ui.loot.done[LootFinder.keyOf(xyz(y.p))];
    if (st.near) {
      const all = near(99), me = `${cur.e.id}/${cur.view}`, at = all.findIndex((y) => `${y.e.id}/${y.x.kind}` === me && x.p && flat(y.x.p, x.p) < 0.5);
      const y = all[at + 1] || all.find((z, i) => i !== at);
      if (y) return open(y.e.id, y.x.kind, null, y.x.n);
    } else {
      const n = cur.list.length;
      for (let i = 1; i < n; i++) { const y = cur.list[(st.i + i) % n]; if (fresh(y) && y.place !== x.place) return go((st.i + i) % n); }
    }
    toast(T('Других неосмотренных мест нет'), 'circle-check'); bar(x);
  }

  // ---------- «Рядом»: полоса внизу карты ----------
  // Ближайшие неосмотренные места. Этаж выше или ниже считаем дальше: туда ещё идти по лестнице
  function near(limit) {
    const d = data(), me = MapView.here();
    if (!d || !me) return [];
    const far = (p) => LootFinder.dist(me, xyz(p)) + (p[1] === null || me.y === undefined ? 0 : Math.abs(p[1] - me.y) * 3);
    const out = d.groups.flatMap(shown).filter((x) => x.p && !ui.loot.done[LootFinder.keyOf(xyz(x.p))]).map((x) => ({ x, e: d.entries.get(x.e), r: far(x.p) })).sort((a, b) => a.r - b.r);
    if (limit === 99) return out;
    // Один и тот же шкафчик или ящик для разных ключей — одна карточка с пометкой «и ещё N»
    const seen = new Set(), list = [];
    for (const o of out) {
      const k = o.x.e + o.x.kind, same = list.find((y) => y.x.kind === o.x.kind && spot(y.x.p, o.x.p));
      if (seen.has(k)) continue;
      seen.add(k);
      if (same) same.more = (same.more || 0) + 1; else if (list.length < limit) list.push(o);
    }
    return list;
  }
  const spot = (a, b) => flat(a, b) < 1.5 && (a[1] === null || b[1] === null || Math.abs(a[1] - b[1]) < 1.5);
  const photoOf = ({ x, e }) => { const l = x.kind === 'key' ? e.rec.spawn.pts[x.n].ph || e.rec.spawn.ph : x.kind === 'door' ? e.rec.door.ph || e.rec.door.in : x.kind === 'doc' ? e.docs[x.n].ph : e.quest.ph; return l && l.length ? l[0][0] : ''; };
  let nearNow = '';
  function renderNear() {
    const el = $('#nearBar'), wrap = $('#mapwrap');
    if (!el) return;
    const on = SMALL() && !ui.map.side && !wrap.classList.contains('has-route');
    const list = on ? near(8) : [], q = st.q.trim();
    wrap.classList.toggle('has-near', !!list.length);
    const html = !list.length ? '' : (q ? `<button class="near-q" data-act="plClear">${ic('x', 'sm')}<span>${esc(q)}</span></button>` : '') + list.map((o) => {
      const { x, e } = o, w = MapView.wayTo(xyz(x.p)), f = photoOf(o), fl = x.p[1] !== null && MapView.floorOf(xyz(x.p)), kind = KINDS.find((k) => k[0] === x.kind);
      const other = fl && fl.f !== MapView.floorNow() ? (fl.f === null ? T('этаж «Земля»') : fl.name) : '', place = x.b !== undefined ? data().db.buildings[x.b] : '';
      return `<button class="near-i" data-act="plNear" data-id="${e.id}" data-v="${x.kind}" data-n="${x.n}"><span class="near-ph">${f ? photoImg(f, '') : ''}<i>${ic(kind[2], 'sm')}</i></span>
        <span class="near-t"><span class="near-w">${wayHtml(w)}${other ? `<em>${esc(other)}</em>` : ''}</span><b>${esc(e.name)}</b>${o.more || place ? `<small>${o.more ? T('и ещё {0} здесь же', o.more) : esc(place)}</small>` : ''}</span></button>`;
    }).join('');
    if (html === nearNow && el.childElementCount) return;
    nearNow = html; el.innerHTML = html; el.scrollLeft = 0;
    nearPhotos(el);
    el.onscroll = () => nearPhotos(el);
  }
  // Фото большие, поэтому грузим только те, что уже видны
  const nearPhotos = (el) => { const w = el.clientWidth + el.scrollLeft; for (const im of el.querySelectorAll('img')) if (im.closest('.near-i').offsetLeft < w + 60) show(im); };

  // Номера всех мест открытой карточки
  function pinsOf() {
    const { e, view, list } = cur, seen = new Set(), out = [];
    if (view === 'quest') return e.where.map((w, i) => ({ p: w.p, n: i + 1 }));
    if (view === 'door') return e.rec.door.pts.map((x, i) => ({ p: xyz(x.p), n: e.rec.door.pts.length > 1 ? i + 1 : '', i: 0 }));
    list.forEach((x, i) => { if (x.p && !seen.has(x.place)) { seen.add(x.place); out.push({ p: xyz(x.p), n: x.place, i }); } });
    return out;
  }
  function pinClick(i) { if (i === undefined || !cur) return; setSide(true, 'places'); go(i, true); }
  function go(i, fromMap) {
    const n = cur.list.length;
    st.i = (i + n) % n;
    const t = $('#pgTrack');
    if (t) t.scrollTo({ left: st.i * t.clientWidth, behavior: 'smooth' });
    sync(fromMap);
  }

  function renderPane() {
    const box = $('#placesPane');
    if (!box) return;
    const d = data();
    if (d && st.entry && !d.entries.has(st.entry)) st.entry = null;
    if (d && st.group !== null && !d.groups[st.group]) st.group = null;
    cur = null;
    if (d && st.entry) {
      const e = d.entries.get(st.entry);
      cur = { d, e, view: st.view, list: slides(d, e, st.view) };
      if (st.i >= cur.list.length) st.i = 0;
      box.innerHTML = cardHtml();
      const t = $('#pgTrack');
      [...t.children].forEach((s, i) => { s.dataset.i = i; });
      t.scrollLeft = st.i * t.clientWidth;
      let timer = 0;
      t.addEventListener('scroll', () => { clearTimeout(timer); timer = setTimeout(() => { const i = Math.round(t.scrollLeft / Math.max(1, t.clientWidth)); if (cur && i !== st.i && cur.list[i]) { st.i = i; sync(); } }, 90); }, { passive: true });
      sync();
    } else {
      MapView.pins(null);
      if (d && st.group !== null) box.innerHTML = groupHtml(d, d.groups[st.group]);
      else {
        box.innerHTML = `${d ? `<label class="search" style="display:block">${ic('search', 'sm')}<input id="plQ" placeholder="${T('Название ключа, здания, квеста…')}" autocomplete="off" value="${esc(st.q)}" style="width:100%"></label>` : ''}<div id="plList">${listHtml()}</div>`;
        const inp = $('#plQ');
        if (inp) inp.oninput = () => { st.q = inp.value; $('#plList').innerHTML = listHtml(); MapView.drawPlaces(); };
      }
    }
    const body = $('#sideBody'); if (body && ui.map.tab === 'places') body.scrollTop = 0;
  }
  // Другая карта: прежняя карточка к ней не относится
  function reset(mapId) { if (!cache || cache.id !== mapId) Object.assign(st, { group: null, entry: null, i: 0, first: null, near: false }); data(mapId); renderPane(); askPack(); if (NET) setTimeout(() => fill(mapId), 4000); }


  // ---------- фото прямо в окошке точки ----------
  // Координаты из одних и тех же данных игры, но tarkov.dev с обновлениями сдвигает точки на полметра-метр. Метка с карты вики без высоты сюда не годится: этаж неизвестен
  // у отметки вики без высоты совпадает только она сама
  const samePlace = (a, p) => (a[1] === null ? p.y === undefined && a[0] === p.x && a[2] === p.z
    : Math.hypot(a[0] - p.x, a[2] - p.z) < 1.5 && (p.y === undefined || Math.abs(a[1] - p.y) < 2));
  const phs = (l, x) => (l || []).map(([f, c]) => ({ f, c, ...x }));
  function gallery(list, title) {
    const seen = new Set();
    list = list.filter((x) => !seen.has(x.f) && seen.add(x.f));
    if (!list.length) return '';
    return `<div class="pg-pop"><div class="pg" data-t="${esc(title)}"><div class="pg-track">${list.map((x) => `<div class="pg-s" data-act="plPopZoom" data-c="${esc(x.c || '')}" data-note="${esc(x.note || '')}">${photoImg(x.f, x.c)}<span class="pg-fail"></span></div>`).join('')}</div>
      ${list.length > 1 ? `<button class="pg-a l" data-act="plPopMove" data-v="-1" title="${T('Предыдущее')}">${ic('chevron-right')}</button><button class="pg-a r" data-act="plPopMove" data-v="1" title="${T('Следующее')}">${ic('chevron-right')}</button>` : ''}
      <span class="pg-z">${ic('maximize', 'sm')}</span><span class="pg-n"></span></div><div class="pg-cap"></div></div>`;
  }
  // Точки с лутом: pts — [{ p, ids }], ids — что здесь ищут. Сначала фото искомого, потом того же места для других ключей
  function spotPhotos(pts, title) {
    const d = data();
    if (!d) return '';
    const all = d.groups.flatMap((g) => g.pts).filter((x) => x.p && (x.kind === 'key' || x.kind === 'doc'));
    const own = [], same = [], wide = [];
    // у ключа есть карточка, даже если именно этой точки на вики нет
    const id = pts.flatMap((x) => x.ids).find((i) => d.entries.has('d:' + i) || (d.entries.has('k:' + i) && d.entries.get('k:' + i).rec.spawn));
    const known = id && (d.entries.get('d:' + id) || d.entries.get('k:' + id));
    for (const { p, ids } of pts) for (const x of all) {
      if (!samePlace(x.p, p)) continue;
      const e = d.entries.get(x.e), mine = ids.includes(e.item), at = x.kind === 'key' ? e.rec.spawn.pts[x.n] : e.docs[x.n];
      if (!mine) { same.push(...phs(at.ph, { note: `${T('Это же место, снято для:')} ` + e.name })); continue; }
      own.push(...phs(at.ph));
      if (e.rec) wide.push(...phs(e.rec.spawn.ph, { note: T('Общий вид, не точка') }));
    }
    const list = [...own, ...(own.length ? [] : same), ...wide], n = known ? (known.rec ? known.rec.spawn.pts : known.docs).length : 0;
    return (n > 1 ? cardBtn(known.id, known.kinds[0], T('Все места: {0}', n)) : '') + (gallery(list, title) || (known ? `<div class="muted small" style="margin-top:8px">${ic('image', 'sm')} ${T('Фото этого места на вики нет')}</div>` : ''));
  }
  const cardBtn = (id, view, text) => `<button class="small" style="margin-top:8px" data-act="plOpen" data-id="${id}" data-v="${view}">${ic('list-checks', 'sm')} ${text}</button>`;
  function doorPhotos(key) {
    const d = data(), e = d && d.entries.get('k:' + key), r = e && e.rec.door;
    return r ? gallery([...phs(r.ph, { note: T('Дверь и путь к ней') }), ...phs(r.in, { note: T('За дверью') })], e.name) : '';
  }
  // Где лежит сам ключ от этой двери
  function keyBtn(key) {
    const d = data(), e = d && d.entries.get('k:' + key);
    return e && e.rec.spawn ? cardBtn(e.id, 'key', T('Где лежит ключ')) + ' ' : '';
  }
  function questPhotos(id) {
    const d = data(), e = d && d.entries.get('q:' + id);
    if (!e) return '';
    const [wiki, own] = (e.quest.x || '').match(/\d+/g) || []; // «мест на вики: 5, точек в данных tarkov.dev: 1»
    return (Number(wiki) > Number(own) ? `<div class="small warn" style="margin-top:6px">${ic('triangle-alert', 'sm')} ${T('Отмечены не все места ({0}). Остальные смотрите на фото.', esc(e.quest.x))}</div>` : '') + gallery(phs(e.quest.ph), e.name);
  }
  function exitPhotos(id, name) {
    const d = data(), e = d && d.db.exits[id];
    return e ? (e.x ? `<div class="small warn" style="margin-top:6px">${ic('triangle-alert', 'sm')} ${T('Источники расходятся: {0}', esc(e.x))}</div>` : '') + gallery(phs(e.ph), name) : '';
  }
  // Окошко открылось: грузим фото, которое видно, и следующее
  const popAt = (t) => Math.round(t.scrollLeft / Math.max(1, t.clientWidth));
  function popupOpened(el) {
    const box = el && $('.pg-pop', el), t = box && $('.pg-track', box);
    if (!t) return;
    const turn = () => {
      const i = popAt(t), s = t.children[i];
      if (!s) return;
      $('.pg-n', box).textContent = `${i + 1}/${t.children.length}`;
      for (const x of [s, s.nextElementSibling]) if (x) show($('img', x));
      const { c, note } = s.dataset;
      $('.pg-cap', box).innerHTML = `${c ? `<b>${esc(c)}</b>` : ''}${note ? `<span class="muted">${esc(note)}</span>` : ''}<span class="muted">${T('Фото: {0}, {1}', esc(info($('img', s).dataset.photo).by), wikiName(info($('img', s).dataset.photo)))}</span>`;
    };
    let timer = 0;
    t.addEventListener('scroll', () => { clearTimeout(timer); timer = setTimeout(turn, 90); }, { passive: true });
    turn();
  }

  // ---------- просмотр на весь экран ----------
  let box = null;
  function zoom(list, i, title) {
    if (box) closeZoom();
    list = list.filter((x) => x.f);
    box = document.createElement('div');
    box.className = 'pv'; box.id = 'photoView';
    box.innerHTML = `<div class="pv-stage"><img alt="" draggable="false"><span class="pg-fail"></span></div>
      <div class="pv-top"><span class="pg-n"></span><b class="grow">${esc(title)}</b><button class="icon-btn" data-act="pvClose" title="${T('Закрыть')}">${ic('x')}</button></div>
      ${list.length > 1 ? `<button class="pg-a l" data-act="pvMove" data-v="-1" title="${T('Предыдущее')}">${ic('chevron-right')}</button><button class="pg-a r" data-act="pvMove" data-v="1" title="${T('Следующее')}">${ic('chevron-right')}</button>` : ''}
      <div class="pv-cap"></div>`;
    document.body.append(box);
    const stage = $('.pv-stage', box), img = $('img', stage), v = { k: 1, x: 0, y: 0 };
    const apply = () => {
      const w = img.clientWidth * (v.k - 1) / 2, h = img.clientHeight * (v.k - 1) / 2;
      v.x = Math.max(-w, Math.min(w, v.x)); v.y = Math.max(-h, Math.min(h, v.y));
      img.style.transform = `translate(${v.x}px,${v.y}px) scale(${v.k})`;
    };
    // масштаб вокруг точки под пальцами или мышью
    const scale = (k, cx, cy) => { k = Math.max(1, Math.min(6, k)); const r = stage.getBoundingClientRect(), dx = cx - r.left - r.width / 2, dy = cy - r.top - r.height / 2; v.x = dx - (dx - v.x) * k / v.k; v.y = dy - (dy - v.y) * k / v.k; v.k = k; apply(); };
    box.go = (n) => {
      i = (n + list.length) % list.length;
      Object.assign(v, { k: 1, x: 0, y: 0 }); apply();
      const x = list[i], ph = info(x.f);
      stage.classList.remove('ok'); delete img.dataset.on; img.dataset.photo = x.f; img.removeAttribute('src'); show(img);
      $('.pg-n', box).textContent = `${i + 1}/${list.length}`;
      $('.pv-cap', box).innerHTML = `${x.c ? `<div>${esc(x.c)}</div>` : ''}<small>${T('Фото: {0}, {1}, {2}. Снимок игры © Battlestate Games', link(fileUrl(x.f, ph), esc(ph.by)), date(ph.d), wikiName(ph))}</small>`;
    };
    box.at = () => list[i];
    const ptr = new Map(); let start = null, moved = 0, lastTap = 0;
    const mid = () => { const [a, b] = [...ptr.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; };
    stage.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; stage.setPointerCapture(e.pointerId); ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (ptr.size === 1) { start = { x: e.clientX, y: e.clientY }; moved = 0; } else start = null; });
    stage.addEventListener('pointermove', (e) => {
      const p = ptr.get(e.pointerId);
      if (!p) return;
      if (ptr.size === 2) { const a = mid(); p.x = e.clientX; p.y = e.clientY; const b = mid(); v.x += b.x - a.x; v.y += b.y - a.y; scale(v.k * b.d / Math.max(1, a.d), b.x, b.y); return; }
      moved += Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y);
      if (v.k > 1) { v.x += e.clientX - p.x; v.y += e.clientY - p.y; apply(); } else if (start) img.style.transform = `translateX(${e.clientX - start.x}px)`;
      p.x = e.clientX; p.y = e.clientY;
    });
    const up = (e) => {
      if (!ptr.delete(e.pointerId) || ptr.size) return;
      const dx = start ? e.clientX - start.x : 0;
      if (v.k === 1 && start && Math.abs(dx) > 60 && list.length > 1) { box.go(i + (dx < 0 ? 1 : -1)); return; }
      if (v.k === 1) apply();
      if (moved > 8 || e.type === 'pointercancel') return;
      if (Date.now() - lastTap < 320) { lastTap = 0; if (v.k > 1) { v.k = 1; v.x = v.y = 0; apply(); } else scale(2.5, e.clientX, e.clientY); } else lastTap = Date.now();
    };
    stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
    stage.addEventListener('wheel', (e) => { e.preventDefault(); scale(v.k * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX, e.clientY); }, { passive: false });
    box.go(i);
    history.pushState({ photo: 1 }, ''); // кнопка «Назад» на телефоне закрывает фото, а не приложение
  }
  function closeZoom(back) {
    if (!box) return;
    const at = box.at();
    box.remove(); box = null;
    if (!back) history.back();
    if (cur) { const i = cur.list.findIndex((x) => x.f === at.f); if (i >= 0 && i !== st.i) go(i); }
  }
  window.addEventListener('popstate', () => closeZoom(true));
  document.addEventListener('keydown', (e) => {
    if (box) { if (e.key === 'Escape') closeZoom(); else if (e.key === 'ArrowRight') box.go(idx() + 1); else if (e.key === 'ArrowLeft') box.go(idx() - 1); return; }
    if (cur && view === 'map' && ui.map.side && ui.map.tab === 'places' && !/INPUT|SELECT/.test(document.activeElement.tagName)) { if (e.key === 'ArrowRight') { go(st.i + 1); e.stopPropagation(); } if (e.key === 'ArrowLeft') { go(st.i - 1); e.stopPropagation(); } }
  }, true);
  const idx = () => Number(($('.pg-n', box).textContent || '1').split('/')[0]) - 1;

  // ---------- экран «Источники» ----------
  const REPORT = [[T('Ключи, для которых есть дверь'), 'keys', 'keysPhoto'], [T('Места, где лежат ключи'), 'spots', 'spotsPhoto'], [T('Документы'), 'docs', 'docsPhoto'], [T('Выходы и переходы'), 'exits', 'exitsPhoto'], [T('Квесты'), 'quests', 'questsPhoto']];
  const SHORT = { keys: T('Двери'), spots: T('Ключи'), docs: T('Документы'), exits: T('Выходы'), quests: T('Квесты') };
  const MISSING = { key: T('Нет фото двери'), point: T('Нет координат двери'), spot: T('Нет фото места, где лежит ключ'), exit: T('Нет фото выхода') };
  function viewSources() {
    const maps = Object.entries(B.places || {}), nameOf = (nn) => { const m = Object.values(B.maps).find((x) => x.nn === nn); return m ? m.name : nn; };
    const src = (name, url, what, lic) => `<div class="li" style="align-items:flex-start"><div class="grow"><b>${link(url, name)}</b><div class="small">${what}</div><div class="muted small">${lic}</div></div></div>`;
    const nameOfMiss = (db, [k, id, n]) => { if (k === 'exit') { const m = Object.values(B.maps).find((x) => x.nn === db.map), e = m && m.extracts.find((x) => x.id === id); return e ? e.name : id; } return item(id).n + (n > 1 ? ` (${n})` : ''); };
    const conflicts = (db) => [
      ...db.keys.flatMap((k) => [k.door, k.spawn].filter((x) => x && x.x).map((x) => [item(k.k).n, x.x])),
      ...Object.entries(db.exits).filter(([, e]) => e.x).map(([id, e]) => [nameOfMiss(db, ['exit', id]), e.x]),
      ...Object.entries(db.quests).filter(([id, q]) => q.x && B.tasks[id]).map(([id, q]) => [B.tasks[id].name, q.x])];
    const authors = {}, openMap = B.maps[ui.map.mapId] && baseName(B.maps[ui.map.mapId].nn);
    for (const [, db] of maps) for (const p of Object.values(db.photos)) { const a = authors[p.by] = authors[p.by] || { n: 0, l: p.l || 'en' }; a.n++; if (!p.l) a.l = 'en'; }
    return `<div class="grid cols2"><div class="grid" style="align-content:start">
      <div class="card"><h3>${T('Что собрано по картам')}</h3>
        <div class="tbl-x"><table class="src-t src-all"><tr><th></th>${REPORT.map(([, a]) => `<th>${SHORT[a]}</th>`).join('')}</tr>${maps.map(([nn, db]) => `<tr><td>${esc(nameOf(nn))}</td>${REPORT.map(([, a, b]) => { const r = db.report; return `<td class="${r[a] && r[a] === r[b] ? 'good' : r[a] ? '' : 'muted'}">${r[a] ? T('{0} из {1}', r[b], r[a]) : T('нет')}</td>`; }).join('')}</tr>`).join('')}</table></div>
        <div class="muted small" style="margin-top:8px">${T('Сколько записей с фото и сколько всего. Подробности по каждой карте ниже.')}</div></div>
      ${maps.map(([nn, db]) => { const r = db.report, x = conflicts(db); return `<details class="card src-m" ${nn === openMap ? 'open' : ''}><summary><h3>${esc(nameOf(nn))}</h3><span class="muted small">${T('фото: {0}', Object.keys(db.photos).length)}</span></summary>
        <div class="muted small" style="margin-bottom:8px">${T('Проверено {0}, версия игры {1}. Прочитано страниц вики: {2}.', date(db.checked), esc(db.game), db.pageCount)}</div>
        <table class="src-t"><tr><th></th><th>${T('Всего')}</th><th>${T('С фото')}</th></tr>${REPORT.map(([t, a, b]) => `<tr><td>${t}</td><td>${r[a]}</td><td class="${r[b] === r[a] ? 'good' : ''}">${r[b]}</td></tr>`).join('')}</table>
        <div class="small" style="margin-top:8px">${T('Подтверждены двумя источниками: двери {0} из {1}, места ключей {2} из {3}, документы {4} из {5}.', r.doors2, r.doors, r.spots2, r.spots, r.docs2, r.docs)}</div>
        <details class="src-d"><summary>${T('Чего не хватает ({0})', r.missing.length)}</summary>${Object.entries(MISSING).map(([k, t]) => { const l = r.missing.filter((m) => m[0] === k); return l.length ? `<div class="small"><b>${t}:</b> ${l.map((m) => esc(nameOfMiss(db, m))).join(', ')}</div>` : ''; }).join('')}</details>
        <details class="src-d"><summary>${T('Где источники расходятся ({0})', x.length)}</summary>${x.map(([n, t]) => `<div class="small"><b>${esc(n)}:</b> ${esc(t)}</div>`).join('')}</details>
        <details class="src-d" data-photos="${nn}"><summary>${T('Все фото: автор и ссылка ({0})', Object.keys(db.photos).length)}</summary><div class="src-ph"></div></details></details>`; }).join('')}
    </div><div class="grid" style="align-content:start">
      <div class="card"><h3>${T('Откуда данные')}</h3><div class="list">
        ${src('tarkov.dev', 'https://tarkov.dev', T('Координаты дверей, предметов, выходов, контейнеров и целей квестов, цены.'), T('Открытые данные сообщества, взяты из файлов игры. Часть описаний они сами берут с вики, поэтому совпадение текста вторым источником не считаем, только совпадение координат.'))}
        ${src('Escape from Tarkov Wiki', 'https://escapefromtarkov.fandom.com', T('Фото, описания мест, что открывает ключ, отметки на интерактивной карте.'), T('Источник фото — Escape from Tarkov Wiki и её участники. Тексты: CC BY-NC-SA 3.0. Снимки сделаны в игре, права на неё у Battlestate Games.'))}
        ${src(T('Escape from Tarkov Wiki, русская'), 'https://escapefromtarkov.fandom.com/ru', T('Русские описания мест и фото, которых нет в английской вики: двери, комнаты и лут за ними.'), T('Источник этих фото — русская Escape from Tarkov Wiki и её участники. Тексты: CC BY-NC-SA 3.0. Снимки сделаны в игре, права на неё у Battlestate Games.'))}
        ${src('tarkov-dev-svg-maps', 'https://github.com/the-hideout/tarkov-dev-svg-maps', T('Нарисованные схемы карт и точные контуры опасных зон. Авторы: Shebuka и участники. Программа сдвигает схемы под координаты игры.'), 'CC BY-NC-SA 4.0.')}
        ${src('Single Player Tarkov', 'https://github.com/sp-tarkov/server-csharp', T('Как часто контейнеры стоят на своих местах.'), 'CC BY-NC-SA 4.0.')}
      </div></div>
      <div class="card"><h3>${T('Что значат отметки')}</h3><div class="list small">
        <div>${chip(...STATUS[2])} ${T('Точка из файлов игры и отметка на карте вики показывают одно и то же место.')}</div>
        <div>${chip(...STATUS[1])} ${T('Место известно только из одного источника.')}</div>
        <div>${chip('warn', 'circle-help', T('Примерная точка с карты вики'))} ${T('В данных tarkov.dev этого места нет. Карта вики нарисована от руки, возможна ошибка в несколько метров.')}</div>
        <div>${chip('warn', 'circle-help', T('Точная точка не подтверждена'))} ${T('Есть фото или описание, но координат нет: показываем только здание.')}</div>
        <div>${chip('warn', 'triangle-alert', T('Источники расходятся'))} ${T('Показываем оба варианта, а не выбираем за вас.')}</div></div></div>
      <div class="card"><h3>${T('Авторы фото')}</h3><div class="small">${T('Снимки загрузили участники вики:')}</div>
        <div class="row" style="margin-top:8px">${Object.entries(authors).sort((a, b) => b[1].n - a[1].n).map(([n, a]) => `<span class="pill">${link(WIKI[a.l] + 'User:' + encodeURIComponent(n.replace(/ /g, '_')), esc(n))} <span class="muted">${a.n}</span></span>`).join('')}</div>
        <div class="muted small" style="margin-top:10px">${T('Фото не входят в программу. Когда вы открываете первое фото карты, она скачивает архив этой карты со страницы проекта на GitHub и хранит его у вас.')}</div></div>
    </div></div>`;
  }
  // Полный список фото длинный — строим, только когда его раскрыли
  document.addEventListener('toggle', (e) => {
    const nn = e.target.dataset && e.target.dataset.photos, out = nn && $('.src-ph', e.target);
    if (!out || !e.target.open || out.childElementCount) return;
    out.innerHTML = Object.entries(B.places[nn].photos).map(([f, p]) => `<div class="small">${link(fileUrl(f, p), esc(f))} <span class="muted">${esc(p.by)}, ${date(p.d)}. ${p.lic ? T('На вики помечено как материал игры © Battlestate Games') : T('Лицензия на вики не указана, снимок игры © Battlestate Games')}</span></div>`).join('');
  }, true);

  const acts = {
    plOpen: (el) => { const d = el.dataset; MapView.closePopup(); open(d.id, d.v, d.g ? Number(d.g) : null); },
    plBack: () => { const d = data(); if (st.near) { Object.assign(st, { entry: null, first: null, near: false }); renderPane(); if (SMALL()) setSide(false); return; } if (st.entry) { st.entry = null; if (st.group !== null && uniq(shown(d.groups[st.group])).length < 2) st.group = null; } else st.group = null; renderPane(); },
    plKind: (el) => { st.kinds[el.dataset.v] = !st.kinds[el.dataset.v]; $('#plList').innerHTML = listHtml(); MapView.drawPlaces(); },
    plView: (el) => { st.view = el.dataset.v; st.i = 0; renderPane(); },
    plNear: (el) => open(el.dataset.id, el.dataset.v, null, Number(el.dataset.n)),
    plNext: () => next(),
    // осмотрели шкафчик — осмотрены и все ключи, которые могли в нём лежать
    plDone: () => { const at = cur.list[st.i].p, p = xyz(at), here = data().groups.flatMap((g) => g.pts).filter((x) => x.p && x.kind === cur.view && spot(x.p, at)); MapView.lootDone([...new Set([p, ...here.map((x) => xyz(x.p))].map(LootFinder.keyOf))], p); next(); },
    plUndo: () => { delete ui.loot.done[LootFinder.keyOf(xyz(cur.list[st.i].p))]; lootSave(); sync(true); },
    plClear: () => { st.q = ''; renderPane(); MapView.drawPlaces(); renderNear(); },
    plMove: (el) => go(st.i + Number(el.dataset.v)),
    plZoom: (el) => { const at = cur.list[Number(el.dataset.i)], l = cur.list.filter((x) => x.f); if (el.classList.contains('fail')) show($('img', el)); else zoom(l, l.indexOf(at), cur.e.name); },
    plPopMove: (el) => { const t = $('.pg-track', el.closest('.pg')), n = t.children.length; t.scrollTo({ left: ((popAt(t) + Number(el.dataset.v) + n) % n) * t.clientWidth, behavior: 'smooth' }); },
    plPopZoom: (el) => { if (el.classList.contains('fail')) return show($('img', el)); const all = [...el.parentElement.children]; zoom(all.map((s) => ({ f: $('img', s).dataset.photo, c: s.dataset.c || s.dataset.note })), all.indexOf(el), el.closest('.pg').dataset.t); },
    plShow: () => { const x = cur.list[st.i]; if (SMALL()) setSide(false); MapView.showPoint(xyz(x.p)); },
    plGo: (el) => { const i = Number(el.dataset.i), p = cur.view === 'quest' ? cur.e.where[i].p : xyz(cur.e.rec.door.pts[i].p); if (SMALL()) setSide(false); MapView.showPoint(p); },
    plSave: () => { fill(); fillNote(); },
    pvClose: () => closeZoom(), pvMove: (el) => box.go(idx() + Number(el.dataset.v)),
  };
  function act(name, el) { if (!acts[name]) return false; acts[name](el); return true; }

  return { renderNear, act, data, marks, searchList, open, openGroup, pinClick, renderPane, reset, spotPhotos, doorPhotos, keyBtn, questPhotos, exitPhotos, popupOpened, viewSources };
})();
