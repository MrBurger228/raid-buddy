// Условия выходов: что нужно, чтобы ЧВК мог здесь выйти. В данных tarkov.dev есть только плата и предмет,
// который отдают на выходе; остальное — по таблицам «Extractions» из Escape from Tarkov Wiki (CC BY-NC-SA).
// Ключи — внутренние имена выходов из данных игры, они не меняются от языка.
// s — короткая подпись под значком, t — что сделать, ic — значок, items — что взять с собой,
// outside — выход на скале, к этажам зданий не относится.
// Тексты здесь по-русски: на язык программы их переводит localize, когда собирается карта.
const { T } = require('./renderer/i18n');

const FREE = null;
const FLARE = { s: 'Ракета', ic: 'flame', t: 'Встаньте в зону сигнала у выхода и выстрелите зелёной ракетой в небо. Одной ракеты хватает на всю группу.', items: ['6217726288ed9f0845317459'] };
const COOP = { s: 'С Диким', ic: 'users', t: 'Совместный выход: ЧВК и игрок-Дикий должны выйти вместе.' };
const LIT = { s: 'Зелёный огонь', ic: 'lightbulb', t: 'Работает не в каждом рейде. Открыт, если рядом горит зелёный огонь.' };
const CLIMB = { s: 'Альпинист', ic: 'mountain', t: 'Нужны ледоруб Red Rebel и паракорд. Бронежилет должен быть снят.', outside: true, items: ['5c0126f40db834002a125382', '5c12688486f77426843c7d32'] };
const NOBAG = { s: 'Без рюкзака', ic: 'backpack', t: 'Рюкзак нужно снять, с ним не пролезть.' };
const FACTORY_KEY = { s: 'Ключ', ic: 'key-round', t: 'Дверь к выходу заперта.', items: ['5448ba0b4bdc2d02308b456c'] };
const UNKNOWN = { s: 'Не проверен', ic: 'circle-help', t: 'На вики этого выхода сейчас нет: возможно, он закрыт или работает не всегда. Идите сюда, только если он есть в вашем списке выходов.', unknown: true };
const power = (t) => ({ s: 'Рычаг', ic: 'zap', t });
const train = (from, to) => ({ s: 'Поезд', ic: 'train-front', t: 'Приходит, когда до конца рейда остаётся {0}–{1} минут, и стоит 7 минут. За минуту до отправления даёт один гудок.', args: [from, to] });

const RULES = {
  factory: { 'Gate m': FACTORY_KEY, Cellars: FACTORY_KEY, 'Gate 3': FREE, 'Gate 0': FREE, Gate_o: FREE },
  customs: {
    ex_customs_pmc_rail_milbase: FREE, ex_customs_pmc_crossroads: FREE, ex_customs_pmc_zb1011: FREE, ex_customs_pmc_trailerpark: FREE,
    ex_customs_coop_boiler: COOP, ex_customs_pmc_flare: FLARE, ex_customs_pmc_gasstation: LIT,
    ex_customs_pmc_zb1013: { s: 'Рычаг и ключ', ic: 'zap', t: 'Сначала поднимите рычаг на складе № 4 у кранов, потом откройте дверь ключом.', items: ['6aa2f6565d82e97ee9076820'] },
  },
  woods: {
    Outskirts: FREE, 'UN Roadblock': FREE, 'un-sec': FREE, 'ZB-016': LIT, 'RUAF Gate': LIT, wood_sniper_exit: FLARE, 'Factory Gate': COOP,
    'ZB-014': { s: 'Огонь и ключ', ic: 'key-round', t: 'Работает не в каждом рейде: открыт, если рядом горит зелёный огонь. Ещё нужен ключ.', items: ['591afe0186f77431bd616a11'] },
  },
  lighthouse: { Coastal_South_Road: FREE, Nothern_Checkpoint: FREE, Shorl_free: FREE, EXFIL_Train: train(20, 15), Alpinist_light: CLIMB, tunnel_shared: COOP },
  shoreline: {
    Tunnel: FREE, Lighthouse_pass: FREE, 'Road to Customs': FREE, Road_at_railbridge: FREE,
    RedRebel_alp: CLIMB, Smugglers_Trail_coop: COOP, 'Pier Boat': LIT,
  },
  reserve: {
    EXFIL_Train: train(16, 12), Alpinist: CLIMB, EXFIL_vent: NOBAG, EXFIL_ScavCooperation: COOP,
    EXFIL_Bunker_D2: power('Включите питание рычагом в подземном бункере, потом нажмите кнопку у раздвижной двери. На шум могут прийти Рейдеры.'),
    EXFIL_Bunker: power('Поднимите рычаг в будке к западу от казармы «Белая пешка». Дверь открыта 4 минуты, всё это время воет сирена. Могут прийти Рейдеры.'),
  },
  interchange: {
    ex_interchange_pmc_railway: FREE, ex_interchange_pmc_emercom: FREE, ex_interchange_coop_basement: COOP, ex_interchange_pmc_sniper: FLARE,
    ex_interchange_pmc_saferoom: { s: 'Карта и питание', ic: 'key-round', t: 'Включите питание на ТЭЦ, смойте писсуар в «Burger Spot», проведите картой по открывшейся панели и закройте за собой дверь кнопкой изнутри. Только один раз за рейд.', items: ['5e42c81886f7742a01529f57'] },
  },
  'streets-of-tarkov': { E1: FREE, E2: FREE, E3: FREE, E4: FREE, E5: FREE, E7: FREE, E8_yard: LIT, E9_sniper: FLARE, Exit_E10_coop: COOP },
  'the-lab': {
    lab_Vent: NOBAG,
    lab_Hangar_Gate: power('Откройте ворота в кабине B24 на втором этаже ангара.'),
    lab_Parking_Gate: power('Откройте ворота в комнате Y21 на втором этаже, рядом с R22.'),
    lab_Elevator_Main: power('Включите питание в подвале, напротив комнаты R4.'),
    lab_Elevator_Med: power('Включите питание в подвале, в комнате G6.'),
    lab_Elevator_Cargo: power('Включите питание в подвале, в комнате G1. Только один раз за рейд.'),
    lab_Under_Storage_Collector: power('В комнате B1 в подвале слева переключатель: он спускает воду, это около 80 секунд. Выход справа.'),
  },
  'ground-zero': { Nakatani_stairs_free_exit: FREE, Unity_free_exit: FREE, Scav_coop_exit: COOP, Sniper_exit: FLARE },
  'the-labyrinth': { labir_exit: { s: 'Через 15 мин', ic: 'hourglass', t: 'Открывается через 15 минут после начала рейда. В этот момент слышно, как открывается дверь.' } },
  icebreaker: { Heli: { ...FLARE, s: 'Ракета и плата', t: 'Встаньте в зону сигнала и выстрелите зелёной ракетой в небо: вертолёт прилетит через некоторое время. Плату берут с каждого.' } },
};
const RUB = '5449016a4bdc2d6f028b456f', MONEY = { [RUB]: '₽', '569668774bdc2da2298b4568': '€', '5696686a4bdc2da3298b456a': '$' };
const base = (nn) => nn.replace(/^night-/, '').replace(/-(21|dark)$/, '');

// Условие одного выхода: null — без условий, иначе { s, ic, t, items, pay }. Вызывать до перевода, пока имена внутренние.
function condition(nn, e) {
  const rule = (RULES[base(nn)] || {})[e.name];
  const give = e.transferItem && e.transferItem.item ? e.transferItem : null;
  if (!give) return rule === undefined ? UNKNOWN : rule;
  const sign = MONEY[give.item], sum = sign && `${String(give.count).replace(/\B(?=(\d{3})+$)/g, ' ')} ${sign}`;
  if (rule) return { ...rule, pay: sum };
  if (sign) return { s: sum, ic: 'car', pay: sum, t: 'Выход на машине. Платит каждый, цена зависит от кармы Дикого. Мест мало, и уезжает машина только один раз за рейд.' };
  const key = /key/.test(e.name);
  return { s: key ? 'Ключ' : /minefield/.test(e.name) ? 'Карта мин' : 'Записка', ic: key ? 'key-round' : 'file-text', t: 'Тайный выход: предмет нужно принести с собой.', items: [give.item] };
}

// У ночного Завода и Эпицентра 21+ не указано, чей это выход. Берём с основной карты: то же имя и ближайшая точка.
function faction(maps, m, e) {
  if (e.faction) return e.faction;
  const main = maps.find((x) => x !== m && x.normalizedName === base(m.normalizedName));
  const d = (x) => Math.hypot(x.position.x - e.position.x, x.position.z - e.position.z);
  const same = main && e.position ? (main.extracts || []).filter((x) => x.name === e.name && x.position).sort((a, b) => d(a) - d(b))[0] : null;
  return same ? same.faction : undefined;
}

function localize(c) {
  if (!c) return c;
  const { args = [], ...cond } = c;
  return { ...cond, s: T(c.s), t: T(c.t, ...args) };
}

// Выходы, которых в данных tarkov.dev нет, а в игре они есть. Точка — отметка интерактивной карты вики, переведённая в координаты
// игры тем же способом, что и в tools/update-places.js; высоты на вики нет. Появится выход в данных — возьмём оттуда.
// Маяк: https://escapefromtarkov.fandom.com/wiki/Map:Lighthouse, «Road to Reserve V-Ex», 5000 ₽ с каждого.
const MISSING = {
  lighthouse: [{ name: ' V-Ex_light', faction: 'pmc', position: { x: -327.6, z: -784.3 }, transferItem: { item: RUB, count: 5000 }, wiki: true }],
};

function markExtracts(maps) {
  const list = Object.values(maps || {});
  for (const m of list) {
    for (const e of MISSING[m.normalizedName] || []) if (!(m.extracts || []).some((x) => x.name === e.name)) m.extracts = [...(m.extracts || []), { ...e }];
    for (const t of m.transits || []) t.id = t.description; // имя из данных игры: к нему привязаны фото
    for (const e of m.extracts || []) {
      e.id = e.name;
      e.faction = faction(list, m, e);
      if (e.faction !== 'scav') e.cond = localize(condition(m.normalizedName, e));
    }
  }
}

module.exports = { MISSING, markExtracts, condition, RULES };
