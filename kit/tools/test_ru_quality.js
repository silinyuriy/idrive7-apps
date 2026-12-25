'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const root = path.resolve(__dirname, '../runtime');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ru-i18n-'));
// A scrolled settings row must not paint over the fixed heading in either software canvas.
const { Canvas, ScaledCanvas } = require('../runtime/canvas');
const { Recorder, play } = require('../runtime/record');
for (const scale of [1, 2]) {
    const target = scale === 1 ? new Canvas(8, 8) : new ScaledCanvas(8, 8, scale);
    const rec = new Recorder(8, 8);
    rec.clear('#000000').clip(1, 2, 5, 3).fillRect(0, 0, 8, 8, '#ffffff').noclip();
    rec.fillRect(7, 7, 1, 1, '#ffffff');
    play(rec.words(), target);
    const canvas = target.canvas || target;
    for (let y = 0; y < canvas.h; y++) {
        for (let x = 0; x < canvas.w; x++) {
            const inside = x >= scale && x < 6 * scale && y >= 2 * scale && y < 5 * scale;
            const outsideMark = x >= 7 * scale && y >= 7 * scale;
            assert.strictEqual(canvas.d[(y * canvas.w + x) * 4], inside || outsideMark ? 255 : 0);
        }
    }
}
try {
    fs.copyFileSync(path.join(root, 'i18n.js'), path.join(tmp, 'i18n.js'));
    const words = JSON.parse(fs.readFileSync(path.join(root, 'locales/ru.json'), 'utf8'));
    fs.writeFileSync(path.join(tmp, 'locale.json'), JSON.stringify({language:'ru',strings:words}));
    const {t, plural, format, displayUnit} = require(path.join(tmp, 'i18n.js'));
    const clockTemp = 'A sample: the left turn signal and the time and the outside temperature';
    const clockTempRu = 'Левый поворотник · часы и температура за бортом';
    assert.strictEqual(t(clockTemp), clockTempRu);
    assert.strictEqual(t(format(clockTemp + '  ·  your car blinks every {0} ms', 640)),
        clockTempRu + ' · период мигания 640 мс');
    const expected = {
        'Stop all':'Остановить всё',
        'Could not read drive-04.log: EIO':'Не удалось прочитать drive-04.log: EIO',
        'No log yet in /data/redline':'Журнал пока отсутствует в /data/redline',
        '32 % of drives with oil under 80 °C':'Доля поездок с температурой масла ниже 80 °C: 32 %',
        '1.8 hard stops per 100 km':'Резких торможений на 100 км: 1.8',
        "Stops every app's work on the car":'Приостанавливает работу с автомобилем',
        'Press again to stop every app':'Нажмите ещё раз для остановки',
        'On (from draggy2): press to resume':'Пауза (draggy2) · возобновить',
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
    Object.assign(expected, {
        'Today': 'Сегодня', 'today': 'сегодня', 'Dial (E60 M5)': 'Циферблат (E60 M5)',
        'Air charge: requested vs actual': 'Наполнение цилиндров',
        'Air charge req. vs actual': 'Наполнение цилиндров воздухом (заданное и фактическое)',
        'Service remaining': 'Осталось', 'Left': 'Слева'
    });
    Object.assign(expected, {
    "Cold starts": "Холодные пуски",
    "Drives": "Поездки",
    "HUD looks": "Вид проекции",
    "Shift times": "Время переключений",
    "Pull": "Разгон",
    "Kickdown": "Кикдаун",
    "Cold vs hot": "Прогрев АКПП",
    "Learning (experimental)": "Обучение (эксп.)",
    "The engine oil and coolant and gearbox oil are still cold. Keep it gentle: no full throttle, no high revs.": "Ещё не прогрето: масло двигателя, ОЖ, масло АКПП. Избегайте высокой нагрузки и оборотов.",
    "The coolant is too hot. Drive gently until it comes down.": "Перегрев: ОЖ. Двигайтесь плавно до снижения температуры.",
    "warming up: ready at 80°C": "Прогрев до 80 °C",
    "range left, 64 l in the tank": "Запас хода, в баке 64 л",
    "at target, lowest: front left": "В норме, минимум: передняя левая",
    "Outside 16°C": "Снаружи 16 °C",
    "km/h": "км/ч"
});
    Object.assign(expected, {
    "Settings history": "История настроек",
    "QR log": "Журнал QR",
    "The app's log as codes to photograph": "Журнал приложения в виде QR-кодов",
    "1 changes kept": "1 изменение сохранено",
    "2 changes kept": "2 изменения сохранены",
    "11 changes kept": "11 изменений сохранено",
    "Cyl 1": "Цил. 1",
    "Cyl 4": "Цил. 4",
    "on target (idle)": "Без оценки (хол. ход)",
    "Bus": "Шина",
    "Plausibility": "Проверка сигналов",
    "The gearbox oil is still cold. Keep it gentle: no full throttle, no high revs.": "Ещё не прогрето: масло АКПП. Избегайте высокой нагрузки и оборотов.",
    "range left, 63 l in the tank": "Запас хода, в баке 63 л",
    "Version 2.1.13": "Версия 2.1.13",
    "Unknown Settings operation xyz": "Unknown Settings operation xyz",
    "bar": "бар",
    "0 km/h": "0 км/ч"
});
    Object.assign(expected, {
    "Upper: Violet, 80%": "Верх: Фиолетовый, 80%",
    "2x wait": "Ожиданий: 2",
    "7 in the last minute": "7 за последнюю минуту",
    "2 odd, 3 late": "Расхождений: 2, задержек: 3",
    "On gear 4: 25.0 rpm per km/h": "Передача 4: 25.0 об/мин на км/ч",
    "Peak 869  ·  Limiter 0x": "Пик 869 · Отсечка 0×",
    "every 10 000 km": "Каждые 10 000 км",
    "Wear +15%": "Износ +15%",
    "green line: average while moving, 38 km/h": "Зелёная линия: средняя в движении 38 км/ч",
    "0.60 h": "0.60 ч"
});
    Object.assign(expected, {
    "Braking": "Торможение",
    "Read CBS": "Считать CBS",
    "Confirm reset": "Подтвердить сброс",
    "CBS details 3/4": "Данные CBS 3/4",
    "Next (2/5)": "Далее (2/5)",
    "Hotter than 600 °C before the filter: keep driving": "Перед фильтром выше 600 °C: продолжайте движение",
    "Last 40 trips": "Последние поездки (40)",
    "no fuel figure for 0.25 h (not counted)": "Нет данных о расходе 0.25 ч (не учтено)",
    "E85 at the pump: 85 % ethanol, pump fuel: 10 %, tank 68 l (Settings)": "Этанол в E85: 85 %, в топливе: 10 %, бак: 68 л (настройки)",
    "To fill up (35 l)": "Для заправки (35 л)",
    "Ends at 30 % ethanol": "Итоговое содержание этанола: 30 %",
    "sets \"in it now\" to 30 %": "Установит текущую долю этанола: 30 %",
    "ID F190 as a number, record by record": "ID F190: число по каждой записи",
    "Fading  +12%": "Снижение эффективности +12%",
    "Avg -120 rpm vs shift point": "Среднее отклонение: -120 об/мин",
    "Peak 6500 RPM  ·  99 km/h": "Пик 6500 об/мин · 99 км/ч",
    "12 writes a second, 30.0 frames a second": "12 записей/с, 30.0 кадр/с"
});
    Object.assign(expected, {
    "In the game, BACK returns here and saves": "В игре кнопка «Назад» возвращает в меню и сохраняет прогресс",
    "Back to G-force": "Назад к перегрузкам",
    "No swap marked yet": "Замена колёс ещё не отмечена",
    "Safe mode: Try normal start again": "Безопасный режим: повторить обычный запуск",
    "No changes in the last 30 s": "За последние 30 с изменений нет",
    "Nothing unusual: this driving is easy on it.": "Отклонений нет: щадящий режим эксплуатации."
});
    Object.assign(expected, {
        'this drive': 'за поездку',
        'High pressure fuel': 'Давление в топливной рампе',
        'Intake air above outside': 'Впуск − наружный воздух',
        'heat soak  ·  min 20  max 21': 'Нагрев на впуске  ·  мин. 20  макс. 21',
        'Cyl 3': 'Цил. 3',
        'range left, 63 l in the tank': 'Запас хода, в баке 63 л'
    });
    Object.assign(expected, {
        '42 km/h   ·   860 rpm': '42 км/ч   ·   860 об/мин',
        '> 0.5 g  0 s': '> 0.5 g  0 с',
        '4 s': '4 с', '15s': '15 с', '150Nm': '150 Н·м', '156 kW': '156 кВт',
        '15V / 12V / 9V': '15 В / 12 В / 9 В',
        '1004hPa': '1004 гПа', '250 kPa': '250 кПа', '120 mbar': '120 мбар', '0.80 bar': '0.80 бар',
        '1750 kg': '1750 кг', '90 Ah': '90 А·ч', '50 W': '50 Вт',
        '0..2000 rpm': '0..2000 об/мин', '35–41 km': '35–41 км',
        '250-300 km/h (160-190 mph)': '250-300 км/ч (160-190 mph)',
        '50 hp / 51 PS': '50 hp / 51 PS', '0.5 g': '0.5 g',
        'Units': 'Блоки', 'Measurement units': 'Единицы измерения',
        'Front axle torque': 'Момент на передней оси',
        'sensor150Nm': 'sensor150Nm', '/data/15s.log': '/data/15s.log',
        'vehicle.rpm': 'vehicle.rpm', '0x15V': '0x15V', '00250A': '00250A',
        'S': 'S', 'W': 'W'
    });
    Object.keys(expected).forEach(s=>assert.strictEqual(t(s),expected[s],s));
    for (const [source, translated] of Object.entries({rpm:'об/мин',s:'с',ms:'мс',kW:'кВт',kPa:'кПа',
        hPa:'гПа',mbar:'мбар',bar:'бар',Nm:'Н·м',V:'В',W:'Вт',A:'А',Ah:'А·ч',kg:'кг',km:'км'})) {
        assert.strictEqual(displayUnit(source), translated, 'explicit unit ' + source);
    }
    assert.strictEqual(displayUnit('g'), 'g', 'acceleration keeps g');
    assert.strictEqual(displayUnit('g', 'mass'), 'г', 'only mass uses grams');
    assert.strictEqual(displayUnit('hp'), 'hp');
    assert.strictEqual(displayUnit('PS'), 'PS');
    assert.strictEqual(displayUnit('S'), 'S', 'selector S is not seconds');
    assert.strictEqual(format('Headlight units: {0}', '150Nm'), 'Блоки фар: 150Nm', 'raw slots are not measurements');
    assert.strictEqual(format('Saving: {0} s more', 17), 'Сохранение: ещё 17 с');
    assert.strictEqual(format('Headlight units: {0}', 'FLM_0x10'), 'Блоки фар: FLM_0x10');
    assert.strictEqual(format('Cell voltages: {0}', 'no reading'), 'Напряжение ячеек: нет показаний');
    assert.strictEqual(format('{0}: {1} l/100 km less than {2}', 'A', '1.2', 'B'), 'A: на 1.2 л/100 км меньше, чем B');
    for (const pulls of [2, 3, 4, 5]) {
        const hint = format('Lever start: flash the high beam {0} times quickly while parked to start it. Hold the stalk on to stop it.', pulls);
        assert.strictEqual(hint, 'Для запуска на стоянке быстро мигните дальним светом. Число вспышек: ' + pulls + '. Для остановки удерживайте рычаг дальнего света.');
    }
    assert.strictEqual(t('50.0 rpm per km/h is on no gear for 3 s: a slipping clutch or converter, or a wrong rpm or speed'),
        'Отношение оборотов к скорости (50.0 об/мин на км/ч) уже 3 с вне диапазона известных передач. Возможны проскальзывание сцепления или гидротрансформатора либо ошибка показаний оборотов или скорости.');
    assert.strictEqual(t('Jumped from -10.0 to 4.5 C in 1.0 s'), 'Температура изменилась с -10.0 до 4.5 °C за 1.0 с.');
    assert.strictEqual(t('11 cells'), '11 ячеек');
    assert.strictEqual(t('21 cells'), '21 ячейка');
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
