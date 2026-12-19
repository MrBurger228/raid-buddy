// Небольшой набор данных в формате json.tarkov.dev (значения взяты из реального API) для проверки без интернета.
const fs = require('fs');
const path = require('path');
const { buildBundle } = require('../src/data');

const CUSTOMS = '56f40101d2720b2a4d8b45d6';
const PRAPOR = '54cb50c76803fa8b248b4571', THERAPIST = '54cb57776803fa99248b456e', SKIER = '58330581ace78e27b8b10cee';
const CAT = { 'assault-rifle': 'c_ar', weapon: 'c_weapon', jewelry: 'c_jew', electronics: 'c_el', 'mechanical-key': 'c_key', ammo: 'c_ammo', 'barter-item': 'c_bar' };
const item = (id, name, short, extra = {}) => ({ id, name, shortName: short, categories: [CAT[extra.cat || 'barter-item'], 'c_bar'], normalizedName: short.toLowerCase(), width: 1, height: 1, types: ['barter'],
  iconLink: '', basePrice: 10000, avg24hPrice: 20000, lastLowPrice: 18000, changeLast48hPercent: 2.5, minLevelForFlea: 20,
  sellToTrader: [{ trader: THERAPIST, priceRUB: 9000 }], buyFromTrader: [], properties: null, ...extra });

// Небольшое оружие для сборщика (id и цифры — как в реальном API): AK-74N, его детали и заводская сборка.
const AK = '5644bd2b4bdc2d3b4c8b4572', AK_PRESET = '5841474424597759ba49be91';
const MOD = { gas: '59c6633186f7740cf0493bb9', hg: '5648b0744bdc2d363b8b4578', muz: '5649aa744bdc2ded0b8b457e', muz2: '5ac72e945acfc43f3b691116',
  grip: '5649ad3f4bdc2df8348b4585', cover: '5649af094bdc2df8348b4586', rear: '5649b0544bdc2d1b2b8b458a', stock: '5649b1c04bdc2d16268b457c',
  stock2: '5cbdb1b0ae9215000d50e105', mag: '564ca99c4bdc2d16268b4589', mag2: '55d480c04bdc2d1d4e8b456a', mag10: '5bed61680db834001d2c45ab', fore: '5c87ca002e221600114cb150', scope: '544a3a774bdc2d3a388b4567' };
const slot = (id, name, items, required = false) => ({ id, nameId: name.toLowerCase(), required, filters: { allowedItems: items, allowedCategories: [], excludedItems: [], excludedCategories: [] }, name });
function mod(id, name, short, props, extra = {}) {
  return item(id, name, short, { types: ['mods'], properties: { propertiesType: 'ItemPropertiesWeaponMod', ergonomics: 0, recoilModifier: 0, accuracyModifier: 0, slots: [], ...props }, avg24hPrice: 5000, ...extra });
}
function builderItems() {
  return {
    [AK]: item(AK, 'Автомат Калашникова АК-74Н 5.45x39', 'АК-74Н', { types: ['gun'], weight: 2.092, categories: ['c_ar', 'c_weapon'], properties: { propertiesType: 'ItemPropertiesWeapon', caliber: 'Caliber545x39',
      ergonomics: 31, recoilVertical: 96, recoilHorizontal: 244, fireRate: 650, fireModes: ['single', 'fullauto'], presets: [AK_PRESET], defaultPreset: AK_PRESET,
      slots: [slot('s_gas', 'MOD_GAS_BLOCK', [MOD.gas], true), slot('s_muz', 'MOD_MUZZLE', [MOD.muz, MOD.muz2]), slot('s_grip', 'MOD_PISTOL_GRIP', [MOD.grip], true),
        slot('s_cover', 'MOD_RECIEVER', [MOD.cover]), slot('s_rear', 'MOD_SIGHT_REAR', [MOD.rear]), slot('s_stock', 'MOD_STOCK', [MOD.stock, MOD.stock2]),
        slot('s_mag', 'MOD_MAGAZINE', [MOD.mag, MOD.mag2, MOD.mag10]), slot('s_ghost', 'MOD_MOUNT_000', ['000000000000000000000000'])] } }),
    [AK_PRESET]: item(AK_PRESET, 'АК-74Н Стандартный', 'АК-74Н Станд.', { types: ['preset'], properties: { propertiesType: 'ItemPropertiesPreset', baseItem: AK, default: true, ergonomics: 48, recoilVertical: 71, recoilHorizontal: 181 },
      containsItems: [AK, MOD.gas, MOD.hg, MOD.muz, MOD.grip, MOD.cover, MOD.rear, MOD.stock, MOD.mag].map((id) => ({ item: id, count: 1, attributes: {} })) }),
    [MOD.gas]: mod(MOD.gas, 'Газовая камора АК-74', 'ГК', { slots: [slot('s_hg', 'MOD_HANDGUARD', [MOD.hg])] }),
    [MOD.hg]: mod(MOD.hg, 'Цевьё АК-74 деревянное', 'Цевьё', { ergonomics: 6, slots: [slot('s_fore', 'MOD_FOREGRIP', [MOD.fore])] }),
    [MOD.fore]: mod(MOD.fore, 'Рукоятка передняя', 'Рукоятка', { ergonomics: 3, recoilModifier: -0.02 }, { avg24hPrice: null, lastLowPrice: null, buyFromTrader: [] }),
    [MOD.muz]: mod(MOD.muz, 'ДТК АК-74 5.45x39', 'ДТК', { ergonomics: -1, recoilModifier: -0.05 }),
    [MOD.muz2]: mod(MOD.muz2, 'ДТК 5.45 «Ласточка»', 'Ласточка', { ergonomics: -2, recoilModifier: -0.12 }, { conflictingItems: [MOD.stock2] }),
    [MOD.grip]: mod(MOD.grip, 'Пистолетная рукоятка АК', 'Рукоятка АК', { ergonomics: 8 }),
    [MOD.cover]: mod(MOD.cover, 'Крышка ствольной коробки АК-74', 'Крышка', { ergonomics: 0 }),
    [MOD.rear]: mod(MOD.rear, 'Целик АК-74', 'Целик', { ergonomics: 0 }),
    [MOD.stock]: mod(MOD.stock, 'Приклад АК-74 деревянный', 'Приклад', { ergonomics: 3, recoilModifier: -0.21 }),
    [MOD.stock2]: mod(MOD.stock2, 'Приклад Zenit PT Lock', 'PT Lock', { ergonomics: 4, recoilModifier: -0.3 }),
    [MOD.mag]: item(MOD.mag, 'Магазин 6L20 5.45x39 на 30 патронов', '6L20', { types: ['mods'], properties: { propertiesType: 'ItemPropertiesMagazine', ergonomics: 1, recoilModifier: 0, capacity: 30, slots: [] } }),
    [MOD.mag2]: item(MOD.mag2, 'Магазин 6L23 5.45x39 на 30 патронов', '6L23', { types: ['mods'], properties: { propertiesType: 'ItemPropertiesMagazine', ergonomics: -1.5, recoilModifier: 0, capacity: 30, slots: [] } }),
    [MOD.mag10]: item(MOD.mag10, 'Магазин Сайга 545 на 10 патронов', 'Сайга 10', { types: ['mods'], properties: { propertiesType: 'ItemPropertiesMagazine', ergonomics: 2, recoilModifier: -0.01, capacity: 10, slots: [] } }),
    [MOD.scope]: item(MOD.scope, 'Прицел Leupold HAMR', 'HAMR', { types: ['mods'], properties: { propertiesType: 'ItemPropertiesScope', ergonomics: -3.5, recoilModifier: 0, zoomLevels: [[4]], slots: [] } }),
  };
}

function raw() {
  const items = { items: {
    '5734758f24597738025ee253': item('5734758f24597738025ee253', 'Золотая цепочка', 'Зол. цепь', { cat: 'jewelry', avg24hPrice: 95000 }),
    '5991b51486f77447b112d44f': item('5991b51486f77447b112d44f', 'Маркер MS2000', 'MS2000'),
    '57347ca924597744596b4e71': item('57347ca924597744596b4e71', 'Видеокарта', 'GPU', { cat: 'electronics', width: 2, avg24hPrice: 202607, lastLowPrice: 181111 }),
    '5bc9c1e2d4351e00367fbcf0': item('5bc9c1e2d4351e00367fbcf0', 'Антикварный топор', 'Топор'),
    '5913915886f774123603c392': item('5913915886f774123603c392', 'Ключ от военного КПП', 'КПП', { cat: 'mechanical-key', types: ['keys'], avg24hPrice: 45000 }),
    '56dff026d2720bb8668b4567': item('56dff026d2720bb8668b4567', '5.45x39мм БС гс', 'БС', { cat: 'ammo', types: ['ammo', 'noFlea'], avg24hPrice: null,
      buyFromTrader: [{ trader: PRAPOR, priceRUB: 955, minTraderLevel: 4 }],
      properties: { propertiesType: 'ItemPropertiesAmmo', caliber: 'Caliber545x39', damage: 45, armorDamage: 57, penetrationPower: 54, fragmentationChance: 0.17, initialSpeed: 830, projectileCount: 1, ammoType: 'bullet' } }),
    '56dff216d2720bbd668b4568': item('56dff216d2720bbd668b4568', '5.45x39мм HP', 'HP', { cat: 'ammo', types: ['ammo', 'noFlea'],
      buyFromTrader: [{ trader: PRAPOR, priceRUB: 66, minTraderLevel: 1 }],
      properties: { propertiesType: 'ItemPropertiesAmmo', caliber: 'Caliber545x39', damage: 76, armorDamage: 15, penetrationPower: 9, fragmentationChance: 0.35, initialSpeed: 884, projectileCount: 1, ammoType: 'bullet' } }),
    ...builderItems(),
  }, itemCategories: Object.fromEntries(Object.entries(CAT).map(([n, id]) => [id, { id, normalizedName: n }])), fleaMarket: { minPlayerLevel: 15, sellOfferFeeRate: 0.05, sellRequirementFeeRate: 0.05 } };
  const zone = (x, y, z) => ({ map: CUSTOMS, position: { x, y, z }, outline: [{ x: x - 2, y, z: z - 2 }, { x: x + 2, y, z: z - 2 }, { x: x + 2, y, z: z + 2 }, { x: x - 2, y, z: z + 2 }], top: y + 1, bottom: y - 1 });
  const tasks = { tasks: {
    '5b4795fb86f7745876267770': { id: '5b4795fb86f7745876267770', name: 'Прикормка', normalizedName: 'chumming', trader: SKIER, minPlayerLevel: 7, kappaRequired: true,
      taskRequirements: [], objectives: [{ id: 'o1', type: 'plantItem', description: 'Оставить Золотые цепочки в микроволновке на третьем этаже общежития', count: 3, maps: [CUSTOMS], items: ['5734758f24597738025ee253'], zones: [zone(170.79, 6.88, 172)] }] },
    '597a0f5686f774273b74f676': { id: '597a0f5686f774273b74f676', name: 'Реагент. Часть 4', trader: SKIER, map: CUSTOMS, minPlayerLevel: 1, kappaRequired: true,
      taskRequirements: [{ task: 'prev', status: ['complete'] }], neededKeys: [{ map: CUSTOMS, keys: ['5913915886f774123603c392'] }],
      objectives: [{ id: 'o2', type: 'visit', description: 'Найти транспорт с реагентом', maps: [CUSTOMS], zones: [zone(480.77, 3.29, -76.69)] },
        { id: 'o3', type: 'mark', description: 'Пометить транспорт Маркером MS2000', count: 1, maps: [CUSTOMS], markerItem: '5991b51486f77447b112d44f', items: ['5991b51486f77447b112d44f'], zones: [zone(480.77, 3.29, -76.69)] }] },
    prev: { id: 'prev', name: 'Реагент. Часть 3', trader: SKIER, minPlayerLevel: 1, taskRequirements: [], objectives: [{ id: 'o4', type: 'giveItem', description: 'Передать видеокарту', count: 2, items: ['57347ca924597744596b4e71'], foundInRaid: true }] },
    '5c51aac186f77432ea65c552': { id: '5c51aac186f77432ea65c552', name: 'Коллекционер', trader: '5c0647fdd443bc2504c2d371', minPlayerLevel: 55, kappaRequired: false, taskRequirements: [],
      objectives: [{ id: 'c1', type: 'giveItem', description: 'Передать топор', count: 1, items: ['5bc9c1e2d4351e00367fbcf0'], foundInRaid: true }] },
  }, questItems: {} };
  const maps = { maps: { [CUSTOMS]: { id: CUSTOMS, name: 'Таможня', normalizedName: 'customs', nameId: 'bigmap', scenePath: 'maps/customs_preset.bundle', raidDuration: 35, players: '10-12',
    bosses: [{ mob: 'bossBully', spawnChance: 0.6, spawnLocations: [{ name: 'Общежития', chance: 1, positions: [{ x: 190, y: 1, z: 150 }] }], escorts: [{ mob: 'followerBully', amount: [{ count: 4 }] }] }],
    extracts: [{ name: 'Старая заправка', faction: 'scav', position: { x: 310.71, y: -1.63, z: -174.95 } }, { name: 'ЗБ-1011', faction: 'pmc', position: { x: 623, y: -1, z: -224 } }, { name: 'Подвал котельной (Совм.)', faction: 'shared', position: { x: 46, y: 0, z: -84 } }],
    transits: [{ description: 'Переход на Резерв', map: '5704e5fad2720bc05b8b4567', position: { x: 650.64, y: 1.59, z: 124.94 } }],
    locks: [{ key: '5913915886f774123603c392', lockType: 'door', position: { x: 577.73, y: 0.79, z: 4.09 } }],
    hazards: [{ hazardType: 'minefield', name: 'Минное поле', position: { x: 51.1, y: -8.6, z: 187.3 }, outline: [{ x: 25, y: 0, z: 141 }, { x: 80, y: 0, z: 141 }, { x: 80, y: 0, z: 230 }, { x: 25, y: 0, z: 230 }] }],
    spawns: [{ position: { x: 569, y: 1.46, z: -54.5 }, sides: ['scav'], categories: ['player'] }, { position: { x: 352, y: 12, z: -60 }, sides: ['scav'], categories: ['bot'], zoneName: 'ZoneSnipeBrige' }],
    switches: [{ id: 'sw1', name: 'switch_custom_reserve_electric_lever', position: { x: 352.2, y: 2.6, z: -40.8 } }],
    lootLoose: [{ position: { x: 182.8, y: 4.26, z: 162.1 }, items: ['5734758f24597738025ee253', '57347ca924597744596b4e71'] }, { position: { x: 220, y: 1, z: 120 }, items: ['5913915886f774123603c392'] }],
    lootContainers: [{ lootContainer: 'safe', position: { x: 175, y: 7.2, z: 175 } }, { lootContainer: 'jacket', position: { x: 200, y: 1, z: 140 } }, { lootContainer: 'jacket', position: { x: 260, y: 1, z: 90 } }], stationaryWeapons: [] } },
    goonReports: [{ map: CUSTOMS, timestamp: String(Date.now() - 25 * 60e3) }],
    mobs: { bossBully: { id: 'bossBully', name: 'Решала', normalizedName: 'reshala', health: [{ bodyPart: 'голова', max: 35 }, { bodyPart: 'грудь', max: 717 }], equipment: [], items: [] },
      followerBully: { id: 'followerBully', name: 'Охрана Решалы', health: [] } }, lootContainers: { safe: { id: 'safe', name: 'Сейф' }, jacket: { id: 'jacket', name: 'Куртка' } } };
  const hideout = { st1: { id: 'st1', name: 'Генератор', levels: [{ level: 1, itemRequirements: [{ item: '57347ca924597744596b4e71', count: 1, attributes: { foundInRaid: false } }], stationLevelRequirements: [], traderRequirements: [] }] } };
  const traders = { traders: { [PRAPOR]: { id: PRAPOR, name: 'Прапор', normalizedName: 'prapor', levels: [1, 2, 3, 4], resetTime: new Date(Date.now() + 47 * 60e3).toISOString() }, [THERAPIST]: { id: THERAPIST, name: 'Терапевт', levels: [] }, [SKIER]: { id: SKIER, name: 'Лыжник', levels: [] }, '5c0647fdd443bc2504c2d371': { id: '5c0647fdd443bc2504c2d371', name: 'Егерь', levels: [] } } };
  const mapsCfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'maps.json'), 'utf8'));
  return { items, tasks, maps, hideout, traders, mapsCfg };
}

module.exports = { AK, AK_PRESET, MOD, raw, bundle: () => ({ ...buildBundle(raw()), mode: 'regular', updated: new Date().toISOString() }), CUSTOMS };
