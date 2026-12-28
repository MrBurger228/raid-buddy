// Кладёт в www то, что нужно странице подключения: распознавание QR и иконку.
const fs = require('fs');
const path = require('path');
const www = path.join(__dirname, '..', 'www');
fs.copyFileSync(require.resolve('jsqr/dist/jsQR.js'), path.join(www, 'jsQR.js'));
fs.copyFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'icon.png'), path.join(www, 'icon.png'));
// интерфейс программы просит иконку по этому адресу
fs.mkdirSync(path.join(www, 'static'), { recursive: true });
fs.copyFileSync(path.join(www, 'icon.png'), path.join(www, 'static', 'icon.png'));
fs.copyFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'icons.js'), path.join(www, 'icons.js'));
fs.copyFileSync(path.join(__dirname, '..', '..', 'src', 'renderer', 'i18n.js'), path.join(www, 'i18n.js'));
// Переводы страницы подключения. Язык — тот, что был на компьютере в прошлый раз. До первого подключения английский;
// у тех, кто подключался ещё до появления языков, русский.
const { LANGS } = require('../../src/renderer/i18n');
const dicts = Object.fromEntries(Object.keys(LANGS).map((l) => [l, l === 'ru' ? {} : require(`../../src/lang/connect/${l}.json`)]));
fs.writeFileSync(path.join(www, 'lang.js'), `window.RB_LANG = ((dicts) => {
  const lang = localStorage.getItem('rb_lang') || (localStorage.getItem('rb_pc') ? 'ru' : 'en');
  return { lang: dicts[lang] ? lang : 'en', dict: dicts[lang] || dicts.en };
})(${JSON.stringify(dicts)});\n`);
// Отпечаток папки mobile в git: по нему приложение понимает, изменилось ли в новой версии оно само или только программа на компьютере
let rev = '';
try { rev = require('child_process').execFileSync('git', ['rev-parse', 'HEAD:mobile'], { cwd: path.join(__dirname, '..', '..'), encoding: 'utf8' }).trim(); } catch { /* сборка не из git: предложит любую новую версию */ }
fs.writeFileSync(path.join(www, 'version.js'), `window.APP_VERSION = ${JSON.stringify(require('../../package.json').version)};\nwindow.APP_REV = ${JSON.stringify(rev)};\n`);
console.log('www готов');
