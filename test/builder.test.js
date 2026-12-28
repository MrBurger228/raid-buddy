// Сборщик оружия: раскладка заводской сборки по слотам, характеристики, конфликты, авто-сборка, код сборки.
const vm = require('vm'), fs = require('fs'), assert = require('assert');
const R = require('path').join(__dirname, '..') + '/';
const fx = require(R + 'test/fixture'); const { buildBuilder } = require(R + 'src/data');
const raw = fx.raw(); const bundle = fx.bundle();
const { T: tr, plural } = require(R + 'src/renderer/i18n');
const ctx = { console, T: tr, plural, B: bundle, S: { settings: {}, progress: {} }, btoa: (s) => Buffer.from(s, 'binary').toString('base64'), atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  fleaPrice: (it) => (it.t && it.t.includes('noFlea')) ? null : (it.avg || it.low || null), trader: (id) => bundle.traders[id] || { name: '?' }, item: (id) => bundle.items[id] };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(R + 'src/renderer/builder.js', 'utf8') + '\n;this.API={BU,fitParts,stats,autoBuild,buildCode,readCode,matchingPreset,conflictWith,cleanBuild,setBD:(d)=>{BD=d}}', ctx);
const T = ctx.API; T.setBD(JSON.parse(JSON.stringify(buildBuilder(raw.items))));
const BU = T.BU; BU.weapon = fx.AK; BU.mods = T.fitParts(fx.AK, [...JSON.parse(JSON.stringify(buildBuilder(raw.items))).presets[fx.AK_PRESET].parts]);
assert.strictEqual(Object.keys(BU.mods).length, 8, JSON.stringify(BU.mods));
assert.strictEqual(BU.mods['s_gas/s_hg'], fx.MOD.hg);
let st = T.stats(); assert.deepStrictEqual([st.ergo, st.rv, st.rh], [48, 71, 181]); assert.strictEqual(st.cap, 30);
assert.strictEqual(T.matchingPreset(), fx.AK_PRESET);
// конфликт: Ласточка мешает PT Lock
BU.mods.s_stock = fx.MOD.stock2;
assert.strictEqual(T.conflictWith(fx.MOD.muz2, BU, 's_muz'), fx.MOD.stock2);
// снять газовую камору → цевьё тоже уходит
delete BU.mods.s_gas; T.cleanBuild(BU); assert(!BU.mods['s_gas/s_hg']); st = T.stats(); assert.deepStrictEqual([...st.req], ['Газовая камора']);
// авто-сборка на отдачу: только покупаемые (передняя рукоятка не продаётся)
BU.mods = {}; BU.avail = true; T.autoBuild('rec');

assert.strictEqual(BU.mods.s_stock, fx.MOD.stock2); assert.strictEqual(BU.mods.s_muz, fx.MOD.muz, 'Ласточка конфликтует с PT Lock'); assert(BU.mods.s_gas && BU.mods.s_grip);
assert(!BU.mods['s_gas/s_hg/s_fore']);
assert.notStrictEqual(BU.mods.s_mag, fx.MOD.mag10, 'на отдачу не должен вставать магазин на 10 патронов'); assert.strictEqual(T.stats().cap, 30);
BU.avail = false; T.autoBuild('rec'); assert.strictEqual(BU.mods['s_gas/s_hg/s_fore'], fx.MOD.fore);
const code = T.buildCode(); const back = T.readCode(code); assert.deepStrictEqual(JSON.parse(JSON.stringify(back.mods)), JSON.parse(JSON.stringify(BU.mods)));
assert.strictEqual(T.readCode('RB1:%%%'), null);
console.log('Проверка сборщика оружия пройдена');
