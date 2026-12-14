// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * A call ringing (F201): BMW's call card on the HUD can outlast cluster-render's own wait for pop-ups, so the picture came
 * back over it while the phone still rang. The head unit's ConnectivityAggregator.aggregatedCallState is one value for all
 * the phone's calls: DISCONNECTED 0, INCOMING 1, ACTIVE 2, DIALING 3, HELD 4. Only INCOMING counts (the card sits on the
 * HUD then); a running or outgoing call keeps the picture. The picture comes back BACK_MS after the ringing stops
 * (answered, declined or missed), and a ring longer than MAX_RING_MS is let go, so a lost "call over" never keeps the HUD
 * off. A head unit without the interface never sends it, and the HUD works as before. Same rule as Redline's call.js.
 *
 *   const c = new Call(log);
 *   c.feed(v, now)     an aggregatedCallState value (a name or a number, bare or in a one-field object)
 *   c.away(now)        true while the picture gives way to the call card (now: ms, a clock that is never set)
 */
const IFACE = 'de.bmw.infotainment.connectivity.telephony.ConnectivityAggregator';
const NAMES = { DISCONNECTED: 0, INCOMING: 1, ACTIVE: 2, DIALING: 3, HELD: 4 };
const LABEL = ['none', 'ringing', 'active', 'dialing', 'held'];
const BACK_MS = 2000, MAX_RING_MS = 90000;
const clock = () => { const h = process.hrtime(); return h[0] * 1e3 + h[1] / 1e6; };

/** The call state 0 to 4, else null. */
function stateOf(v) {
    if (v && typeof v === 'object') {
        const k = Object.keys(v);
        if (k.length !== 1) return null;
        v = v[k[0]];
    }
    if (typeof v === 'number') return v >= 0 && v <= 4 ? v : null;
    if (typeof v === 'string') { const n = NAMES[v.toUpperCase()]; return n === undefined ? null : n; }
    return null;
}

class Call {
    constructor(log) { this.log = log; this.state = null; this.ringAt = null; this.endAt = null; this.odd = false; this.stale = false; }
    feed(v, now) {
        if (now === undefined) now = clock();
        const n = stateOf(v);
        if (n === null) { if (!this.odd && this.log) { this.odd = true; this.log.info('hud: call state not read: ' + JSON.stringify(v)); } return; }
        if (n === this.state) return;
        if (n === 1) { this.ringAt = now; this.stale = false; } else if (this.state === 1) this.endAt = now;
        if (this.log) this.log.info('hud: phone ' + LABEL[n] + (n === 1 ? ', the picture gives way to the call card' : ''));
        this.state = n;
    }
    away(now) {
        if (now === undefined) now = clock();
        if (this.state === 1) {
            if (now - this.ringAt <= MAX_RING_MS) return true;
            if (!this.stale && this.log) this.log.info('hud: still ringing after ' + MAX_RING_MS / 1000 + ' s, the picture back');
            this.stale = true;
            return false;
        }
        return this.endAt !== null && now >= this.endAt && now - this.endAt < BACK_MS;
    }
}

module.exports = { Call, stateOf, IFACE, BACK_MS, MAX_RING_MS };
