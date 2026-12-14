// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * xdview.js - the xDrive page's reads (owner 2026-12-10: an xDrive screen, shown only on a car with xDrive). Reads only:
 * nothing here writes (the one xDrive write stays in xdrive.js, behind its own switch and warning).
 *
 * Whether the car has xDrive: its transfer case (VTG, unit 0x19) is asked who it is (22 F1 50), once a start, a while
 * after the start. A positive answer is xDrive, and that is kept (xdview.json), so the page is there from the next
 * start on at once. NO_ANSWERS reads without an answer, a minute apart, are a car without one for this start (a rear
 * wheel drive car: the page stays hidden); a car that once answered is never taken back to "no" by a missed read.
 *
 * While the page is on the screen, every POLL_MS: the DSC's xDrive state (22 DB E1 to 0x29: 01 normal, 00 off) and,
 * once, the DSC's identity (22 F1 50). Nothing is read while the page is not shown, apart from the one check above.
 *
 *   const x = new XDriveView({ link, record, now, log });
 *   x.detect()          the check, call it now and then (it does nothing once settled for this start)
 *   x.poll(shown, wantFront)  one step while the page is shown (wantFront: also the transfer case's front torque)
 *   x.view()            { has: true | false | null, vtg, dsc, state: 'normal' | 'off' | null, stateAt, front, frontOpen }
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const VTG = 0x19, DSC = 0x29, DID_ID = 0xF150, DID_LMV = 0xDBE1;
const FIRST_MS = 20000;          // the first check this long after the start: the car's units are up by then
const AGAIN_MS = 60000;          // a check without an answer is asked again this much later
const NO_ANSWERS = 3;            // this many checks without an answer: no xDrive on this start
const POLL_MS = 2000;
const DID_FRONT = 0xDB32;        // the transfer case's front axle torque (T318), asked only when the car sends no split
const FRONT_MISSES = 3;          // this many reads in a row without a usable answer: not asked again this start
const FRONT_HOLD_MS = 6000;      // the last good front torque is shown this long
const FRONT_SMOOTH = 0.35;       // each new read moves the shown torque this share of the way
const CLUTCH_OPEN_NM = 5;        // this little or less to the front: the clutch is open, all to the rear
const hex2 = (b) => (b < 16 ? '0' : '') + b.toString(16).toUpperCase();

/** 62 F1 50 <data> -> the SGBD index ('0F2850'), or '' when the reply is not one. */
function sgbdIndex(uds) {
    if (!uds || uds[0] !== 0x62 || uds[1] !== 0xF1 || uds[2] !== 0x50 || uds.length < 6) return '';
    return Array.prototype.slice.call(uds, 3).map(hex2).join('').replace(/^0+(?=.{6})/, '');
}
/**
 * 62 DB 32 <a b ...> -> the torque the transfer case sends to the front axle in Nm: a and b signed 16 bit, Nm x 4
 * (T318, I242); null for anything else or a value out of -200 to 2500 Nm. From one upstream app on a G05 45e, not
 * seen on a car of ours.
 */
function frontTorque(uds) {
    if (!uds || uds.length < 5 || uds[0] !== 0x62 || uds[1] !== 0xDB || uds[2] !== 0x32) return null;
    let raw = (uds[3] << 8) | uds[4];
    if (raw & 0x8000) raw -= 0x10000;
    const nm = raw / 4;
    return nm >= -200 && nm <= 2500 ? nm : null;
}
/** 62 DB E1 vv -> 'normal' (01) or 'off' (00); null for anything else. */
function lmvState(uds) {
    if (!uds || uds.length < 4 || uds[0] !== 0x62 || uds[1] !== 0xDB || uds[2] !== 0xE1) return null;
    return uds[3] ? 'normal' : 'off';
}

class XDriveView {
    /** opts: { link: () => Promise<{ available, read(target, did) }>, record: { get(), set(obj) }, now?, log?, start? } */
    constructor(opts) {
        this.linkFn = opts.link;
        this.record = opts.record || { get: () => null, set: () => {} };
        this.now = opts.now || (() => Date.now());
        this.log = opts.log || { info() {}, warn() {} };
        this.link = null;
        this.busy = false;
        this.start = typeof opts.start === 'number' ? opts.start : this.now();
        this.nextCheck = this.start + FIRST_MS;
        this.misses = 0;
        let rec = null;
        try { rec = this.record.get(); } catch (e) { rec = null; }
        this.has = rec && rec.has === true ? true : null;     // kept from an earlier start: only a yes is kept
        this.vtg = rec && typeof rec.vtg === 'string' ? rec.vtg : null;
        this.settled = false;                                  // this start's check is done
        this.dsc = null;
        this.state = null;
        this.stateAt = 0;
        this.nextPoll = 0;
        this.front = null;                                     // the transfer case's front axle torque, Nm (T318)
        this.frontAt = 0;
        this.frontMisses = 0;
    }

    async _link() {
        if (!this.link) this.link = await this.linkFn();
        return this.link && this.link.available !== false ? this.link : null;
    }

    /** The transfer case asked who it is, once a start (again after a miss); a yes is kept. */
    async detect() {
        if (this.settled || this.busy || this.now() < this.nextCheck) return;
        this.busy = true;
        try {
            const l = await this._link();
            if (!l) { this.nextCheck = this.now() + AGAIN_MS; return; }
            const r = await l.read(VTG, DID_ID);
            const idx = sgbdIndex(r);
            if (idx) {
                this.settled = true;
                if (this.has !== true || this.vtg !== idx) {
                    this.log.info('xdrive page: transfer case found (' + idx + ')');
                    try { this.record.set({ has: true, vtg: idx }); } catch (e) { /* not kept */ }
                }
                this.has = true; this.vtg = idx;
                return;
            }
            this.misses++;
            if (this.misses >= NO_ANSWERS) {
                this.settled = true;
                if (this.has !== true) { this.has = false; this.log.info('xdrive page: no transfer case answered, the page stays hidden'); }
                return;
            }
            this.nextCheck = this.now() + AGAIN_MS;
        } catch (e) {
            this.nextCheck = this.now() + AGAIN_MS;
        } finally { this.busy = false; }
    }

    /**
     * One step while the page is on the screen: the DSC's identity once, then xDrive's state every POLL_MS. wantFront:
     * the car sends no torque split of its own (BasicDataSet), so the transfer case's front axle torque (22 DB 32) is
     * asked too; a transfer case that gives no usable answer FRONT_MISSES times in a row is not asked again this start.
     */
    async poll(shown, wantFront) {
        if (!shown || this.has !== true || this.busy || this.now() < this.nextPoll) return;
        this.busy = true;
        this.nextPoll = this.now() + POLL_MS;
        try {
            const l = await this._link();
            if (!l) return;
            if (this.dsc === null) this.dsc = sgbdIndex(await l.read(DSC, DID_ID)) || null;
            const s = lmvState(await l.read(DSC, DID_LMV));
            if (s) { this.state = s; this.stateAt = this.now(); }
            if (wantFront && this.frontMisses < FRONT_MISSES) {
                let r = null;
                try { r = await l.read(VTG, DID_FRONT); } catch (e) { r = null; }
                const nm = frontTorque(r);
                // only a transfer case that never gave it is left alone: one that did is asked again after a quiet spell
                if (nm === null) { if (!this.frontSeen) this.frontMisses++; if (this.frontMisses === FRONT_MISSES) this.log.info('xdrive page: the transfer case gives no front axle torque (22 DB 32), not asked again this start'); }
                else {
                    this.frontMisses = 0; this.frontSeen = true;
                    const held = this.front !== null && this.now() - this.frontAt < FRONT_HOLD_MS;
                    this.front = held ? this.front + FRONT_SMOOTH * (nm - this.front) : nm;
                    this.frontAt = this.now();
                }
            }
        } catch (e) { /* asked again next round */ } finally { this.busy = false; }
    }

    /**
     * What the page shows; a state older than three rounds is no state. front: the transfer case's front axle torque
     * in Nm (smoothed), held FRONT_HOLD_MS after the last good read, else null; frontOpen: the clutch is open (all to
     * the rear).
     */
    view() {
        const fresh = this.state && this.now() - this.stateAt < POLL_MS * 3;
        const fr = this.front !== null && this.now() - this.frontAt < FRONT_HOLD_MS ? this.front : null;
        return { has: this.has, vtg: this.vtg, dsc: this.dsc, state: fresh ? this.state : null, stateAt: this.stateAt,
            front: fr, frontOpen: fr === null ? null : fr <= CLUTCH_OPEN_NM };
    }
}

/**
 * The wheels as the page reads them: { front, rear, diff } in km/h (diff: front minus rear) once the car moves over
 * 10 km/h and all four came, else null. On xDrive the front axle turns a little faster through a bend; a steady
 * difference on a straight road at a steady speed is the transfer case working against a mismatched tyre.
 */
function axles(wheels, speed) {
    if (!wheels || typeof speed !== 'number' || speed < 10) return null;
    const ok = ['FL', 'FR', 'RL', 'RR'].every((k) => typeof wheels[k] === 'number' && isFinite(wheels[k]));
    if (!ok) return null;
    const front = (wheels.FL + wheels.FR) / 2, rear = (wheels.RL + wheels.RR) / 2;
    return { front, rear, diff: front - rear };
}

/**
 * The car's own torque split (T121, I108): BasicDataSet valueDistributionLongitudinalTorqueRearAxisFrontAxis and its
 * qualifier -> the share to the rear axle in %, or null. Taken only when the qualifier says valid (2 or 10, or a name
 * starting SIGNALWERT_IST_GUELTIG, "with recalibration needed" included). Two upstream readings of the field differ:
 * the share in % (1 to 100) or in steps of 0.01 % (up to 10000). xDrive always drives the rear, so a share of 1 % or
 * less does not happen: 1 to 100 is read as %, 101 to 10000 as 0.01 %; 0, 65535 and anything else is no value.
 * Neither reading is proven on a car (from two upstream apps, both marked not seen on a car).
 */
const SPLIT_FRESH_MS = 10000;
function rearShare(raw, qual) {
    const valid = qual === 2 || qual === 10 || (typeof qual === 'string' && /^SIGNALWERT_IST_GUELTIG/.test(qual));
    if (!valid || typeof raw !== 'number' || !isFinite(raw) || raw !== Math.round(raw)) return null;
    if (raw >= 1 && raw <= 100) return raw;
    if (raw > 100 && raw <= 10000) return raw / 100;
    return null;
}

module.exports = { XDriveView, axles, sgbdIndex, lmvState, rearShare, frontTorque, SPLIT_FRESH_MS, VTG, DSC, POLL_MS, FIRST_MS, AGAIN_MS, NO_ANSWERS,
    FRONT_MISSES, FRONT_HOLD_MS, CLUTCH_OPEN_NM };
