/* Языки интерфейса. Ключ перевода — русская строка из кода, сами переводы лежат в src/lang/<язык>.json.
   {0}, {1}… в строке — места для значений. Нет перевода — остаётся русский текст.
   Файл общий для окна программы, телефона и главного процесса. Проверка полноты: test/lang.test.js. */
'use strict';

var I18N = (() => {
  // порядок — как в списке выбора; первый стоит у новых установок
  const LANGS = { en: 'English', ru: 'Русский', de: 'Deutsch', fr: 'Français', kk: 'Қазақша' };
  const LOCALES = { en: 'en-US', ru: 'ru-RU', de: 'de-DE', fr: 'fr-FR', kk: 'kk-KZ' };
  let lang = 'ru', dict = {}, rules = null;

  const has = (l) => Object.prototype.hasOwnProperty.call(LANGS, l);
  function use(l, d) {
    lang = has(l) ? l : 'en'; dict = d || {};
    rules = lang === 'ru' ? null : new Intl.PluralRules(lang);
  }
  const find = (key) => (Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : undefined);
  const T = (key, ...args) => {
    const s = find(key) ?? key;
    return args.length ? s.replace(/\{(\d)\}/g, (m, i) => (i < args.length ? args[i] : m)) : s;
  };
  // Слово после числа: по-русски три формы, в остальных языках — «один|много» (или одна форма на всё)
  function plural(n, one, few, many) {
    const t = find(`${one}|${few}|${many}`);
    if (t !== undefined) { const f = t.split('|'); return f[rules.select(n) === 'one' ? 0 : f.length - 1]; }
    const m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
    return many;
  }
  return { LANGS, T, plural, use, has, get lang() { return lang; }, get locale() { return LOCALES[lang]; } };
})();
var T = I18N.T, plural = I18N.plural;

if (typeof window !== 'undefined' && window.RB_LANG) { I18N.use(window.RB_LANG.lang, window.RB_LANG.dict); document.documentElement.lang = I18N.lang; }
if (typeof module !== 'undefined') module.exports = I18N;
