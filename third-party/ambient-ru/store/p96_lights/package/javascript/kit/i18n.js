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
Object.keys(dict).forEach(k => { folded[compact(k).toLowerCase()] = dict[k].trim(); });
const keys = Object.keys(folded).filter(k => k.length > 1 && k.length < 165 && k.indexOf('|') < 0);
const re = new RegExp('(^|[^a-zA-Z_])(' + keys.sort((a,b) => b.length-a.length).map(escape).join('|') + ')(?=$|[^a-zA-Z_])', 'gi');
// Translate the complete reading status before "about" can match the About menu.
// Preserve all addresses, raw values, refusal codes and times.
function readingStatus(s) {
    let m;
    if ((m = /^(.+): searching(?: at ([\dA-F]+))?, the range ([\dA-F]+) to ([\dA-F]+)$/.exec(s)))
        return t(m[1]) + ' · Поиск' + (m[2] ? ' по адресу ' + m[2] : '') + ' · Диапазон ' + m[3] + '–' + m[4];
    if ((m = /^(.+): (starting|asking which software it has|reading again the records found before)(?:, now ([\dA-F]+))?$/.exec(s)))
        return t(m[1]) + ' · ' + t(m[2]) + (m[3] ? ' · ' + m[3] : '');
    if ((m = /^All four units: (\d+) %, (\d+) records found, (.+)$/.exec(s))) {
        const eta = m[3].replace(/ left at most$/, '');
        const time = eta === 'working out how long it takes' ? 'Расчёт времени' :
            eta === 'less than a minute' ? 'Осталось меньше минуты' :
            'Осталось до ' + eta.replace(/^about /, '').replace(/\bh\b/g, 'ч').replace(/\bmin\b/g, 'мин');
        return 'Все блоки · ' + m[1] + ' % · Найдено записей — ' + m[2] + ' · ' + time;
    }
    if ((m = /^(Searching|Reading|Asking), (\d+) %, (\d+) found$/.exec(s)))
        return ({Searching:'Поиск', Reading:'Чтение', Asking:'Запрос'})[m[1]] + ' · ' + m[2] + ' % · Найдено ' + m[3];
    if ((m = /^Done, (\d+) found$/.exec(s))) return 'Готово · Найдено ' + m[1];
    if ((m = /^(Done|So far): (\d+) records read(, kept in the app)?$/.exec(s)))
        return (m[1] === 'Done' ? 'Готово' : 'Пока') + ' · Прочитано записей — ' + m[2] + (m[3] ? ' · Сохранено в приложении' : '');
    if ((m = /^(?:(.+): )?(\d+) records( \(extended session\))?(?:, refused (.+?))?(?:, (\d+) silent)?$/.exec(s)))
        return (m[1] ? t(m[1]) + ' · ' : '') + 'Записей — ' + m[2] + (m[3] ? ' (расширенный сеанс)' : '') +
            (m[4] ? ' · Отказы ' + m[4].replace(/ x /g, ' × ') : '') + (m[5] ? ' · Без ответа ' + m[5] : '');
    if ((m = /^(.+): not read yet, (.+)$/.exec(s))) return t(m[1]) + ' · Ещё не прочитано · ' + t(m[2]);
    if ((m = /^(.+): no answer( \(.+\))?$/.exec(s))) return t(m[1]) + ' · Нет ответа' + (m[2] || '');
    if ((m = /^(.+) ([\dA-F]{4}), (byte|bytes) (.+)$/.exec(s)))
        return t(m[1]) + ' ' + m[2] + ' · ' + (m[3] === 'byte' ? 'Байт ' : 'Байты ') + m[4].replace(/ to /g, ' → ').replace(/ and (\d+) more$/, ' и ещё $1');
    if ((m = /^and (\d+) more, in the app's log$/.exec(s))) return 'Ещё ' + m[1] + ' в журнале приложения';
    return null;
}
function paint(s) {
    if (/^(Based on|Markov \(Paget96\)|github\.com|https?:|@)/.test(s)) return s;
    if (Object.prototype.hasOwnProperty.call(dict, s)) return dict[s];
    if (/^Version \d+\.\d+\.\d+$/.test(s)) return 'Версия ' + s.slice(8);
    if (dict['All four units:'] || dict['Body controller']) {
        const status = readingStatus(s);
        if (status !== null) return status;
    }
    const clean = compact(s);
    const exact = folded[clean.toLowerCase()];
    if (exact) return clean.length > 2 && clean === clean.toUpperCase() && /[A-Z]/.test(clean) ? exact.toUpperCase() : exact;
    // Do not touch already translated lines, URLs, codes, colour values or punctuation.
    if (!/[a-zA-Z]{2}/.test(s) || /[А-яЁё]|github\.com|https?:|^#|^@/.test(s)) return s;
    if (/^In the car now: \d+\s*\.\s*\d+ lights? found$/i.test(s))
        return s.replace(/^In the car now: (\d+)\s*\.\s*(\d+) lights? found$/i, 'Схема BMW $1 · Найдено модулей — $2');
    if (/^\d+ lights? found$/.test(s)) return 'Найдено модулей — ' + parseInt(s, 10);
    if (/^(Left|Right) headlight, channel \d+$/.test(s))
        return (s[0] === 'L' ? 'Левая' : 'Правая') + ' фара, канал ' + s.match(/\d+$/)[0];
    if (/^(Sequence|Light show|Strobe) not started: the lights rest \d+ s more$/.test(s))
        return 'Запуск отменён. До остывания ламп ещё ' + s.match(/\d+/)[0] + ' с';
    const change = /^Last change, (.+?): its colour sent to the lights$/.exec(s);
    if (change) return 'Режим ' + change[1] + '. Цвет передан модулям';
    if (/^In the car now: colour \d+ of its menu$/.test(s)) return 'Сейчас выбрана схема ' + s.match(/\d+/)[0];
    if (/^Back to colour \d+$/.test(s)) return 'Вернуть схему ' + s.match(/\d+/)[0];
    if (/^pull \d+, quickly$/i.test(s)) return 'Быстрых движений рычага — ' + s.match(/\d+/)[0];
    if (/^\d+ ms$/.test(s)) return s.replace(' ms', ' мс');
    if (/^\d+ modules$/.test(s)) return 'Модулей — ' + parseInt(s,10);
    if (/^[A-Z\d_-]+$/.test(s)) return s;
    const result = clean.replace(re, (_, lead, word) => lead + folded[word.toLowerCase()]);
    return clean === clean.toUpperCase() && /[A-Z]/.test(clean) ? result.toUpperCase() : result;
}
function t(value) {
    const s = String(value == null ? '' : value);
    if (!s || localizedValues.has(s) || !/[A-Za-zÀ-ž]/.test(s)) return s;
    if (cache.has(s)) return cache.get(s);
    const out = paint(s);
    if (cache.size >= 512) cache.clear();
    cache.set(s, out);
    return out;
}
module.exports = { t, plural, PLURAL_RULES, dict, getLanguage };
