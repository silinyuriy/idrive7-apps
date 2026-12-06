'use strict';

const assert = require('assert');

// Runs passed here are the glyph strings and advance widths actually sent to the
// page Recorder, including the result of localisation, wrapping and shortening.
function tripTotals(runs) {
    const today = runs.find(run => run.text === 'Сегодня');
    assert(today, 'Live Data trip totals must draw «Сегодня» in sentence case');
    const nextPeriod = runs.find(run => run.text === '7 дней');
    assert(nextPeriod && nextPeriod.left === today.left && nextPeriod.y > today.y,
        '«Сегодня» must be drawn in the period column');
}

function liveWidget(runs, box) {
    const revs = runs.find(run => run.text === 'Обороты');
    const oil = runs.find(run => run.text === 'Масло');
    assert(revs && oil, 'Live Data widget must draw the full captions «Обороты» and «Масло»');
    for (const caption of [revs, oil]) {
        assert(caption.left >= box.x && caption.right <= box.x + box.w &&
            caption.y <= box.y + box.h && caption.y - caption.size >= box.y, caption.text + ': outside widget');
    }
    const value = runs.find(run => /^\d+$/.test(run.text) && Math.abs(run.y - revs.y) < revs.size / 2);
    assert(value && revs.right < value.left, 'RPM value overlaps «Обороты»');
}

function liveWidgetCells(cells) {
    assert(/^Обороты \d+ об\/мин$/.test(cells.get('TextRecordings')), 'Incomplete small-widget engine speed');
    assert(/^Масло [\d.+-]+ °C$/.test(cells.get('TextCam')), 'Incomplete small-widget oil temperature');
}

function learnedAxes(runs, torqueUnit) {
    const unit = runs.find(run => run.text === '×1000 об/мин');
    assert(unit, 'Redline learning chart must draw a separate RPM scale caption');
    const ticks = runs.filter(run => /^\d+$/.test(run.text) && run.left < unit.right &&
        run.y < unit.y && run.y >= unit.y - 2 * unit.size);
    assert(ticks.length >= 2 && ticks.every(run => run.y <= unit.y - unit.size),
        'RPM scale caption overlaps tick labels');
    assert(ticks.every((tick, i) => !i || tick.left > ticks[i - 1].right),
        'RPM ticks must fit next to each other');
    if (!torqueUnit || torqueUnit === 'nm') {
        const torque = runs.find(run => run.text === 'Н·м');
        assert(torque, 'Torque scale must show Н·м');
        const yTicks = runs.filter(run => /^\d+$/.test(run.text) && Math.abs(run.right - torque.right) < 0.1);
        assert(yTicks.length && yTicks.every(run => torque.y < run.y - run.size),
            'Torque scale caption overlaps a tick label');
    }
}

module.exports = {tripTotals, liveWidget, liveWidgetCells, learnedAxes};
