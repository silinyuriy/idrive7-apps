'use strict';
// Labels, controls and notes must leave both telemetry plots clear with real Russian font metrics.
const assert = require('assert');
const path = require('path');

module.exports = function checkGforce(dist) {
    const dir = path.join(dist, 'gforce/source/javascript');
    const view = require(path.join(dir, 'bbview'));
    const G = require(path.join(dir, 'kit/gauges'));
    const { Recorder } = require(path.join(dir, 'kit/record'));
    const { t } = require(path.join(dir, 'kit/i18n'));
    const theme = require(path.join(dir, 'kit/themes')).theme('m_tricolour');
    const at = Date.UTC(2026, 9, 1);
    const rows = [-60000, 0, 15000].map(time => ({ t: at + time, rpm: 6400, speed: 160, torque: 410, gLat: 0.1, gLong: -0.75 }));
    const settings = {get: k => k === 'bbBrakeG' ? 0.7 : true};
    const base = { now: at, settings, rows, kw: 275, peakKw: 330, v: {speed: 80, gLong: -0.75, mode: 'sport'}, mark() {} };
    function render(page, state) {
        const cv = new Recorder(1600, 520), plots = [], labels = [], targets = [];
        cv.own = true;
        cv.target = (x, y, w, h, run, key) => targets.push({x, y, w, h, key});
        const drawText = cv.text.bind(cv), chart = G.chart;
        cv.text = (key, x, y, size, colour, options = {}) => {
            const width = drawText(key, x, y, size, colour, options);
            const left = x - (options.align === 'right' ? width : options.align === 'center' ? width / 2 : 0);
            labels.push({value: options.literal ? key : t(key), left, right: left + width, y, size});
            return width;
        };
        G.chart = function() { const plot = chart.apply(null, arguments); plots.push(plot); return plot; };
        try { view.draw(cv, theme, page, Object.assign({}, base, state)); }
        finally { G.chart = chart; }
        for (const l of labels) {
            assert(l.left >= 0 && l.right <= 1600, 'outside screen: ' + l.value);
            for (const p of plots) {
                const crossesPlot = l.right > p.px && l.left < p.px+p.pw && l.y > p.py && l.y-l.size*0.8 < p.py+p.ph;
                assert(!crossesPlot, 'label covers plotted values: ' + l.value);
            }
        }
        // Every legend item has its own horizontal space, including speed/engine speed,
        // sideways g, the hard-stop threshold and the marker at either end of a recording.
        for (const p of plots) {
            const legend = labels.filter(l => l.y === p.py - 16).sort((a,b) => a.left-b.left);
            assert(legend.length >= 2, 'missing chart legend');
            for (let i=1; i<legend.length; i++) assert(legend[i].left >= legend[i-1].right+8, 'crowded legend: '+legend[i].value);
        }
        return {labels, targets, plots};
    }

    for (const on of [false, true]) {
        const result = render(0, {on});
        assert.strictEqual(result.plots.length, 2);
        const title = result.labels.find(l => l.value === 'Запись выключена');
        assert.strictEqual(!!title, !on);
        if (title) assert(title.y-title.size > result.plots[1].py+result.plots[1].ph+20);
        const mark = result.targets.find(t => t.key === 'bb-mark');
        assert(mark, 'manual recording remains selectable');
        const underButton = result.labels.find(l => l.value.startsWith('Сохранить последние 60 с в любое'));
        assert(underButton && underButton.y - underButton.size >= mark.y+mark.h);
        assert.strictEqual(result.labels.filter(l => l.value === t(on ? 'ON' : 'OFF')).length, 3);
    }
    const e = {at, kind:'brake', ms:75000}, detail = {rows, sum:view.summary(rows, at)};
    for (const edge of [-60000,15000]) {
        const entry = Object.assign({},e,{at:at+edge});
        const result = render(1,{list:Array(10).fill(entry),sel:9,detail});
        assert.strictEqual(result.plots.length,2);
        assert(result.labels.some(l=>l.value==='Момент записи'));
        assert(result.labels.some(l=>l.value==='кВт' || l.value.trim()==='кВт'));
        assert(result.labels.filter(l=>l.value==='75 с').length === 8);
    }
    const empty = render(1,{list:[],sel:0});
    assert.strictEqual(empty.plots.length,0);
    const loading = render(1,{list:[e],sel:0,detail:{rows:[],sum:view.summary([],at)}});
    assert.strictEqual(loading.plots.length,0);
    assert(loading.labels.some(l=>l.value==='Чтение файла'));
};
