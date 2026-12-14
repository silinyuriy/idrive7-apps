// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Light for the Drift page: the renderer has no blur, so a glow is a small picture made once per colour, drawn at any size and
 * as strong as asked.
 *
 *   L.glow(cv, x, y, rx, ry, colour, k)     a soft light round x, y (k 0..1: how strong)
 *   L.deep(colour)                         the colour deeper, for light spread over the ground
 */
function lib() { try { return require('./garage_ui'); } catch (e) { return require('../../lib/ui'); } }
const REC = (function () { try { return require('./kit/record'); } catch (e) { return require('../../kit/runtime/record'); } })();
const UI = lib(), C = UI.C;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const isLight = () => UI.look.theme === 'light';

const BASE = 0x6a20e000, N = 96, KEEP = 14;
const held = new Map();         // colour -> id, the one used longest ago first
let next = BASE, shape = null;
/** Noise of half a step either way, so a slow fall shows no rings. */
function grain() { let s = 77; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }

function falloff() {
    if (shape) return shape;
    shape = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const d = Math.hypot((x + 0.5) / N * 2 - 1, (y + 0.5) / N * 2 - 1), e = clamp(1 - d, 0, 1);
        shape[y * N + x] = e * e * (0.45 + 0.55 * e);
    }
    return shape;
}
function glow(cv, x, y, rx, ry, colour, k) {
    k = clamp(k, 0, 1);
    if (k < 0.04) return;
    // colours in steps of 16: an angle that moves does not make a new picture every frame
    const c = UI.withAlpha(colour, 1).slice(0, 3).map((v) => Math.min(255, Math.round(v / 16) * 16)), light = isLight(), key = c.join() + (light ? 'l' : '');
    let id = held.get(key);
    if (id !== undefined) held.delete(key);
    else {
        if (held.size >= KEEP) { const old = held.keys().next().value; id = held.get(old); held.delete(old); } else id = next++;
        const f = falloff(), px = new Uint8Array(N * N * 4), rnd = grain();
        for (let i = 0, o = 0; i < f.length; i++, o += 4) {
            const q = f[i];
            if (q <= 0) continue;
            const g = rnd();
            px[o] = Math.min(255, c[0] * q + g); px[o + 1] = Math.min(255, c[1] * q + g); px[o + 2] = Math.min(255, c[2] * q + g);
            // on the dark page light only adds; on the light one it has to cover, or nothing would show
            if (light) px[o + 3] = Math.max(px[o], px[o + 1], px[o + 2], Math.min(255, 255 * q));
        }
        REC.setImage(id, N, N, px);
    }
    held.set(key, id);
    UI.faded(cv, k, () => cv.image(id, x - rx, y - ry, 2 * rx, 2 * ry));
}

/** The accent deeper: a pale colour spread thin over the ground would look grey. */
function deep(colour) { const c = UI.withAlpha(colour, 1).slice(0, 3), lo = Math.min.apply(null, c) * 0.75; return c.map((v) => Math.round(clamp((v - lo) * 1.25, 0, 255))); }

module.exports = { glow, deep };
