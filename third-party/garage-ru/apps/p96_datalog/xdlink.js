// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
// The xDrive request (2E DB E1, LMV_FUNKTION) and the DSC identification are adapted from idrive7-apps
// apps/live_adjustments/xdrive.js, MIT, Copyright (c) 2026 cauliflowermossgrape; see NOTICE.
'use strict';
/**
 * xdlink.js - Datalog's only way to the DSC and the body unit for xDrive by Cancel hold (xdrive.js, T60).
 *
 * Reads (the kit's readonly-diag.js, untouched): the Cancel key (22 E4 B4 to the body unit 0x40), the DSC's identity
 * (22 F1 50 to 0x29) and the xDrive state (22 DB E1 to 0x29: 01 normal, 00 off).
 *
 * The one write, and nothing else, through check() below:
 *   2E DB E1 00   xDrive off for this ignition cycle
 *   2E DB E1 01   xDrive back to normal
 *   10 03         the DSC's extended session, only after it refused the write as not in this session (I202)
 * to the DSC 0x29 only. No session change, no security access, no reset: a DSC that wants any of them answers with
 * a refusal, which xdrive.js shows as it is.
 */
function kit(n) {
    try { return require('./kit/' + n); } catch (e) {
        if (e.code !== 'MODULE_NOT_FOUND') throw e;
        return require('../../kit/runtime/' + n);
    }
}

const DSC = 0x29;
const LMV_DID = [0xDB, 0xE1];       // LMV_FUNKTION
const OFF = 0x00, ON = 0x01;
const byte = (b) => Number.isInteger(b) && b >= 0 && b <= 0xFF;
const hex2 = (n) => (n < 16 ? '0' : '') + n.toString(16).toUpperCase();

/** Throws unless the request is 2E DB E1 00 or 01 to the DSC. Exported for the tests. */
function check(target, sid, data) {
    if (!Array.isArray(data) || !data.every(byte) || !byte(sid) || !byte(target)) throw new Error('xdrive: bad request');
    if (target !== DSC) throw new Error('xdrive: the write only goes to the DSC (29)');
    if (sid === 0x10 && data.length === 1 && data[0] === 0x03) return true;     // the DSC's extended session, for a refused write (I202)
    if (sid !== 0x2E) throw new Error('xdrive: service ' + hex2(sid) + ' is not allowed, only 2E DB E1');
    if (data.length !== 3 || data[0] !== LMV_DID[0] || data[1] !== LMV_DID[1] || (data[2] !== OFF && data[2] !== ON)) {
        throw new Error('xdrive: 2E ' + data.map(hex2).join(' ') + ' is not the xDrive request');
    }
    return true;
}

const PRIVATE = new WeakMap();      // XdLink -> { diag, ro, ready }

class XdLink {
    constructor(signals, log) {
        this.log = log;
        const { Diag } = kit('diag');
        const { ReadOnlyDiag } = kit('readonly-diag');
        const diag = new Diag(signals, log);
        diag.quiet = true;
        PRIVATE.set(this, { diag: diag, ro: new ReadOnlyDiag(signals, log), ready: null });
    }
    init() {
        const p = PRIVATE.get(this);
        if (!p.ready) p.ready = Promise.all([p.diag.init(), p.ro.init()]).then(() => this);
        return p.ready;
    }
    get available() { const p = PRIVATE.get(this); return !!(p.ro.available && p.diag.available); }

    /** One read (22 <did>): the reply bytes, or null. */
    read(target, did, timeoutMs) { return PRIVATE.get(this).ro.read(target, did, timeoutMs || 2500); }

    /** The one write: on true sends 2E DB E1 01, false 2E DB E1 00. Resolves the DSC's reply (6E DB E1 / 7F 2E nn) or null. */
    write(on) {
        const data = LMV_DID.concat([on ? ON : OFF]);
        check(DSC, 0x2E, data);
        this.log.info('xdrive -> DSC: 2E ' + data.map(hex2).join(' '));
        return PRIVATE.get(this).diag.physical(DSC, 0x2E, data, 3000,
            (u) => (u[0] === 0x6E && u[1] === LMV_DID[0] && u[2] === LMV_DID[1]) || (u[0] === 0x7F && u[1] === 0x2E), { urgent: true });
    }
    /** The DSC's extended session (10 03), only to try a write it refused as not in this session. Resolves 50 03 .. / 7F 10 nn or null. */
    session() {
        check(DSC, 0x10, [0x03]);
        this.log.info('xdrive -> DSC: 10 03');
        return PRIVATE.get(this).diag.physical(DSC, 0x10, [0x03], 3000, (u) => (u[0] === 0x50 && u[1] === 0x03) || (u[0] === 0x7F && u[1] === 0x10), { urgent: true });
    }
}

module.exports = { XdLink, check, DSC, LMV_DID };
