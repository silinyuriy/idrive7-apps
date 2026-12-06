'use strict';
const { t } = require('./i18n');

/** Translate complete sentences before measuring or truncating them. */
function fitText(canvas, value, size, width, options) {
    const text = options && options.literal ? String(value) : t(String(value));
    const measure = Object.assign({}, options, {literal: true});
    if (canvas.textWidth(text, size, measure) <= width) return text;
    const chars = Array.from(text);
    if (canvas.textWidth('...', size, measure) > width) return '';
    while (chars.length && canvas.textWidth(chars.join('') + '...', size, measure) > width) chars.pop();
    return chars.join('').trim() + '...';
}
// Translate the full sentence before wrapping. Literal diagnostic payloads bypass i18n.
function wrapText(canvas, value, size, width, options) {
    const text = options && options.literal ? String(value) : t(String(value));
    const measure = Object.assign({}, options, {literal: true});
    const fits = s => canvas.textWidth(s, size, measure) <= width;
    const lines = [];
    for (const paragraph of text.split('\n')) {
        if (fits(paragraph)) { lines.push(paragraph); continue; }
        let line = '';
        for (const word of paragraph.split(/\s+/).filter(Boolean)) {
            const next = line ? line + ' ' + word : word;
            if (fits(next)) { line = next; continue; }
            if (line) lines.push(line);
            line = '';
            for (const ch of word) {
                if (line && !fits(line + ch)) { lines.push(line); line = ''; }
                line += ch;
            }
        }
        lines.push(line);
    }
    return lines;
}
module.exports = { fitText, wrapText };
