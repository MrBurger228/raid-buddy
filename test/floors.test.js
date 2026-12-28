// Этажи на настоящих картах: высоты домов из floor-levels.js, точки, на которых программа уже ошибалась, и этажи, которые называет вики.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Floors = require('../src/renderer/floors');
const LEVELS = require('../src/renderer/floor-levels');

const DATA = path.join(__dirname, '..', 'src', 'data');
const read = (...p) => JSON.parse(fs.readFileSync(path.join(DATA, ...p), 'utf8'));
const maps = Object.fromEntries(read('maps.json').map((g) => [g.normalizedName, ((g.maps.find((m) => m.projection === 'interactive') || {}).layers) || []]));
const floor = (nn, x, y, z) => { const l = Floors.refine(nn, maps[nn]), i = Floors.of(l, { x, y, z }); return i === null ? 'Земля' : l[i].name; };

// сама таблица: карта есть в данных, контуры и высоты похожи на настоящие
for (const [nn, own] of Object.entries(LEVELS)) {
  assert(maps[nn] && maps[nn].length, `${nn}: у карты нет этажей`);
  for (const h of own.houses) {
    const at = `${nn}, дом у ${h.p[0]}`;
    assert(h.p.length > 2 && h.p.flat().every(Number.isFinite), at);
    h.f.forEach((y, i) => { if (i) assert(y - h.f[i - 1] > 2.3 && y - h.f[i - 1] < 5.5, `${at}: между этажами ${(y - h.f[i - 1]).toFixed(1)} м`); });
    if (h.under !== undefined && h.f.length) assert(h.under < h.f[0], at);
  }
}

// Улицы, Климова 16А: ключи на 4 этаже показывались на «Земле», потому что 4 этаж там на высоте 6 м, а не 20
for (const [x, y, z] of [[182, 5.9, 63], [185, 6.7, 54], [183, 6.4, 69]]) assert.strictEqual(floor('streets-of-tarkov', x, y, z), '4th Floor');
// тот же дом снизу вверх, и улица рядом с ним
assert.deepStrictEqual([-4, -1, 2.5, 6].map((y) => floor('streets-of-tarkov', 183, y, 69)), ['Земля', '2nd Floor', '3rd Floor', '4th Floor']);
assert.strictEqual(floor('streets-of-tarkov', 300, 12, -300), 'Земля'); // вне домов — улица, на какой бы высоте она ни была
assert.strictEqual(floor('streets-of-tarkov', 183, -12, 69), 'Underground');
// Берег: на холме — «Земля», в санатории — этаж
assert.strictEqual(floor('shoreline', -270, 0.6, -360), 'Земля');
assert.strictEqual(floor('shoreline', -300, 0.6, -90), '2nd Floor');
// у ночной версии карты те же дома, у карты без своей таблицы ничего не меняется
assert(Floors.refine('night-factory', maps.factory).own && Floors.refine('ground-zero-21', maps['ground-zero']).own);
assert.strictEqual(Floors.refine('interchange', maps.interchange), maps.interchange);
assert.strictEqual(Floors.refine('constructor', maps.interchange), maps.interchange);
// подпись без точной высоты видна на всех этажах дома, через которые проходит
assert.strictEqual(Floors.span(Floors.refine('streets-of-tarkov', maps['streets-of-tarkov']), { x: 183, z: 69 }, -4, 6).size, 4);

// Вики пишет «на втором этаже» — значит, и у нас точка на втором
const WORDS = [/(first|ground|1st) floor|(перв\S+|\b1)[- ]?\S{0,2} этаж/i, /(second|2nd) floor|(втор\S+|\b2)[- ]?\S{0,2} этаж/i, /(third|3rd) floor|(трет\S+|\b3)[- ]?\S{0,2} этаж/i, /(fourth|4th) floor|(четв[её]рт\S+|\b4)[- ]?\S{0,2} этаж/i, /(fifth|5th) floor|(пят\S+|\b5)[- ]?\S{0,2} этаж/i];
// Проверены вручную: этаж в подписи не про эту точку или считается иначе, чем нарисовано на схеме
const EXCEPT = {
  'streets-of-tarkov': [[46.69, -59.41], [207.95, 140.71]], // переговорка TerraGroup и спортзал школы: на схеме это первый этаж
  customs: [[224.64, 137.59], [96.02, -58.42]], // ключ в вахтёрской, а этаж — у комнаты; кабинет директора на схеме на третьем
  reserve: [[-60.7, 105.9]], shoreline: [[-314.73, 478.61], [94.02, 112.33], [-460.77, 570.05]], // бункер под зданием; причал, вилла и маяк, у них этажей на схеме нет
};
const EXIT_KEY = '5448ba0b4bdc2d02308b456c'; // ключ от выхода с Завода: лежит на разных картах, а этаж в подписи — у двери на Заводе
let said = 0;
const wrong = [];
for (const file of fs.readdirSync(path.join(DATA, 'places'))) {
  const nn = file.slice(0, -5);
  if (!maps[nn] || !maps[nn].some((l) => /^\dnd|^\drd|^\dth/.test(l.name))) continue;
  const walk = (o, context) => {
    if (!o || typeof o !== 'object' || JSON.stringify(o.k || o.id || '').includes(EXIT_KEY)) return;
    if (Array.isArray(o)) return o.forEach((x) => walk(x, context));
    const text = [o.t, ...(o.ph || []).map((x) => (Array.isArray(x) ? x[1] : ''))].filter(Boolean).join(' / ') || context;
    const floors = WORDS.flatMap((r, i) => (r.test(text) ? [i + 1] : []));
    if (Array.isArray(o.p) && floors.length && !(EXCEPT[nn] || []).some(([x, z]) => x === o.p[0] && z === o.p[2])) {
      const now = floor(nn, ...o.p); said++;
      if (!floors.includes(now === 'Земля' ? 1 : parseInt(now, 10))) wrong.push(`${nn} ${o.p.join(' ')}: на вики ${floors}, у нас ${now} — ${text.slice(0, 90)}`);
    }
    for (const [k, v] of Object.entries(o)) if (k !== 'ph' && k !== 'p') walk(v, text);
  };
  const db = read('places', file);
  for (const list of [db.keys, db.docs, db.quests, db.pools]) walk(list, '');
}
assert.deepStrictEqual(wrong, []);
assert(said > 80, `мало точек с этажом из вики: ${said}`);
console.log(`Проверка этажей пройдена (с этажами на вики сверено точек: ${said})`);
