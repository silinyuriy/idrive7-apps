// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The charge light: while a plug-in hybrid or an electric car charges, the cabin's ambient light fills front to back
 * up to the charge level for a few seconds, once when charging starts and once at each 10 % step, amber when low and
 * green at full. Off by default (setting Charge light). Read from the Electric app's shared values (lib/engine.js
 * electricShare): nothing shows unless Electric runs and says the car is charging. Never held on, so the car can
 * sleep; the gate of main.js (Light control, the car locked and left) still decides whether anything is sent.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const SHOW_MS = 6000;       // how long one show lasts
const FILL_MS = 2500;       // the fill running up to the charge level
const FADE_MS = 800;        // the fade out at the end
const LOW = [255, 140, 0], FULL = [0, 220, 60];

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

class ChargeLight {
    constructor() { this.step = null; this.soc = null; this.at = 0; this.until = 0; }

    /**
     * share: electricShare() or null; on: the setting is on; now: ms. -> true when a show starts now (charging began,
     * or the charge crossed into another 10 % step). Not charging, no fresh share or the setting off: forgets the step,
     * so the next start of charging shows again.
     */
    tick(share, on, now) {
        if (!on || !share || !share.charging || typeof share.soc !== 'number' || !isFinite(share.soc)) {
            this.step = null; this.until = 0;
            return false;
        }
        const soc = clamp(share.soc, 0, 100), step = Math.floor(soc / 10);
        if (this.step === step) return false;
        this.step = step; this.soc = soc; this.at = now; this.until = now + SHOW_MS;
        return true;
    }

    showing(now) { return this.until > 0 && now >= this.at && now < this.until; }
}

/** The colour of the fill at a charge level, 0 to 100: amber when low, green at full. */
function colourAt(soc) {
    const f = clamp(soc, 0, 100) / 100;
    return LOW.map((c, i) => Math.round(c + (FULL[i] - c) * f));
}

/**
 * What a cabin light shows ms into a show at a charge level: u is its place front (0) to back (1). The fill runs up to
 * the level in FILL_MS; lights past the level stay dark; the whole fades out over the last FADE_MS.
 */
function lightAt(u, ms, soc) {
    const level = clamp(soc, 0, 100) / 100 * clamp(ms / FILL_MS, 0, 1);
    const fade = clamp((SHOW_MS - ms) / FADE_MS, 0, 1);
    const lit = clamp((level - clamp(u, 0, 1)) / 0.06 + 1, 0, 1);       // a soft edge at the level
    return { rgb: colourAt(soc), bright: Math.round(80 * lit * fade) };
}

/** A cabin light's place 0 (front) to 1 (back) from carview.js lightU (the cabin is 0.28 to 0.72 on that way). */
const cabinU = (flowU) => clamp((flowU - 0.28) / 0.44, 0, 1);

module.exports = { ChargeLight, colourAt, lightAt, cabinU, SHOW_MS, FILL_MS, FADE_MS };
