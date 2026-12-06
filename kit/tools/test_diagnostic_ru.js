'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const stage = path.resolve(process.argv[2] || 'dist/dtc_scanner/source/javascript');
const { diagnosticText, layoutDescription } = require(path.join(stage, 'diagnostic-text'));
const i18n = require(path.join(stage, 'kit/i18n'));
const locale = require(path.join(stage, 'kit/locale.json'));
assert.strictEqual(locale.language, 'ru', 'This is not a fixed Russian build');
assert.strictEqual(i18n.getLanguage(), 'ru');
assert.strictEqual(i18n.setLanguage, undefined, 'No runtime language switching');
const source = 'Brake light switch (BLS): wire break or short circuit to battery voltage';
const expected = i18n.dict[source];
assert(expected && expected.includes('Датчик'));
assert.strictEqual(diagnosticText(source), expected);
// A matching interface label must not override an untranslated database entry.
assert.strictEqual(diagnosticText('Control unit', true), 'Control unit');
assert.strictEqual(diagnosticText('Uncatalogued ACC circuit 0xABCDEF'), 'Uncatalogued ACC circuit 0xABCDEF');
assert.strictEqual(diagnosticText('2 possible texts (depends on unit type)'), '2 возможных описания (зависит от типа блока)');
assert.strictEqual(diagnosticText('5 possible texts (depends on unit type)'), '5 возможных описаний (зависит от типа блока)');
assert.strictEqual(diagnosticText('11 possible texts (depends on unit type)'), '11 возможных описаний (зависит от типа блока)');
assert.strictEqual(diagnosticText('21 possible texts (depends on unit type)'), '21 возможное описание (зависит от типа блока)');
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
const sources = JSON.parse(require('child_process').execFileSync('python3', ['-c',
    'import json; from build_diagnostic_zh import database_strings; print(json.dumps(sorted(database_strings())))'],
    {cwd: __dirname, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8'}));
const cv = new (require(path.join(stage, 'kit/canvas')).Canvas)(1600, 546);
const options = {literal: true};
let longest = 0;
for (const source of sources) {
    // The full catalog is already in memory. Avoid thrashing the pack's on-car LRU for a corpus test.
    const text = translations[source] || source;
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
