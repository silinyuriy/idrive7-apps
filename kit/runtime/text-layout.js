'use strict';
const { t } = require('./i18n');

/** Translate complete sentences before measuring or truncating them. */
function fitText(canvas, value, size, width, options) {
    const text = options && options.literal ? String(value) : t(String(value));
    const measure = Object.assign({}, options, {literal: true});
    if (canvas.textWidth(text, size, measure) <= width) return text;
    const chars = Array.from(text);
    while (chars.length > 4 && canvas.textWidth(chars.join('') + '...', size, measure) > width) chars.pop();
    return chars.join('').trim() + '...';
}
module.exports = { fitText };
