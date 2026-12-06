'use strict';

// Observe the staged application's draw calls. A panel title is often in a cached
// layer, while the chart legend and values on top of it live in the parent frame.
const path = require('path');

function intersect(a, b) {
    return [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
}
function visible(r, tolerance = 0) { return r[2] - r[0] > tolerance && r[3] - r[1] > tolerance; }
function bounds(x, y, w, h) { return [x, y, x + w, y + h]; }
function offset(r, x, y, k) { return [r[0] * k + x, r[1] * k + y, r[2] * k + x, r[3] * k + y]; }

// Locate the painted glyphs. Advance widths also include bearings, spaces and
// tracking and can falsely report adjacent text as overlapping.
function glyphBounds(font, text, x, y, size, width, opts) {
    const scale = size / font.size;
    let pen = x - (opts.align === 'right' ? width : opts.align === 'center' ? width / 2 : 0);
    const r = [Infinity, Infinity, -Infinity, -Infinity];
    for (const char of text) {
        const g = font.glyphs[char.codePointAt(0)] || font.glyphs[63];
        if (!g) continue;
        if (g[2] && g[3]) {
            r[0] = Math.min(r[0], pen + g[4] * scale);
            r[1] = Math.min(r[1], y + g[5] * scale);
            r[2] = Math.max(r[2], pen + (g[4] + g[2]) * scale);
            r[3] = Math.max(r[3], y + (g[5] + g[3]) * scale);
        }
        pen += g[6] * scale + (opts.spacing || 0);
    }
    return r;
}

// The interval along a segment that is inside both the horizontal and vertical
// bounds. Comparing the trace's bounding box would flag captions in empty areas.
function crosses(a, b, rect) {
    let lo = 0, hi = 1;
    for (let axis = 0; axis < 2; axis++) {
        const d = b[axis] - a[axis];
        if (!d) {
            if (a[axis] < rect[axis] || a[axis] > rect[axis + 2]) return false;
        } else {
            const t0 = (rect[axis] - a[axis]) / d, t1 = (rect[axis + 2] - a[axis]) / d;
            lo = Math.max(lo, Math.min(t0, t1));
            hi = Math.min(hi, Math.max(t0, t1));
        }
    }
    return hi >= lo;
}

function install(kit) {
    const record = require(path.join(kit, 'record'));
    const {Canvas} = require(path.join(kit, 'canvas'));
    const fonts = require(path.join(kit, 'fonts'));
    const {t} = require(path.join(kit, 'i18n'));
    const surfaces = new WeakMap(), layers = new Map(), buffers = new WeakMap();
    function state(cv) {
        if (!surfaces.has(cv)) surfaces.set(cv, {items: [], active: true, clip: null});
        return surfaces.get(cv);
    }
    function add(cv, type, r, text, trace) {
        const st = state(cv);
        if (!st.active) return;
        const box = st.clip ? intersect(r, st.clip) : r;
        if (visible(box)) st.items.push({type, r: box, text, trace});
    }
    function copy(cv, items, x, y, k) {
        for (const item of items) add(cv, item.type, offset(item.r, x, y, k), item.text,
            item.trace && item.trace.map(p => [p[0] * k + x, p[1] * k + y]));
    }
    function after(obj, name, hook) {
        const original = obj[name];
        obj[name] = function(...args) {
            const result = original.apply(this, args);
            hook.call(this, result, ...args);
            return result;
        };
    }

    const p = record.Recorder.prototype;
    for (const proto of [p, Canvas.prototype]) {
        after(proto, proto === p ? 'reset' : 'clear', function() { surfaces.delete(this); });
        after(proto, 'text', function(width, source, x, y, size, color, opts = {}) {
            if (!width || !state(this).active) return;
            const text = opts.literal ? String(source) : t(source);
            const font = fonts.get(opts.font || 'label', size * (this.textScale || 1), text);
            if (font) add(this, 'text', glyphBounds(font, text, x, y, size, width, opts), text);
        });
        after(proto, proto === p ? 'clip' : 'setClip', function(_, x, y, w, h) { state(this).clip = bounds(x, y, w, h); });
        after(proto, proto === p ? 'noclip' : 'resetClip', function() { state(this).clip = null; });
    }
    after(p, 'xf', function(_, scale, x, y) {
        const place = this.place;
        // The native chrome has its own layout audit and coordinate system.
        state(this).active = !scale || !!(place && scale === place.scale && x === place.ox && y === place.oy);
    });
    const make = record.makeLayer;
    record.makeLayer = function(w, h, draw, scale) {
        let items;
        const layer = make(w, h, cv => { draw(cv); items = state(cv).items; }, scale);
        layers.set(layer.layerId, items);
        return layer;
    };
    after(p, 'blit', function(_, layer, x, y) { copy(this, layers.get(layer.layerId) || [], x, y, 1); });
    // The Live Data home-screen widget replays its recorder into a scaled image.
    after(p, 'words', function(words) { buffers.set(words.buffer, this); });
    after(record, 'play', function(_, words, cv) {
        if (cv.canvas && cv.k && buffers.has(words.buffer)) copy(cv.canvas, state(buffers.get(words.buffer)).items, 0, 0, cv.k);
    });
    const G = require(path.join(kit, 'gauges'));
    after(G, 'panel', function(r, cv) { add(cv, 'panel', bounds(r.x, r.y, r.w, r.h)); });
    after(p, 'roundRect', function(_, x, y, w, h) {
        if (h >= 4 && h <= 20 && w >= 5 * h) add(this, 'bar', bounds(x, y, w, h));
    });
    after(p, 'polyline', function(_, pts) {
        if (pts.length < 4 || pts[pts.length - 1][0] - pts[0][0] < 100) return;
        if (!pts.every((p, i) => i === 0 || p[0] >= pts[i - 1][0])) return;
        const ys = pts.map(p => p[1]);
        add(this, 'trace', [pts[0][0], Math.min(...ys) - 1, pts[pts.length - 1][0], Math.max(...ys) + 1], null, pts);
    });

    return function inspect(frame, page) {
        const {items} = state(frame);
        const screen = bounds(0, 0, frame.w, frame.h + (frame.extraUsed ? frame._extra : 0));
        const panels = items.filter(item => item.type === 'panel');
        const graphics = items.filter(item => item.type === 'trace' || item.type === 'bar');
        const prior = [], problems = [];
        for (const item of items.filter(it => it.type === 'text')) {
            const r = item.r;
            if (!visible(intersect(screen, r))) continue;
            const issue = message => problems.push(page + ': ' + JSON.stringify(item.text) + ' ' + message +
                ' [' + r.map(Math.round).join(', ') + ']');
            const outside = (a, b) => a[0] < b[0] - 2 || a[2] > b[2] + 2;
            if (outside(r, screen) || r[1] < -2 || r[3] > screen[3] + 2) issue('extends beyond the screen');
            for (const {r: p} of panels) {
                // Both baselines/edges must lie in the same row of panels.
                if (r[1] < p[1] || r[3] > p[3]) continue;
                if ((r[0] > p[0] && r[0] < p[2] - 15 && r[2] > p[2] + 2) ||
                    (r[2] < p[2] && r[2] > p[0] + 15 && r[0] < p[0] - 2)) {
                    issue('crosses panel ' + p.map(Math.round).join(', '));
                    break;
                }
            }
            const inset = [r[0] + 2, r[1] + 2, r[2] - 2, r[3] - 2];
            for (const {type, r: g, trace} of graphics) {
                const overlap = intersect(inset, g);
                if (!visible(overlap)) continue;
                if (type === 'trace' && trace.some((p, i) => i && crosses(trace[i - 1], p, overlap))) {
                    issue('crosses a plotted trace');
                    break;
                }
                // A label centred inside a highlighted button belongs there.
                // A scale entering a neighbouring label from one side does not.
                if (type === 'bar' && (inset[0] < g[0] - 2 || inset[2] > g[2] + 2) &&
                    overlap[3] - overlap[1] >= 3 && overlap[2] - overlap[0] >= 3) {
                    issue('crosses a horizontal bar');
                    break;
                }
            }
            for (const other of prior) {
                if (other.text === item.text && r.every((v, j) => Math.abs(v - other.r[j]) < 3)) continue;
                if (visible(intersect(r, other.r), 2)) issue('overlaps ' + JSON.stringify(other.text));
            }
            prior.push(item);
        }
        return {textRuns: prior.length, problems};
    };
}
module.exports = {install};
