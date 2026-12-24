/* Отметки прогресса: одни и те же правила на компьютере и на телефоне (телефон без связи применяет их у себя). */
'use strict';

const Ops = (() => {
  // Отметки, которые можно менять с компьютера и с телефона.
  const SECTIONS = ['tasks', 'objectives', 'hideout', 'have', 'kappa', 'markers', 'deferred', 'fav', 'pool', 'builds', 'loot', 'lootDone'];
  function apply(p, ops, onTask) {
    for (const op of ops || []) {
      const { section, key, value } = op;
      if (!SECTIONS.includes(section)) continue;
      // в настройках поиска «выключено» — тоже значение, в остальных разделах оно означает «нет отметки»
      const empty = value === null || value === undefined || (section !== 'loot' && (value === false || value === 0));
      if (empty) delete p[section][key]; else p[section][key] = value;
      if (section === 'tasks' && onTask) onTask(op);
    }
  }
  // Очередь без связи: если отметку меняли несколько раз, компьютеру нужна только последняя.
  function squash(ops) {
    const last = new Map();
    for (const op of ops) { const k = op.section + '|' + op.key; last.delete(k); last.set(k, op); }
    return [...last.values()];
  }
  return { SECTIONS, apply, squash };
})();

if (typeof module !== 'undefined') module.exports = Ops;
