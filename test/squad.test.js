// Отряд: код, шифрование, разбор MQTT и обмен сообщениями через шину в памяти (без интернета).
const assert = require('assert');
const { Squad, newCode, normalizeCode, parsePackets, P, seal, open, deriveKeys } = require('../src/squad.js');
const c = newCode(); assert(normalizeCode(c) === c); assert(normalizeCode(c.toLowerCase().replace(/-/g,' ')) === c); assert(!normalizeCode('abc'));
const { key, topic } = deriveKeys(c);
const box = seal(key, topic, { a: 1 }); assert.deepStrictEqual(open(key, topic, box), { a: 1 });
assert.strictEqual(open(deriveKeys(newCode()).key, topic, box), null);
const pk = Buffer.concat([P.publish('t/x', Buffer.alloc(300, 7)), P.publish('t/y', Buffer.from('hi'))]);
let r = parsePackets(pk.subarray(0, 100)); assert.strictEqual(r.packets.length, 0);
r = parsePackets(pk); assert.strictEqual(r.packets.length, 2); assert.strictEqual(r.packets[0].payload.length, 300); assert.strictEqual(r.packets[1].topic, 't/y');
// шина в памяти
const subs = [];
const bus = (topic, onMsg) => { const l = { url: 'wss://mem', ready: true, send: (b) => { subs.filter((s) => s !== l).forEach((s) => setImmediate(() => s.onMsg(b, s))); return true; }, close: () => { subs.splice(subs.indexOf(l), 1); }, onMsg };
  subs.push(l); setImmediate(() => onMsg(null, l)); return l; };
const a = new Squad({ transport: bus, getSelf: () => ({ name: 'Альфа<script>', mapId: 'map1', phase: 'raid', pos: { x: 1, y: 2, z: 3, r: 90 }, tasks: ['t1', 't2'], level: 10 }) });
const b = new Squad({ transport: bus, getSelf: () => ({ name: 'Браво', mapId: 'map1', phase: 'menu', tasks: ['t2'] }) });
const code = newCode(); a.join(code); b.join(code.toLowerCase());
setTimeout(() => {
  const sa = a.state(), sb = b.state();
  assert.strictEqual(sa.members.length, 1); assert.strictEqual(sa.members[0].name, 'Браво');
  assert.strictEqual(sb.members[0].name, 'Альфаscript'); assert.deepStrictEqual(sb.members[0].pos, { x: 1, y: 2, z: 3, r: 90 });
  a.addMark({ mapId: 'map1', x: 5, z: 6, text: 'тут' });
  setTimeout(() => {
    assert.strictEqual(b.state().marks.length, 1); const mid = b.state().marks[0].id;
    assert(!b.delMark(mid)); assert(a.delMark(mid));
    setTimeout(() => { assert.strictEqual(b.state().marks.length, 0); b.leave(); setTimeout(() => { assert.strictEqual(a.state().members.length, 0); a.leave(); console.log('Проверка отряда пройдена'); }, 50); }, 50);
  }, 50);
}, 1500);
