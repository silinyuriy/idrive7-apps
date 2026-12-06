'use strict';
// Never apply the instrument/UI word-replacement dictionary to diagnostic prose.
const path = require('path');
const { getLanguage, dict, plural } = require('./kit/i18n');
const { wrapText } = require('./kit/text-layout');
let db = null;
function diagnosticText(value, databaseEntry) {
    const source = String(value == null ? '' : value);
    const language = getLanguage();
    const ambiguous = /^(\d+) possible texts \(depends on unit type\)$/.exec(source);
    if (ambiguous && language === 'zh-CN') return ambiguous[1] + ' 个候选说明（取决于单元型号）';
    if (ambiguous && language !== 'en') {
        const n = Number(ambiguous[1]);
        return n + ' ' + plural(n, 'possible texts (depends on unit type)', 'possible texts (depends on unit type)');
    }
    if ((language === 'zh-CN' || language === 'ru') && !db) db = require('./kit/pack').open(path.join(__dirname, 'diagnostic_i18n'));
    if (!db) return source;
    const result = db.get(language + '.json', source);
    if (result || (databaseEntry && language === 'ru')) return result || source;
    return Object.prototype.hasOwnProperty.call(dict, source) ? dict[source] : source;
}
function layoutDescription(cv, text) {
    const options = { literal: true };
    let size = 21, lines = wrapText(cv, text, size, 1504, options);
    while (size > 14 && lines.length * (size + 2) > 61) {
        size--;
        lines = wrapText(cv, text, size, 1504, options);
    }
    return { size, lines };
}
module.exports = { diagnosticText, layoutDescription };
