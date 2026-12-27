// Здания: по каким словам в английском тексте вики узнаём дом и как он называется у нас.
// Порядок важен: берётся первое совпадение. Названия — с русской вики и из самой игры.
module.exports = {
  'streets-of-tarkov': [
    [/shipping container/i, 'Контейнер у LexOs'], [/construction site/i, 'Стройка'],
    [/old apartment building/i, 'Старый дом за ТЦ на Климова'],
    [/Zmeisky 6/i, 'Змейский 6'], [/Zmeisky 3a/i, 'Змейский 3а'], [/Zmeisky 3/i, 'Змейский 3'], [/Zmeisky 5/i, 'Змейский 5'],
    [/Malevicha street no\. 5/i, 'Малевича 5, кальянная Hive'], [/Concordia/i, 'ЖК Concordia'], [/Pinewood/i, 'Отель Pinewood'],
    [/Chekannaya 15/i, 'Чеканная 15'], [/Chekannaya 13/i, 'Чеканная 13'], [/Primorsky 4[68]/i, 'Приморский 46–48'],
    [/financial institution/i, 'Финучреждение'], [/car dealership|LexOs/i, 'Автосалон LexOs'], [/abandoned factory/i, 'Заброшенный завод'],
    [/Aspect/, 'Офис «Аспект»'], [/Sparja/i, 'Магазин Sparja'], [/small cinema/i, 'Щитовая за малым кинотеатром'], [/below the cinema/i, 'Кинотеатр «Родина»'],
    [/TerraGroup security post/i, 'Пост охраны TerraGroup'], [/Beluga/i, 'Ресторан «Белуга»'], [/polyclinic/i, 'Детская поликлиника № 69'],
    [/vet clinic/i, 'Ветклиника'], [/Tarbank/i, 'Tarbank'], [/school no\. 30/i, 'Школа № 30'], [/Klimov shopping mall/i, 'ТЦ на Климова'],
    [/Klimova 14A/i, 'Климова 14А'], [/Klimova 16A/i, 'Климова 16А'], [/ministry of the interior/i, 'Академия МВД'],
    [/real estate agency/i, 'Агентство недвижимости'], [/Cardinal/i, 'ЖК Cardinal'], [/post office/i, 'Почта'], [/Brodion/i, 'Паб Brodion'],
  ],
};
