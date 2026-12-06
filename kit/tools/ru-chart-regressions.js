'use strict';
const assert = require('assert');
const path = require('path');

// Measure text with the packaged font for the language actually used by the app.
module.exports = function checkLayout(dir, cv, theme) {
    const G = require(path.join(dir, 'kit/gauges'));
    const {fitText} = require(path.join(dir, 'kit/text-layout'));
    const {t} = require(path.join(dir, 'kit/i18n'));
    const view = require(path.join(dir, 'hunter_view'));
    const runs = [], tracks = [];
    const text = cv.text.bind(cv);
    cv.text = (key, x, y, size, colour, options) => {
        const width = cv.textWidth(key, size, options);
        const align = options && options.align;
        const left = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x;
        runs.push({label: options && options.literal ? key : t(key), left, right: left + width, y});
        return text(key, x, y, size, colour, options);
    };
    const roundRect = cv.roundRect.bind(cv);
    cv.roundRect = (x, y, w, h, r, colour) => {
        if (colour === theme.track && h === 18) tracks.push(x);
        return roundRect(x, y, w, h, r, colour);
    };
    view.draw(cv, theme, 2, {found: {signal: {label: 'wiper', at: 1}}, own: true, fsel: 0});
    assert.strictEqual(tracks.length, view.LABELS.length);
    for (const [i, key] of view.LABELS.entries()) {
        const expected = t(key.charAt(0).toUpperCase() + key.slice(1));
        const row = runs.find(r => r.label === expected && r.left === 48);
        assert(row && row.right + 8 <= tracks[i], expected + ': label overlaps its bar');
    }
    view.draw(cv, theme, 0, {changed: [], hunter: {
        learning: () => false, size: () => 10, ifaceCount: () => 2, perSecond: () => [0, 3]
    }});
    const count = runs.find(r => r.label === 'Число изменений'), trace = runs.find(r => r.label === 'График');
    assert(count && trace && count.right + 8 <= trace.left, 'Signal Hunter column headings');
    const chart = G.chart(cv, theme, 500, 60, 310, 220, {
        xMin: -60, xMax: 0, yMin: 0, yMax: 1, xStep: 20,
        xFmt: v => v === 0 ? 'сейчас' : String(v),
        marks: [{y: 0.6, label: '12.4 V'}, {y: 0.62, label: '12.5 V'}],
        series: [{pts: [[-60, 0.63], [0, 0.60]]}]
    });
    const limits = runs.filter(r => r.label === t('12.4 V') || r.label === t('12.5 V'));
    assert.strictEqual(limits.length, 2);
    assert(Math.abs(limits[0].y - limits[1].y) >= 16, 'Adjacent threshold labels');
    assert(limits.every(r => r.left >= chart.px + chart.pw + 4 && r.right <= 810), 'Threshold label over trace or outside chart');
    assert(runs.find(r => r.label === 'сейчас').right <= 810, 'Last tick outside chart');
    for (const width of [0, 4, 20, 45]) {
        const value = 'Стеклоочиститель';
        assert(cv.textWidth(fitText(cv, value, 20, width), 20) <= width);
        G.boundedText(cv, value, 0, 50, 20, theme.text, width);
        assert(runs[runs.length - 1].right <= width, 'Text exceeds compact field');
    }
};
