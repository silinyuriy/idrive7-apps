// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * entry.js - Paget96 Garage: a tap on the app's tile opens its main screen, also when the app took long to start (mgu.js).
 *
 * The HMI takes a tile's entry state only while its "Loading app..." is up (about 10 s from the tap) and refuses it later
 * with INVALID_UUID (or INVALID_COMPONENTID right after the start). A refusal is asked again, 0.8 s apart, while tries are
 * left; a refusal on the last try opens the main screen directly, as the MGU Store does, so the driver never taps twice.
 *
 *   const open = entryOpener({
 *       map: (uuid) => promise,           // the entry mapped to the main state (once)
 *       prepare: () => promise,           // the main state's rows sent (may be null)
 *       openEntry: (uuid) => promise,     // rhmi.openEntryState
 *       openMain: () => promise,          // rhmi.openState(main): the way in when the entry is refused
 *       shown: () => {},                  // the main screen is up
 *       log, delay: 800, later: setTimeout,
 *   });
 *   open(uuid, tries);                    // tries: 1 (a tap after the start) or more (the tap that started the app)
 */

function refused(e) {
    let s = String(e && e.message ? e.message : e);
    try { s += ' ' + JSON.stringify(e || {}); } catch (x) { /* a cycle: the message is enough */ }
    return /INVALID/.test(s);
}

function entryOpener(o) {
    const later = o.later || setTimeout;
    const delay = o.delay === undefined ? 800 : o.delay;
    const log = o.log || { info() {}, warn() {}, error() {} };
    let opening = null;
    const open = (uuid, tries) => {
        if (opening) return opening;   // MainApp can send the same tap twice
        const left = tries || 1;
        let again = false;
        opening = Promise.resolve()
            .then(() => o.map(uuid))
            .then(() => (o.prepare ? o.prepare() : null))
            .then(() => o.openEntry(uuid))
            .catch((e) => {
                if (!refused(e)) throw e;
                if (left > 1) { again = true; return 'again'; }
                log.warn('entry state refused (' + String(e && e.message ? e.message : e) + '), opening the main screen directly');
                return o.openMain();
            })
            .then((r) => { if (r !== 'again' && o.shown) o.shown(); })
            .catch((e) => log.error('open entry state', e))
            .then(() => {
                opening = null;
                if (again) later(() => open(uuid, left - 1), delay);
            });
        return opening;
    };
    return open;
}

module.exports = { entryOpener, refused };
