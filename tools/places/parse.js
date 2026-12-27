// Разбор вики-разметки: разделы, подразделы карт, галереи с подписями.
const { norm } = require('./wiki');

const plain = (s) => String(s || '')
  .replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '')
  .replace(/\[\[(?:File|Файл|Image):[^\]]*\]\]/gi, '')
  .replace(/\[\[:?(?:[a-z]{2}:)?([^\]|]+)\|([^\]]*)\]\]/g, '$2').replace(/\[\[:?(?:[a-z]{2}:)?([^\]|]+)\]\]/g, '$1')
  .replace(/\[https?:\S+ ([^\]]*)\]/g, '$1').replace(/\{\{[^{}]*\}\}/g, '')
  .replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/'{2,}/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ').replace(/\s+([.,;:])/g, '$1').trim();

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Раздел второго уровня: «== Key Location ==»
function section(text, names) {
  const m = new RegExp(`(?:^|\\n)==\\s*(?:${names.join('|')})\\s*==[^\\S\\n]*\\n?([\\s\\S]*?)(?=\\n==[^=]|$)`, 'i').exec(text || '');
  return m ? m[1] : '';
}
// Подраздел карты «===[[Streets of Tarkov]]===»; head — то, что до первого подраздела
function byHeading(text) {
  const parts = text.split(/(?:^|\n)===\s*([^=].*?)\s*===[^\S\n]*(?=\n|$)/), out = { '': parts[0] };
  for (let i = 1; i < parts.length; i += 2) { const k = plain(parts[i]); out[k] = (out[k] || '') + '\n' + parts[i + 1]; }
  return out;
}
const GALLERY = /<gallery[^>]*>([\s\S]*?)<\/gallery>/g;
const INLINE = /\[\[(?:File|Файл):([^\]|]+)(?:\|[^\]]*)?\]\](?:\s*<br\s*\/?>\s*([^<\n]*))?/gi;
// Все картинки раздела по порядку: файл, подпись, абзац перед галереей и номер галереи
function photos(text) {
  const out = [];
  const blocks = [];
  let last = 0, m;
  GALLERY.lastIndex = 0;
  while ((m = GALLERY.exec(text))) { blocks.push([text.slice(last, m.index), m[1]]); last = GALLERY.lastIndex; }
  blocks.push([text.slice(last), '']);
  let para = '', head = '';
  blocks.forEach(([before, body], g) => {
    const inline = [...before.matchAll(INLINE)].filter((x) => !/\|link=|\d{1,2}px\]\]/.test(x[0]) || /300x|240px|360px|265px/.test(x[0]));
    const lines = before.replace(/\{\|[\s\S]*?\n\|\}/g, '').split('\n').map((l) => { const h = /^=+\s*(.*?)\s*=+$/.exec(l.trim()); if (h) { head = plain(h[1]); para = ''; return ''; } return plain(l.replace(/^[*:#]+/, '')); }).filter((l) => l.length > 3);
    if (lines.length) para = lines[lines.length - 1];
    for (const x of inline) out.push({ f: norm(x[1]), c: plain(x[2]), para, head, g });
    for (const line of body.split('\n')) {
      const x = /^\s*(?:(?:File|Файл|Image):)?([^|]+\.(?:png|jpe?g|webp))\s*(?:\|(.*))?$/i.exec(line);
      if (x) out.push({ f: norm(x[1]), c: plain(x[2]), para, head, g });
    }
  });
  return out.map((p) => ({ ...p, f: p.f[0].toUpperCase() + p.f.slice(1) }));
}
// Первый абзац без галерей и таблиц
function intro(text) {
  const t = text.replace(/\{\|[\s\S]*?\n\|\}/g, '').replace(/<(li|div)[\s\S]*?<\/\1>/g, '').replace(GALLERY, '').replace(/^=+.*=+$/gm, '');
  return t.split('\n').map((l) => plain(l.replace(/^[*:#]+/, ''))).filter((l) => l.length > 3);
}
const field = (text, names) => { const m = new RegExp(`\\n\\|\\s*(?:${names.map(esc).join('|')})\\s*=[^\\S\\n]*(.+)`).exec(text || ''); return m ? plain(m[1]).replace(/^[*•]\s*/, '') : ''; };
// Схемы с чужой карты («… marked on map»): у карт на вики нет открытой лицензии, а своя карта в приложении есть
const isMap = (p) => /marked on (?:the |building |mall |a )*map|on map$|отмечен[а-яё]* на (?:\S+ )?карте/i.test(p.c) || /\bmap\b|onmap|map\.(png|jpg)|Map\d*\.(png|jpg)/i.test(p.f.replace(/_/g, ' ')) || /[a-z]Map[A-Z.\d]/.test(p.f);

module.exports = { plain, section, byHeading, photos, intro, field, isMap };
