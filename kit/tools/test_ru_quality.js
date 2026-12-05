'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const root = path.resolve(__dirname, '../runtime');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ru-i18n-'));
try {
    fs.copyFileSync(path.join(root, 'i18n.js'), path.join(tmp, 'i18n.js'));
    const words = JSON.parse(fs.readFileSync(path.join(root, 'locales/ru.json'), 'utf8'));
    fs.writeFileSync(path.join(tmp, 'locale.json'), JSON.stringify({language:'ru',strings:words}));
    const {t, plural} = require(path.join(tmp, 'i18n.js'));
    const expected = {
        'Stop all':'Остановить все',
        "Stops every app's work on the car":'Останавливает работу всех приложений',
        'Press again to stop every app':'Нажмите повторно для остановки всех приложений',
        'On (from draggy2): press to resume':'Приостановлено (draggy2): нажмите для возобновления',
        'Record a CSV of each drive':'Сохранять каждую поездку в CSV',
        'Compare a drive with':'Сравнить поездку с',
        'The drive before':'Предыдущей поездкой',
        'All drives':'Все поездки',
        'Shift count':'Число переключений',
        'Coolant':'ОЖ',
        '% of target':'% от нормы',
        '96 % of target':'96 % от нормы',
        'Everything the car sends is warm. It is ready for harder driving.':'Все агрегаты, по которым есть данные, прогреты. Допустима повышенная нагрузка.',
        'Oil ready in ~7 min':'Масло прогреется через ~7 мин',
        '64 cells':'64 ячейки',
        'rpm':'rpm',
        'config.battery':'config.battery',
        'D1C604':'D1C604'
    };
    Object.keys(expected).forEach(s=>assert.strictEqual(t(s),expected[s],s));
    assert.strictEqual(plural(1,'cells','cells'),'ячейка');
    assert.strictEqual(plural(2,'cells','cells'),'ячейки');
    assert.strictEqual(plural(11,'cells','cells'),'ячеек');
    assert.strictEqual(plural(21,'cells','cells'),'ячейка');
    console.log('PASS Russian sentence regressions and plural forms');
} finally {
    fs.unlinkSync(path.join(tmp, 'locale.json'));
    fs.unlinkSync(path.join(tmp, 'i18n.js'));
    fs.rmdirSync(tmp);
}
