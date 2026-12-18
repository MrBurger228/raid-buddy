// Небольшой набор данных в формате json.tarkov.dev (значения взяты из реального API) для проверки без интернета.
const fs = require('fs');
const path = require('path');
const { buildBundle } = require('../src/data');

const CUSTOMS = '56f40101d2720b2a4d8b45d6';
const PRAPOR = '54cb50c76803fa8b248b4571', THERAPIST = '54cb57776803fa99248b456e', SKIER = '58330581ace78e27b8b10cee';
const CAT = { jewelry: 'c_jew', electronics: 'c_el', 'mechanical-key': 'c_key', ammo: 'c_ammo', 'barter-item': 'c_bar' };
const item = (id, name, short, extra = {}) => ({ id, name, shortName: short, categories: [CAT[extra.cat || 'barter-item'], 'c_bar'], normalizedName: short.toLowerCase(), width: 1, height: 1, types: ['barter'],
  iconLink: '', basePrice: 10000, avg24hPrice: 20000, lastLowPrice: 18000, changeLast48hPercent: 2.5, minLevelForFlea: 20,
  sellToTrader: [{ trader: THERAPIST, priceRUB: 9000 }], buyFromTrader: [], properties: null, ...extra });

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

module.exports = { raw, bundle: () => ({ ...buildBundle(raw()), mode: 'regular', updated: new Date().toISOString() }), CUSTOMS };
