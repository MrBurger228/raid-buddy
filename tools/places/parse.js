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
// Все картинки раздела по порядку: файл, подпись, абзац и заголовок над ними, номер группы (одна группа — один абзац или галерея)
function photos(text) {
  const out = [];
  let para = '', head = '', g = 0, gallery = false;
  const add = (f, c) => { f = norm(f); out.push({ f: f[0].toUpperCase() + f.slice(1), c: plain(c), para, head, g }); };
  for (const line of text.replace(/(<\/?gallery[^>]*>)/g, '\n$1\n').split('\n')) {
    if (/^<gallery/.test(line)) { gallery = true; g++; continue; }
    if (/^<\/gallery/.test(line)) { gallery = false; continue; }
    if (gallery) { const x = /^\s*(?:(?:File|Файл|Image):)?([^|]+\.(?:png|jpe?g|webp))\s*(?:\|(.*))?$/i.exec(line); if (x) add(x[1], x[2]); continue; }
    const h = /^=+\s*(.*?)\s*=+\s*$/.exec(line.trim());
    if (h) { head = plain(h[1]); para = ''; g++; continue; }
    let pics = 0;
    for (const x of line.matchAll(INLINE)) { pics++; if (!/\|link=|\d{1,2}px\]\]/.test(x[0]) || /300x|240px|360px|265px/.test(x[0])) add(x[1], x[2]); }
    if (pics || /^\s*(\{\||\|)/.test(line)) continue;
    const t = plain(line.replace(/^[*:#]+/, '').replace(/\{\{[^{}]*\}\}/g, '').replace(/^\s*[!].*/, ''));
    if (t.length > 3) { para = t; g++; }
  }
  return out;
}
// Первый абзац без галерей и таблиц
function intro(text) {
  const t = text.replace(/\{\|[\s\S]*?\n\|\}/g, '').replace(/^\[\[(?:[a-z]{2}|Category|Категория):[^\]]*\]\]\s*$/gim, '').replace(/<(li|div)[\s\S]*?<\/\1>/g, '').replace(GALLERY, '').replace(/^=+.*=+$/gm, '');
  return t.split('\n').map((l) => plain(l.replace(/^[*:#]+/, ''))).filter((l) => l.length > 3);
}
const field = (text, names) => { const m = new RegExp(`\\n\\|\\s*(?:${names.map(esc).join('|')})\\s*=[^\\S\\n]*(.+)`).exec(text || ''); return m ? plain(m[1]).replace(/^[*•]\s*/, '') : ''; };
// Схемы с чужой карты («… marked on map»): у карт на вики нет открытой лицензии, а своя карта в приложении есть
const isMap = (p) => /marked on (?:the |building |mall |a )*map|on map$|отмечен[а-яё]* на (?:\S+ )?карте|(?:^|\s)на карте(?:$|[\s.])/i.test(p.c) || /^Место закладки на локации|(?:^|[\s(])карт[аеы](?![а-яё])/i.test(p.f.replace(/_/g, ' ')) || /\bmap\b|onmap|map\.(png|jpg)|Map\d*\.(png|jpg)/i.test(p.f.replace(/_/g, ' ')) || /[a-z]Map[A-Z.\d]/.test(p.f);

module.exports = { plain, section, byHeading, photos, intro, field, isMap };
