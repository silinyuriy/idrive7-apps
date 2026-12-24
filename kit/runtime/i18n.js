'use strict';
// Local display translation only. Never use this on signal names, IDs or stored settings.
const locale = require('./locale.json');
let dict = locale.strings || {};
let language = locale.language || 'en';
let localizedValues = new Set(Object.values(dict));
const cache = new Map();
function getLanguage() { return language; }
// Physical-unit labels only. Keep the lookup case-sensitive: selector S and a raw
// signal named rpm are not unit captions. In particular g means acceleration
// unless the caller explicitly marks a mass (the particulate-filter readings).
const DISPLAY_UNIT_KEYS = {
    s: 's (seconds)', ms: 'ms', rpm: 'rpm (unit)', RPM: 'rpm (unit)',
    kW: 'kW (unit)', W: 'W (unit)', kWh: 'kWh', V: 'V (unit)', A: 'A (unit)',
    Ah: 'Ah (unit)', mV: 'mV', mA: 'mA', Nm: 'Nm (unit)',
    kPa: 'kPa (unit)', hPa: 'hPa (unit)', mbar: 'mbar (unit)', bar: 'bar',
    kg: 'kg (unit)', km: 'km', 'km/h': 'km/h', h: 'h (unit)', min: 'min (unit)', l: 'l (unit)'
};
function displayUnit(value, quantity) {
    const unit = String(value == null ? '' : value);
    if (language !== 'ru') return unit;
    const key = quantity === 'mass' && unit === 'g' ? 'g (mass)' : DISPLAY_UNIT_KEYS[unit];
    return key && Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : unit;
}
// Only numeric measurements inside a display string. Never rewrite a unit-like
// suffix inside an identifier, path, DID or a field name. No A/C/F/g here: they
// can be hexadecimal codes, temperature scales or acceleration, not plain units.
const measurementNumber = '[+-]?(?:\\d{1,3}(?:[ \\u00a0]\\d{3})+|\\d+)(?:[.,]\\d+)?';
const measurementRange = measurementNumber + '(?:\\s*(?:-|–|—|\\.\\.)\\s*' + measurementNumber + ')?';
const measurementUnits = Object.keys(DISPLAY_UNIT_KEYS).filter(unit => unit !== 'A').sort((a, b) => b.length - a.length)
    .map(unit => unit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const measurements = new RegExp('(^|[\\s([{<>=≤≥~±·×;,])(' + measurementRange + ')[ \\u00a0]*(' + measurementUnits + ')(?=$|[\\s)\\]},.;:!?·×])', 'g');
function displayMeasurements(value) {
    return value.replace(measurements, (_, before, number, unit) => before + number + ' ' + displayUnit(unit));
}

function setHmiLanguage(value) {
    if (!locale.hmiStrings) return false;
    const mapped = locale.hmiLanguages[value];
    const next = Object.prototype.hasOwnProperty.call(locale.hmiStrings, mapped) ? mapped : 'en';
    if (next === language) return false;
    language = next;
    dict = locale.hmiStrings[next];
    localizedValues = new Set(Object.values(dict));
    rebuildIndex();
    cache.clear();
    return true;
}
// Plural forms live in the locale catalogs: "fault|faults<TAB>ошибка|ошибки|ошибок".
// The key is the English text for 1 and for many, exactly as English shows it (both the same
// when English does not change, e.g. "items|items"). Without a row the English form is returned
// and the drawn line goes through t() as before, so catalogs without plural rows (zh-CN) render unchanged.
// The rule picks the form index; Node 8 on the car has no Intl.PluralRules.
const PLURAL_RULES = {
    en: (n) => (n === 1 ? 0 : 1),
    ru: (n) => { // one | few | many
        const mod100 = Math.abs(n) % 100, mod10 = mod100 % 10;
        if (mod100 >= 11 && mod100 <= 14) return 2;
        if (mod10 === 1) return 0;
        return mod10 >= 2 && mod10 <= 4 ? 1 : 2;
    },
    'zh-CN': () => 0,
    'zh-TW': () => 0,
    ko: () => 0,
    es: (n) => (n === 1 ? 0 : 1),
};
function plural(n, one, other, lang) {
    const key = one + '|' + other, lng = lang || language;
    const translated = lng !== 'en' && Object.prototype.hasOwnProperty.call(dict, key) && (!lang || lang === language);
    if (!translated) return n === 1 ? one : other;
    const forms = dict[key].split('|'), rule = PLURAL_RULES[lng] || PLURAL_RULES.en;
    return forms[Math.min(rule(n), forms.length - 1)];
}
let folded, pattern;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Spanish: a text found only through a key of another case takes the case the English draws it in:
// "HARDEST STOP" by "Hardest stop" stays uppercase, "Dial" by "dial" starts with a capital, "shifts" in
// a sentence by "Shifts" starts small (unless the translation starts with an acronym such as HUD).
// Other catalogs keep their own case. (No \p{..} in a pattern: the car's Node 8 doesn't know it.)
function caseLike(word, text) {
    if (language !== 'es' || !text) return text;
    if (/[A-Z]/.test(word) && word === word.toUpperCase()) return text.toUpperCase();
    if (/^[A-Z]/.test(word)) return text.charAt(0).toUpperCase() + text.slice(1);
    if (/^[a-z]/.test(word) && text.length > 1 && text[1] !== text[1].toUpperCase()) return text.charAt(0).toLowerCase() + text.slice(1);
    return text;
}
function rebuildIndex() {
    folded = Object.create(null);
    Object.keys(dict).forEach((key) => { folded[key.toLowerCase()] = dict[key]; });
    const phrases = Object.keys(dict).filter((s) => s.length >= 4 && s.indexOf('|') < 0 && !/\{\d+\}/.test(s)).sort((a, b) => b.length - a.length);
    pattern = phrases.length ? new RegExp('(^|[^A-Za-z0-9_./])(' + phrases.map(escape).join('|') + ')(?=$|[^A-Za-z0-9_./])', 'gi') : null;
}
rebuildIndex();
// Explicit Russian templates keep telemetry and identifiers intact.
function ruDynamic(s) {
    let m;
    if ((m = /^BAT (\d+%|--)$/.exec(s))) return 'Бат. ' + m[1];
    if ((m = /^A sample: the left turn signal and (Auto Hold holding|the time|the snowflake \(3 °C or colder\)|nothing between the arrows)(?:\s*·\s*your car blinks every (\d+) ms)?$/.exec(s))) {
        const middle = {'Auto Hold holding': 'активен Auto Hold', 'the time': 'часы', 'the snowflake (3 °C or colder)': 'снежинка при 3 °C и ниже', 'nothing between the arrows': 'между стрелками пусто'};
        return 'Левый поворотник · ' + middle[m[1]] + (m[2] ? ' · период мигания ' + m[2] + ' мс' : '');
    }
    if ((m = /^(\d+) ms (early|late)$/.exec(s))) return 'На ' + m[1] + ' мс ' + (m[2] === 'early' ? 'раньше' : 'позже');
    if ((m = /^(.+) \(0x([0-9A-Fa-f]{2})\?\)$/.exec(s)) && Object.prototype.hasOwnProperty.call(dict, m[1])) {
        return format('{0} (0x{1})', m[1], m[2] + '?');
    }
    if ((m = /^([+-]?\d[\d .,\u00a0]*) km$/.exec(s))) return m[1] + ' км';
    // Redline log reader and Service wear estimates also run without the display kit.
    if ((m = /^Could not read (.+): not a file$/.exec(s))) return format('Could not read {0}: not a file', m[1]);
    if ((m = /^Could not read (.+): ([^:]+)$/.exec(s))) return format('Could not read {0}: {1}', m[1], m[2]);
    if ((m = /^No log yet in (.+)$/.exec(s))) return format('No log yet in {0}', m[1]);
    if ((m = /^Apps may not read (.+)$/.exec(s))) return format('Apps may not read {0}', m[1]);
    if ((m = /^Nothing important in the last (\d+) KB$/.exec(s))) return format('Nothing important in the last {0} KB', m[1]);
    if ((m = /^(\d+) % of drives under (\d+) km$/.exec(s))) return format('{0} % of drives under {1} km', m[1], m[2]);
    if ((m = /^(\d+) % of drives with oil under (\d+) °C$/.exec(s))) return format('{0} % of drives with oil under {1} °C', m[1], m[2]);
    if ((m = /^(\d+) % of moving time under 20 km\/h$/.exec(s))) return format('{0} % of moving time under 20 km/h', m[1]);
    if ((m = /^(\d+\.\d+) min per 100 km above (\d+) °C$/.exec(s))) return format('{0} min per 100 km above {1} °C', m[1], m[2]);
    if ((m = /^Oil above (\d+) °C breaks down faster\.$/.exec(s))) return format('Oil above {0} °C breaks down faster.', m[1]);
    if ((m = /^(\d+\.\d+) hard stops per 100 km$/.exec(s))) return format('{0} hard stops per 100 km', m[1]);
    if ((m = /^(\d+\.\d+) % of moving time above 60 % power$/.exec(s))) return format('{0} % of moving time above 60 % power', m[1]);
    if ((m = /^(\d+(?:[.,]\d+)?) x$/.exec(s))) return m[1].replace('.', ',') + ' ×';
    if ((m = /^On \(from ([A-Za-z0-9_.-]+)\): press to resume$/.exec(s))) return 'Пауза (' + m[1] + ') · возобновить';
    if ((m = /^STOPPED BY STOP ALL  \(from ([A-Za-z0-9_.-]+)\)$/.exec(s))) return 'РАБОТА ПРИЛОЖЕНИЙ ПРИОСТАНОВЛЕНА (' + m[1] + ')';
    if ((m = /^(\d+(?:[.,]\d+)?) fps$/.exec(s))) return m[1] + ' кадр/с';
    if ((m = /^(\d+(?:[.,]\d+)?) mOhm$/.exec(s))) return m[1] + ' мОм';
    if ((m = /^(\d+(?:[.,]\d+)?) ([A-Z]{3})\/kWh$/.exec(s))) return m[1] + ' ' + m[2] + '/кВт·ч';
    if ((m = /^(Oil ready in|ready in|Ready in about) ~?(\d+) min$/i.exec(s))) return (/^oil/i.test(m[1]) ? 'Масло прогреется через ~' : 'До прогрева ~') + m[2] + ' мин';
    if ((m = /^(\d+(?:[.,]\d+)?)\s*% of target$/i.exec(s))) return m[1] + ' % от нормы';
    // Whole-sentence templates from Warm-Up's Ready page; never alter its verdict logic.
    if ((m = /^The ((?:engine oil|coolant|gearbox oil)(?: and (?:engine oil|coolant|gearbox oil))*) (?:is|are) (still cold\. Keep it gentle: no full throttle, no high revs\.|too hot\. Drive gently until it comes down\.)$/i.exec(s))) {
        const labels = {'engine oil':'масло двигателя',coolant:'ОЖ','gearbox oil':'масло АКПП'};
        const names = m[1].toLowerCase().split(' and ').map(k => labels[k]).join(', ');
        return /^still cold/i.test(m[2]) ? 'Ещё не прогрето: ' + names + '. Избегайте высокой нагрузки и оборотов.' : 'Перегрев: ' + names + '. Двигайтесь плавно до снижения температуры.';
    }
    if ((m = /^warming up: ready at (-?\d+)\s*(°?[CF])$/i.exec(s))) return 'Прогрев до ' + m[1] + ' ' + m[2];
    if ((m = /^(range left|fill up soon|under 150 km left), (\d+) l in the tank$/i.exec(s))) {
        const labels = {'range left':'Запас хода','fill up soon':'Скоро заправка','under 150 km left':'Осталось менее 150 км'};
        return labels[m[1].toLowerCase()] + ', в баке ' + m[2] + ' л';
    }
    if ((m = /^(at target, lowest:|a little low:|low:) (front left|front right|rear left|rear right)$/i.exec(s))) {
        const labels = {'at target, lowest:':'В норме, минимум:','a little low:':'Немного ниже нормы:','low:':'Ниже нормы:'};
        return labels[m[1].toLowerCase()] + ' ' + dict[m[2].toLowerCase()];
    }
    if ((m = /^Outside (-?\d+)\s*(°?[CF])(?:: (a cold day, warming takes longer|a hot day, watch the temperatures))?$/i.exec(s))) return 'Снаружи ' + m[1] + ' ' + m[2] + (m[3] ? (/^a cold/i.test(m[3]) ? ': прогрев дольше' : ': следите за температурой') : '');
    if ((m = /^(\d+) changes kept$/.exec(s))) return m[1] + ' ' + plural(+m[1], 'changes kept', 'changes kept');
    if ((m = /^Cyl\s*(\d{1,2})$/i.exec(s))) return 'Цил. ' + m[1];
    if ((m = /^(Faults|Plausibility|Signals|Engine|Gauges|Hunter)\s+(\d+\/\d+)$/i.exec(s))) return (dict[m[1]] || folded[m[1].toLowerCase()] || m[1]) + '  ' + m[2];
    if ((m = /^Version\s+(\d+\.\d+\.\d+(?:[-.][A-Za-z0-9.]+)?)$/i.exec(s))) return 'Версия ' + m[1];
    if ((m = /^(\d+)\s+cells$/i.exec(s))) return m[1] + ' ' + plural(Number(m[1]), 'cells', 'cells'); // map cells, not a physical battery label
    if ((m = /^(\d+)\s+of\s+(\d+)$/i.exec(s))) return m[1] + ' из ' + m[2];
    if ((m = /^([+-]?\d+(?:[.,]\d+)?)\s*(km\/h|km|l|bar|kWh|min|rpm|ms)$/i.exec(s))) {
        const u = {'km/h':'км/ч',km:'км',l:'л',bar:'бар',kwh:'кВт·ч',min:'мин',rpm:'об/мин',ms:'мс'};
        return m[1] + ' ' + u[m[2].toLowerCase()];
    }
    if ((m = /^Cold\s*·\s*limit\s+(\d+)$/i.exec(s))) return 'ХОЛОДНО · ЛИМИТ ' + m[1];
    if ((m = /^Peak\s+(\d+(?:[.,]\d+)?)$/i.exec(s))) return 'Пик ' + m[1];
    if ((m = /^(\d+)\s+min ago$/i.exec(s))) return m[1] + ' мин назад';
    if ((m = /^The last (\d+) changes, newest first\. Going back is kept here too, so it can be undone\.$/.exec(s))) return 'Последние изменения (' + m[1] + '), новые сверху. Возврат также сохраняется и может быть отменён.';
    if ((m = /^Back to how it was before that change \((\d+) settings?\)\. This is at the top now, so it can be undone\.$/.exec(s))) return 'Прежние настройки восстановлены (' + m[1] + '). Запись сверху, действие можно отменить.';
    if ((m = /^Settings reset to defaults \((\d+) changed; the old ones are in Settings history\)\. Now Try normal start again\.$/.exec(s))) return 'Настройки сброшены (' + m[1] + ' изменено). Прежние значения в истории. Повторите обычный запуск.';
    if ((m = /^(?:on target\s*·\s*)?([+-]?\d+(?:[.,]\d+)?)\s*(bar|psi|kPa|%)\s*(over target|under target)?$/i.exec(s))) {
        const u = {bar:'бар',psi:'psi',kpa:'кПа','%':'%'};
        return (m[3] ? (m[3]==='over target'?'Выше цели: ':'Ниже цели: ') : /^on target/i.test(s) ? 'В пределах цели · ' : '') + m[1] + ' ' + u[m[2].toLowerCase()];
    }
    if ((m = /^(Upper|Lower): ([A-Za-z][A-Za-z ]*?)(?:, (\d+)%)?$/i.exec(s))) {
        const color=dict[m[2]] || folded[m[2].toLowerCase()];
        if(color) return (/^upper/i.test(m[1])?'Верх: ':'Низ: ')+color+(m[3]? ', '+m[3]+'%':'');
    }
    if ((m = /^(\d+)x wait$/.exec(s))) return 'Ожиданий: '+m[1];
    if ((m = /^(\d+) in the last minute$/.exec(s))) return m[1]+' за последнюю минуту';
    if ((m = /^(\d+) odd, (\d+) late$/.exec(s))) return 'Расхождений: '+m[1]+', задержек: '+m[2];
    if ((m = /^(\d+) found so far: History \(Plausibility again\)$/.exec(s))) return 'Найдено: '+m[1]+'. История — повторное нажатие «Проверка»';
    if ((m = /^([\d.,]+) rpm per km\/h is on no gear for (\d+) s: a slipping clutch or converter, or a wrong rpm or speed$/.exec(s)))
        return 'Отношение оборотов к скорости (' + m[1] + ' об/мин на км/ч) уже ' + m[2] + ' с вне диапазона известных передач. Возможны проскальзывание сцепления или гидротрансформатора либо ошибка показаний оборотов или скорости.';
    if ((m = /^(\d+) gears learned; checked above 30 km\/h$/.exec(s))) return 'Распознано передач: ' + m[1] + '. Проверка при скорости выше 30 км/ч.';
    if ((m = /^Learning the gears: (\d+) of at least 2 so far$/.exec(s))) return 'Распознано передач: ' + m[1] + '. Требуется не менее 2.';
    if ((m = /^Sent ([+-]?[\d.,]+) g, the speed change says ([+-]?[\d.,]+) g, three times in a row \(a steep hill does this too\)$/.exec(s)))
        return 'Датчик: ' + m[1] + ' g, по изменению скорости: ' + m[2] + ' g. Расхождение три раза подряд. Такое возможно и на крутом уклоне.';
    if ((m = /^(Oil|Coolant) jumped (\d+) C in ([\d.,]+) s$/.exec(s))) return 'Температура ' + (m[1] === 'Oil' ? 'масла' : 'ОЖ') + ' изменилась на ' + m[2] + ' °C за ' + m[3] + ' с.';
    if ((m = /^Jumped from (-?[\d.,]+) to (-?[\d.,]+) C in ([\d.,]+) s$/.exec(s))) return 'Температура изменилась с ' + m[1] + ' до ' + m[2] + ' °C за ' + m[3] + ' с.';
    if ((m = /^Warming up: compared after 10 min with the coolant at 80 C or more \((\d+) so far\)$/.exec(s)))
        return 'Сравнение начнётся после 10 мин при температуре ОЖ от 80 °C. Прошло ' + m[1] + ' мин.';
    if ((m = /^Oil (-?\d+) C, coolant (-?\d+) C$/.exec(s))) return 'Масло ' + m[1] + ' °C, ОЖ ' + m[2] + ' °C';
    if ((m = /^On gear (\d+): ([+-]?\d+(?:[.,]\d+)?) rpm per km\/h$/i.exec(s))) return 'Передача '+m[1]+': '+m[2]+' об/мин на км/ч';
    if ((m = /^Oil (-?\d+(?:[.,]\d+)?) C is (\d+(?:[.,]\d+)?) C below the coolant after (\d+) min with the coolant warm$/i.exec(s))) return 'Масло '+m[1]+' °C, на '+m[2]+' °C холоднее ОЖ спустя '+m[3]+' мин при прогретой ОЖ';
    if ((m = /^Sent ([+-]?\d+(?:[.,]\d+)?) g, from the speed ([+-]?\d+(?:[.,]\d+)?) g$/i.exec(s))) return 'Передано: '+m[1]+' g, по скорости: '+m[2]+' g';
    if ((m = /^([+-]?\d+(?:[.,]\d+)?) C, no sudden jumps$/i.exec(s))) return m[1]+' °C, без резких скачков';
    if ((m = /^forward g quiet (\d+(?:[.,]\d+)?) s \(usually every (\d+) ms\)$/i.exec(s))) return 'Нет сигнала продольной перегрузки '+m[1]+' с (обычно каждые '+m[2]+' мс)';
    if ((m = /^hard stop saves here \((\d+(?:[.,]\d+)?) g\)$/i.exec(s))) return 'Запись резкого торможения от '+m[1]+' g';
    if ((m = /^rpm \(up to (\d+)\)$/i.exec(s))) return 'Обороты (до '+m[1]+')';
    if ((m = /^harder than (\d+(?:[.,]\d+)?) g for (\d+(?:[.,]\d+)?) s, above (\d+) km\/h$/i.exec(s))) return 'Более '+m[1]+' g в течение '+m[2]+' с, выше '+m[3]+' км/ч';
    if ((m = /^now ([+-]?\d+(?:[.,]\d+)?) (g|kW)$/i.exec(s))) return 'Сейчас '+m[1]+' '+(m[2].toLowerCase()==='kw'?'кВт':'g');
    if ((m = /^(\d+(?:[.,]\d+)?) % of (\d+(?:[.,]\d+)?) kW, for a second$/i.exec(s))) return m[1]+' % от '+m[2]+' кВт в течение секунды';
    if ((m = /^(Replay: )?(Hard stop|Saved by hand), (\d{1,2}\.\d{1,2}\.\s+\d{1,2}:\d{2})$/i.exec(s))) return (m[1]?'Повтор: ':'')+(dict[m[2]]||folded[m[2].toLowerCase()])+', '+m[3];
    if ((m = /^(\d+(?:[.,]\d+)?)x$/i.exec(s))) return m[1]+'×';
    if ((m = /^(\d+(?:[.,]\d+)?) ([A-Z]{3}) a litre$/.exec(s))) return m[1]+' '+m[2]+'/л';
    if ((m = /^Peak (--|\d+)\s*·\s*Limiter (\d+)x$/i.exec(s))) return 'Пик '+m[1]+' · Отсечка '+m[2]+'×';
    if ((m = /^Spot on\s*\((\d+) graded\)$/i.exec(s))) return 'Точно (оценено: '+m[1]+')';
    if ((m = /^(\d+) x1000 rpm$/i.exec(s))) return m[1]+' ×1000 об/мин';
    if ((m = /^(\d+) rpm\s*·\s*profile$/i.exec(s))) return m[1]+' об/мин · профиль';
    if ((m = /^([\d ]+) rpm, (\d+)x$/i.exec(s))) return m[1]+' об/мин, '+m[2]+'×';
    if ((m = /^(\d+)k(?: rpm)?$/i.exec(s))) return m[1]+' тыс.'+(/rpm/i.test(s)?' об/мин':'');
    if ((m = /^([A-Za-z ]+) drops a gear in (\d+) ms on average, ([A-Za-z ]+) in (\d+) ms\.$/.exec(s))) return m[1]+': понижение в среднем '+m[2]+' мс, '+m[3]+': '+m[4]+' мс.';
    if ((m = /^(\d+) kickdowns, (\d+) held the gear$/i.exec(s))) return 'Кикдауны: '+m[1]+', без смены передачи: '+m[2];
    if ((m = /^(\d+)x held$/i.exec(s))) return 'Без смены: '+m[1];
    if ((m = /^Newest: ([A-Za-z ]+), (\d+) > (\d+) at (\d+) km\/h$/.exec(s))) return 'Последний: '+m[1]+', '+m[2]+' > '+m[3]+' при '+m[4]+' км/ч';
    if ((m = /^in gear (\d+): (\d+) ms$/i.exec(s))) return 'Передача '+m[1]+': '+m[2]+' мс';
    if ((m = /^Last kickdowns \((\d+)\)$/i.exec(s))) return 'Последние кикдауны ('+m[1]+')';
    if ((m = /^held (\d+)$/i.exec(s))) return 'Удержана '+m[1];
    if ((m = /^under (\d+) °C: upshifts take (\d+) % longer than warm\.$/i.exec(s))) return 'Ниже '+m[1]+' °C: повышение передачи дольше на '+m[2]+' %, чем после прогрева.';
    if ((m = /^under (\d+)\s*°C$/i.exec(s))) return 'Ниже '+m[1]+' °C';
    if ((m = /^(\d+) to (\d+) °C$/i.exec(s))) return m[1]+'–'+m[2]+' °C';
    if ((m = /^(\d+) ms up \((\d+)\)$/i.exec(s))) return m[1]+' мс ('+m[2]+')';
    if ((m = /^(\d+) (Due|Soon|Fine)$/i.exec(s))) return ({due:'Пора',soon:'Скоро',fine:'В норме'})[m[2].toLowerCase()]+' · '+m[1];
    if ((m = /^every ([\d ]+) (km|months)$/i.exec(s))) return 'Каждые '+m[1]+' '+(m[2].toLowerCase()==='km'?'км':'мес.');
    if ((m = /^Wear \+(\d+)%$/i.exec(s))) return 'Износ +'+m[1]+'%';
    if ((m = /^on since (\d{1,2}\.\d{1,2}\.\d{4}), at ([\d ]+) km$/i.exec(s))) return 'С '+m[1]+', при '+m[2]+' км';
    if ((m = /^(\d+) of (\d+) km since the swap$/i.exec(s))) return m[1]+' из '+m[2]+' км после смены';
    if ((m = /^charge the car reports (\d+) %$/i.exec(s))) return 'Заряд по данным автомобиля: '+m[1]+' %';
    if ((m = /^(\d+) l > (\d+) l, today, at ([\d ]+) km$/i.exec(s))) return m[1]+' л > '+m[2]+' л, сегодня, при '+m[3]+' км';
    if ((m = /^(\d+) refuels saved, the last (\d+) days ago$/i.exec(s))) return 'Заправок: '+m[1]+', последняя '+m[2]+' дн. назад';
    if ((m = /^white line: average ([\d.,]+) l\/100 km$/i.exec(s))) return 'Белая линия: среднее '+m[1]+' л/100 км';
    if ((m = /^(.+): ([\d.,]+) l\/100 km less than (.+)$/i.exec(s))) {
        const a=dict[m[1]]||m[1],b=dict[m[3]]||m[3];
        return a+': на '+m[2]+' л/100 км меньше, чем '+b;
    }
    if ((m = /^since (\d{1,2}\.\d{1,2}\.\d{4})$/i.exec(s))) return 'С '+m[1];
    if ((m = /^(\d{1,2}\.\d{1,2}\.\s+\d{1,2}:\d{2}) to (\d{1,2}:\d{2})$/i.exec(s))) return m[1]+' — '+m[2];
    if ((m = /^(\d+) % of it moving$/i.exec(s))) return m[1]+' % времени в движении';
    if ((m = /^stronger than ([\d.,]+) g$/i.exec(s))) return 'Сильнее '+m[1]+' g';
    if ((m = /^green line: average while moving, (\d+) km\/h$/i.exec(s))) return 'Зелёная линия: средняя в движении '+m[1]+' км/ч';
    if ((m = /^Sideways ([\d.,]+) g$/i.exec(s))) return 'Поперечная '+m[1]+' g';
    if ((m = /^Oil warm after (\d+) min \(a cold start\)$/i.exec(s))) return 'Масло прогрелось через '+m[1]+' мин (холодный пуск)';
    if ((m = /^Total recorded ([\d.,]+) h \/ (.+)$/i.exec(s))) return 'Всего записано '+m[1]+' ч / '+m[2];
    if ((m = /^([+-]?[\d.,]+) (h|m|mV|mA)$/i.exec(s))) return m[1]+' '+({h:'ч',m:'м',mv:'мВ',ma:'мА'}[m[2].toLowerCase()]);
    if ((m = /^Controller ([A-Fa-f0-9]{6})$/.exec(s))) return 'Блок '+m[1];
    // Context-sensitive UI messages: preserve all telemetry, IDs and warning severity.
    if ((m = /^CBS details (\d+\/\d+)$/.exec(s))) return 'Данные CBS '+m[1];
    if ((m = /^Next \((\d+\/\d+)\)$/.exec(s))) return 'Далее ('+m[1]+')';
    if ((m = /^Hotter than (\d+) °C before the filter: keep driving$/.exec(s))) return 'Перед фильтром выше '+m[1]+' °C: продолжайте движение';
    if ((m = /^Last (\d+) trips$/.exec(s))) return 'Последние поездки ('+m[1]+')';
    if ((m = /^no fuel figure for ([\d.,:]+) h \(not counted\)$/.exec(s))) return 'Нет данных о расходе '+m[1]+' ч (не учтено)';
    if ((m = /^E85 at the pump: ([\d.,]+) % ethanol, pump fuel: ([\d.,]+) %, tank ([\d.,]+) l \(Settings\)$/.exec(s))) return 'Этанол в E85: '+m[1]+' %, в топливе: '+m[2]+' %, бак: '+m[3]+' л (настройки)';
    if ((m = /^To fill up(?: \((\d+) l\))?$/.exec(s))) return 'Для заправки'+(m[1]?' ('+m[1]+' л)':'');
    if ((m = /^Ends at ([\d.,]+) % ethanol$/.exec(s))) return 'Итоговое содержание этанола: '+m[1]+' %';
    if ((m = /^sets "in it now" to (\d+) %$/.exec(s))) return 'Установит текущую долю этанола: '+m[1]+' %';
    if ((m = /^ID ([A-Fa-f0-9]+) as a number, record by record$/.exec(s))) return 'ID '+m[1]+': число по каждой записи';
    if ((m = /^(Fading|Warm)\s+\+(\d+)%$/.exec(s))) return (m[1]==='Fading'?'Снижение эффективности':'Прогрев')+' +'+m[2]+'%';
    if ((m = /^Avg ([+-]?\d+) rpm vs shift point$/.exec(s))) return 'Среднее отклонение: '+m[1]+' об/мин';
    if ((m = /^Peak (\d+) RPM\s*·\s*(\d+) (km\/h|mph)$/.exec(s))) return 'Пик '+m[1]+' об/мин · '+m[2]+' '+(m[3]==='mph'?'mph':'км/ч');
    if ((m = /^(\d+(?:\.\d+)?) writes a second, (\d+(?:\.\d+)?) frames a second$/.exec(s))) return m[1]+' записей/с, '+m[2]+' кадр/с';
    if ((m = /^(Colour|Animation) for (.+)$/.exec(s))) return (m[1]==='Colour'?'Цвет':'Анимация')+' — '+(dict[m[2]]||folded[m[2].toLowerCase()]||m[2]);
    if ((m = /^(.+) will look$/.exec(s))) return 'Внешний вид — '+(dict[m[1]]||folded[m[1].toLowerCase()]||m[1]);
    if ((m = /^Changing (.+)'s look$/.exec(s))) return 'Настройка оформления — '+(dict[m[1]]||folded[m[1].toLowerCase()]||m[1]);
    if ((m = /^It shows whenever (.+) is on\.$/.exec(s))) return 'Отображается при включении режима '+(dict[m[1]]||folded[m[1].toLowerCase()]||m[1])+'.';
    if ((m = /^Redline's HUD is off in (.+)$/.exec(s))) return 'HUD Redline выключен в режиме '+(dict[m[1]]||folded[m[1].toLowerCase()]||m[1]);
    if ((m = /^Shift points need full-throttle pulls up to the redline \((\d+)\)$/.exec(s))) return 'Для расчёта точек переключения нужны разгоны до '+m[1]+' об/мин с полностью нажатой педалью газа';
    return null;
}
// Refuse to manufacture mixed-language sentences. Explicit names/units remain
// intact; an unknown phrase is kept as a whole and reported in host audits.
const ruTerms = new Set(('BMW M Tricolor MGU HUD QR CSV GPU CPU RAM USB PIN RPM rpm IAT OBD OBDII UDS CAN PT-CAN LIN DSC DME DDE EGS KOMBI ATM TCB SWT NRC ECU DID E85 E10 E5 E15 SOH SOC HV DC V A W kW kWh Nm Nm/rpm bar psi kPa mbar hPa km km/h mph mpg ms s l Ah C F AFR ACC ABS ASD xDrive eDrive iDrive CarPlay Android Auto ID7 ID8 Sport Comfort Eco Pro Hybrid Electric Redline Doom Freedoom Barlow ZF BMWs CCU MHD BM3 TDC SIM DEMO OK P R N D S GT3 M-Track VFD FL FR RL RR FFT Ethernet Wi-Fi Bluetooth USB-C API JSON NBT EVO MMI LPFP HPFP CBS BDC DTC VIN NEDC WLTP GPS UTC kg lb ft g J1349 M3/M4 F25D0 BMW/ZF GitHub Fieldistor hp PS lb-ft kgm SUV BEV SME IHKA eDRIVE SAE Cancel ATF KF1 KF2 GSZFBCE SM USS PDC GWS A/C 4WD WD AC E B L k h m mV mA x1000 Ubuntu Race Cluster functions EUR USD RUB CAD GBP CHF PLN CZK SEK NOK DKK HUF UAH AUD NZD JPY CNY TRY RON BGN ZAR MXN BRL INR mpg km/l').split(' '));
function ruUnexplained(s) {
    return (s.match(/[A-Za-z][A-Za-z0-9]*(?:[-/][A-Za-z0-9]+)*/g) || []).filter(w =>
        !ruTerms.has(w) && !/^(?:0?x)[0-9a-f]+$/i.test(w) && !/^[A-F0-9]{6,8}$/.test(w) &&
        !/^[A-Za-z]\d{1,3}$/.test(w));
}
// Format a whole display message before drawing it. Raw slots preserve IDs, filenames
// and measurements. A :text slot in the translation opts a known UI label into t().
function format(key, ...values) {
    if (!values.length) return language === 'ru' ? t(key) : key;
    const message = language === 'ru' && Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key;
    return message.replace(/\{(\d+)(:text)?\}/g, (_, i, localize) =>
        localize ? t(values[i]) : String(values[i]));
}

// Host-only audit. No files are written in ordinary head-unit runs.
let ruAudit = null;
if (language === 'ru' && process.env.MGU_RU_AUDIT) {
    ruAudit = new Map();
    process.on('exit', () => {
        require('fs').writeFileSync(process.env.MGU_RU_AUDIT, JSON.stringify(Array.from(ruAudit.values()), null, 2));
    });
}
function ruObserve(source, output, prose) {
    if (ruAudit && /[A-Za-z]/.test(output)) {
        const remaining = ruUnexplained(prose === undefined ? output : prose);
        if (remaining.length) ruAudit.set(source, {source:source,output:output,remaining:remaining});
    }
    return output;
}
function t(value) {
    const s = String(value == null ? '' : value);
    if (language === 'en') return s;
    if (!/[A-Za-z]/.test(s)) return s; // numeric telemetry / already translated labels: hot path
    if (s.trim() === 'rpm') return s; // preserve the physical unit; uppercase RPM headings may translate
    if (cache.has(s)) return cache.get(s);
    const key = s.trim();
    if (localizedValues.has(key) && (language !== 'ru' || !Object.prototype.hasOwnProperty.call(dict,key))) return s;
    let out, dynamic, composed = false;
    if (Object.prototype.hasOwnProperty.call(dict, key)) {
        out = s.slice(0, s.indexOf(key)) + dict[key] + s.slice(s.indexOf(key) + key.length);
    } else if (Object.prototype.hasOwnProperty.call(folded, key.toLowerCase())) {
        out = s.slice(0, s.indexOf(key)) + caseLike(key, folded[key.toLowerCase()]) + s.slice(s.indexOf(key) + key.length);
    } else if (language === 'ru' && (dynamic = ruDynamic(key)) !== null) {
        out = s.slice(0, s.indexOf(key)) + dynamic + s.slice(s.indexOf(key) + key.length);
    } else {
        composed = true;
        // Short words need context: "min 70" is a minimum, "12 min" is minutes.
        // Keep numeric battery capacity values/units while removing the English "of".
        out = language === 'ko' ? s.replace(/(\d+(?:\.\d+)?)\s+of\s+(\d+(?:\.\d+)?)\s+Ah\b/gi, '$1 / $2 Ah')
            .replace(/(\d) of (?=\d)/g, '$1 / ') : // "Page 2 of 5" -> "화면 2 / 5"
            (language === 'zh-CN' || language === 'zh-TW') ? s.replace(/\bmin(?=\s+-?\d)/g, '最小').replace(/\bmax(?=\s+-?\d)/g, '最大')
            .replace(/\bAVG(?=\s+[+-]?\d)/g, '平均').replace(/\bACC\b/g, '加速') :
            language === 'ru' ? s.replace(/\bmin(?=\s+-?\d)/g, 'мин.').replace(/\bmax(?=\s+-?\d)/g, 'макс.')
                .replace(/\bAVG(?=\s+[+-]?\d)/g, 'СРЕД.').replace(/\bACC\b/g, 'РАЗГОН') :
            language === 'es' ? s.replace(/\bmin(?=\s+-?\d)/g, 'mín.').replace(/\bmax(?=\s+-?\d)/g, 'máx.')
                .replace(/\bAVG(?=\s+[+-]?\d)/g, 'MED.').replace(/\bACC\b/g, 'ACEL.')
                // "2 of 3" -> "2 de 3"; "5 min ago" (or a number before a translated "min atrás") -> "hace 5 min"
                .replace(/(\d) of (?=[~\d])/g, '$1 de ')
                .replace(/(\d+) ?(s|m|min|h|days|días) (?:ago|atrás)\b/g, (_, n, u) => 'hace ' + n + ' ' + ({ m: 'min', days: 'días' }[u] || u)) : s;
        if (pattern) out = out.replace(pattern, (_, before, word) => before + (dict[word] || caseLike(word, folded[word.toLowerCase()])));
    }
    if (language === 'ru') {
        out = displayMeasurements(out);
        if (composed && /[А-Яа-яЁё]/.test(out) && ruUnexplained(out).length && !/[А-Яа-яЁё]/.test(s)) out = s;
    }
    if (cache.size >= 2048) cache.clear();
    cache.set(s, out);
    return out;
}
module.exports = { t, format, displayUnit, auditDisplay: ruObserve, plural, PLURAL_RULES, get dict() { return dict; }, getLanguage, setHmiLanguage, followsHmi: !!locale.hmiStrings };
