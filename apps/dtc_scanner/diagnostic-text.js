'use strict';
// Never apply the instrument/UI word-replacement dictionary to diagnostic prose.
const path = require('path');
const { getLanguage, dict, plural } = require('./kit/i18n');
const { wrapText } = require('./kit/text-layout');
let db = null;
function normalizeDiagnostic(source) {
    return source.replace(/[äöüÄÖÜß]/g, c => ({ä:'ae',ö:'oe',ü:'ue',Ä:'Ae',Ö:'Oe',Ü:'Ue',ß:'ss'})[c])
        .replace(/[\x00-\x1f\x7f]/g, '').trim();
}
function diagnosticText(value, markMissing) {
    const source = String(value == null ? '' : value);
    const language = getLanguage();
    const ambiguous = /^(\d+) possible texts \(depends on unit type\)$/.exec(source);
    if (ambiguous && language === 'zh-CN') return ambiguous[1] + ' 个候选说明（取决于单元型号）';
    if (ambiguous && language !== 'en') {
        const n = Number(ambiguous[1]);
        return n + ' ' + plural(n, 'possible texts (depends on unit type)', 'possible texts (depends on unit type)');
    }
    if ((language === 'zh-CN' || language === 'ru') && !db) db = require('./kit/pack').open(path.join(__dirname, 'diagnostic_i18n'));
    const fallback = markMissing && language === 'ru' && source ? 'Перевод не проверен: ' + source : source;
    if (!db) return fallback;
    const exact = db.get(language + '.json', source);
    if (exact) return exact;
    // The database and renderer may use different whitespace or ASCII forms.
    // Normalize only spelling/spacing, never diagnostic IDs or meanings.
    return db.get(language + '.json', normalizeDiagnostic(source)) || (Object.prototype.hasOwnProperty.call(dict, source) ? dict[source] : fallback);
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
module.exports = { diagnosticText, normalizeDiagnostic, layoutDescription };
