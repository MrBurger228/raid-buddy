// Поток для сборки игровых данных (не блокирует окно приложения).
const { parentPort, workerData } = require('worker_threads');
const { DataManager } = require('./data');
const { useLang } = require('./lang');

useLang(workerData.lang);
const dm = new DataManager(workerData.cacheDir, (msg) => parentPort.postMessage({ log: msg }));
dm.build(workerData.mode, workerData.opts || {})
  .then((result) => parentPort.postMessage({ result }))
  .catch((err) => parentPort.postMessage({ error: err.message, offline: err.offline }));
