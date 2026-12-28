// Отряд (сквад): друзья видят друг друга на карте, общие квесты и метки.
// Своего сервера у Raid Buddy нет, поэтому сообщения идут через бесплатные публичные MQTT-брокеры.
// Всё, что уходит наружу, зашифровано (AES-256-GCM) ключом из кода отряда: брокер видит только шум,
// а адрес «комнаты» тоже выводится из кода и ничего о нём не говорит.
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { T } = require('./renderer/i18n');

// Отправляем сразу во все брокеры и получаем из всех: если один не работает, отряд не развалится.
const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // без похожих 0/O и 1/I
const HEARTBEAT_MS = 12000;
const MEMBER_TTL_MS = 60000;
const MARK_TTL_MS = 45 * 60e3;
const MAX_MEMBERS = 10;
const MAX_MARKS = 40;
const COLORS = ['#4fb3ff', '#ff7ab6', '#7fe08a', '#c08bff', '#ffa94d', '#5fe0d6', '#ff6b6b', '#e6e15c', '#9aa7ff', '#d0d0d0'];

// ---------- код отряда ----------
function newCode() {
  const bytes = crypto.randomBytes(12);
  let s = '';
  for (let i = 0; i < 12; i++) s += ALPHABET[bytes[i] % 32];
  return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8);
}
function normalizeCode(code) {
  const s = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/I/g, '1');
  if (s.length !== 12 || [...s].some((c) => !ALPHABET.includes(c))) return null;
  return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8);
}
function deriveKeys(code) {
  const raw = crypto.scryptSync(code.replace(/-/g, ''), 'raid-buddy-squad-v1', 48, { N: 16384, r: 8, p: 1 });
  return { key: raw.subarray(0, 32), topic: 'rbsq/v1/' + raw.subarray(32).toString('hex') };
}
function seal(key, topic, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(topic));
  const body = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), body]);
}
function open(key, topic, buf) {
  if (!buf || buf.length < 30 || buf.length > 16000 || buf[0] !== 1) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(1, 13));
    d.setAAD(Buffer.from(topic));
    d.setAuthTag(buf.subarray(13, 29));
    return JSON.parse(Buffer.concat([d.update(buf.subarray(29)), d.final()]).toString('utf8'));
  } catch { return null; }
}

// ---------- проверка входящих данных: доверяем только тому, что прошло через фильтр ----------
const isId = (s) => typeof s === 'string' && /^[a-zA-Z0-9]{1,40}$/.test(s);
const num = (v, lim = 1e5) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < lim ? v : null);
const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max) : '');
function cleanPos(p) {
  if (!p || typeof p !== 'object') return null;
  const x = num(p.x), y = num(p.y), z = num(p.z);
  if (x === null || y === null || z === null) return null;
  return { x, y, z, r: num(p.r, 1000) || 0 };
}
function cleanState(m) {
  return {
    name: str(m.n, 24) || T('Боец'),
    mapId: isId(m.map) ? m.map : null,
    phase: ['menu', 'loading', 'raid'].includes(m.ph) ? m.ph : 'menu',
    pos: cleanPos(m.pos),
    posTime: num(m.pt, 1e14),
    tasks: Array.isArray(m.tasks) ? m.tasks.filter(isId).slice(0, 120) : [],
    level: num(m.lvl, 100),
    mode: m.mode === 'pve' ? 'pve' : 'regular',
    version: str(m.v, 16),
  };
}

// ---------- минимальный MQTT 3.1.1 поверх WebSocket (только QoS 0) ----------
function encLen(n) {
  const out = [];
  do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 128; out.push(b); } while (n > 0);
  return Buffer.from(out);
}
const mqStr = (s) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]); };
const packet = (first, body) => Buffer.concat([Buffer.from([first]), encLen(body.length), body]);
const P = {
  connect: (clientId, keepAlive) => packet(0x10, Buffer.concat([mqStr('MQTT'), Buffer.from([4, 0x02, keepAlive >> 8, keepAlive & 255]), mqStr(clientId)])),
  subscribe: (id, topic) => packet(0x82, Buffer.concat([Buffer.from([id >> 8, id & 255]), mqStr(topic), Buffer.from([0])])),
  publish: (topic, payload) => packet(0x30, Buffer.concat([mqStr(topic), payload])),
  ping: () => Buffer.from([0xc0, 0]),
  disconnect: () => Buffer.from([0xe0, 0]),
};
// Разбор потока: возвращает { packets, rest }
function parsePackets(buf) {
  const packets = [];
  let i = 0;
  while (i + 2 <= buf.length) {
    let len = 0, mul = 1, j = i + 1, ok = false;
    for (let k = 0; k < 4 && j < buf.length; k++, j++) {
      len += (buf[j] & 127) * mul; mul *= 128;
      if (!(buf[j] & 128)) { ok = true; j++; break; }
    }
    if (!ok || j + len > buf.length) break;
    const type = buf[i] >> 4, flags = buf[i] & 15, body = buf.subarray(j, j + len);
    const p = { type, flags, body };
    if (type === 3) {
      const tl = (body[0] << 8) | body[1];
      p.topic = body.subarray(2, 2 + tl).toString('utf8');
      const qos = (flags >> 1) & 3;
      p.payload = body.subarray(2 + tl + (qos ? 2 : 0));
    }
    packets.push(p);
    i = j + len;
  }
  return { packets, rest: buf.subarray(i) };
}

class BrokerLink {
  constructor(url, topic, onMessage, log) {
    this.url = url; this.topic = topic; this.onMessage = onMessage; this.log = log;
    this.ws = null; this.ready = false; this.closed = false; this.retry = 0; this.buf = Buffer.alloc(0);
    this.connect();
  }
  connect() {
    if (this.closed) return;
    const WS = globalThis.WebSocket;
    if (!WS) { this.log(T('Отряд: в этой версии нет WebSocket')); return; }
    let ws;
    try { ws = new WS(this.url, ['mqtt']); } catch (e) { this.schedule(); return; }
    this.ws = ws; this.buf = Buffer.alloc(0);
    ws.binaryType = 'arraybuffer';
    const timeout = setTimeout(() => { try { ws.close(); } catch { /* */ } }, 10000);
    ws.onopen = () => ws.send(P.connect('rb' + crypto.randomBytes(8).toString('hex'), 40));
    ws.onmessage = (ev) => {
      const chunk = Buffer.from(ev.data instanceof ArrayBuffer ? new Uint8Array(ev.data) : ev.data);
      const { packets, rest } = parsePackets(Buffer.concat([this.buf, chunk]));
      this.buf = Buffer.from(rest);
      for (const p of packets) {
        if (p.type === 2) {
          if (p.body[1] !== 0) { try { ws.close(); } catch { /* */ } return; }
          clearTimeout(timeout);
          ws.send(P.subscribe(1, this.topic));
        } else if (p.type === 9) {
          this.ready = true; this.retry = 0;
          clearInterval(this.pinger);
          this.pinger = setInterval(() => { try { ws.send(P.ping()); } catch { /* */ } }, 25000);
          this.onMessage(null, this); // «подключились» — пусть отряд сразу расскажет о себе
        } else if (p.type === 3 && p.topic === this.topic) {
          this.onMessage(p.payload, this);
        }
      }
    };
    ws.onclose = () => {
      clearTimeout(timeout); clearInterval(this.pinger);
      const was = this.ready;
      this.ready = false; this.ws = null;
      if (was) this.onMessage(undefined, this);
      this.schedule();
    };
    ws.onerror = () => { /* за ошибкой всегда следует close */ };
  }
  schedule() {
    if (this.closed) return;
    const wait = Math.min(60000, 2000 * 2 ** this.retry++);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.connect(), wait);
  }
  send(payload) {
    if (!this.ready || !this.ws) return false;
    try { this.ws.send(P.publish(this.topic, payload)); return true; } catch { return false; }
  }
  close() {
    this.closed = true; clearTimeout(this.timer); clearInterval(this.pinger);
    if (this.ws) { try { this.ws.send(P.disconnect()); this.ws.close(); } catch { /* */ } }
    this.ws = null; this.ready = false;
  }
}

class Squad extends EventEmitter {
  // getSelf() -> { name, mapId, phase, pos, posTime, tasks, level, mode, version }
  constructor({ log = () => {}, getSelf, brokers = BROKERS, transport = null } = {}) {
    super();
    this.log = log; this.getSelf = getSelf; this.brokers = brokers; this.transport = transport;
    this.code = null; this.links = []; this.members = new Map(); this.marks = new Map();
    this.memberId = crypto.randomBytes(6).toString('hex');
    this.seq = 0; this.lastSent = 0; this.sendTimer = null; this.tick = null; this.recent = new Set();
  }

  active() { return !!this.code; }

  join(code) {
    const c = normalizeCode(code);
    if (!c) throw new Error(T('Неверный код отряда: нужно 12 букв и цифр, например ABCD-EFGH-JKLM'));
    if (this.code === c) return c;
    this.leave(true);
    this.code = c;
    Object.assign(this, deriveKeys(c));
    const onMsg = (buf, link) => this.receive(buf, link);
    this.links = this.transport ? [this.transport(this.topic, onMsg)] : this.brokers.map((u) => new BrokerLink(u, this.topic, onMsg, this.log));
    clearInterval(this.tick);
    this.tick = setInterval(() => { this.prune(); this.sendState(); }, HEARTBEAT_MS);
    this.log(T('Отряд: подключаюсь ({0}-…)', c.slice(0, 4)));
    this.changed();
    return c;
  }

  leave(silent) {
    if (!this.code) return;
    this.publish({ k: 'bye' });
    for (const l of this.links) l.close();
    this.links = []; this.code = null; this.members.clear(); this.marks.clear();
    clearInterval(this.tick); clearTimeout(this.sendTimer);
    if (!silent) { this.log(T('Отряд: вы вышли из отряда')); this.changed(); }
  }

  publish(msg) {
    if (!this.code) return 0;
    const out = seal(this.key, this.topic, { ...msg, id: this.memberId, s: ++this.seq, t: Date.now() });
    let n = 0;
    for (const l of this.links) if (l.send(out)) n++;
    return n;
  }

  // свои данные поменялись — отправить не чаще раза в секунду
  touch() {
    if (!this.code || this.sendTimer) return;
    const wait = Math.max(0, 1000 - (Date.now() - this.lastSent));
    this.sendTimer = setTimeout(() => { this.sendTimer = null; this.sendState(); }, wait);
  }

  sendState() {
    if (!this.code) return;
    const s = this.getSelf ? this.getSelf() : {};
    this.lastSent = Date.now();
    this.publish({ k: 'st', n: s.name, map: s.mapId, ph: s.phase, pos: s.pos, pt: s.posTime, tasks: s.tasks, lvl: s.level, mode: s.mode, v: s.version });
  }

  addMark({ mapId, x, y, z, text }) {
    if (!this.code) throw new Error(T('Вы не в отряде'));
    const m = { mid: crypto.randomBytes(5).toString('hex'), map: mapId, x, y, z, text: str(text, 60) };
    const clean = this.acceptMark(this.memberId, m, Date.now());
    if (!clean) throw new Error(T('Неверная метка'));
    this.publish({ k: 'mk', ...m });
    this.changed();
    return clean;
  }

  delMark(mid) {
    const m = this.marks.get(mid);
    if (!m || m.by !== this.memberId) return false;
    this.marks.delete(mid);
    this.publish({ k: 'dm', mid });
    this.changed();
    return true;
  }

  acceptMark(by, m, time) {
    if (!isId(m.mid) || !isId(m.map)) return null;
    const x = num(m.x), z = num(m.z), y = num(m.y);
    if (x === null || z === null) return null;
    const mark = { id: m.mid, by, mapId: m.map, x, z, y, text: str(m.text, 60), time };
    this.marks.set(mark.id, mark);
    if (this.marks.size > MAX_MARKS) this.marks.delete(this.marks.keys().next().value);
    return mark;
  }

  receive(buf, link) {
    if (buf === null) { this.log(T('Отряд: связь через {0} есть', new URL(link.url || 'wss://local').hostname)); this.sendState(); this.publish({ k: 'hi' }); this.changed(); return; }
    if (buf === undefined) { this.changed(); return; }
    const m = open(this.key, this.topic, buf);
    if (!m || !isId(m.id) || m.id === this.memberId) return;
    const t = num(m.t, 1e14), s = num(m.s, 1e12);
    if (t === null || s === null || Math.abs(Date.now() - t) > 10 * 60e3) return; // старое или с неверным временем
    // одно и то же сообщение приходит из нескольких брокеров — берём первое
    const key = m.id + ':' + s;
    if (this.recent.has(key)) return;
    this.recent.add(key);
    if (this.recent.size > 500) this.recent = new Set([...this.recent].slice(-250));

    let mem = this.members.get(m.id);
    if (!mem && m.k !== 'bye') {
      if (this.members.size >= MAX_MEMBERS) return;
      const used = new Set([...this.members.values()].map((x) => x.color));
      mem = { id: m.id, color: COLORS.find((c) => !used.has(c)) || COLORS[this.members.size % COLORS.length], seen: 0, name: T('Боец'), tasks: [] };
      this.members.set(m.id, mem);
    }
    if (m.k === 'bye') { this.members.delete(m.id); this.changed(); return; }
    mem.seen = Date.now();
    if (m.k === 'st') Object.assign(mem, cleanState(m));
    else if (m.k === 'hi') this.touch();
    else if (m.k === 'mk') this.acceptMark(m.id, m, Date.now());
    else if (m.k === 'dm' && isId(m.mid)) { const x = this.marks.get(m.mid); if (x && x.by === m.id) this.marks.delete(m.mid); }
    this.changed();
  }

  prune() {
    const now = Date.now();
    let ch = false;
    for (const [id, m] of this.members) if (now - m.seen > MEMBER_TTL_MS) { this.members.delete(id); ch = true; }
    for (const [id, m] of this.marks) if (now - m.time > MARK_TTL_MS) { this.marks.delete(id); ch = true; }
    if (ch) this.changed();
  }

  changed() {
    clearTimeout(this.emitTimer);
    this.emitTimer = setTimeout(() => this.emit('change', this.state()), 150);
  }

  state() {
    if (!this.code) return { active: false };
    return {
      active: true, code: this.code, me: this.memberId,
      links: this.links.filter((l) => l.ready).length, linksTotal: this.links.length,
      members: [...this.members.values()].map((m) => ({ ...m })),
      marks: [...this.marks.values()].map((m) => ({ ...m, mine: m.by === this.memberId })),
    };
  }
}

module.exports = { Squad, newCode, normalizeCode, deriveKeys, seal, open, parsePackets, P, BROKERS, cleanState };
