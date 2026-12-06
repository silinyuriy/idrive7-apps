'use strict';
/**
 * shiftpages.js - Redline's shift timing pages (from Shift Lab, #253), next to Tach / Shift log / Learned / HUD looks:
 *
 *   Shift times    how long each gear change under load takes (average and best), how far the rpm drops, the last ones
 *   Pull           how hard the car pushes in each gear across the revs (g), one line per gear, and each gear's best
 *   Kickdown       how fast the gearbox drops a gear when you floor it, per driving mode; when it held the gear
 *                  instead; the newest one as a timeline; the last ones as a table
 *   Cold vs hot    upshift times against the gearbox oil temperature, and per temperature band with the kickdowns
 *
 *   draw(cv, t, which, s)   which = 'times' | 'pull' | 'kick' | 'cold';
 *                           s = { shifts, ratios, curves, perGear, minTorque, kicks, pedal, gb, armed }
 * Drawn on the kit's Recorder like the Learned page (record.js: quad, no convex). Times are shown to 10 ms (the car's
 * signals come 10 to 50 times a second); 'best' is the 10th percentile (shiftlab.js), not one lucky reading.
 */
const { format, getLanguage, t: translate } = require('./kit/i18n');
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');
const { wrapText } = require('./kit/text-layout');
const { byMode, byBand, BANDS } = require('./kickdown');

const GEAR_COL = ['#ff5a5a', '#ffa23a', '#ffd84a', '#2fd27a', '#3ac8ff', '#7d8bff', '#c06bff', '#ff6fb5', '#ffffff', '#aaaaaa'];
const gc = (g) => GEAR_COL[(g - 1) % GEAR_COL.length];
const isNum = G.isNum;
const two = (n) => (n < 10 ? '0' : '') + n;
const when = (ms) => { const d = new Date(ms); return d.getDate() + '.' + two(d.getMonth() + 1) + '. ' + two(d.getHours()) + ':' + two(d.getMinutes()); };
const sp = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
/** A time in ms as shown: to the nearest 10 ms. */
const ms10 = (v) => String(Math.round(v / 10) * 10);
const gears = (ratios) => Object.keys(ratios || {}).map(Number).filter((g) => g >= 1 && isNum(ratios[g])).sort((a, b) => a - b);

const GO_COL = '#2fd27a';

/* ---------- Shifts ---------- */
function shiftsPage(cv, t, s) {
    const pg = s.perGear;
    G.panel(cv, t, 24, 44, 760, 468, 'How long each gear change takes');
    if (!pg.length) cv.text('No shifts measured yet: pull through the gears.', 48, 140, 21, t.dim);
    else {
        const n = pg.length, ymax = Math.max(300, Math.ceil(Math.max.apply(null, pg.map((p) => p.avgMs)) / 100) * 100 + 100);
        const c = G.chart(cv, t, 40, 118, 728, 200, { padTop: 26, xMin: 0, xMax: n, xStep: n, xFmt: () => '', yMin: 0, yMax: ymax, series: [] });
        cv.text('ms', c.px - 8, c.py - 16, 14, t.dim, { align: 'right', font: 'bold' });
        const slot = c.pw / n, bw = Math.min(46, slot * 0.32);
        pg.forEach((p, i) => {
            const cx = c.px + slot * (i + 0.5);
            [[p.avgMs, t.accent, -1], [p.bestMs, GO_COL, 1]].forEach(([v, col, side]) => {
                const x0 = cx + (side < 0 ? -bw - 3 : 3), y0 = c.Y(v);
                cv.roundRect(x0, y0, bw, c.py + c.ph - y0, 4, col);
                G.boundedText(cv, ms10(v), x0 + bw / 2, y0 - 6, 16, t.text, bw + 2, { align: 'center', font: 'num' });
            });
            cv.text(p.from + ' > ' + p.to, cx, c.py + c.ph + 22, 18, t.text, { align: 'center', font: 'bold' });
        });
        cv.roundRect(500, 99, 14, 14, 3, t.accent); cv.text('average', 520, 112, 16, t.dim);
        cv.roundRect(600, 99, 14, 14, 3, GO_COL); cv.text('best (fastest 10 %)', 620, 112, 16, t.dim);
        // the rpm drop per change
        cv.text('RPM drop at each change', 48, 372, 14, t.dim, { font: 'bold', spacing: 0.3 });
        const dmax = Math.max.apply(null, pg.map((p) => p.avgDrop)) || 1;
        pg.forEach((p, i) => {
            const split = n > 5, perColumn = split ? Math.ceil(n / 2) : n;
            const x = 48 + Math.floor(i / perColumn) * 368, y = 384 + (i % perColumn) * 22;
            const w = (split ? 160 : 510) * p.avgDrop / dmax;
            cv.text(p.from + ' > ' + p.to, x, y + 14, 15, t.dim);
            cv.roundRect(x + 54, y + 2, Math.max(4, w), 14, 4, withAlpha(gc(p.to), 0.85));
            G.boundedText(cv, sp(p.avgDrop) + ' rpm, ' + p.n + 'x', x + 64 + w, y + 14, 15, t.text, (split ? 352 : 718) - 64 - w);
        });
    }
    G.panel(cv, t, 800, 44, 776, 468, format("Last shifts ({0})", s.shifts.length));
    const rows = s.shifts.slice(0, 8).map((x) => [when(x.at), { text: x.from + ' > ' + x.to, color: gc(x.to) }, ms10(x.ms) + ' ms',
        sp(x.rpmBefore) + ' > ' + sp(x.rpmAfter), Math.round(x.kmh || 0) + ' km/h', isNum(x.gDip) ? x.gDip.toFixed(2) + ' g' : '--']);
    const russian = getLanguage() === 'ru';
    G.table(cv, t, 820, 104, 740, [{ label: 'When', w: 150 }, { label: russian ? 'Gear change' : 'Change', w: 90, font: 'bold' }, { label: 'Took', w: 100, align: 'right' },
        { label: russian ? 'Before / after, rpm' : 'rpm', w: 190, align: 'right' }, { label: 'Speed', w: 110, align: 'right' }, { label: 'Lowest g', w: 100, align: 'right' }], rows,
    { rowH: 40, size: 19, empty: 'None yet' });
    // counted: gear changes up while the engine pulls (more than the setting's Nm, or 0.08 g)
    cv.text(format("Counted: upshifts under load (over {0} Nm or 0.08 g). Times from the car's signals: a guide.", s.minTorque), 820, 496, 15, t.dim);
    // Clear (pressed twice) where the page has its own buttons (GPU renderer); the ratios stay
    if (s.clear) G.button(cv, t, 1396, 54, 164, 34, 'Clear', s.clear, { confirm: true, key: 'redline-lab-clear' });
}

/* ---------- Pull ---------- */
/**
 * The gear colours between the title's end (x0) and the panel's right edge (x1), right-aligned: 'gear 1' ...,
 * or only the numbers when that doesn't fit (an 8- or 9-speed gearbox: #300), smaller still if need be.
 */
function pullLegend(cv, t, gl, x0, x1) {
    if (!gl.length) return;
    const fit = (name, size) => {
        const ws = gl.map((g) => 22 + cv.textWidth(name(g), size) + 16);
        return { ws, total: ws.reduce((a, b) => a + b, 0) - 16 };
    };
    let name = (g) => 'gear ' + g, size = 16, f = fit(name, size);
    if (f.total > x1 - x0) { name = (g) => String(g); f = fit(name, size); }
    if (f.total > x1 - x0) { size = 14; f = fit(name, size); }
    let x = Math.max(x0, x1 - f.total);
    gl.forEach((g, i) => {
        cv.roundRect(x, 76, 16, 16, 4, gc(g));
        cv.text(name(g), x + 22, 90, size, t.text);
        x += f.ws[i];
    });
}

function pullPage(cv, t, s) {
    const cur = s.curves, gl = Object.keys(cur).map(Number).filter((g) => cur[g].length > 1).sort((a, b) => a - b);
    const TITLE = 'How hard the car pulls in each gear';
    G.panel(cv, t, 24, 44, 1100, 468, TITLE);
    let top = 0.2; gl.forEach((g) => cur[g].forEach((p) => { top = Math.max(top, p[1]); }));
    top = Math.ceil(top * 10 + 0.5) / 10;
    // (no '1k' under the axis: it would sit on the '0.0'; the g unit above the axis, clear of the top label: #300)
    const c = G.chart(cv, t, 40, 100, 1068, 350, { padTop: 26, xMin: 1000, xMax: 7500, xStep: 1000, xFmt: (v) => (v > 1000 ? translate(v / 1000 + 'k') : ''), xUnit: 'rpm', yMin: 0, yMax: top, yStep: top > 0.6 ? 0.2 : 0.1,
        yFmt: (v) => v.toFixed(1), series: gl.map((g) => ({ pts: cur[g], color: gc(g), width: 3 })),
        empty: 'Pull through the gears under load: one line per gear appears' });
    cv.text('g', c.px - 8, c.py - 16, 14, t.dim, { align: 'right', font: 'bold' });
    pullLegend(cv, t, gl, 24 + 18 + cv.textWidth(TITLE, 26, { font: 'bold' }) + 28, 1108);
    cv.text('Higher line: the car pushes you harder. A gear\'s line ends where the gearbox shifted up.', 48, 494, 17, t.dim);

    G.panel(cv, t, 1140, 44, 436, 468, 'Strongest pull');
    const russian = getLanguage() === 'ru';
    const rows = gl.map((g) => {
        const best = cur[g].reduce((m, p) => (p[1] > m[1] ? p : m), cur[g][0]);
        return [{ text: String(g), color: gc(g) }, best[1].toFixed(2) + ' g', sp(best[0]) + (russian ? '' : ' rpm'), isNum(s.ratios[g]) ? s.ratios[g].toFixed(1) : '--'];
    });
    G.table(cv, t, 1160, 104, 396, [{ label: 'Gear', w: 70, font: 'bold' }, { label: 'Most g', w: 100, align: 'right' }, { label: russian ? 'At peak pull, rpm' : 'At', w: 120, align: 'right' },
        { label: 'rpm/kmh', w: 106, align: 'right' }], rows, { rowH: Math.min(40, Math.floor(310 / Math.max(1, rows.length))), size: 20, empty: 'None yet' });
    cv.text('rpm/kmh: the gear\'s ratio as the car', 1160, 470, 15, t.dim);
    cv.text('drives it (bigger = shorter gear)', 1160, 492, 15, t.dim);
}


/* ---------- Kickdown ---------- */
const MODE_NAME = { sport: 'Sport', comfort: 'Comfort', eco: 'Eco Pro', hybrid: 'Hybrid', other: 'Mode not sent' };
const MODE_COL = { sport: '#ff5a5a', comfort: '#3ac8ff', eco: '#2fd27a', hybrid: '#c06bff', other: '#aaaaaa' };
const gearsOf = (k) => (k.kind === 'held' ? format("held {0}", k.from) : k.from + ' > ' + k.to);

function kickPage(cv, t, s) {
    const kicks = s.kicks || [], modes = byMode(kicks), est = kicks.some((k) => k.est);
    G.panel(cv, t, 24, 44, 760, 468, 'How fast it kicks down when you floor it');
    if (!kicks.length) {
        ['No kickdown seen yet.', '',
            'Floor it from part throttle above 15 km/h:', 'the time from the kick to the lower gear shows here,',
            'per driving mode, and when the gearbox kept the gear.']
            .forEach((l, i) => cv.text(l, 48, 140 + i * 32, 21, i ? t.dim : t.text, { font: i ? 'label' : 'bold' }));
    } else {
        const done = modes.filter((m) => isNum(m.avgMs));
        const fast = done.slice().sort((a, b) => a.avgMs - b.avgMs);
        const line = fast.length > 1 ? format("{0} drops a gear in {1} ms on average, {2} in {3} ms.", MODE_NAME[fast[0].mode], fast[0].avgMs,
                MODE_NAME[fast[fast.length - 1].mode], fast[fast.length - 1].avgMs)
            : fast.length ? format("{0}: {1} ms from the kick to the lower gear.", MODE_NAME[fast[0].mode], fast[0].avgMs) : 'Every kickdown so far kept its gear.';
        G.boundedText(cv, line, 48, 126, 20, t.text, 712, { font: 'bold' });
        const held = kicks.filter((k) => k.kind === 'held').length;
        G.boundedText(cv, format("{0} kickdowns, {1} held the gear", kicks.length, held) + (est ? format('. Timed from the jump in engine torque: an estimate') : ''), 48, 150, 16, est ? t.warn : t.dim, 712);
        // average and best per mode
        const n = modes.length, ymax = Math.max(400, Math.ceil(Math.max.apply(null, done.map((m) => m.avgMs).concat([0])) / 100) * 100 + 100);
        const c = G.chart(cv, t, 40, 177, 728, 169, { padTop: 22, xMin: 0, xMax: n, xStep: n, xFmt: () => '', yMin: 0, yMax: ymax, series: [] });
        cv.text('ms', c.px - 8, c.py - 12, 14, t.dim, { align: 'right', font: 'bold' });
        const slot = c.pw / n, bw = Math.min(46, slot * 0.3);
        modes.forEach((m, i) => {
            const cx = c.px + slot * (i + 0.5);
            [[m.avgMs, MODE_COL[m.mode], -1], [m.bestMs, withAlpha(MODE_COL[m.mode], 0.5), 1]].forEach(([v, col, side]) => {
                if (!isNum(v)) return;
                const x0 = cx + (side < 0 ? -bw - 3 : 3), y0 = c.Y(v);
                cv.roundRect(x0, y0, bw, c.py + c.ph - y0, 4, col);
                cv.text(ms10(v), x0 + bw / 2, y0 - 6, 15, t.text, { align: 'center', font: 'num' });
            });
            cv.text(MODE_NAME[m.mode], cx, c.py + c.ph + 20, 17, t.text, { align: 'center', font: 'bold' });
            if (m.held) cv.text(format("{0}x held", m.held), cx, c.py + c.ph + 40, 14, t.warn, { align: 'center' });
        });
        cv.text('full: average   faded: best (fastest 10 %)', 768, 173, 14, t.dim, { align: 'right' });
        // the newest downshift as a timeline: the kick, rpm starts to rise, the lower gear
        const k = kicks.find((x) => x.kind === 'down' && isNum(x.doneMs));
        if (k) {
            const x0 = 64, w = 680, y = 448, full = Math.max(600, Math.ceil(k.doneMs / 200) * 200 + 200), X = (ms) => x0 + w * ms / full;
            cv.text(format("Newest: {0}, {1} at {2} km/h", MODE_NAME[k.mode] || '', gearsOf(k), k.kmh), 48, 410, 14, t.dim, { font: 'bold', spacing: 0.3 });
            cv.roundRect(x0, y - 6, w, 12, 6, withAlpha(t.track, 0.7));
            if (isNum(k.startMs)) cv.roundRect(x0, y - 6, X(k.startMs) - x0, 12, 6, withAlpha(t.warn, 0.7));
            cv.roundRect(isNum(k.startMs) ? X(k.startMs) : x0, y - 6, X(k.doneMs) - (isNum(k.startMs) ? X(k.startMs) : x0), 12, 6, MODE_COL[k.mode] || t.accent);
            [[0, 'kick'], [k.startMs, 'revs start rising'], [k.doneMs, format("in gear {0}: {1} ms", k.to, ms10(k.doneMs))]].forEach(([ms, l], i) => {
                if (!isNum(ms)) return;
                cv.fillRect(X(ms) - 1, y - 14, 3, 28, t.text);
                // Label the middle event above the track. Two events can occur at the same instant.
                const width = cv.textWidth(l, 15);
                if (i === 1) {
                    const left = G.clamp(X(ms) - width / 2, x0, x0 + w - width);
                    cv.text(l, left, y - 18, 15, t.dim);
                } else {
                    const left = i === 0 ? x0 : Math.max(x0 + cv.textWidth('kick', 15) + 12, X(ms) - width);
                    G.boundedText(cv, l, left, y + 34, 15, i === 2 ? t.text : t.dim, x0 + w - left);
                }
            });
        }
    }
    G.panel(cv, t, 800, 44, 776, 468, format("Last kickdowns ({0})", kicks.length));
    const rows = kicks.slice(0, 8).map((k) => [when(k.at), { text: MODE_NAME[k.mode || 'other'], color: MODE_COL[k.mode || 'other'] },
        { text: gearsOf(k), color: k.kind === 'held' ? t.warn : t.text }, isNum(k.startMs) ? ms10(k.startMs) + ' ms' : '--', isNum(k.doneMs) ? ms10(k.doneMs) + ' ms' : '--',
        k.kmh + ' km/h', isNum(k.gb) ? k.gb + ' °C' : '--']);
    G.table(cv, t, 820, 104, 740, [{ label: 'When', w: 118 }, { label: 'Mode', w: 97, font: 'bold' }, { label: 'Gears', w: 141 }, { label: 'Revs up', w: 94, align: 'right' },
        { label: 'New gear', w: 117, align: 'right' }, { label: 'Speed', w: 89, align: 'right' }, { label: 'Gearbox', w: 84, align: 'right' }], rows,
    { rowH: 40, size: 18, empty: 'None yet' });
    G.boundedText(cv, 'Revs up: kick (torque jump) to the revs rising. New gear: kick to the lower gear engaged.', 820, 496, 15, t.dim, 736);
}

/* ---------- Cold vs hot ---------- */
const BAND_COL = { cold: '#3ac8ff', cool: '#7d8bff', warm: '#2fd27a', hot: '#ffa23a' };
const BAND_TXT = { cold: 'under 40 °C', cool: '40 to 70 °C', warm: '70 to 90 °C', hot: 'over 90 °C' };

function bandName(key) {
    const name = translate(key);
    return name.charAt(0).toUpperCase() + name.slice(1);
}

function coldPage(cv, t, s) {
    const shifts = (s.shifts || []).filter((x) => isNum(x.gb) && isNum(x.ms));
    G.panel(cv, t, 24, 44, 1000, 468, 'Upshift time against the gearbox oil temperature');
    const tmin = 0, tmax = 120, ymax = Math.max(300, Math.ceil(Math.max.apply(null, shifts.map((x) => x.ms).concat([0])) / 100) * 100 + 100);
    const c = G.chart(cv, t, 40, 100, 968, 350, { padTop: 22, xMin: tmin, xMax: tmax, xStep: 20, xUnit: '°C', yMin: 0, yMax: ymax, series: [],
        empty: shifts.length ? null : 'No shift with a gearbox oil temperature yet' });
    cv.text('ms', c.px - 8, c.py - 12, 14, t.dim, { align: 'right', font: 'bold' });
    BANDS.forEach((b) => {
        const a = c.X(Math.max(tmin, b[1])), z = c.X(Math.min(tmax, b[2]));
        cv.fillRect(a, c.py, z - a, c.ph, withAlpha(BAND_COL[b[0]], 0.07));
        cv.text(bandName(b[0]), (a + z) / 2, c.py - 7, 13, withAlpha(BAND_COL[b[0]], 0.9), { align: 'center', font: 'bold', spacing: 0.3 });
    });
    const bands = byBand(shifts, 'ms');
    bands.forEach((b) => { if (isNum(b.avgMs)) { const a = c.X(Math.max(tmin, b.lo)), z = c.X(Math.min(tmax, b.hi)); cv.fillRect(a + 4, Math.round(c.Y(b.avgMs)), z - a - 8, 3, BAND_COL[b.band]); } });
    shifts.forEach((x) => { cv.circle(c.X(Math.max(tmin, Math.min(tmax, x.gb))), c.Y(x.ms), 6, withAlpha(gc(x.to), 0.85)); });
    cv.text('Each dot is an upshift under load; the line in each band is its average. Colder oil: thicker, slower shifts.', 48, 496, 16, t.dim);

    G.panel(cv, t, 1040, 44, 536, 468, 'Per temperature band');
    G.readout(cv, t, 1064, 96, { label: 'gearbox oil now', value: s.gb, unit: '°C', size: 40, labelSize: 14 });
    const kb = byBand((s.kicks || []).filter((k) => k.kind === 'down'), 'doneMs'), warm = bands.find((b) => b.band === 'warm' && isNum(b.avgMs));
    const cold = bands.find((b) => (b.band === 'cold' || b.band === 'cool') && isNum(b.avgMs));
    const say = warm && cold ? (format("{0}: upshifts take {1} % longer than warm.", BAND_TXT[cold.band], Math.round((cold.avgMs / warm.avgMs - 1) * 100)))
        : isNum(s.gb) || shifts.length ? 'Needs shifts in more than one band to compare.' : 'The car has not sent a gearbox oil temperature.';
    const comparison = wrapText(cv, say, 17, 488);
    comparison.forEach((line, i) => cv.text(line, 1064, 176 + i * 21, 17, t.text, { literal: true }));
    const top = Math.max(300, Math.max.apply(null, bands.concat(kb).map((b) => b.avgMs || 0)));
    BANDS.forEach((b, i) => {
        const y = 230 + i * 66, u = bands[i], k = kb[i];
        G.boundedText(cv, bandName(b[0]), 1064, y + 16, 15, BAND_COL[b[0]], 108, { font: 'bold', spacing: 0.3 });
        G.boundedText(cv, BAND_TXT[b[0]], 1064, y + 36, 13, t.dim, 108);
        [[u, 'up', BAND_COL[b[0]], 0], [k, 'kickdown', withAlpha(BAND_COL[b[0]], 0.5), 22]].forEach(([v, l, col, dy]) => {
            const w = isNum(v.avgMs) ? Math.max(6, 198 * v.avgMs / top) : 0;
            if (w) cv.roundRect(1180, y + 4 + dy, w, 16, 4, col);
            const label = isNum(v.avgMs) ? format(l === 'up' ? '{0} ms up ({1})' : '{0} ms kickdown ({1})', ms10(v.avgMs), v.n) : l + ': none';
            G.boundedText(cv, label, 1388, y + 17 + dy, 14, isNum(v.avgMs) ? t.text : t.dim, 164);
        });
    });
}

function draw(cv, t, which, s) {
    if (which === 'pull') pullPage(cv, t, s);
    else if (which === 'kick') kickPage(cv, t, s);
    else if (which === 'cold') coldPage(cv, t, s);
    else shiftsPage(cv, t, s);
}

module.exports = { draw, gc, when, PAGES: ['Shift times', 'Pull', 'Kickdown', 'Cold vs hot'], WHICH: ['times', 'pull', 'kick', 'cold'] };
