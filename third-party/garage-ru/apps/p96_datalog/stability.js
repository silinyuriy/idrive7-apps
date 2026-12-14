// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * DSC on, DTC and DSC off from the Drift page (T138). Off until the driver turns the buttons on and confirms the warning.
 *
 * It is the car's own request for it, through the car's own interface (TPMS, chassisControl, the message the iDrive's
 * chassis menus send), never a diagnostic write. That message also carries tyre requests: here every other member always
 * says "no request", and check() refuses anything else right before it is sent.
 *
 * Nothing is ever sent by itself. DTC and DSC off only while the car stands still, by its own fresh speed signal, and
 * only when the car says how its DSC stands; DSC off needs a second press. DSC on always goes, also while driving. One
 * press is one request: the car's own state (FES, statusDSCSwitchHMI) shows whether it followed, and it is not asked
 * again. The car itself starts every drive with DSC on.
 *
 *   const s = new Stability({ log, on(): the setting, write(struct) -> Promise or null without a link, car(): { speed, t } or null,
 *       demo(), onChange() })
 *   s.state(raw)            a value of statusDSCSwitchHMI
 *   s.press(to, now)        'on' | 'dtc' | 'off'
 *   s.view(now)             { mode, can: { on, dtc, off }, armed, busy, text, bad }
 */
const SETTING = 'dscButtons';
const KEY = 'operationModeTractionDSC';
const ASK = { on: 'DSC_EINSCHALTEN', dtc: 'TRAKTIONSMODUS_EINSCHALTEN', off: 'DSC_AUSSCHALTEN' };
/** The whole message with nothing asked for. */
const NOTHING = Object.freeze({
    operationTyreSeasonTyrePressureControl: 'KEINE_AENDERUNG', operationTyrePressureControl: 'KEINE_AKTION',
    operationModeTractionDSC: 'SIGNAL_UNGUELTIG', operationTargetPressureLoadingConditionTyrePressureControl: 'SIGNAL_UNGUELTIG',
    requestObjectListTyrePressureControl: 'KEINE_LISTE_ANGEFORDERT', operationSelectionTyreAvailable: 255,
    operationIDRSelection: 'KEINE_AKTION', statusIDRMessageCenter: 'KEINE_AKTION_DURCHGEFUEHRT',
});
/** The car's own state: 2 is the help for moving off, 4 the traction mode (DTC, MDM on an M car); 13 to 15 no value. */
const MODES = { DSC_EIN: 'on', DSC_AUS: 'off', ANFAHRHILFE_AKTIV: 'dtc', TRAKTIONSMODUS_EIN: 'dtc', 0: 'on', 1: 'off', 2: 'dtc', 4: 'dtc' };
const FRESH_MS = 1500, STILL_KMH = 0.5, ARM_MS = 5000, ANSWER_MS = 4000, SAY_MS = 7000;
const NAME = { on: 'DSC on', dtc: 'DTC', off: 'DSC off' };

function modeOf(raw) {
    let v = raw && typeof raw === 'object' ? raw.displayStatusDSC2 : raw;
    if (v && typeof v === 'object') v = v.name !== undefined ? v.name : v.value;
    return (typeof v === 'string' || typeof v === 'number') && Object.prototype.hasOwnProperty.call(MODES, v) ? MODES[v] : null;
}
function request(to) {
    const r = Object.assign({}, NOTHING);
    r[KEY] = ASK[to];
    return check(r);
}
/** Throws unless r asks for one of the three DSC modes and nothing else. */
function check(r) {
    const keys = Object.keys(NOTHING);
    if (Object.keys(r).length !== keys.length || keys.some((k) => k !== KEY && r[k] !== NOTHING[k])) throw new Error('dsc: only the DSC mode may be asked for');
    if (Object.keys(ASK).every((k) => ASK[k] !== r[KEY])) throw new Error('dsc: not a mode: ' + r[KEY]);
    return r;
}

class Stability {
    constructor(o) { this.o = o; this.real = null; this.shown = 'on'; this.ask = null; this.arm = 0; this.msg = null; }
    get mode() { return this.o.demo() ? this.shown : this.real; }
    _say(text, bad, now) { this.msg = { text: text, bad: !!bad, until: now + SAY_MS }; this._changed(); }
    _changed() { if (this.o.onChange) this.o.onChange(); }
    state(raw, now) {
        const m = modeOf(raw), was = this.real;
        this.real = m;
        if (m === was) return;
        this.o.log.info('dsc: the car says ' + (m || 'nothing known'));
        if (this.ask && m === this.ask.to) { this.ask = null; this.msg = null; }
        this.arm = 0;
        this._changed();
    }
    _still(now) {
        if (this.o.demo()) return true;
        const c = this.o.car();
        return !!c && typeof c.speed === 'number' && c.speed >= 0 && c.speed < STILL_KMH && typeof c.t === 'number' && now - c.t < FRESH_MS;
    }
    /** Why to cannot be asked for now, or null. */
    why(to, now) {
        if (!this.o.on()) return 'The buttons are off in Settings.';
        if (to === 'on') return null;
        if (!this.mode) return 'The car does not say how its DSC stands, so it is left alone.';
        return this._still(now) ? null : 'Only while the car stands still.';
    }
    press(to, now) {
        if (!ASK[to]) return;
        const why = this.why(to, now);
        if (why) { this.arm = 0; this._say(why, true, now); return; }
        // DSC on is sent whatever was asked before; the others wait for the answer
        if (this.mode === to && !this.ask) { this.arm = 0; this._changed(); return; }
        if (this.ask && to !== 'on') return;
        if (to === 'off' && !(this.arm && now - this.arm < ARM_MS)) { this.arm = now; this.msg = null; this._changed(); return; }
        this.arm = 0; this.msg = null;
        if (this.o.demo()) { this.shown = to; this._changed(); return; }
        const ask = this.ask = { to: to, at: now };
        this.o.log.info('dsc: asking for ' + ASK[to] + ', it was ' + (this.real || 'unknown'));
        this._changed();
        const failed = (e) => {
            this.o.log.warn('dsc: ' + (e && e.message ? e.message : e));
            if (this.ask === ask) { this.ask = null; this._say(NAME[to] + ': this car does not take it from an app. Use the DSC button.', true, Date.now()); }
        };
        try {
            const p = this.o.write(request(to));
            if (!p) throw new Error('no link to the car');
            p.then(() => this.o.log.info('dsc: the request was taken'), failed);
        } catch (e) { failed(e); }
    }
    /** Once or more a second: an answer that did not come, texts and the second press that ran out. */
    tick(now) {
        if (this.ask && now - this.ask.at >= ANSWER_MS) {
            const to = this.ask.to;
            this.ask = null;
            this.o.log.warn('dsc: the car did not follow ' + to);
            if (this.real !== to) this._say(NAME[to] + ': the car did not follow. Use the DSC button.', true, now); else this._changed();
        }
        if (this.arm && now - this.arm >= ARM_MS) { this.arm = 0; this._changed(); }
        if (this.msg && now >= this.msg.until) { this.msg = null; this._changed(); }
    }
    view(now) {
        const armed = !!this.arm && now - this.arm < ARM_MS, can = {};
        Object.keys(ASK).forEach((k) => { can[k] = !this.why(k, now); });
        return { mode: this.mode, can: can, armed: armed, busy: this.ask ? this.ask.to : null,
            text: armed ? 'Press DSC off again. Only on a closed course.' : this.ask ? 'Asking the car...' : this.msg ? this.msg.text : '', bad: armed || !!(this.msg && this.msg.bad) };
    }
}

module.exports = { Stability, SETTING, request, check, modeOf };
