// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * selftest.js - what Datalog adds to Send a report (lib/report.js details, T246, I181): a short self-test a driver can
 * send with a bug report, so a page that stays empty can be told apart from a car that does not answer.
 *
 *   lines({ demo, dme, bank2, live, tyres, now })  ->  [text]
 *
 *   demo   the demo runs (then nothing is read from the car, and the report says only that)
 *   dme    the engine unit's reader (dme.js DmeReader) or null before Datalog was first on screen; bank2 the second's
 *   live   Datalog's live values (model.js m.live): only the times the car's signals last came are used
 *   tyres  true once the tyre pressure signal subscribed, false when it failed, null not yet
 *
 * Counts and ages only: no value, no identifier of the car, no VIN and never a position (the lap timer's place is
 * not looked at). The engine unit's software index is already in the report's engine line (lib/report.js engineOf).
 */
const { ECU } = require('./dme');
const SIGNALS =[['speed', 'speedT'], ['yaw', 'yawT'], ['wheels', 'wheelsT'], ['steering', 'steerT'], ['boost', 'busBoostT'], ['axle split', 'rearShareT']];

/** How long ago t was, in words short enough for one report line; 'none' when it never came. */
function ago(t, now) {
    if (typeof t !== 'number' || !isFinite(t) || t > now + 1000) return 'none';
    const s = (now - t) / 1000;
    return s < 10 ? (Math.max(0, s)).toFixed(1) + ' s' : s < 600 ? Math.round(s) + ' s' : Math.round(s / 60) + ' min';
}

/** One reader's counts, short enough for one report line: "12 asked, 10 ok, 1 refused (1 busy), 1 silent, 2.0/s". */
function counts(st, now) {
    const secs = Math.max(1, (now - st.since) / 1000);
    return st.sent + ' asked, ' + st.answered + ' ok, ' + st.refused + ' refused' + (st.busy ? ' (' + st.busy + ' busy)' : '') +
        ', ' + st.none + ' silent, ' + (st.sent / secs).toFixed(1) + '/s';
}

function lines(o) {
    o = o || {};
    const now = typeof o.now === 'number' ? o.now : Date.now(), L = [];
    if (o.demo) return ['Demo data on: nothing is read from the car'];
    const d = o.dme;
    if (!d || !d.stats) L.push('Engine unit: not asked yet (only while Datalog is on screen)');
    else {
        L.push('Engine unit: ' + counts(d.stats, now));
        const how = d.multi === true ? 'many values a request' : d.multi === false ? 'one value a request' : 'request kind not known yet';
        const quiet = d.units && d.units.quiet && d.units.quiet(ECU, now);
        L.push('Engine unit: ' + how + (d.on ? '' : ', not reading now') + (quiet ? ', quiet now' : ''));
        const gone = Object.keys(d.tries || {}).filter((n) => d.givenUp && d.givenUp(n));
        if (gone.length) L.push('Never given: ' + gone.join(', '));
    }
    if (o.bank2 && o.bank2.stats) L.push('Bank 2 unit: ' + counts(o.bank2.stats, now));
    const lv = o.live || {}, sig = (a) => a.map((s) => s[0] + ' ' + ago(lv[s[1]], now)).join(', ');
    L.push('Signals, last came: ' + sig(SIGNALS.slice(0, 3)));
    L.push('Signals, last came: ' + sig(SIGNALS.slice(3)));
    L.push('Tyre pressures: ' + (o.tyres === true ? 'subscribed' : o.tyres === false ? 'not available' : 'not subscribed yet'));
    return L;
}

module.exports = { lines, ago, counts, SIGNALS };
