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
const units = { 'km/h':'км/ч', 'l/100 km':'л/100 км', 'kWh/100 km':'кВт·ч/100 км', 'km':'км', 'm':'м', 'min':'мин', 'h':'ч', 's':'с', 'ms':'мс', 'l':'л', 'V':'В', 'rpm':'об/мин', 'bar':'бар', 'hPa':'гПа', 'kWh':'кВт·ч', 'kW':'кВт', 'hp':'л. с.', 'Nm':'Н·м', 'px':'пикс.', 'deg':'°', 'fps':'кадр/с', 'g':'г', 'kg':'кг', 'mi':'мили', 'mph':'миль/ч' };
function measurement(s) {
    return s.replace(/\b(?:kWh\/100 km|l\/100 km|km\/h|km|mi|mph|kWh|kW|Nm|hPa|bar|rpm|ms|min|kg|px|deg|fps|hp)\b|(\d\s+)([hmVsl])\b/g,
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
function formatted(s) {
    let m;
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
    if ((m = /^(\d+) % of about (.+) g$/.exec(s))) return m[1] + ' % от ≈ ' + m[2] + ' г';
    if ((m = /^(\d+) % to (\d+) %, (.+)$/.exec(s))) return m[1] + '–' + m[2] + ' %, ' + measurement(m[3]);
    if ((m = /^The last one finished, (.+?)[.](?: (\d+) of the last (\d+) were cut short[.])?$/.exec(s))) return 'Завершена ' + t(m[1]) + (m[2] ? '. Прервано ' + m[2] + ' из ' + m[3] : '');
    if ((m = /^Catalyst working after (.+?) \(about (.+?)\)\./.exec(s))) return 'Катализатор прогрелся за ' + measurement(m[1]) + ' (≈ ' + m[2] + '). До прогрева смесь богаче, а звук громче.';
    if ((m = /^(\d+) regenerations(?:, every (\d+) days)?\.(?: Ash grows about (.+) g per 1 000 (km|mi)[.])?$/.exec(s))) return 'Регенераций — ' + m[1] + (m[2] ? ' · Каждые ' + m[2] + ' дн.' : '') + (m[3] ? ' · Зола +' + m[3] + ' г на 1 000 ' + units[m[4]] : '');
    if ((m = /^ice line (.+)$/.exec(s))) return 'Порог ' + m[1];
    if ((m = /^steering corrections \+\/- (.+) deg$/.exec(s))) return 'Подруливание ±' + m[1] + '°';
    if ((m = /^straight, (.+) and more$/.exec(s))) return 'По прямой от ' + measurement(m[1]);
    if ((m = /^load (\d+) %$/.exec(s))) return 'Заполнение ' + m[1] + ' %';
    if ((m = /^soot ([\d.]+) g[ .,]+ash ([\d.]+) g(.*)$/.exec(s))) return 'Сажа ' + m[1] + ' г · Зола ' + m[2] + ' г' + m[3];
    if ((m = /^(?:next one in )?about (\d+) % more load$/.exec(s))) return 'До регенерации ещё ≈ ' + m[1] + ' %';
    if ((m = /^Close while the coolant is below (.+), back above (.+)$/.exec(s))) return 'Закрыть при температуре ОЖ ниже ' + m[1] + ', вернуть выше ' + m[2] + '°';
    if ((m = /^Open above (.+) rpm, back below (.+)$/.exec(s))) return 'Открыть выше ' + m[1] + ' об/мин, вернуть ниже ' + m[2];
    if ((m = /^Open when the load is above (.+) %, back below (.+)$/.exec(s))) return 'Открыть при нагрузке свыше ' + m[1] + ' %, вернуть при снижении до ' + m[2] + ' %';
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
