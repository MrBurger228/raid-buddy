// Языки: переводы полные, места для значений на месте, язык по умолчанию и переключение.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { check } = require('../tools/lang-keys');
const { I18N, useLang, localPlaces } = require('../src/lang');

const holes = (s) => (s.match(/\{\d\}|<\/?\w+/g) || []).sort().join();
for (const r of check()) {
  assert.deepStrictEqual(r.missing, [], `${r.file}: нет перевода`);
  assert.deepStrictEqual(r.extra, [], `${r.file}: лишние строки`);
  for (const [k, v] of Object.entries(r.dict)) {
    const form = k.includes('|') ? v.split('|') : [v];
    assert(form.length <= 2, `${r.file}: форм больше двух — ${k}`);
    if (!k.includes('|')) assert.strictEqual(holes(v), holes(k), `${r.file}: {0} и теги — ${k}`);
    assert(v.trim() && !/"/.test(v.replace(/<[^>]*>/g, '')), `${r.file}: пусто или прямая кавычка (она ломает разметку) — ${k}`);
    if (r.lang !== 'kk') assert(!/[а-яё]/i.test(v), `${r.file}: остался русский текст — ${k}`);
  }
}

try {
  useLang('en');
  assert.strictEqual(I18N.T('Настройки'), 'Settings');
  assert.strictEqual(I18N.T('нет такого ключа {0}', 5), 'нет такого ключа 5');
  useLang('xx'); assert.strictEqual(I18N.lang, 'en', 'неизвестный язык — английский');

  // подписи к местам переводятся, сами данные не меняются
  const maps = { m: { buildings: [], keys: [], docs: [], exits: {}, quests: { q: { t: 'Лесопилка', ph: [['f.png', 'Дом']] } } } };
  useLang('de');
  assert.deepStrictEqual(localPlaces(maps).m.quests.q, { t: 'Sägewerk', ph: [['f.png', 'Haus']] });
  assert.strictEqual(maps.m.quests.q.t, 'Лесопилка');
} finally { useLang('ru'); }
assert.strictEqual(I18N.plural(2, 'день', 'дня', 'дней'), 'дня');

// у новой установки английский, у тех, кто уже пользовался программой, остаётся русский
const { Store } = require('../src/store');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-lang-'));
assert.strictEqual(new Store(dir).settings.lang, 'en');
fs.writeFileSync(path.join(dir, 'raid-buddy.json'), JSON.stringify({ settings: { playerLevel: 20 } }));
assert.strictEqual(new Store(dir).settings.lang, 'ru');
fs.writeFileSync(path.join(dir, 'raid-buddy.json'), JSON.stringify({ settings: { lang: 'kk' } }));
assert.strictEqual(new Store(dir).settings.lang, 'kk');
fs.rmSync(dir, { recursive: true, force: true });

console.log('Проверка языков пройдена');
