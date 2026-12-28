// Язык программы на стороне Node: читает переводы с диска и готовит их для окна и телефона.
const fs = require('fs');
const path = require('path');
const I18N = require('./renderer/i18n');

const DIR = path.join(__dirname, 'lang');
const read = (...p) => JSON.parse(fs.readFileSync(path.join(DIR, ...p), 'utf8'));
const dictOf = (lang) => (lang === 'ru' ? {} : read(lang + '.json'));

function useLang(lang) {
  lang = I18N.has(lang) ? lang : 'en';
  I18N.use(lang, dictOf(lang));
}
// Скрипт с переводом для страницы: стоит перед i18n.js
const langScript = () => `window.RB_LANG = ${JSON.stringify({ lang: I18N.lang, dict: dictOf(I18N.lang) }).replace(/</g, '\\u003c')};\n`;

// Подписи к местам и фото (src/data/places) написаны по-русски, их переводы лежат отдельно — в src/lang/places.
let places = {};
function localPlaces(maps) {
  const lang = I18N.lang;
  if (lang === 'ru') return maps;
  if (places.lang === lang && places.from === maps) return places.maps;
  const dict = read('places', lang + '.json');
  const tr = (s) => (typeof s === 'string' && Object.prototype.hasOwnProperty.call(dict, s) ? dict[s] : s);
  const shots = (l) => l && l.map(([f, ...rest]) => [f, ...rest.map(tr)]);
  const place = (x) => { // точка, дверь или квест
    if (!x) return x;
    const o = { ...x };
    for (const k of ['t', 'x']) if (o[k]) o[k] = tr(o[k]);
    for (const k of ['ph', 'in']) if (o[k]) o[k] = shots(o[k]);
    if (o.pts) o.pts = o.pts.map(place);
    return o;
  };
  const all = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, place(v)]));
  const out = Object.fromEntries(Object.entries(maps).map(([nn, db]) => [nn, {
    ...db, buildings: db.buildings.map(tr), keys: db.keys.map((k) => ({ ...k, door: place(k.door), spawn: place(k.spawn) })),
    docs: db.docs.map(place), exits: all(db.exits), quests: all(db.quests),
  }]));
  places = { lang, from: maps, maps: out };
  return out;
}

module.exports = { I18N, useLang, langScript, localPlaces };
