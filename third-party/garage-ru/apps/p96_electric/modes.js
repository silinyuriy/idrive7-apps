// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The driving mode switched for the driver, on a plug-in hybrid only (T76, owner's decision D51). Two choices, both off
 * until the driver turns them on:
 *
 *   Battery Control at every start: the car always starts in Hybrid; once it is ready to drive, Battery Control is asked
 *   for, with the charge target set in the car's own menu.
 *   Sport at a low charge: once the charge is down to the level set, the Sport mode chosen is asked for, so the engine
 *   does the work and the rest of the charge stays (for heating the parked car, for a town later).
 *
 * Each at most once per drive, and only while the car is ready to drive (its state 10). It is the same switch as the
 * car's own button, through the car's own interface (FES, fesVehicleDynamicSwitchHMI), never a diagnostic write. A mode
 * the driver picks is left alone for the rest of the drive. A request the car did not follow is sent once more, then not
 * again until the next drive. A car that has not itself reported a plug-in hybrid's mode is never sent anything.
 *
 *   const s = new ModeSwitch({ write(value) -> Promise, log, justBooted })
 *   s.car(state, now); s.mode(raw, now); s.charge(pct, now);
 *   s.tick(now, { start: bool, low: 'off' | 'sport' | 'sportInd' | 'sportPlus', at: % })     once or more a second
 *   s.did    what it did on this drive: '' | 'control' | 'sport'
 */
const READY = 10, STARTING = 8;
const NUM = { PHEV_SPORT_STANDARD: 15, PHEV_SPORT_INDIVIDUAL: 16, PHEV_HYBRID_STANDARD: 17, PHEV_HYBRID_ECO: 18, PHEV_HYBRID_COMFORT: 19,
    PHEV_ELECTRIC_STANDARD: 20, PHEV_ELECTRIC_INDIVIDUAL: 21, PHEV_BATTERYCONTROL: 22, PHEV_SPORT_PLUS: 23 };
const HYBRID = 17, CONTROL = 22;
const LOW = { sport: 15, sportInd: 16, sportPlus: 23 };
const SAVES = [17, 18, 19, 20, 21];        // Hybrid and Electric: the modes that use the charge up
const SETTLE_MS = 3000;                    // ready to drive this long before the first request
const RESET_MS = 10000;                    // the last drive's mode may still be reported; the car's own step back to Hybrid is not the driver
const START_MS = 60000;                    // Battery Control only in the first minute of a drive
const ANSWER_MS = 6000;                    // the car reports the new mode within this, else asked once more
const TRIES = 2;
const CHARGE_OLD_MS = 60000;

/** A mode the car reports, a name or a number, as its number, or null. */
function numberOf(raw) {
    if (typeof raw === 'number') return raw >= 1 && raw <= 40 ? raw : null;
    return Object.prototype.hasOwnProperty.call(NUM, raw) ? NUM[raw] : null;
}
const nameOf = (n) => Object.keys(NUM).filter((k) => NUM[k] === n)[0];

/** What goes to the car's switch: the mode asked for, nothing else changed. */
function request(n) {
    return { operationTargetModeDrivingExperience: nameOf(n), operationSetupStartUpModusDrivingExperience: 'SIGNAL_UNBEFUELLT', operationUpdateTargetModusDrivingExperience: 3 };
}

class ModeSwitch {
    constructor(o) {
        this.write = o.write; this.log = o.log; this.justBooted = o.justBooted || (() => false);
        this.state = null; this.now = null; this.hybrid = false; this.soc = null; this.socT = 0;
        this._new(null);
    }
    _new(at) { this.readyAt = at; this.startDone = at === null; this.lowDone = at === null; this.ask = null; this.did = ''; }
    car(n, t) {
        if (typeof n !== 'number') return;
        const was = this.state;
        this.state = n;
        if (n < STARTING) { this._new(null); return; }
        if (n !== READY || this.readyAt !== null) return;
        this._new(t);
        // the app came up in the middle of a drive (an update, a restart): whatever is set now was the driver's doing
        if (was === null && !this.justBooted()) this.startDone = true;
    }
    mode(raw, t) {
        const n = numberOf(raw);
        if (n === null) return;
        const was = this.now;
        this.now = n;
        if (n >= 15 && n <= 23) this.hybrid = true;
        if (was === n || was === null) return;
        const a = this.ask;
        if (a && n === a.to) {
            this.did = a.why; this.ask = null;
            this.log.info('mode: ' + nameOf(n) + ' is on');
        } else if (this.readyAt !== null && !(n === HYBRID && t - this.readyAt < RESET_MS)) {
            // someone else changed it: the driver. Nothing more on this drive, at the start or at a low charge (F313);
            // an open request is dropped
            this.startDone = true; this.lowDone = true;
            if (a) { this.ask = null; this.log.info('mode: the driver chose another one, left alone'); }
        }
    }
    charge(pct, t) { if (typeof pct === 'number' && isFinite(pct) && pct > 0 && pct <= 100) { this.soc = pct; this.socT = t; } }
    _send(t) {
        const a = this.ask;
        a.tries++; a.at = t;
        this.log.info('mode: asking for ' + nameOf(a.to) + (a.tries > 1 ? ' once more' : ''));
        Promise.resolve().then(() => this.write(request(a.to))).catch((e) => this.log.warn('mode: ' + (e && e.message ? e.message : e)));
    }
    tick(t, set) {
        if (!this.hybrid || this.state !== READY || this.readyAt === null || t - this.readyAt < SETTLE_MS) return;
        const a = this.ask;
        if (a) {
            if (a.why === 'control' ? !set.start : LOW[set.low] !== a.to) { this.ask = null; return; }       // switched off meanwhile
            if (t - a.at < ANSWER_MS) return;
            if (a.tries < TRIES) { this._send(t); return; }
            this.ask = null;
            this.log.warn('mode: the car did not take ' + nameOf(a.to) + ', not asked again on this drive');
            return;
        }
        if (!this.startDone) {
            if (t - this.readyAt > START_MS || this.now !== HYBRID && this.now !== null && t - this.readyAt > RESET_MS) this.startDone = true;
            else if (set.start && this.now === HYBRID) {
                this.startDone = true;
                this.ask = { to: CONTROL, why: 'control', tries: 0, at: 0 };
                this._send(t);
                return;
            }
        }
        const to = LOW[set.low];
        if (!this.lowDone && to && SAVES.indexOf(this.now) >= 0 && this.soc !== null && t - this.socT < CHARGE_OLD_MS && this.soc <= Number(set.at)) {
            this.lowDone = true;
            this.ask = { to: to, why: 'sport', tries: 0, at: 0 };
            this._send(t);
        }
    }
}

module.exports = { ModeSwitch, request, numberOf, LOW };
