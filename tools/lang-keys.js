// Собирает из кода все строки, которым нужен перевод: T('…'), plural(…, '…', '…', '…'), тексты выходов и подписи к местам.
// node tools/lang-keys.js — чего не хватает в src/lang (то же проверяет test/lang.test.js)
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const STR = "'((?:[^'\\\\\\n]|\\\\.)*)'";
const unquote = (s) => s.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
const isRu = (s) => /[а-яё]/i.test(s);

function interfaceKeys() {
  const keys = new Set();
  const files = [SRC, path.join(SRC, 'renderer')].flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.js')).map((f) => path.join(d, f)));
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(new RegExp(`\\bT\\(${STR}`, 'g'))) keys.add(unquote(m[1]));
    for (const m of text.matchAll(new RegExp(`${STR}, ${STR}, ${STR}\\)`, 'g'))) if (m.slice(1).every(isRu) && !/\|/.test(m[0])) keys.add(m.slice(1).join('|'));
    if (path.basename(file) === 'extracts.js') for (const m of text.matchAll(new RegExp(`(?:\\b[st]: |power\\(|\\? |: )${STR}`, 'g'))) if (isRu(m[1])) keys.add(unquote(m[1]));
  }
  const net = fs.readFileSync(path.join(ROOT, 'mobile', 'www', 'net.js'), 'utf8');
  for (const m of net.matchAll(new RegExp(`\\bsay\\(${STR}`, 'g'))) keys.add(unquote(m[1]));
  return [...keys].filter(isRu);
}
// страница подключения телефона: T('…') и разметка с data-t
function connectKeys() {
  const html = fs.readFileSync(path.join(ROOT, 'mobile', 'www', 'index.html'), 'utf8');
  return [...new Set([...html.matchAll(new RegExp(`\\bT\\(${STR}`, 'g'))].map((m) => unquote(m[1])).concat([...html.matchAll(/<(\w+)[^>]* data-t>([\s\S]*?)<\/\1>/g)].map((m) => m[2])))].filter(isRu);
}
function placeKeys() {
  const keys = new Set(), add = (s) => { if (typeof s === 'string' && isRu(s)) keys.add(s); };
  const place = (x) => {
    if (!x) return;
    add(x.t); add(x.x); for (const l of [x.ph, x.in]) for (const [, ...cap] of l || []) cap.forEach(add); (x.pts || []).forEach(place);
  };
  const dir = path.join(SRC, 'data', 'places');
  for (const f of fs.readdirSync(dir)) {
    const db = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    db.buildings.forEach(add);
    db.keys.forEach((k) => { place(k.door); place(k.spawn); });
    [...db.docs, ...Object.values(db.exits), ...Object.values(db.quests)].forEach(place);
  }
  return [...keys];
}
const langs = Object.keys(require('../src/renderer/i18n').LANGS).filter((l) => l !== 'ru');
const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(SRC, 'lang', f), 'utf8')); } catch { return {}; } };
// [язык, файл, нет перевода, лишние]
function check() {
  const sets = [['', interfaceKeys()], ['places/', placeKeys()], ['connect/', connectKeys()]];
  return langs.flatMap((l) => sets.map(([d, keys]) => { const f = d + l + '.json', dict = read(f), all = new Set(keys); return { lang: l, file: f, dict, missing: keys.filter((k) => !dict[k]), extra: Object.keys(dict).filter((k) => !all.has(k)) }; }));
}

module.exports = { interfaceKeys, placeKeys, connectKeys, check };
if (require.main === module) for (const r of check()) console.log(`${r.file}: переведено ${Object.keys(r.dict).length}, нет ${r.missing.length}, лишних ${r.extra.length}${process.env.SHOW ? '\n' + r.missing.concat(r.extra.map((k) => 'лишняя: ' + k)).map((k) => '  ' + JSON.stringify(k)).join('\n') : ''}`);
