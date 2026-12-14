'use strict';
// Local display translation only. Never use this on signal names, IDs or stored settings.
const locale = require('./locale.json');
const dict = locale.strings || {};
const language = locale.language || 'en';
const localizedValues = new Set(Object.values(dict));
const cache = new Map();
function getLanguage() { return language; }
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
// Russian display adaptation, 2026-12-13. Included in each app under its own licence.
// Called only for measuring and painting labels. Do not feed translated strings back into vehicle logic.
const folded = Object.create(null);
const compact = s => s.replace(/\s+/g, ' ').trim();
const escape = s => s.replace(/[.*+?^\u0024{}()|[\]\\]/g, '\\$&');
Object.keys(dict).forEach(k => {
    const key = compact(k).toLowerCase();
    if (key && (!folded[key] || k === key)) folded[key] = dict[k].trim();
});
const keys = Object.keys(folded).filter(k => k.length > 1 && k.length < 165 && k.indexOf('|') < 0);
const re = new RegExp('(^|[^a-zA-Z_])(' + keys.sort((a,b) => b.length-a.length).map(escape).join('|') + ')(?=$|[^a-zA-Z_])', 'gi');
// Translate formatted labels as a whole. Vehicle values and their units are never parsed back into the model.
function count(n, a, b, c) { return n + ' ' + [a, b, c][PLURAL_RULES.ru(n)]; }
const units = { 'lb-ft':'фунт·фут', 'kPa':'кПа', 'mV':'мВ', 'ft':'фут.', 'km/h':'км/ч', 'l/100 km':'л/100 км', 'kWh/100 km':'кВт·ч/100 км', 'km':'км', 'm':'м', 'min':'мин', 'h':'ч', 's':'с', 'ms':'мс', 'l':'л', 'V':'В', 'rpm':'об/мин', 'bar':'бар', 'hPa':'гПа', 'kWh':'кВт·ч', 'kW':'кВт', 'hp':'л. с.', 'Nm':'Н·м', 'px':'пикс.', 'deg':'°', 'fps':'кадр/с', 'g':'г', 'kg':'кг', 'mi':'мили', 'mph':'миль/ч' };
function measurement(s) {
    return s.replace(/\b(?:kWh\/100 km|l\/100 km|km\/h|km|mi|mph|kWh|kW|Nm|hPa|kPa|mV|lb-ft|ft|bar|rpm|ms|min|kg|px|deg|fps|hp)\b|(\d\s+)([hmVsl])\b/g,
        (u, n, single) => n ? n + (units[single] || single) : units[u]);
}
const weekdays = ['Воскресенье','Понедельник','Вторник','Среда','Четверг','Пятница','Суббота'];
const months = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
// Health builds service reminders at run time, sometimes several per dialog.
// Keep the original CBS data, units and reminder identifiers in the model.
function serviceText(s) {
    let m;
    const distance = v => measurement(v).replace(/ months?$/, ' мес.').replace(/ (?:years?|y)$/, ' г.').replace(/(\d)\.(\d)/g, '$1,$2');
    if ((m = /^(\d+) things coming up$/.exec(s))) return count(m[1], 'напоминание', 'напоминания', 'напоминаний');
    if ((m = /^(.+) is next$/i.exec(s))) return /^engine oil$/i.test(m[1]) ? 'Замена масла' : t(m[1]);
    if ((m = /^(Front|Rear) (left|right) tyre: losing about (.+) a week more than the others$/i.exec(s)))
        return t(m[1] + ' ' + m[2]) + ' шина теряет примерно на ' + distance(m[3]) + ' в неделю больше остальных.';
    if ((m = /^12 V battery: (weak|charge it)$/i.exec(s))) return /weak/i.test(m[1]) ? 'Проверьте аккумулятор 12 В' : 'Зарядите аккумулятор 12 В';
    if ((m = /^(.+): your interval passed (.+) ago; the factory's comes in (.+)$/.exec(s)))
        return t(m[1]) + ' — ваш интервал превышен на ' + distance(m[2]) + '. До планового ТО по регламенту BMW ещё ' + distance(m[3]) + '.';
    if ((m = /^(.+): (the factory interval passed too|your interval passed): (.+)$/.exec(s)))
        return t(m[1]) + ' — ' + (m[2][0] === 't' ? 'интервал BMW' : 'ваш интервал') + ' превышен на ' + distance(m[3].replace(/^over by | over$/g, ''));
    if ((m = /^(.+) \(our interval\): (.+)$/.exec(s))) return t(m[1]) + ' — по графику Health осталось ' + distance(m[2]);
    if ((m = /^(.+) \(your interval\): (.+)$/.exec(s))) return t(m[1]) + ' — по вашему графику осталось ' + distance(m[2]);
    if ((m = /^(?:(.+): )?this month$/.exec(s))) return m[1] ? t(m[1]) + ' — в этом месяце' : 'В этом месяце';
    if ((m = /^(?:(.+): )?([\d .,\u00a0\u202f]+ (?:mi|km|months?)) (left|over)$/i.exec(s))) {
        const val = distance(m[2]);
        if (/^engine oil$/i.test(m[1]) && m[3] === 'left') return 'До замены масла осталось ' + val;
        const state = m[3] === 'left' ? 'осталось ' : 'просрочено на ';
        return (m[1] ? t(m[1]) + ' — ' + state : state[0].toUpperCase() + state.slice(1)) + val;
    }
    return null;
}
// Health builds complete messages after polling a unit. Translate those before the word fallback.
function healthText(s) {
    let m;
    const decimal = value => String(value).replace(/(\d)\.(\d)/g, '$1,$2');
    if ((m = /^(\d+) pts?$/.exec(s))) return count(m[1], 'балл', 'балла', 'баллов');
    if ((m = /^Not ready yet: (.+)\. They finish by themselves over normal drives\.$/.exec(s)))
        return 'Остались проверки — ' + m[1].split(', ').map(t).join(', ') + '. Они завершатся автоматически во время поездок.';
    if ((m = /^(ready|not ready), (checked all the time|done this drive|running this drive|not run this drive)$/.exec(s)))
        return (m[1] === 'ready' ? 'Готово' : 'Не готово') + ' · ' + ({'checked all the time':'Постоянный контроль', 'done this drive':'Проверено за поездку', 'running this drive':'Идёт проверка', 'not run this drive':'В эту поездку проверки не было'})[m[2]];
    if ((m = /^Seen again, (\d+)(?:st|nd|rd|th) time$/.exec(s))) return 'Повторное появление · ' + m[1] + '-й раз';
    if ((m = /^Losing about (.+) a week while the others hold\.$/.exec(s)))
        return 'Давление падает примерно на ' + decimal(measurement(m[1])) + ' в неделю. В остальных шинах оно стабильно.';
    if ((m = /^(?:Takes (\d+) off the score|No effect on the score): (.+)$/.exec(s)))
        return (m[1] ? '−' + count(m[1], 'балл', 'балла', 'баллов') : 'Без влияния на оценку') + ' · ' + t(m[2]);
    if ((m = /^Cleared (\d+) of (\d+) units$/.exec(s))) return 'Очищена память блоков · ' + m[1] + ' из ' + m[2];
    if ((m = /^Back at once: (.+)\. Its cause is still there: have it looked at\.$/.exec(s)))
        return 'Ошибка появилась снова · ' + t(m[1]) + '. Причина сохранилась. Нужна диагностика.';
    if ((m = /^(Slowly down|Up|Down) (\d+) points? in (\d+) weeks?: (.+)$/.exec(s)))
        return 'За ' + m[3] + ' нед. оценка ' + (m[1] === 'Up' ? 'выросла' : 'снизилась') + ' на ' + count(m[2], 'балл', 'балла', 'баллов') + '. ' + t(m[4]);
    if ((m = /^Lowest ([\d.]+) V$/.exec(s))) return 'Минимум ' + decimal(m[1]) + ' В';
    if ((m = /^Tyres: (FL|FR|RL|RR) low$/.exec(s))) return 'Низкое давление · ' + ({FL:'слева спереди', FR:'справа спереди', RL:'слева сзади', RR:'справа сзади'})[m[1]];
    // The lines displayed beside the QR code are assembled from the current readings.
    if ((m = /^Health (\d+|--) of 100, (.*)\. Checked (.+)\.$/.exec(s)))
        return 'Оценка ' + m[1] + ' из 100 · ' + (m[2] ? t(m[2]) + ' · ' : '') + measurement(m[3].replace(/\b([A-Z][a-z]{2})\b/g,
            mon => ({Jan:'янв.',Feb:'февр.',Mar:'марта',Apr:'апр.',May:'мая',Jun:'июня',Jul:'июля',Aug:'авг.',Sep:'сент.',Oct:'окт.',Nov:'нояб.',Dec:'дек.'}[mon] || mon)));
    if ((m = /^Faults: (\d+) stored, (none|\d+) active\.$/.exec(s)))
        return 'Ошибок в памяти — ' + m[1] + (m[2] === 'none' ? '. Активных нет.' : '. Активных — ' + m[2] + '.');
    if ((m = /^\s*([0-9A-F]{6}) (.* \(.+?\))(?:, seen (once|\d+ times))?\.$/.exec(s)))
        return m[1] + ' · ' + t(m[2]) + (m[3] ? ' · ' + count(parseInt(m[3], 10) || 1, 'раз', 'раза', 'раз') : '');
    if ((m = /^12 V battery: rests at ([\d.]+) V, (.+)\.$/.exec(s))) return 'АКБ в покое · ' + decimal(m[1]) + ' В · ' + t(m[2]);
    if ((m = /^(?:(Oil: level (?:OK|low)\.) )?Service: (.+?) ([\d ].+|this month)\.$/.exec(s)))
        return (m[1] ? t(m[1]) + ' ' : '') + 'ТО · ' + t(m[2]) + ' · ' + t(m[3]).replace(' months',' мес.').replace(' month',' мес.');
    if ((m = /^Tyres: (front|rear) (left|right) (.*)(slowly losing air| low)\.$/.exec(s)))
        return t(m[1] + ' ' + m[2]).replace(/^./, c => c.toUpperCase()) + ' шина · ' + decimal(measurement(m[3])).replace(/, $/,' · ') +
            (m[4] === ' low' ? ' ниже нормы' : 'Давление снижается');
    if ((m = /^Readiness: (\d+) of (\d+) ready(?: \(not: (.+)\))?, engine light (on|off)\.$/.exec(s)))
        return 'Проверки OBD · ' + m[1] + ' из ' + m[2] + ' · Check Engine ' + (m[4] === 'on' ? 'горит' : 'не горит') +
            (m[3] ? ' · Осталось проверить — ' + m[3].split(', ').map(t).join(', ') : '');
    if ((m = /^Next service parts: (.+)\.$/.exec(s))) return 'Для ТО · ' + m[1].split(', ').map(name => t(name).toLowerCase()).join(', ');
    if ((m = /^The (engine unit \(DME\)|second engine unit \(DME 2, bank 2\)|instrument cluster|unit at 0x[0-9A-F]+)(.+)$/i.exec(s))) {
        const unit = /^engine/i.test(m[1]) ? 'Блок DME' : /^second/i.test(m[1]) ? 'Блок DME 2' :
            /^instrument/i.test(m[1]) ? 'Панель приборов' : 'Блок ' + m[1].slice(-4);
        const status = m[2];
        if (status === ' stopped answering') return unit + ' не отвечает';
        if (status.startsWith(' stopped answering')) return unit + ' не отвечает. Идёт повторный опрос. Показаны последние данные.';
        if ((m = /^ answers in ([\d.]+) s and every/.exec(status))) return unit + ' отвечает за ' + decimal(m[1]) + ' с. Данные согласуются.';
        if ((m = /^ answers late: ([\d.]+) s /.exec(status))) return unit + ' отвечает с задержкой. В среднем ' + decimal(m[1]) + ' с на запрос.';
        if ((m = /^ left (\d+) of the last (\d+) questions/.exec(status))) return unit + ' пропустил запросы (' + m[1] + ' из ' + m[2] + '). Данные могут устареть.';
        if (status.startsWith(': not enough questions')) return unit + ' · Мало данных для оценки связи';
    }
    if ((m = /^Misfires, (usually|normal) (\d+) to (\d+) since cleared on a (\S+)\. The shaded band is normal\.$/.exec(s)))
        return 'Пропуски после сброса. Для ' + m[4] + (m[1] === 'usually' ? ' ориентир ' : ' норма ') + m[2] + '–' + m[3] + '. Этот диапазон выделен на графике.';
    if ((m = /^due in ([\d ]+) (months?|km|mi)( over)?$/.exec(s)))
        return (m[3] ? 'Просрочено на ' : 'Замена через ') + m[1] + ' ' + (m[2].startsWith('month') ? 'мес.' : units[m[2]]);
    if (s === 'due in this month') return 'Замена в этом месяце';
    if (s === 'due in ') return 'Срок неизвестен';
    if ((m = /^OK, ([\d.]+) l above min$/.exec(s))) return 'На ' + decimal(m[1]) + ' л выше минимума';
    if ((m = /^Warm-up, (.+)$/.exec(s))) return 'Прогрев · ' + t(m[1]).toLowerCase();
    if ((m = /^(\d+) months? ago$/.exec(s))) return m[1] + ' мес. назад';
    if ((m = /^(\d+) years?$/.exec(s))) return count(m[1], 'год', 'года', 'лет');
    if ((m = /^yours ([\d ]+ (?:km|mi|years?|months?))$/.exec(s))) return 'Интервал ' + t(m[1]);
    if ((m = /^([\d.]+) (bar|psi) low$/.exec(s))) return '−' + decimal(measurement(m[1] + ' ' + m[2]));
    if ((m = /^Losing about (.+) a week more than the others\.$/.exec(s))) return 'За неделю теряет на ' + decimal(measurement(m[1])) + ' больше других шин.';
    if ((m = /^Rests above ([\d.]+) V\. No sign/.exec(s))) return 'В покое от ' + decimal(m[1]) + ' В. Признаков слабой ячейки нет.';
    if ((m = /^Rests below ([\d.]+) V: a long drive/.exec(s))) return 'В покое ниже ' + decimal(m[1]) + ' В. Зарядите АКБ.';
    if ((m = /^([\d.]+) V: charge it$/.exec(s))) return 'Порог зарядки ' + decimal(m[1]) + ' В';
    if ((m = /^While driving the voltage averages ([\d.]+) V: the battery is charged as it should be\.$/.exec(s))) return 'В движении в среднем ' + decimal(m[1]) + ' В. Зарядка в норме.';
    if ((m = /^(Slowly down|Up|Down) (\d+) points? in (\d+) weeks?\.$/.exec(s))) return 'За ' + m[3] + ' нед. оценка ' + (m[1] === 'Up' ? 'выросла' : 'снизилась') + ' на ' + count(m[2], 'балл', 'балла', 'баллов') + '.';
    if ((m = /^(Fault memory|Info memory|Permanent) \((\d+)\)$/.exec(s))) return ({'Fault memory':'Ошибки','Info memory':'Инфо','Permanent':'Постоянные'}[m[1]]) + ' (' + m[2] + ')';
    if (/^\d+ (?:faults?|info|permanent)(?:, \d+ (?:info|permanent))*$/.test(s))
        return s.split(', ').map(v => v.replace(/ faults?$/, ' ош.').replace(/ info$/, ' инф.').replace(/ permanent$/, ' пост.')).join(', ');
    if ((m = /^(.+ \([A-Z0-9]+\)) +\. +(.+?) +\. +(-\d+ score|no effect on the score)$/.exec(s)))
        return t(m[1]) + ' · ' + t(m[2]) + ' · ' + (m[3][0] === '-' ? 'Оценка ' + m[3].split(' ')[0] : 'Без влияния на оценку');
    if ((m = /^seen (once|\d+ times), (.*?)(?:, ([\d ]+ (?:km|mi)))?$/.exec(s)))
        return 'Срабатываний ' + (parseInt(m[1], 10) || 1) + (m[2] ? ' · ' + t(m[2]) : '') + (m[3] ? ' · ' + measurement(m[3]) : '');
    if ((m = /^(This|Last) drive: (\d+) min, (\d+) readings, compared in like conditions$/.exec(s)))
        return (m[1] === 'This' ? 'Текущая' : 'Последняя') + ' поездка · ' + m[2] + ' мин · ' + count(m[3], 'замер', 'замера', 'замеров') + ' в сходных условиях';
    if ((m = /^(\d+) times? this drive, up to (.+) off$/.exec(s))) return 'Случаев за поездку ' + m[1] + ' · До ' + decimal(measurement(m[2])).replace('rad/s²','рад/с²');
    if ((m = /^The (front|rear) (left|right) tyre loses pressure while the others hold \((.+) this drive\):/.exec(s)))
        return t(m[1][0].toUpperCase() + m[1].slice(1) + ' ' + m[2]) + ' шина теряет давление быстрее остальных. Разница за поездку ' + decimal(measurement(m[3])) + '. Проверьте шину и вентиль.';
    if ((m = /^Cylinder (\d+) runs rougher than the others(.*)$/.exec(s)))
        return 'Цилиндр ' + m[1] + ' работает неровно' + m[2].replace('at idle','на холостом ходу').replace('below 2 000 rpm','до 2 000 об/мин').replace('2 000 to 3 500 rpm','при 2 000–3 500 об/мин').replace('above 3 500 rpm','выше 3 500 об/мин').replace('part load','частичная нагрузка').replace('light load','малая нагрузка').replace('high load','высокая нагрузка');
    if ((m = /^(today|yesterday|\d+ (?:days?|weeks?|months?) ago), (\d+:\d+|\d+ min)$/.exec(s))) return t(m[1]) + ' · ' + measurement(m[2]);
    if ((m = /^Misfires, 90 days: (\d+)\. (.*)$/i.exec(s))) {
        const p = /^Mostly cylinder (\d+)/.exec(m[2]);
        return 'Пропусков за 90 дней — ' + m[1] + '. ' + (p ? 'Чаще в цилиндре ' + p[1] + '. Проверьте свечу и катушку.' :
            /too few/i.test(m[2]) ? 'Мало данных для вывода.' : /spread/i.test(m[2]) ? 'Распределены по разным цилиндрам.' : 'Пропусков нет.');
    }
    if ((m = /^(Misfire|Knock control|Running lean|Running rich|Rough running|Fuel rail low|Running hot)(?:, cylinder (\d+))?(?:, (\d+) times)?(?:, ([-\d.]+) ° back)?$/.exec(s)) && (m[2] || m[3] || m[4]))
        return (m[1] === 'Misfire' ? 'Пропуск' : m[1] === 'Knock control' ? 'Коррекция УОЗ' : t(m[1])) + (m[2] ? ' · Цил. ' + m[2] : '') + (m[3] ? ' × ' + m[3] : '') + (m[4] ? ' ' + decimal(m[4]) + '°' : '');
    if (/^[\d ]+ rpm, /.test(s) && /% load|, gear \d|, coolant /.test(s))
        return measurement(s).replace(' load','').replace('gear ', 'пер. ').replace('reverse','задний ход').replace('coolant ', 'ОЖ ');
    return null;
}
// Exhaust stores rules in the upstream format. Localize the composed display strings,
// including units, without changing names, conditions, hysteresis or stored data.
function exhaustText(s) {
    let m;
    const value = v => measurement(v).replace(/(\d)\.(\d)/g,'$1,$2').replace(/\bg\b/g,'г').replace(/\bmbar\b/g,'мбар');
    if ((m = /^soot ([\d.]+ g), burning$/.exec(s))) return 'Сажа ' + value(m[1]) + ' · Идёт прожиг';
    if ((m = /^filter at (.+? °[CF])(?:, soot burning off: (.+ g) to (.+ g))?$/.exec(s)))
        return 'Фильтр ' + m[1] + (m[2] ? ' · При прожиге масса сажи снизилась с ' + value(m[2]) + ' до ' + value(m[3]) : '');
    if ((m = /^(.+ g|--), (.+) g a minute$/.exec(s))) return value(m[1]) + ' · ' + value(m[2]) + ' г/мин';
    if ((m = /^and in (.+) \(remove\)$/.exec(s))) return 'В режиме ' + m[1] + ' · Убрать';
    if ((m = /^(-?\d+) starts?$/.exec(s))) return count(m[1], 'пуск', 'пуска', 'пусков');
    if ((m = /^(\d+ (?:weeks?|days?) ago), cut short$/.exec(s))) return t(m[1]) + ' · Прервано';
    if ((m = /^back after it drops (.+) rpm \(no flapping\)$/.exec(s))) return 'Возврат при снижении на ' + m[1] + ' об/мин, чтобы заслонка не дёргалась';
    if ((m = /^(\d+) more rules?$/.exec(s))) return 'Ещё ' + count(m[1], 'правило', 'правила', 'правил');
    if ((m = /^(?:(\d+) on, )?every rule and Add a rule are on All rules$/.exec(s)))
        return (m[1] ? 'Включено ' + m[1] + '. ' : '') + 'Настройка и добавление в разделе «Все правила»';
    if ((m = /^(.*?)(, waits until the car is on|, the car reads it at (\d+) %|, demo)$/.exec(s)))
        return t(m[1]) + (m[3] ? ' · Положение ' + m[3] + ' %' : m[2] === ', demo' ? ' · Демо' : ' · Ожидание включения зажигания');
    if ((m = /^by rule: (.+)$/.exec(s))) return 'По правилу «' + t(m[1]) + '»';
    if ((m = /^above (.+) rpm: the car has it$/.exec(s))) return 'Свыше ' + m[1] + ' об/мин · Штатное управление';
    if ((m = /^Flap log: (\d+:\d+) (open|close|car)(?:, (.+))?$/.exec(s)))
        return 'Журнал · ' + m[1] + ' · ' + t(m[2].toUpperCase()) + (m[3] ? ' · ' + t(m[3]) : '');
    if ((m = /^(\d+) of (\d+) ready$/.exec(s))) return 'Выполнено ' + m[1] + ' из ' + m[2];
    if ((m = /^(active now: )?(Open|Close|Car decides) (.+?)(?: \((left|right) flap\))?$/.exec(s))) {
        const condition = c => {
            if (c.startsWith('from ')) return t(c.slice(5));
            if (c.startsWith('in ')) return 'режим ' + c.slice(3);
            const threshold = /^(while the coolant is |while the exhaust is |when the load is )?(above|below) ([-\d ]+) (\S+), back (?:below|above) ([-\d ]+)$/.exec(c);
            if (threshold) {
                const name = {'while the coolant is ':'ОЖ ', 'while the exhaust is ':'выхлоп ', 'when the load is ':'нагрузка '}[threshold[1]] || '';
                const unit = ' ' + value(threshold[4]), up = threshold[2] === 'above';
                return name + (up ? '> ' : '< ') + threshold[3] + unit + '. Отмена ' + (up ? '< ' : '> ') + threshold[5] + unit;
            }
            return value(c).replace('when the load is ', 'нагрузка ').replace('while the coolant is ', 'ОЖ ')
                .replace('while the exhaust is ', 'выхлоп ').replace(/(\d+)(?:st|nd|rd|th) gear/, '$1-й передачи')
                .replace(/, back (above|below) ([\d ]+)$/, ' · Отмена $1 $2')
                .replace(/\babove\b/g,'выше').replace(/\bbelow\b/g,'ниже');
        };
        if (/^(from |in |when the |while the |above |below )/.test(m[3]))
            return (m[1] ? 'Действует · ' : '') + (m[4] ? (m[4] === 'left' ? 'Слева' : 'Справа') + ' · ' : '') +
                (m[2] === 'Car decides' ? 'Штатно' : t(m[2])) + ' · ' + m[3].split(', and ').map(condition).join(' и ');
    }
    if ((m = /^(Coolant |Exhaust |Load )?(above|below) (.+)$/i.exec(s)))
        return (m[1] ? ({'Coolant ':'ОЖ', 'Exhaust ':'Выхлоп','Load ':'Нагрузка'}[m[1]] || '') + ' ' + m[2] : m[2])
            .replace(/above/i, m[1] ? 'выше' : 'Выше').replace(/below/i, m[1] ? 'ниже' : 'Ниже') + ' ' +
            value(m[3]).replace(/(\d+)(?:st|nd|rd|th) gear/, '$1-й передачи');
    if ((m = /^back after it (drops|rises) (.+) \(no flapping\)$/.exec(s)))
        return 'Отмена при ' + (m[1] === 'drops' ? 'снижении' : 'росте') + ' на ' + value(m[2]);
    if ((m = /^(\d+)(?:st|nd|rd|th)$/.exec(s))) return m[1] + '-я';
    if ((m = /^Engine load (\d+ %)$/.exec(s))) return 'Нагрузка ' + m[1];
    if ((m = /^([\d ]+ rpm), (\d+)(?:st|nd|rd|th) gear$/.exec(s))) return value(m[1]) + ' · ' + m[2] + '-я передача';
    if ((m = /^coolant (.+ °[CF])$/.exec(s))) return 'ОЖ ' + m[1];
    if ((m = /^engine unit: (\d+) answers?$/.exec(s))) return 'По данным блока двигателя · ' + m[1];
    if ((m = /^pressure across it ([-\d]+) mbar(?:, bank 2 ([-\d]+) mbar)?$/.exec(s)))
        return 'Перепад давления ' + m[1] + (m[2] ? ' / ' + m[2] : '') + ' мбар';
    if ((m = /^([-\d.]+) g soot$/.exec(s))) return value(m[1]) + ' г сажи';
    if (/^(?:soot |ash )[\d.]+ g/.test(s))
        return value(s).replace('soot ', 'Сажа ').replace('ash ', 'Зола ').replace(/ +[.,] +/g,' · ');
    if ((m = /^([\d.]+) g(?: now)?$/.exec(s))) return value(m[1]) + ' г';
    if ((m = /^(\d+)k( (?:km|mi))?$/.exec(s))) return m[1] + ' тыс.' + value(m[2] || '');
    if ((m = /^(\d+) this week$/.exec(s))) return 'За неделю — ' + m[1];
    if ((m = /^this morning, outside (.+)$/.exec(s))) return 'Утром · На улице ' + m[1];
    if ((m = /^The longest this week: (\d+) min\./.exec(s))) return 'Самая долгая поездка за неделю — ' + m[1] + ' мин. Для регенерации полезны 15–20 мин при оборотах выше 2 000 об/мин.';
    if ((m = /^every (\d+) days(?:, about (.+))?$/.exec(s))) return 'Раз в ' + count(m[1], 'день', 'дня', 'дней') + (m[2] ? ' · около ' + value(m[2]) : '');
    if ((m = /^(today|yesterday|\d+ (?:days?|weeks?) ago), (.+ (?:km|mi)) ago$/.exec(s)))
        return t(m[1]).replace(' назад','') + ' · ' + value(m[2]);
    if ((m = /^(today|yesterday|\d+ (?:days?|weeks?) ago), (.+)$/.exec(s))) {
        const detail = m[2] === 'with the app closed' ? 'Приложение было закрыто' :
            value(m[2]).replace(' ago',' назад').replace(' % to ', '–').replace(' г to ', '–');
        return t(m[1]) + ' · ' + detail;
    }
    if ((m = /^(.*?)( ago)?, (counted by the car|by the car's own average)$/.exec(s)))
        return value(m[1]).replace('about ', 'около ').replace('due', 'Пора') + (m[2] ? ' назад' : '') + ' · По данным авто';
    if ((m = /^(?:Now (.+)\. )?Sport opens the flap on most cars and holds the gears longer, so the engine revs higher$/.exec(s)))
        return (m[1] ? 'Сейчас ' + m[1] + '. ' : '') + 'В режиме Sport заслонка обычно открывается, а коробка позже повышает передачу.';
    return null;
}
// These labels are assembled from live readings. Match the complete label,
// before the generic dictionary can split it into unrelated words.
function datalogText(s) {
    let m;
    if ((m = /^Session, (\d+) laps?$/.exec(s))) return 'Заезд · ' + count(m[1], 'круг', 'круга', 'кругов');
    if ((m = /^could be (.+) with your best sectors$/.exec(s))) return 'По лучшим секторам · ' + m[1];
    if ((m = /^Ready\. A slide counts from (.+?)\. Only on a closed course\.$/.exec(s))) return 'Учёт заноса от ' + m[1] + '. Только на закрытой трассе.';
    if ((m = /^Dyno sheet: pull in (\d+)(?:st|nd|rd|th) gear, (.+)$/.exec(s))) return 'Замер на ' + m[1] + '-й передаче · ' + t(m[2]);
    if ((m = /^(today|yesterday)[, ]+(\d\d?:\d\d)(?: (Large g|Hard brake|Full throttle|Manual))?$/i.exec(s)))
        return (/^today/i.test(m[1]) ? 'Сегодня' : 'Вчера') + ', ' + m[2] + (m[3] ? ' · ' + t(m[3]) : '');
    if ((m = /^(\d+) runs?, (.+?), air (.+?), (.+)$/.exec(s))) return count(m[1], 'заезд','заезда','заездов') + ' · ' + measurement(m[2] + ' · ' + m[3] + ' · ' + m[4]);
    if ((m = /^The newest (\d+) of (\d+)\. Tap a run to open it, A and B to compare/.exec(s))) return 'Последние ' + m[1] + ' из ' + m[2] + '. Нажмите на заезд для просмотра. Для сравнения выберите A и B.';
    if ((m = /^Run (\d+), (.+)$/.exec(s))) return 'Заезд ' + m[1] + ' · ' + m[2];
    if ((m = /^Runs, (.+)$/.exec(s))) return 'Заезды · ' + t(m[1]);
    if ((m = /^Last run, (.+)$/.exec(s))) return 'Последний заезд · ' + measurement(m[1]);
    if ((m = /^RUNNING (.+)$/.exec(s))) return 'ИДЁТ ЗАЕЗД · ' + measurement(m[1]);
    if ((m = /^you (.+), the car (.+)$/.exec(s))) return 'Водитель ' + measurement(m[1]) + ' · Авто ' + measurement(m[2]);
    if ((m = /^([\d.]+ s) +flat +([\d.]+ s)$/.exec(s))) return measurement(m[1] + ' · без уклона ' + m[2]);
    if ((m = /^([\d.]+ %) (uphill|downhill) \((.+)\), flat (.+)$/.exec(s))) return (m[2] === 'uphill' ? 'Подъём ' : 'Спуск ') + m[1] + ' (' + measurement(m[3]) + ') · Без уклона ' + measurement(m[4]);
    if ((m = /^the air explains (.+) of (.+)$/.exec(s))) return 'Влияние воздуха ' + measurement(m[1]) + ' · Разница ' + measurement(m[2]);
    if ((m = /^(?:in standard air|corrected): (.+)$/.exec(s))) return 'С поправкой на воздух · ' + measurement(m[1]);
    if ((m = /^(\d+) to (\d+) (km\/h|mph)$/.exec(s))) return m[1] + '–' + m[2] + ' ' + units[m[3]];
    if ((m = /^top (.+), brake (.+), boost (.+)$/.exec(s))) return measurement('Пик ' + m[1] + ' · Торможение ' + m[2] + ' · Наддув ' + m[3]);
    if ((m = /^Replay, (.+)$/.exec(s))) return 'Повтор · ' + m[1];
    if ((m = /^([\d.-]+ s) from the event$/.exec(s))) return 'От события · ' + measurement(m[1]);
    if ((m = /^(\d+°) (right|left) +([\d.]+ s) +([\d.]+ (?:m|ft)) +(\d+) changes? of side$/.exec(s)))
        return m[1] + (m[2] === 'right' ? ' вправо' : ' влево') + ' · ' + measurement(m[3] + ' · ' + m[4]) + ' · Смен направления ' + m[5];
    if ((m = /^(\d+) (kW|hp|Nm|lb-ft) at ([\d ]+) rpm(, corrected)?(, est\.)?$/.exec(s)))
        return measurement(m[1] + ' ' + m[2] + ' при ' + m[3] + ' rpm') + (m[4] ? ' · с поправкой' : '') + (m[5] ? ' · оценка' : '');
    if ((m = /^From (\d+) hard pulls?, (.+) at full throttle$/.exec(s))) return 'Разгонов под нагрузкой ' + m[1] + ' · Полный газ ' + measurement(m[2]);
    if ((m = /^Upgrade first: (.+)$/.exec(s))) return 'В первую очередь · ' + t(m[1]);
    if ((m = /^density alt\. (.+)$/.exec(s))) return 'Высота по плотности воздуха · ' + measurement(m[1]);
    if ((m = /^bar, target (.+)$/.exec(s))) return 'бар · цель ' + m[1];
    if ((m = /^(after filter|before throttle), (.+) vs outside$/.exec(s))) return (m[1] === 'after filter' ? 'После фильтра' : 'До дросселя') + ' · ' + m[2] + ' к наружной';
    if ((m = /^(.+) over intake$/.exec(s))) return m[1] + ' к температуре на впуске';
    if ((m = /^Up to (.+) over outside\.$/.exec(s))) return 'Выше наружной температуры на ' + m[1] + ' или меньше.';
    if ((m = /^peak last run (.+)$/.exec(s))) return 'Пик заезда · ' + measurement(m[1]);
    if ((m = /^actuator (.+)$/.exec(s))) return 'Привод · ' + m[1];
    if ((m = /^wastegate (.+) open$/.exec(s))) return 'Перепускной клапан открыт на ' + m[1];
    if ((m = /^target (.+? °[CF]) +thermostat (.+?) +fan (.+)$/.exec(s))) return 'Цель ' + m[1] + ' · Термостат ' + m[2] + ' · Вентилятор ' + measurement(m[3]);
    if ((m = /^(engine oil|gearbox oil|coolant) ([-\d]+ °[CF])$/.exec(s))) return ({'engine oil':'Масло ДВС','gearbox oil':'Масло АКПП',coolant:'ОЖ'})[m[1]] + ' ' + m[2];
    if ((m = /^Front (.+), rear (.+)$/.exec(s))) return measurement('Передняя ось ' + m[1] + ' · Задняя ' + m[2]);
    if ((m = /^Front minus rear: (.+)$/.exec(s))) return 'Разница скоростей осей · ' + measurement(m[1]);
    if ((m = /^Transfer case: (.+)$/.exec(s))) return 'Раздаточная коробка · ' + m[1];
    if ((m = /^To fill up to (E\d+)$/.exec(s))) return 'Заправка до ' + m[1];
    if ((m = /^Mix after: (E\d+)$/.exec(s))) return 'После заправки · ' + m[1];
    if ((m = /^Set (\d+)$/.exec(s))) return 'Набор ' + m[1];
    if ((m = /^Oil ready from (.+?), hot over (.+?)\. The exhaust gas line/.exec(s))) return 'Масло прогрето от ' + m[1] + ', горячее — выше ' + m[2] + '. Температура выхлопа доступна при наличии датчика.';
    if ((m = /^Cold oil is thick .*?: (\d+) rpm on a petrol, (\d+) rpm on a diesel\. It climbs with the engine oil from (.+?) and with the gearbox oil from (.+?);.+?(\d+) rpm under it/.exec(s)))
        return 'На холодном масле предел ниже. Для бензинового двигателя — ' + m[1] + ' об/мин, для дизеля — ' + m[2] + ' об/мин. Порог растёт по мере прогрева масла двигателя (' + t(m[3]) + ') и коробки (' + t(m[4]) + '). Учитывается меньшее из двух ограничений. Подсказка появляется за ' + m[5] + ' об/мин до предела.';
    if ((m = /^Each part from cold to warm: engine oil (.+?), coolant (.+?), gearbox oil (.+?)\./.exec(s))) return 'Диапазон прогрева масла двигателя ' + t(m[1]) + ', ОЖ ' + t(m[2]) + ', масла коробки ' + t(m[3]) + '.';
    if ((m = /^Ready from (.+?), normal up to (.+? °[CF])(?:, too hot over (.+? °[CF]))?\./.exec(s)))
        return 'Прогрето от ' + m[1] + ', норма до ' + m[2] + '.' + (m[3] ? ' Перегрев выше ' + m[3] + '.' : ' Для МКПП показаний нет.');
    if ((m = /^The newest (\d+) runs are kept on the head unit\.$/.exec(s))) return 'В памяти iDrive хранятся последние ' + count(m[1],'заезд','заезда','заездов') + '.';
    if ((m = /^Target from your Settings: (.+?) (hot|cold)\. The car sends/.exec(s))) return 'Целевое давление ' + measurement(m[1]) + (m[2] === 'hot' ? ' после прогрева.' : ' на холодных шинах.') + ' Данные датчиков шин обновляются примерно раз в минуту.';
    if ((m = /^Closed while boost builds, opens at (.+?) to hold the target/.exec(s))) return 'При росте наддува клапан закрыт. Для поддержания давления открывается при ' + measurement(m[1]) + '. На холостом ходу полностью открыт.';
    return null;
}
function electricText(s) {
    let m;
    if ((m = /^learned from your driving, (.+) to (.+) km$/.exec(s))) return 'По вашим поездкам · ' + m[1] + '–' + m[2] + ' км';
    if ((m = /^(\d+) charges?, (.+)$/.exec(s))) return count(m[1],'зарядка','зарядки','зарядок') + ' · ' + m[2];
    if ((m = /^(.+ kWh), (\d+) drives?$/.exec(s))) return measurement(m[1]) + ' · ' + count(m[2],'поездка','поездки','поездок');
    if ((m = /^(.+ kWh), regen (.+ kWh)$/.exec(s))) return measurement(m[1] + ' · Рекуперация ' + m[2]);
    if ((m = /^(\d+ min) to (\d+ %), (.+)$/.exec(s))) return measurement(m[1]) + ' до ' + m[2] + ' · ' + measurement(m[3]);
    if ((m = /^(\d+) to (\d+) %$/.exec(s))) return m[1] + '–' + m[2] + ' %';
    if ((m = /^(.+) \(fuel (.+) l\)$/.exec(s))) return m[1] + ' (топливо ' + m[2] + ' л)';
    if ((m = /^(.+ kWh)(?: and (.+) l)? per 100 km, (.+)$/.exec(s))) return measurement(m[1] + (m[2] ? ' и ' + m[2] + ' л' : '') + ' на 100 км · ' + m[3]);
    if ((m = /^Cells: (\d+), spread (.+) mV$/.exec(s))) return 'Ячеек ' + m[1] + ' · Разброс ' + m[2] + ' мВ';
    if ((m = /^lowest (.+) V \(cell (\d+)\), highest (.+) V \(cell (\d+)\)$/.exec(s))) return 'Мин. ' + m[1] + ' В (№ ' + m[2] + ') · Макс. ' + m[3] + ' В (№ ' + m[4] + ')';
    if ((m = /^cells (.+) to (.+ °[CF]), coolant (.+)$/.exec(s))) return 'Ячейки ' + m[1] + '…' + m[2] + ' · ОЖ ' + m[3];
    if ((m = /^oil (.+), coolant (.+); oil (.+), coolant (.+ °[CF])$/.exec(s))) return 'Масло ' + m[1] + ' → ' + m[3] + ', ОЖ ' + m[2] + ' → ' + m[4];
    if ((m = /^peak (.+), average (.+ kW)$/.exec(s))) return 'Пик ' + m[1] + ' · Среднее ' + measurement(m[2]);
    if ((m = /^12 V side (.+) V, (.+) A$/.exec(s))) return 'Сеть 12 В · ' + m[1] + ' В, ' + m[2] + ' А';
    if ((m = /^temperature (.+), (.+) of (.+) Ah$/.exec(s))) return m[1] + ' · ' + m[2] + ' из ' + m[3] + ' А·ч';
    if ((m = /^(.+) A, (.+) kW, (charging|supplying|idle)$/.exec(s))) return m[1] + ' А · ' + m[2] + ' кВт · ' + ({charging:'Заряд',supplying:'Разряд',idle:'Покой'})[m[3]];
    if ((m = /^in \(charging, regen\) (.+)$/.exec(s))) return 'Заряд и рекуперация · ' + measurement(m[1]);
    return null;
}

function formatted(s) {
    if (dict['Datalog RU']) {
        const data = datalogText(s);
        if (data !== null) return data;
    }
    if (dict['Electric RU']) {
        const electric = electricText(s);
        if (electric !== null) return electric;
    }
    if (dict['Show on the HUD']) {
        const busy = /^The HUD is held by (.+): ours comes back when it lets go$/.exec(s);
        if (busy) return 'Проекция занята (' + busy[1] + '). Вывод возобновится автоматически.';
        if (s.startsWith('Speed limits: map of ')) return s.replace('Speed limits: map of ', 'Ограничения скорости · ');
        if (s.startsWith('Fetching the map of ')) return s.replace('Fetching the map of ', 'Загрузка карты · ');
    }
    if (dict['Car illustration']) {
        const exhaust = exhaustText(s);
        if (exhaust !== null) return exhaust;
    }
    if (dict['Per cylinder']) {
        const health = healthText(s);
        if (health !== null) return health;
    }
    let m;
    if ((m = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) (.+)$/.exec(s))) {
        const day = ({Sun:'Вс', Mon:'Пн', Tue:'Вт', Wed:'Ср', Thu:'Чт', Fri:'Пт', Sat:'Сб'})[m[1]];
        const date = /^(\d{1,2}) ([A-Z][a-z]{2})(, [\d:]+)?$/.exec(m[2]);
        if (date) {
            const month = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(date[2]);
            if (month >= 0) return day + ', ' + date[1] + ' ' + months[month] + (date[3] || '');
        }
        if (/^\d+\.\d+\./.test(m[2])) return day + ', ' + measurement(m[2].replace(/(\d)\.(\d+ (?:kWh|l|km))/g, '$1,$2'));
    }
    if ((m = /^(Front|Rear) (left|right) is (.+) (?:below|lower than) the others\.$/.exec(s)))
        return (m[1] === 'Front' ? 'Спереди' : 'Сзади') + (m[2] === 'left' ? ' слева' : ' справа') + ' давление на ' + measurement(m[3]).replace(/(\d)\.(\d)/g, '$1,$2') + ' ниже, чем в остальных шинах.';
    if (/(?:left|over|next|coming up|this month|interval|tyre:|12 V battery:)/.test(s)) {
        const service = serviceText(s);
        if (service != null) return service;
    }
    if ((m = /^about (\d+) % charged$/.exec(s))) return 'Заряд около ' + m[1] + ' %';
    if ((m = /^(\d+) failing now$/.exec(s))) return 'Активных ошибок — ' + m[1];
    if ((m = /^(-?\d+ °[CF]), (warm|warming up)$/.exec(s))) return m[1] + (m[2] === 'warm' ? ' · Масло прогрето' : ' · Прогрев');
    if ((m = /^learning, (.+)$/.exec(s))) return 'Запись трассы · ' + measurement(m[1]);
    if ((m = /^([\d.]+ (?:mi|km)), learned on your first lap$/.exec(s))) return measurement(m[1]) + ' · По первому кругу';
    if ((m = /^lap (\d+)$/i.exec(s))) return 'Круг ' + m[1];
    if ((m = /^(\d+)\s+to\s+(\d+) of (\d+)$/.exec(s))) return m[1] + '–' + m[2] + ' из ' + m[3];
    if ((m = /^(\d+)\s{2,}([A-Za-z].+)$/.exec(s))) return m[1] + '  ' + t(m[2]);
    if ((m = /^([A-Z][a-z]+), (\d+) ([A-Z][a-z]+)$/.exec(s))) {
        const d = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ').indexOf(m[1]);
        const mo = 'January February March April May June July August September October November December'.split(' ').indexOf(m[3]);
        if (d >= 0 && mo >= 0) return weekdays[d] + ', ' + m[2] + ' ' + months[mo];
    }
    if ((m = /^(\d+:\d+) to (\d+:\d+)$/.exec(s))) return m[1] + '–' + m[2];
    if ((m = /^(\d+:\d+), after (.+)$/.exec(s))) return m[1] + ' · ' + measurement(m[2]);
    if ((m = /^(This month: )?(\d+) drives?, (.+)$/.exec(s))) return (m[1] ? 'За месяц · ' : '') +
        count(m[2], 'поездка', 'поездки', 'поездок') + ', ' + measurement(m[3]).replace('about ', 'около ');
    if ((m = /^since (.+?), ([\d.]+) l used, ([\d.]+) l filled$/.exec(s))) return 'С ' + t(m[1]) + ' · Израсходовано ' + m[2] + ' л, залито ' + m[3] + ' л';
    if ((m = /^By month, (km|mi)$/.exec(s))) return 'По месяцам, ' + units[m[1]];
    if ((m = /^ice possible from (.+) down$/i.exec(s))) return 'Возможен гололёд при ' + m[1] + ' и ниже';
    if ((m = /^healthy, charge (.+)$/.exec(s))) return 'В норме · Заряд ' + m[1];
    if ((m = /^fuel ([\d.]+) l$/.exec(s))) return 'Топливо · ' + m[1] + ' л';
    if ((m = /^(-?\d+) to (-?\d+ °[CF])$/.exec(s))) return m[1] + '…' + m[2];
    if ((m = /^Clear (\d+) (faults?|notes?|entries|entry) in (\d+) units?\?$/i.exec(s)))
        return 'Стереть ' + (/^fault/.test(m[2]) ? 'ошибки' : 'записи') + ' (' + m[1] + ')? Блоков выбрано — ' + m[3];
    if ((m = /^Record (\d+), id ([0-9A-F]+)$/.exec(s))) return 'Запись ' + m[1] + ', ID ' + m[2];
    if ((m = /^and (\d+) more records?$/.exec(s))) return 'Ещё ' + count(m[1], 'запись', 'записи', 'записей');
    if ((m = /^(\d+) faults?$/.exec(s))) return count(m[1], 'ошибка', 'ошибки', 'ошибок');
    if ((m = /^([\d ]+) rpm once (the .+)\.$/.exec(s))) return m[1] + ' об/мин после прогрева. ' +
        m[2].replace('the engine oil is at ', 'Масло двигателя — ').replace('the gearbox oil is at ', 'Масло АКПП — ')
            .replace('the coolant is at ', 'ОЖ — ').replace(' and ', ', ') + '.';
    if ((m = /^Warm: the redline, (.+) rpm\.$/.exec(s))) return 'Двигатель прогрет. Красная зона с ' + m[1] + ' об/мин.';
    if ((m = /^(shift|redline) ([\d ]+) rpm( +NO TEMP)?$/.exec(s))) return (m[1] === 'shift' ? 'Переключение ' : 'Красная зона ') + m[2] + ' об/мин' + (m[3] ? ' · Нет данных' : '');
    if ((m = /^(\d+) % warm$/.exec(s))) return 'Прогрев ' + m[1] + ' %';
    if ((m = /^warm at (.+)$/.exec(s))) return 'Порог ' + m[1];
    if ((m = /^(?:Full revs |warm )?in about (\d+) min$/.exec(s))) return 'До прогрева ≈ ' + m[1] + ' мин';
    if ((m = /^(-?[\d.]+ °[CF]) outside, (.+)/.exec(s))) {
        if (/close to freezing/.test(m[2])) return 'На улице ' + m[1] + '. Возможен гололёд на мостах и в тени.';
        if (/at or below/.test(m[2])) return 'На улице ' + m[1] + '. Вода на дороге может замёрзнуть, особенно на мостах и в тени.';
        return 'На улице ' + m[1] + '. Покрытие может быть холоднее воздуха.';
    }
    if ((m = /^(falling|rising), (.+) in (\d+) min$/.exec(s))) return (m[1] === 'falling' ? 'Похолодание ' : 'Потепление ') + m[2] + ' за ' + m[3] + ' мин';
    if ((m = /^Not enough straight driving above (.+) in the last 2 minutes/.exec(s))) return 'За 2 мин недостаточно данных о движении по прямой быстрее ' + measurement(m[1]) + '.';
    if ((m = /^Above the ice line[.] Side wind is not known: it needs straight driving above (.+?)\./.exec(s))) return 'Температура выше порога. Для оценки ветра нужны данные с прямого участка на скорости выше ' + measurement(m[1]) + '. Состояние покрытия неизвестно.';
    if ((m = /^(.+ °[CF]) and falling \((.+) in (\d+) min\)/.exec(s))) return 'Температура снижается и близка к порогу. Сейчас ' + m[1] + ', изменение ' + m[2] + ' за ' + m[3] + ' мин.';
    if ((m = /^Version ([\d.]+)$/.exec(s))) return 'Версия ' + m[1];
    if ((m = /^Saved: (.*)$/.exec(s))) return 'Сохранено — ' + m[1];
    if ((m = /^Continues at ([\d:]+)\.$/.exec(s))) return 'Продолжить с ' + m[1];
    if ((m = /^Nothing found for "(.+)"\.$/.exec(s))) return 'Нет результатов по запросу «' + m[1] + '»';
    if ((m = /^steady, (.+) in (\d+) min$/.exec(s))) return 'Стабильно · ' + m[1] + ' за ' + m[2] + ' мин';
    if ((m = /^([\d.]+) km, (\d+) starts?(?:, (\d+) cold)?$/.exec(s))) return m[1] + ' км · Запусков ' + m[2] + (m[3] ? ', холодных ' + m[3] : '');
    if ((m = /^on, costs (.+), learned$/.exec(s))) return 'Вкл. · Запас хода −' + measurement(m[1]) + ' по статистике';
    if ((m = /^(to|over) (\d+) (km\/h|mph)$/.exec(s))) return (m[1] === 'to' ? 'до ' : 'более ') + m[2] + ' ' + units[m[3]];
    if ((m = /^holds (.+) kWh, (.+) % in (.+)$/.exec(s))) return 'Ёмкость ' + m[1] + ' кВт·ч · ' + m[2] + ' % в ' + m[3];
    if ((m = /^([\d.]+ kWh, [+-]\d+ (?:km|mi)), (\d+) (min|h) ago$/.exec(s))) return measurement(m[1]) + ', ' + m[2] + ' ' + units[m[3]] + ' назад';
    if ((m = /^(\d+) of (\d+) drives this week were under 10 min([.:])/.exec(s))) return 'За неделю ' + m[1] + ' из ' + m[2] + ' поездок короче 10 мин.' + (m[3] === ':' ? ' Фильтр не успевает очищаться.' : '');
    if ((m = /^about (.+), if you drive like the last weeks$/.exec(s))) return '≈ ' + measurement(m[1]) + ' при прежнем темпе';
    if ((m = /^(\d+) (weeks?|days?) ago(, cut short)?$/.exec(s))) return m[1] + (/^week/.test(m[2]) ? ' нед.' : ' дн.') + ' назад' + (m[3] ? ' · Прервано' : '');
    if ((m = /^(\d+) % of about (.+) g$/.exec(s))) return m[1] + ' % от примерно ' + m[2] + ' г';
    if ((m = /^(\d+) % to (\d+) %, (.+)$/.exec(s))) return m[1] + '–' + m[2] + ' %, ' + measurement(m[3]);
    if ((m = /^The last one finished, (.+?)[.](?: (\d+) of the last (\d+) were cut short[.])?$/.exec(s))) return 'Завершена ' + t(m[1]) + (m[2] ? '. Прервано ' + m[2] + ' из ' + m[3] : '');
    if ((m = /^Catalyst working after (.+?) \(about (.+?)\)\./.exec(s))) return 'Катализатор прогрелся за ' + measurement(m[1]) + ' (≈ ' + m[2] + '). До прогрева смесь богаче, а звук громче.';
    if ((m = /^(\d+) regenerations(?:, every (\d+) days)?\.(?: Ash grows about (.+) g per 1 000 (km|mi)[.])?$/.exec(s))) return 'Регенераций — ' + m[1] + (m[2] ? ' · Каждые ' + m[2] + ' дн.' : '') + (m[3] ? ' · Зола +' + m[3] + ' г на 1 000 ' + units[m[4]] : '');
    if ((m = /^ice line (.+)$/.exec(s))) return 'Порог ' + m[1];
    if ((m = /^steering corrections \+\/- (.+) deg$/.exec(s))) return 'Подруливание ±' + m[1] + '°';
    if ((m = /^straight, (.+) and more$/.exec(s))) return 'По прямой от ' + measurement(m[1]);
    if ((m = /^load (\d+) %$/.exec(s))) return 'Заполнение ' + m[1] + ' %';
    if ((m = /^soot ([\d.]+) g[ .,]+ash ([\d.]+) g(.*)$/.exec(s))) return 'Сажа ' + m[1] + ' г · Зола ' + m[2] + ' г' + m[3];
    if ((m = /^(?:next one in )?about (\d+) % more load$/.exec(s))) return 'До регенерации ещё около ' + m[1] + ' %';
    if ((m = /^engine starts at (.+)$/.exec(s))) return 'Запуск ДВС при ' + m[1];
    if ((m = /^estimate for (.+), (.+) to (.+) km$/.exec(s))) return 'При ' + m[1] + ' ≈ ' + m[2] + '–' + m[3] + ' км';
    if ((m = /^of (.+) kWh full, health (.+)$/.exec(s))) return 'Из ' + m[1] + ' кВт·ч · Остаточная ёмкость ' + m[2];
    if ((m = /^(\S+) of (.+) km, (\d+) engine starts?$/.exec(s))) return m[1] + ' из ' + m[2] + ' км · Запусков ДВС — ' + m[3];
    if ((m = /^used (.+), to the climate (.+) kWh, peak (.+) kW$/.exec(s))) return 'Расход ' + m[1] + ', климат ' + m[2] + ' кВт·ч · Пик ' + m[3] + ' кВт';
    if ((m = /^worth (.+) km of range, peak (.+) kW$/.exec(s))) return 'Запас хода +' + m[1] + ' км · Пик ' + m[2] + ' кВт';
    if ((m = /^holds (.+) kWh$/.exec(s))) return 'Ёмкость ' + m[1] + ' кВт·ч';
    if (/^(?:about )?[-+−<~\d. ]+(?:km|km\/h|mi|rpm|l|l\/100 km|kWh|kW|h|min|s|ms|m|px|V|bar|deg|mph|fps)(?: \d+ min)?$/.test(s)) return measurement(s.replace(/^about /, 'около '));
    return null;
}

function paint(s) {
    if (/^(Based on|Markov \(Paget96\)|github\.com|https?:|@)/.test(s)) return s;
    if (language === 'ru') {
        if (s.indexOf('\n') >= 0) return s.split('\n').map(t).join('\n');
        const line = formatted(s);
        if (line !== null) return line;
    }
    if (Object.prototype.hasOwnProperty.call(dict, s)) return dict[s];
    const clean = compact(s);
    const exact = folded[clean.toLowerCase()];
    if (exact) return clean.length > 2 && clean === clean.toUpperCase() && /[A-Z]/.test(clean) ? exact.toUpperCase() : exact;
    // Do not touch already translated lines, URLs, codes, colour values or punctuation.
    if (language === 'ru' && /\d/.test(s) && measurement(s) !== s && !/[a-zA-Z]{3,}/.test(measurement(s))) return measurement(s);
    if (!/[a-zA-Z]{2}/.test(s) || /[А-яЁё]|github\.com|https?:|^#|^@/.test(s)) return s;
    if (/^[A-Z\d_-]+$/.test(s)) return s;
    const result = clean.replace(re, (_, lead, word) => lead + folded[word.toLowerCase()]);
    return clean === clean.toUpperCase() && /[A-Z]/.test(clean) ? result.toUpperCase() : result;
}
function t(value) {
    const s = String(value == null ? '' : value);
    if (!keys.length || !s || !/[A-Za-zÀ-ž]/.test(s)) return s;
    if (localizedValues.has(s) && !Object.prototype.hasOwnProperty.call(dict, s)) return s;
    if (cache.has(s)) return cache.get(s);
    const out = paint(s);
    if (cache.size >= 512) cache.clear();
    cache.set(s, out);
    return out;
}
module.exports = { t, plural, PLURAL_RULES, dict, getLanguage };
