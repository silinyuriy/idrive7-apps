// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * May the HUD be drawn on now? (T81) The renderer protects the car: when the car's display drops off twice just after
 * something was put on the HUD, it turns the HUD off and keeps it off, also over a restart. So nothing is put there
 * until the display has been up for a while, and when the renderer has turned the HUD off, the app says so.
 *
 *   const r = new Ready();
 *   r.heard(text, now)   the renderer's answer to "status"
 *   r.reset(now)         a new connection
 *   r.due(now)           time to ask again (says yes once per turn)
 *   r.state(now)         'ok' | 'wait' (the display is not up long enough) | 'blocked' (the renderer turned the HUD off)
 */
const UP_MS = 30000;          // the display is up this long before the first picture
const UP_STRUCK_MS = 120000;  // and this long once the renderer has counted a drop against the HUD
const NO_ANSWER_MS = 10000;   // a renderer that does not answer "status" has no guard either: draw
const ASK_WAIT_MS = 3000, ASK_OK_MS = 30000;

/** What the status text says about the HUD: { blocked, strikes, up (seconds, null while down, undefined when not told) }. */
function read(text, target) {
    const tg = target || 'hud';
    const out = { blocked: false, strikes: 0, up: undefined };
    String(text || '').split('\n').forEach((line) => {
        const g = new RegExp('^\\s*guard:\\s*' + tg + '\\b.*:\\s*(disabled,\\s*)?(\\d+) strikes?\\b').exec(line);
        if (g) { out.blocked = out.blocked || !!g[1]; out.strikes = Math.max(out.strikes, Number(g[2])); return; }
        const d = /^\s*dcsm:\s*Dcsm2 (not )?available(?: for (\d+) s)?/.exec(line);
        if (d) out.up = d[1] || d[2] === undefined ? null : Number(d[2]);
    });
    return out;
}

class Ready {
    /** o: { target: the guard's target ('hud'), upMs: how long the display is up first (UP_MS) } */
    constructor(o) { this.o = o || {}; this.reset(0); }
    reset(now) { this.since = now; this.asked = null; this.last = null; this.upAt = null; }
    heard(text, now) {
        this.last = read(text, this.o.target);
        this.upAt = typeof this.last.up === 'number' ? now - this.last.up * 1000 : null;
    }
    due(now) {
        if (this.asked !== null && now - this.asked >= 0 && now - this.asked < (this.state(now) === 'wait' ? ASK_WAIT_MS : ASK_OK_MS)) return false;
        this.asked = now;
        return true;
    }
    state(now) {
        const l = this.last;
        if (!l) return now - this.since >= NO_ANSWER_MS ? 'ok' : 'wait';
        if (l.blocked) return 'blocked';
        if (l.up === undefined) return 'ok';
        return this.upAt !== null && now - this.upAt >= (l.strikes ? UP_STRUCK_MS : Math.max(UP_MS, this.o.upMs || 0)) ? 'ok' : 'wait';
    }
}

module.exports = { Ready, read, UP_MS, UP_STRUCK_MS, NO_ANSWER_MS };
