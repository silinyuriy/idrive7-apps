// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The car's own speed limit and cruise speed, logged only (I405, first step). Nobody has read these members on a car yet:
 * DisplayDataServer functionalLibraryData lists xSpeedLimitAssist (vSLISpeedValue, countryCode) and cruiseCtrlSpeedHUD
 * (with ldmSym and statusLimiter); TrafficSignRecognition sends presentClassLimitSpeed (5 km/h steps on a G20, 10 = 50),
 * nextClassLimitSpeed and recognitionNoPassing. Each is logged as it came, when it changes, so one drive can be compared
 * with the signs; nothing is shown from them until a drive confirms what they mean.
 * activeCruiseControl is logged too: another HUD app drops its layer while it says the cluster shows the cruise readout,
 * because a picture on the HUD scene moves the cluster to its speech layout and the readout disappears (F278). One drive
 * with cruise on tells whether ours must do the same and which value means shown; until then nothing changes.
 *
 *   const s = new CarSign(log);
 *   s.feed(src, value)    src: 'display' (a functionalLibraryData value) or a TrafficSignRecognition member's name
 */
const MEMBERS = ['xSpeedLimitAssist', 'vSLISpeedValue', 'countryCode', 'cruiseCtrlSpeedHUD', 'ldmSym', 'statusLimiter', 'activeCruiseControl'];
const MAX_LINES = 300;          // a run logs at most this many, so a member that changes all the time cannot fill the log
const MAX_CHARS = 300;

/** The first value of key anywhere in v (depth first), or undefined. */
function find(v, key, depth) {
    if (!v || typeof v !== 'object' || (depth || 0) > 6) return undefined;
    if (Object.prototype.hasOwnProperty.call(v, key)) return v[key];
    const ks = Object.keys(v);
    for (let i = 0; i < ks.length; i++) { const r = find(v[ks[i]], key, (depth || 0) + 1); if (r !== undefined) return r; }
    return undefined;
}

/** The members of a functionalLibraryData value this is about, as { name: value } (only those it has), or null. */
function pick(msg) {
    const out = {};
    let any = false;
    MEMBERS.forEach((k) => { const v = find(msg, k); if (v !== undefined) { out[k] = v; any = true; } });
    return any ? out : null;
}

class CarSign {
    constructor(log) { this.log = log; this.said = {}; this.lines = 0; }
    feed(src, value) {
        const v = src === 'display' ? pick(value) : value;
        if (v === null || v === undefined) return false;
        let text;
        try { text = JSON.stringify(v); } catch (e) { return false; }
        if (text === undefined || this.said[src] === text) return false;
        this.said[src] = text;
        if (this.lines >= MAX_LINES) return false;
        this.lines++;
        if (this.log) this.log.info('car sign: ' + src + ' ' + (text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) + '...' : text) + (this.lines === MAX_LINES ? ' (no more this run)' : ''));
        return true;
    }
}

module.exports = { CarSign, pick, find, MEMBERS, MAX_LINES };
