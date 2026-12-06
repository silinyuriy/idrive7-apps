'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const stage = path.resolve(process.argv[2] || 'dist/dtc_scanner/source/javascript');
const { diagnosticText, normalizeDiagnostic, layoutDescription } = require(path.join(stage, 'diagnostic-text'));
const i18n = require(path.join(stage, 'kit/i18n'));
const locale = require(path.join(stage, 'kit/locale.json'));
assert.strictEqual(locale.language, 'ru', 'This is not a fixed Russian build');
assert.strictEqual(i18n.getLanguage(), 'ru');
assert.strictEqual(i18n.setLanguage, undefined, 'No runtime language switching');
const source = 'Brake light switch (BLS): wire break or short circuit to battery voltage';
const expected = i18n.dict[source];
assert(expected && expected.includes('Датчик'));
assert.strictEqual(diagnosticText('Knock sensor 2, electrical: Signal input A, shorted to B+'), 'Датчик детонации 2 — замыкание сигнального входа A на B+');
assert.strictEqual(diagnosticText('Knock sensor 2, electrical: Signal input B, shorted to ground'), 'Датчик детонации 2 — замыкание сигнального входа B на массу');
assert.strictEqual(diagnosticText('Wheel speed sensor: Drive-off detection, rear right'), 'Датчик частоты вращения заднего правого колеса — определение начала движения');
assert.strictEqual(diagnosticText(source), expected);
assert.strictEqual(diagnosticText('Uncatalogued ACC circuit 0xABCDEF'), 'Uncatalogued ACC circuit 0xABCDEF');
assert.strictEqual(diagnosticText('2 possible texts (depends on unit type)'), '2 возможных описания (зависит от типа блока)');
assert.strictEqual(diagnosticText('5 possible texts (depends on unit type)'), '5 возможных описаний (зависит от типа блока)');
assert.strictEqual(diagnosticText('11 possible texts (depends on unit type)'), '11 возможных описаний (зависит от типа блока)');
assert.strictEqual(diagnosticText('21 possible texts (depends on unit type)'), '21 возможное описание (зависит от типа блока)');
// Observed on the iDrive display. The scan is identified by its ECU table as well as its DTC.
const faultDB = require(path.join(stage, 'kit/pack')).open(path.join(stage, 'dtc_db'));
const photographed = [
    ['atm', '03178A', 'TCB: ограничена функциональность сети мобильной связи'],
    ['kombsp18', 'E114D0', 'Отсутствует сообщение (статус M Drive 2, 0x42E), получатель KOMBI, отправитель DME/DDE / CCU'],
    ['kombsp18', 'E11579', 'Отсутствует сообщение (статус систем M, 0x384), получатель KOMBI, отправитель DSC'],
    ['kombsp18', '026004', 'Комбинация приборов: кодирование: внутренняя проверка SWT не пройдена'],
    ['kombsp18', '026003', 'Комбинация приборов: кодирование: не выполнено условие внешней проверки SWT'],
    ['zgw_sp18', '801C16', 'Бортовая сеть: ошибка перехода в режим сна при отсутствии пользователя в автомобиле'],
    ['zgw_sp18', '801C17', 'Бортовая сеть: нет перехода в режим сна при парковке (бортовая сеть исправна)']
];
for (const [variant, code, expected] of photographed) {
    const original = faultDB.get('tables/variant/' + variant + '.json', code);
    assert.strictEqual(diagnosticText(original, true), expected, variant + ':' + code);
}
for (const [source, expected] of Object.entries({
    "TCB: Restricted functionality of mobile phone network": "TCB: ограничена функциональность сети мобильной связи",
    "Message absent (M Drive status 2, 0x42E), receiver KOMBI, transmitter DME/DDE/CCU": "Отсутствует сообщение (статус M Drive 2, 0x42E), получатель KOMBI, отправитель DME/DDE/CCU",
    "Message absent (M Drive status 2, 0x42E), receiver KOMBI, transmitter DME/DDE / CCU": "Отсутствует сообщение (статус M Drive 2, 0x42E), получатель KOMBI, отправитель DME/DDE / CCU",
    "Message missing (M systems status, 0x384), KOMBI as receiver, DSC as transmitter": "Отсутствует сообщение (статус систем M, 0x384), получатель KOMBI, отправитель DSC",
    "Instrument panel: Coding: Internal SWT check unsuccessful": "Комбинация приборов: кодирование: внутренняя проверка SWT не пройдена",
    "Instrument panel: Coding: External SWT test condition not fulfilled": "Комбинация приборов: кодирование: не выполнено условие внешней проверки SWT",
    "Vehicle electrical system: Sleep error while customer absent from vehicle": "Бортовая сеть: ошибка перехода в режим сна при отсутствии пользователя в автомобиле",
    "Vehicle electrical system: No sleep in parking state (vehicle electrical system OK)": "Бортовая сеть: нет перехода в режим сна при парковке (бортовая сеть исправна)"
})) {
    assert.strictEqual(diagnosticText(source), expected, source);
}
assert.strictEqual(diagnosticText("DME 2: Oxygen sensor behind catalytic converter 2: Short circuit to B+"),
    "DME 2: Датчик кислорода после катализатора 2: короткое замыкание на B+");
assert.strictEqual(diagnosticText("DME 2: Oxygen sensor behind catalytic converter 2: Short circuit to ground"),
    "DME 2: Датчик кислорода после катализатора 2: короткое замыкание на массу");
assert.strictEqual(diagnosticText("DME: Oxygen sensor (bank 1, after catalyst) - exhaust-gas composition points to oxygen-sensor fault (bank 1, before catalyst) (mixture excessively rich)"),
    "DME: Датчик кислорода (ряд 1, после катализатора): состав выхлопа указывает на неисправность датчика кислорода перед катализатором ряда 1 (слишком богатая смесь)");
assert.strictEqual(diagnosticText("DME: Oxygen sensor (bank 1, downstream of catalytic converter) - exhaust-gas composition points to oxygen sensor failure (bank 1, upstream of catalytic converter) (mixture excessively lean)"),
    "DME: Датчик кислорода (ряд 1, после катализатора): состав выхлопа указывает на неисправность датчика кислорода перед катализатором ряда 1 (слишком бедная смесь)");
assert.strictEqual(diagnosticText("Cylinder 5 injector, minimum quantity adaptation: filtered actuation period correction below permissible value"),
    "Форсунка цилиндра 5, адаптация минимальной подачи: отфильтрованная поправка длительности управления ниже допустимого значения");
assert.strictEqual(diagnosticText("Cylinder 5 injector, minimum quantity adaptation: filtered actuation period correction exceeds permissible value"),
    "Форсунка цилиндра 5, адаптация минимальной подачи: отфильтрованная поправка длительности управления выше допустимого значения");
assert.strictEqual(diagnosticText("Cylinder 2 injector activation: ground short on high-voltage side"),
    "Управление форсункой цилиндра 2: короткое замыкание на массу со стороны высокого напряжения");
assert.strictEqual(diagnosticText("Cylinder 2 injector activation: short to B+ on low-voltage side"),
    "Управление форсункой цилиндра 2: короткое замыкание на B+ со стороны низкого напряжения");
assert.strictEqual(diagnosticText("Brake fluid level sensor, supply voltage above limit"),
    "Датчик уровня тормозной жидкости: напряжение питания выше предела");
assert.strictEqual(diagnosticText("Brake fluid level sensor, supply voltage below limit"),
    "Датчик уровня тормозной жидкости: напряжение питания ниже предела");
assert.strictEqual(diagnosticText("Message (coolant temperature implausible), EGS receives, DME-DDE transmits"),
    "Сообщение о температуре охлаждающей жидкости содержит недостоверное значение, получатель EGS, отправитель DME-DDE");
assert.strictEqual(diagnosticText("Message (coolant temperature) faulty, ARS receiver, DME-DDE transmitter"),
    "Ошибка сообщения о температуре охлаждающей жидкости, получатель ARS, отправитель DME-DDE");
const unknown = 'Uncatalogued ACC circuit 0xABCDEF';
assert.strictEqual(diagnosticText(unknown, true), 'Перевод не проверен: ' + unknown);
assert.strictEqual(diagnosticText('Fuel filler flap sensor: Short to ground', true),
    'Датчик лючка топливного бака: короткое замыкание на массу');
assert.strictEqual(diagnosticText('EVSV, electronic fuse 100: open circuit internally', true),
    'EVSV, электронный предохранитель 100: внутренний обрыв цепи');
assert.strictEqual(diagnosticText('EVSV, electronic fuse 100: short circuit to B+, internal or external'),
    'EVSV, электронный предохранитель 100: внутреннее или внешнее короткое замыкание на B+');
assert.strictEqual(diagnosticText("Antenna on driver's side: short to B+"),
    'Антенна со стороны водителя: короткое замыкание на B+');
assert.strictEqual(diagnosticText("Antenna on driver's side: short to earth"),
    'Антенна со стороны водителя: короткое замыкание на массу');
assert.strictEqual(diagnosticText('Message (0x7532-0x0001, chassis, steering angle) missing, receiver TRSVC, transmitter DSC'),
    'Отсутствует сообщение (0x7532-0x0001, шасси, угол поворота рулевого колеса), получатель TRSVC, отправитель DSC');
assert.strictEqual(diagnosticText('Tyre Pressure Monitor: Front left wheel electronics, reception missing'),
    'Контроль давления в шинах: нет приёма данных от электроники переднего левого колеса');
assert.strictEqual(diagnosticText("Rear door lock of driver's door: short circuit to ground"),
    'Замок задней двери со стороны водителя: короткое замыкание на массу');
assert.strictEqual(diagnosticText('Electrical engine-oil pressure sensor: Short circuit to B+'),
    'Электрический датчик давления моторного масла: короткое замыкание на B+');
assert.strictEqual(diagnosticText('Electrical engine-oil pressure sensor: Short circuit to ground'),
    'Электрический датчик давления моторного масла: короткое замыкание на массу');
assert.strictEqual(diagnosticText('newFault_CTEGRClrDsSRCOpn: -'),
    'newFault_CTEGRClrDsSRCOpn: в исходной базе описание отсутствует');
assert.strictEqual(diagnosticText('newDFC_HegnSelfDiagTimeoutS6B1: self diagnostic error detection according to sensor response timeout of NOx sensor 6, bank 2'),
    'newDFC_HegnSelfDiagTimeoutS6B1: самодиагностика датчика NOx 6, ряд 2: ошибка по превышению времени ожидания ответа датчика (в идентификаторе стоит S6B1, ряд требует уточнения)');
const db = require(path.join(stage, 'kit/pack')).open(path.join(stage, 'diagnostic_i18n'));
const translations = db.json('ru.json');
assert(Object.keys(translations).length >= 86);
const hexValues = (text) => {
    const ascii = text.replace(/х/g, 'x').replace(/[Аа]/g, 'A').replace(/[Вв]/g, 'B')
        .replace(/[Сс]/g, 'C').replace(/[Ее]/g, 'E');
    return (ascii.match(/0x[0-9A-Fa-f]+/g) || []).map((hex) => parseInt(hex.slice(2), 16));
};
for (const [src, dst] of Object.entries(translations)) {
    const translated = hexValues(dst);
    for (const hex of hexValues(src)) assert(translated.includes(hex), 'Hex ID lost: ' + src);
}
// Measure every original description using the font that the preview actually ships.
const tools = __dirname;
const sources = JSON.parse(require('child_process').execFileSync('python3', ['-c',
    'import json; from build_diagnostic_zh import database_strings; print(json.dumps(sorted(database_strings())))'],
    {cwd: tools, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8'}));
const cv = new (require(path.join(stage, 'kit/canvas')).Canvas)(1600, 546);
const options = {literal: true};
let longest = 0;
for (const source of sources) {
    // The full catalog is already in memory. Avoid thrashing the pack's on-car LRU for a corpus test.
    const normalized = normalizeDiagnostic(source);
    const text = translations[source] || translations[normalized] || i18n.dict[source] || 'Перевод не проверен: ' + source;
    const {size, lines} = layoutDescription(cv, text);
    assert(lines.length * (size + 2) <= 61, 'DTC exceeds header height: ' + source);
    assert(lines.every(line => cv.textWidth(line, size, options) <= 1504), 'DTC exceeds width: ' + source);
    assert.strictEqual(lines.join('').replace(/\s/g, ''), text.replace(/\s/g, ''), 'DTC detail lost text: ' + source);
    longest = Math.max(longest, text.length);
}
console.log('PASS DTC detail layout for ' + sources.length + ' descriptions; longest: ' + longest);
const atlas = JSON.parse(fs.readFileSync(path.join(stage, 'kit/fonts/cyrillic.json'), 'utf8')).sizes[0];
assert(atlas.atlasH <= 2048);
for (const text of Object.values(translations)) for (const ch of text) {
    if (ch.codePointAt(0) > 127) assert(atlas.glyphs[ch.codePointAt(0)], 'Missing glyph ' + ch);
}
console.log('PASS ru: fixed-language catalog lookup, plural forms, unknown fallback, hex IDs and Cyrillic glyphs; ' +
    Object.keys(translations).length + ' catalog entries');
