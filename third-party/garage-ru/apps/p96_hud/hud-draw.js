// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The HUD picture: light on black (black is clear glass), in the OS X look of the Garage apps.
 *
 *   draw(cv, f)   cv: a canvas of IW x IH (kit canvas.js Canvas); f: the frame (below)
 *
 * The picture fills the part of the HUD scene a driver sees (on a G21 about x 120..680, y 120..360 of the
 * 800 x 480 scene: Redline's test pattern), drawn in a design space of DW x DH and scaled to it. Everything
 * fades out towards the rim (fade()), as OS X's content does; nothing has a hard frame.
 *
 * Layouts (f.layout):
 *   drive  the gear with OS X's glow line, up to four readouts, the rev bar
 *   track  the shift lights as a segment bar, the gear, lap time and delta on glass tiles, the revs
 *   turn   the next turn's card (arrow, distance, street) with the gear and the rev bar under it
 *   minimal  only the gear, the speed and a thin tick scale of the revs (owner's picture h-09)
 *   map    our own map of the roads round the car (hudmap.js), the speed, the limit sign and the next turn
 *
 * The rev bar follows Redline's drawBar (MIT, cauliflowermossgrape, apps/redline/hud-draw.js): 500 rpm slanted
 * segments, the red zone always tinted, a mark at the shift point and one at the redline, the segments in the
 * low colour below the shift point, mid past it, high in the red zone, a thin line where the revs peaked; here
 * with the 1000 rpm numbers over it so the driver reads where the revs are.
 *
 * f = { layout, gear, rpm, shift, redline, max, peak, readouts: [{ label, value, unit, tone }],
 *       lap: { name, time, delta }, cue: { from, at, shift, limiter }, blink, turn: { dir, dist, unit, road, eta },
 *       mode, cold: null | { rpm, by, word, redline } (cold.js: redline is then the safe limit, cold.redline the engine's;
 *       word: why the shift point is lowered, from lib/warmup.js shift, I54),
 *       limit: null | { limit (km/h or the driver's unit, 255 none), inferred, over } (limit.js: the road's speed limit),
 *       map: null | { roads: [{ pts: [[x, y] m, heading up], w m, on }], why } (hudmap.js) }
 */
const { Canvas, ScaledCanvas } = (function () { try { return require('./kit/canvas'); } catch (e) { return require('../../kit/runtime/canvas'); } })();

const IW = 560, IH = 240;              // the picture on the glass
const DW = 800, DH = 343;              // the design space it is drawn in (0.7)
const K = IW / DW;

// OS X: a light cyan accent, mint second lines, white values; the data colours of the dark theme
const P = { acc: '#86e3f4', sub: '#a8f0ea', text: '#f2f8ff', low: '#86e3f4', mid: '#ffdc94', high: '#ff7a6c', good: '#92f0b8',
    off: [120, 170, 220, 46], line: [150, 210, 250, 70], tile: [40, 128, 215, 6] };
const isNum = (x) => typeof x === 'number' && isFinite(x);
const lit = (o) => Object.assign({ literal: true }, o || {});
const T = (cv, s, x, y, size, c, o) => cv.text(String(s), x, y, size, c, lit(o));
const Fonts = (function () { try { return require('./kit/fonts'); } catch (e) { try { return require('../../kit/runtime/fonts'); } catch (x) { return null; } } })();
/*
 * A road name only when our fonts draw every letter of it (I119): the car's fonts have Latin, accented Latin as its
 * base letter, and Chinese; the RU build also supports Cyrillic. A name in Greek, Hebrew, Arabic, Thai, Korean and the like would come out as
 * question marks, so it is left out and the turn shows the arrow and the distance.
 */
function drawable(s, size) {
    if (!Fonts) return true;
    const f = Fonts.get('label', size, s);
    if (!f) return false;
    for (const ch of s) { const cp = ch.codePointAt(0); if (cp !== 63 && Fonts.code(f, cp) === 63) return false; }
    return true;
}

// the gear white; an estimate from revs and speed (a manual whose cluster sends none) in the second colour
const gearCol = (f) => (f.gearGuessed ? P.sub : P.text);

/** OS X's tab underline: a cyan line with a soft glow. */
function glowLine(cv, x, y, w) {
    for (let i = 6; i >= 1; i--) cv.roundRect(x - i, y - i / 2, w + 2 * i, 3 + i, (3 + i) / 2, [134, 227, 244, 14]);
    cv.roundRect(x, y, w, 3, 1.5, P.acc);
}
/** OS X glass on the glass: no frame, a soft shade fading out at its rim, its top edge brightest in the middle. */
function tile(cv, x, y, w, h) {
    for (let i = 0; i < 12; i++) cv.roundRect(x + i * 1.5, y + i * 1.5, w - i * 3, h - i * 3, 18 - i, P.tile);
    for (let k = 0; k < 40; k++) {
        const f = k / 39;
        cv.fillRect(x + 18 + f * (w - 36), y + 1, (w - 36) / 39 + 1, 1.5, [190, 235, 255, Math.round(70 * Math.sin(Math.PI * f))]);
    }
}
/** A readout as OS X writes values: the label in mint, the value white, the unit in mint under it. */
function readout(cv, x, y, r) {
    const col = r.tone === 'cold' ? P.acc : r.tone === 'warm' ? P.mid : r.tone === 'hot' ? P.high : P.text;
    T(cv, r.label, x, y, 22, P.sub, { align: 'center' });
    T(cv, r.value == null ? '--' : r.value, x, y + 50, 50, col, { font: 'bold', align: 'center' });
    if (r.unit) T(cv, r.unit, x, y + 78, 20, P.sub, { align: 'center' });
}

/** The colour of a 500 rpm segment starting at r (Redline's rule). */
function segCol(r, f) {
    if (f.cue && f.cue.limiter) return f.blink ? P.high : [255, 122, 108, 90];
    return r >= f.redline ? P.high : r + 250 >= f.shift ? P.mid : P.low;
}
/**
 * Where the yellow shift band starts (I451, like M cars): at the shift point, or lead rpm before it (the setting Yellow
 * band: 'off', 0, 500, 1000, 1500), up to the red zone; none while the oil is cold (cold.js lowers the scale then).
 */
function bandOf(f, lead) {
    if (!f || lead === 'off' || f.cold || !isNum(f.shift) || !isNum(f.redline)) return null;
    const at = Math.max(0, f.shift - (Number(lead) || 0));
    return at < f.redline ? at : null;
}
const BAND = [255, 220, 148, 70], RED_ZONE = [255, 122, 108, 70];
/** The rev bar in (x, y, w, h) with its 1000 rpm numbers over it. */
function tach(cv, x, y, w, h, f) {
    const max = f.max || 8000, rpm = isNum(f.rpm) ? f.rpm : 0;
    const slant = Math.round(h * 0.4), X = (r) => x + Math.min(1, Math.max(0, r / max)) * (w - slant);
    const seg = (a, b, c) => { const xa = X(a) + 2, xb = X(b) - 2; if (xb > xa) cv.quad([[xa + slant, y], [xb + slant, y], [xb, y + h], [xa, y + h]], c); };
    const band = isNum(f.band) ? f.band : null;
    for (let r = 0; r < max; r += 500) {
        if (band === null || r >= f.redline || r + 500 <= band) seg(r, r + 500, r >= f.redline ? RED_ZONE : P.off);
        else {
            // the band's part of this segment in yellow, the rest as usual
            if (band > r) seg(r, band, P.off);
            seg(Math.max(r, band), Math.min(r + 500, f.redline), BAND);
            if (f.redline < r + 500) seg(f.redline, r + 500, RED_ZONE);
        }
        if (rpm > 50 && r + 250 <= rpm) seg(r, Math.min(r + 500, rpm), segCol(r, f));
    }
    if (isNum(f.shift) && f.shift < f.redline) cv.roundRect(X(f.shift) + slant - 1.5, y - 10, 3, 8, 1.5, P.mid);
    cv.roundRect(X(f.redline) + slant - 1.5, y - 10, 3, 8, 1.5, P.high);
    // cold oil (cold.js): the red zone starts at the safe limit; the engine's own redline keeps a dim mark
    if (f.cold && isNum(f.cold.redline) && f.cold.redline > f.redline) cv.roundRect(X(f.cold.redline) + slant - 1.5, y - 10, 3, 8, 1.5, P.sub);
    for (let k = 0; k * 1000 <= max; k++) {
        const r = k * 1000, on = r <= rpm;
        T(cv, k, X(r) + slant, y - 16, 20, r >= f.redline ? P.high : on ? P.text : P.sub, { align: 'center', font: on ? 'bold' : 'label' });
    }
    if (isNum(f.peak) && f.peak > rpm + 50) { const px = X(Math.min(f.peak, max)); cv.line(px + slant, y, px, y + h, 2, P.text); }
}
/** While it warms: why the shift point and the red zone are lowered, in a word (lib/warmup.js shift, I54). */
function coldWord(cv, x, y, f, align) {
    if (f.cold && f.cold.word) T(cv, f.cold.word, x, y, 18, P.mid, { font: 'bold', align: align || 'left' });
}
/** The revs as a number: big digits with "rpm" under them. */
function rpmText(cv, x, y, f, align) {
    const v = isNum(f.rpm) ? Math.round(f.rpm / 10) * 10 : null;
    T(cv, v == null ? '--' : v.toLocaleString('en-US').replace(/,/g, ' '), x, y, 30, f.cue && f.cue.limiter && f.blink ? P.high : P.text, { font: 'bold', align: align || 'left' });
    T(cv, 'rpm', x, y + 20, 18, P.sub, { align: align || 'left' });
}
/** The shift lights as OS X's segment bar: they count in from f.cue.from to f.cue.at, all flash at the shift. */
function lights(cv, x, y, w, h, f) {
    const n = 12, gap = 6, sw = (w - gap * (n - 1)) / n, cue = f.cue || {};
    const flash = cue.shift || cue.limiter, rpm = isNum(f.rpm) ? f.rpm : 0;
    const k = cue.at > cue.from ? Math.max(0, Math.min(1, (rpm - cue.from) / (cue.at - cue.from))) : 0;
    const on = Math.ceil(k * (n - 1));
    for (let i = 0; i < n; i++) {
        const q = i / (n - 1), c = q < 0.5 ? P.low : q < 0.84 ? P.mid : P.high;
        const col = flash ? (f.blink ? P.high : P.off) : i < on ? c : P.off;
        cv.roundRect(x + i * (sw + gap), y, sw, h, 3, col);
    }
}
/** A turn arrow (right; mir -1 for left) in a box at (x, y) of 48 px. */
function arrow(cv, x, y, dir, c) {
    const d = String(dir || '');
    const m = /LEFT/.test(d) ? -1 : 1, cx = x + 24;
    if (!/LEFT|RIGHT/.test(d)) {
        cv.line(cx, y + 46, cx, y + 12, 7, c); cv.triangle([[cx - 14, y + 16], [cx, y], [cx + 14, y + 16]], c);
        return;
    }
    cv.line(cx - m * 10, y + 46, cx - m * 10, y + 18, 7, c); cv.line(cx - m * 10 - m * 0.5, y + 18, cx + m * 10, y + 18, 7, c);
    cv.triangle([[cx + m * 8, y + 4], [cx + m * 24, y + 18], [cx + m * 8, y + 32]], c);
}

function gear(cv, x, y, f) {
    T(cv, f.gear == null ? '-' : f.gear, x, y, 120, gearCol(f), { font: 'bold', align: 'center' });
    glowLine(cv, x - 34, y + 16, 68);
}
/**
 * The speed limit sign (limit.js), light on the glass like everything else: a ring and the number. A mapped limit has
 * the red ring; the country's usual limit for that road, because nothing is mapped, or a limit with a condition, a
 * grey one (I286, F309). Over the limit
 * by the driver's margin the number turns red too. No limit (a German motorway): the ring with a slash.
 */
function sign(cv, x, y, r, s) {
    const ring = s.inferred || s.limit === 255 ? [176, 190, 200, 255] : P.high;
    cv.circle(x, y, r, ring);
    cv.circle(x, y, r - Math.max(5, r * 0.16), BLACK);
    if (s.limit === 255) { cv.line(x - r * 0.55, y + r * 0.55, x + r * 0.55, y - r * 0.55, Math.max(4, r * 0.12), P.text); return; }
    const n = String(s.limit), size = n.length > 2 ? r * 0.82 : r * 1.0;
    T(cv, n, x, y + size * 0.36, size, s.over ? P.high : P.text, { font: 'bold', align: 'center' });
}
const hasSign = (f) => !!(f.limit && f.limit.limit);
function drive(cv, f) {
    const cx = 400;
    gear(cv, cx, 160, f);
    // the sign takes the fourth readout's place
    const rs = (f.readouts || []).slice(0, hasSign(f) ? 3 : 4), at = [cx - 330, cx - 170, cx + 170, cx + 330];
    if (hasSign(f)) sign(cv, at[3], 122, 44, f.limit);
    rs.forEach((r, i) => readout(cv, at[i], 82, r));
    [cx - 250, cx - 90, cx + 90, cx + 250].forEach((x, i) => { if (rs.length + (hasSign(f) ? 1 : 0) > (i < 2 ? i + 1 : i)) cv.fillRect(x, 76, 1.5, 84, P.line); });
    tach(cv, cx - 320, 234, 560, 16, f);
    coldWord(cv, cx - 320, 274, f);
    rpmText(cv, cx + 262, 252, f);
}
function track(cv, f) {
    const cx = 400, lap = f.lap || {};
    lights(cv, cx - 330, 36, 660, 22, f);
    T(cv, f.gear == null ? '-' : f.gear, cx, 186, 128, gearCol(f), { font: 'bold', align: 'center' });
    glowLine(cv, cx - 34, 202, 68);
    T(cv, lap.name || 'Lap', cx - 306, 120, 22, P.sub, { verbatim: !!lap.name && !/^Lap [0-9]+$/.test(lap.name) });
    T(cv, lap.time || '--', cx - 306, 174, 48, P.text, { font: 'bold' });
    T(cv, 'Delta', cx + 124, 120, 22, P.sub);
    const dl = lap.delta, dcol = !isNum(dl) ? P.text : dl <= 0 ? P.good : P.high;
    T(cv, isNum(dl) ? (dl > 0 ? '+' : '') + dl.toFixed(2) : '--', cx + 124, 174, 48, dcol, { font: 'bold' });
    tach(cv, cx - 320, 262, 560, 12, f);
    coldWord(cv, cx - 320, 298, f);
    rpmText(cv, cx + 262, 278, f);
}
function turn(cv, f) {
    const cx = 400, t = f.turn || {};
    arrow(cv, cx - 200, 94, t.dir, P.acc);
    T(cv, (t.dist == null ? '--' : t.dist) + (t.unit ? ' ' + t.unit : ''), cx - 130, 124, 44, P.text, { font: 'bold' });
    if (t.road && drawable(t.road, 24)) T(cv, t.road, cx - 130, 160, 24, P.sub, { verbatim: true });
    if (t.eta) T(cv, t.eta, cx + 210, 124, 20, P.sub, { align: 'right' });
    if (hasSign(f)) sign(cv, cx + 300, 126, 40, f.limit);
    T(cv, f.gear == null ? '-' : f.gear, cx - 270, 266, 64, gearCol(f), { font: 'bold', align: 'center' });
    tach(cv, cx - 220, 252, 470, 14, f);
    coldWord(cv, cx - 220, 290, f);
    rpmText(cv, cx + 262, 264, f);
}

/** The rim fade: every pixel's light times an ellipse that is 1 in the middle and 0 at the picture's edge. */
let MASK = null, EDGE = null;
function fade(cv) {
    const w = cv.w, h = cv.h, d = cv.d;
    if (!MASK || MASK.length !== w * h) {
        MASK = new Uint8Array(w * h);
        const edge = [];
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const dx = (x + 0.5 - w / 2) / (w / 2), dy = (y + 0.5 - h / 2) / (h / 2);
                const r = Math.sqrt(dx * dx * 0.88 + dy * dy * 0.45);
                const a = r < 0.82 ? 1 : r > 1.0 ? 0 : 1 - (r - 0.82) / 0.18;
                MASK[y * w + x] = Math.round(255 * a * a * (3 - 2 * a));
                if (MASK[y * w + x] !== 255) edge.push(y * w + x);
            }
        }
        // only the rim is touched each frame (D36): the middle stays as drawn
        EDGE = Int32Array.from(edge);
    }
    for (let k = 0; k < EDGE.length; k++) {
        const i = EDGE[k], m = MASK[i], p = i * 4;
        d[p] = d[p] * m / 255; d[p + 1] = d[p + 1] * m / 255; d[p + 2] = d[p + 2] * m / 255; d[p + 3] = d[p + 3] * m / 255;
    }
}

/** A thin tick scale for the minimal layout (owner's picture h-09): a tick each 250 rpm, taller each 1000, lit up to
 * the revs in the low / mid / high colours, the numbers under the thousands. */
function ticks(cv, x, y, w, f) {
    const max = f.max || 8000, rpm = isNum(f.rpm) ? f.rpm : 0, n = max / 250;
    for (let i = 0; i <= n; i++) {
        const r = i * 250, tx = x + w * r / max, big = r % 1000 === 0, h = big ? 22 : 12;
        const c = r <= rpm ? segCol(r, f) : r >= f.redline ? [255, 122, 108, 110] : isNum(f.band) && r >= f.band ? [255, 220, 148, 110] : P.off;
        cv.fillRect(tx - 1.5, y + 22 - h, 3, h, c);
        if (big) T(cv, r / 1000, tx, y + 48, 20, r >= f.redline ? P.high : r <= rpm ? P.text : P.sub, { align: 'center' });
    }
}
function minimal(cv, f) {
    const cx = 400;
    T(cv, f.gear == null ? '-' : f.gear, cx - 130, 170, 110, gearCol(f), { font: 'bold', align: 'center' });
    glowLine(cv, cx - 160, 186, 60);
    T(cv, isNum(f.speed) ? Math.round(f.speed) : '--', cx + 150, 170, 110, P.text, { font: 'bold', align: 'right' });
    T(cv, f.speedUnit || 'km/h', cx + 162, 170, 24, P.sub);
    if (hasSign(f)) sign(cv, cx + 300, 132, 44, f.limit);
    ticks(cv, cx - 280, 214, 560, f);
    coldWord(cv, cx, 300, f, 'center');
}

/**
 * Our own map (owner 2026-12-10, hudmap.js): the roads round the car from the OpenStreetMap pack, heading up, on the left;
 * the road the car is on in the accent, the others dim, the car a chevron where it is. On the right the speed, the limit
 * sign when it is on and the next turn while a route runs. Without a map in the car yet, a line says why.
 */
const MAP = { cx: 250, cy: 262, s: 0.86, x0: 34, y0: 14, x1: 468, y1: 334 };
/** A segment clipped to the map's box (Liang-Barsky), or null when it is outside. */
function clip(a, b) {
    let t0 = 0, t1 = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const ps = [-dx, dx, -dy, dy], qs = [a[0] - MAP.x0, MAP.x1 - a[0], a[1] - MAP.y0, MAP.y1 - a[1]];
    for (let i = 0; i < 4; i++) {
        if (ps[i] === 0) { if (qs[i] < 0) return null; continue; }
        const r = qs[i] / ps[i];
        if (ps[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
    return [[a[0] + t0 * dx, a[1] + t0 * dy], [a[0] + t1 * dx, a[1] + t1 * dy]];
}
function mapRoads(cv, roads) {
    const at = (q) => [MAP.cx + q[0] * MAP.s, MAP.cy - q[1] * MAP.s];
    roads.forEach((r) => {
        const w = Math.max(2, r.w * MAP.s * (r.on ? 1.25 : 0.95)), c = r.on ? P.acc : [150, 210, 250, 92];
        let run = [];
        const flush = () => { if (run.length > 1) cv.polyline(run, w, c); run = []; };
        for (let i = 1; i < r.pts.length; i++) {
            const seg = clip(at(r.pts[i - 1]), at(r.pts[i]));
            if (!seg) { flush(); continue; }
            if (!run.length) run.push(seg[0]);
            else { const l = run[run.length - 1]; if (Math.abs(l[0] - seg[0][0]) > 0.5 || Math.abs(l[1] - seg[0][1]) > 0.5) { flush(); run.push(seg[0]); } }
            run.push(seg[1]);
        }
        flush();
    });
}
function map(cv, f) {
    const m = f.map;
    if (m && m.roads && m.roads.length) mapRoads(cv, m.roads);
    else {
        T(cv, 'Map', MAP.cx, 150, 30, P.sub, { align: 'center', font: 'bold' });
        T(cv, m && m.why ? m.why : 'Roads show once the map', MAP.cx, 190, 22, P.sub, { align: 'center' });
        if (!(m && m.why)) T(cv, 'of your region is in the car', MAP.cx, 218, 22, P.sub, { align: 'center' });
    }
    // the car: a chevron pointing up, with a soft glow under it
    const x = MAP.cx, y = MAP.cy;
    cv.circle(x, y, 20, [134, 227, 244, 30]);
    cv.convex([[x, y - 18], [x + 13, y + 13], [x, y + 6]], P.text);
    cv.convex([[x, y - 18], [x, y + 6], [x - 13, y + 13]], P.text);
    // right: the speed, the sign, the turn
    const rx = 640;
    T(cv, isNum(f.speed) ? Math.round(f.speed) : '--', rx, 130, 96, P.text, { font: 'bold', align: 'center' });
    T(cv, f.speedUnit || 'km/h', rx, 162, 22, P.sub, { align: 'center' });
    const t = f.turn || {};
    if (t.dir) {
        arrow(cv, rx - 104, 210, t.dir, P.acc);
        T(cv, (t.dist == null ? '--' : t.dist) + (t.unit ? ' ' + t.unit : ''), rx - 44, 246, 34, P.text, { font: 'bold' });
        if (t.road && drawable(t.road, 20)) T(cv, t.road, rx - 44, 276, 20, P.sub, { verbatim: true });
        if (hasSign(f)) sign(cv, rx - 128, 104, 34, f.limit);
    } else if (hasSign(f)) sign(cv, rx, 250, 42, f.limit);
}

const LAYOUTS = { drive, track, turn, minimal, map };
// what never moves and is the dearest to draw, under everything else: the glass tiles, drawn once a layout (a tile is
// 12 soft shades over each other, most of a picture's time when it was drawn 30 times a second)
const STILL = {
    track: (cv) => { tile(cv, 70, 82, 230, 120); tile(cv, 500, 82, 230, 120); },
    turn: (cv) => { tile(cv, 170, 60, 460, 132); },
};
const BLACK = [0, 0, 0, 255], stills = {};
/** The canvas seen in the design space. */
function scaled(canvas) {
    if (!canvas._p96s) { canvas._p96s = new ScaledCanvas(1, 1, K); canvas._p96s.w = DW; canvas._p96s.h = DH; canvas._p96s.canvas = canvas; }
    return canvas._p96s;
}
/** The picture of a layout before its values: black, with its tiles. */
function start(canvas, layout) {
    if (!STILL[layout]) { canvas.clear(BLACK); return; }
    let s = stills[layout];
    if (!s || s.w !== canvas.w || s.h !== canvas.h) {
        s = stills[layout] = new Canvas(canvas.w, canvas.h);
        s.clear(BLACK);
        STILL[layout](scaled(s));
    }
    canvas.d.set(s.d);
}
function draw(canvas, f) {
    start(canvas, f.layout);
    (LAYOUTS[f.layout] || drive)(scaled(canvas), f);
    fade(canvas);
    return canvas;
}

module.exports = { draw, IW, IH, DW, DH, LAYOUTS: Object.keys(LAYOUTS), segCol, bandOf, drawable, P };
