'use strict';
/**
 * lever.js - Ambient config: quick pulls (3 unless the Strobe page says 2, 4 or 5: setting strobeLeverPulls, issue #304) of the headlight-flasher lever while parked (while driving too with the
 * setting strobeLeverDriving, for private property) start the strobe (Strobe page's Lever start, off until switched
 * on); held HOLD_MS while it flashes stops it (0.5 or 1 s with the setting strobeLeverHold, #317).
 *
 * The car's Vehicle2.statusMainBeam_headlightFlasher is on while the high beam is on or the lever is pulled, so only a
 * short pulse counts as a pull: on for at most PULSE_MS, then off again. The first pull of a set comes after the beam
 * was off for at least ARM_MS, each next one within GAP_MS of the last; the pulls-th (PULLS unless given) is the set. Held longer it is the
 * high beam, and a slower pull starts a set over. After a set nothing counts for COOL_MS.
 *
 * While the strobe flashes, the signal follows its flashes too, so pulls cannot be told from them: the lever held on
 * for HOLD_MS (and for three times the longest the flashes alone kept it on, should they keep it on longer) is the
 * stop. Only a run shorter than LEARN_MS counts as the flashes' own: the strobe's flashes last 80-150 ms, so a longer
 * run is the lever, a hold the strobe broke off (#317), and raises nothing. Nothing counts as a pull then, nor for
 * COOL_MS after the strobe ends.
 *
 *   const lv = new Lever({ pulls }); lv.beam(on, t) -> true once for each set of lv.pulls pulls (t: ms); lv.cool(t)
 *   lv.flashing(on, t) -> true once when the lever is held while the strobe flashes; lv.flashEnd(t)
 *   lv.flashSeen() -> what the reads showed while it flashed (for the log), null when nothing was read
 */
const ARM_MS = 1000, PULSE_MS = 1500, GAP_MS = 1200, PULLS = 3, COOL_MS = 2000, HOLD_MS = 2000, LEARN_MS = 1000;

/* The hold that stops the strobe: 500, 1000 or 2000 ms (the Strobe page's setting strobeLeverHold, #317), else HOLD_MS. */
const HOLDS = [500, 1000, 2000];
const holdOf = (x) => { const n = Number(x); return HOLDS.indexOf(n) >= 0 ? n : HOLD_MS; };

/* The pulls a set takes: 2 to 5 (a setting's string or a number), else PULLS. */
const pullsOf = (x) => { const n = Number(x); return n >= 2 && n <= 5 && Math.floor(n) === n ? n : PULLS; };
const QUICK_MIN_MS = 500, QUICK_MARGIN_MS = 200, QUICK_IDLE_MS = 1000, QUICK_SAMPLE_GAP_MS = 400;
// Timed BDC flashes are capped at 150 ms. At a 100 ms sample interval a 500 ms physical pull
// can expose only 300 ms between its first and last ON samples. Stop-only; never a start command.
const TIMED_STOP_MS = 300, TIMED_SAMPLE_GAP_MS = 250;

/* The signal's value: true on, false off, null not known (names or wire numbers). */
const beamOf = (v) => (v === 'EIN' || v === 1 ? true : v === 'AUS' || v === 0 ? false : null);

class Lever {
    constructor(o) { this.pulls = pullsOf(o && o.pulls); this.hold = holdOf(o && o.hold); this.offAt = null; this.onAt = null; this.pull = false; this.count = 0; this.lastEnd = null; this.coolUntil = 0; }

    beam(on, t) {
        if (on === null) { this.offAt = null; this.onAt = null; this.count = 0; return false; }
        if (!on) {
            if (this.onAt !== null) {
                const counts = this.pull && t - this.onAt <= PULSE_MS && t >= this.coolUntil;
                this.count = counts ? this.count + 1 : 0;
                this.lastEnd = counts ? t : null;
                this.onAt = null;
            }
            if (this.offAt === null) this.offAt = t;
            if (this.count >= this.pulls) { this.count = 0; return true; }
            return false;
        }
        if (this.onAt === null) {
            this.onAt = t;
            // the next pull of a set, or the first one after the beam was off long enough
            const next = this.count > 0 && this.lastEnd !== null && t - this.lastEnd <= GAP_MS;
            if (!next) this.count = 0;
            this.pull = next || (this.offAt !== null && t - this.offAt >= ARM_MS);
            this.offAt = null;
        }
        return false;
    }

    cool(t) { this.coolUntil = t + COOL_MS; this.count = 0; }

    flashing(on, t) {
        if (!this.run) this.run = { from: null, longest: 0, fired: false, reads: 0, ons: 0, onMax: 0 };
        const r = this.run;
        r.reads++;
        if (on !== true) {
            if (r.from !== null && !r.fired && t - r.from < this.learnMs()) r.longest = Math.max(r.longest, t - r.from);
            r.from = null; r.fired = false;
            return false;
        }
        r.ons++;
        if (r.from === null) r.from = t;
        r.onMax = Math.max(r.onMax, t - r.from);
        if (r.fired || t - r.from < this.holdMs()) return false;
        r.fired = true;
        return true;
    }

    /**
     * Experimental stop only: the OEM status combines the flasher lever and
     * the high beam. This is not a direct measurement of stalk position.
     * Cancel only on an on period longer than observed flashes, after two
     * completed pulses or a quiet off period. Do not infer a pull from stale
     * or unknown samples. This detector must never start a strobe.
     */
    quickStop(on, t, timed) {
        if (timed) return this.timedStop(on, t);
        if (on !== true && on !== false) { this.quickReset(); return false; }
        if (!this.quick) this.quick = { last: null, offAt: null, onAt: null, observed: false, armed: false, longest: 0, pulses: 0, fired: false };
        const q = this.quick;
        if (q.last !== null && (t < q.last || t - q.last > QUICK_SAMPLE_GAP_MS)) {
            this.quickReset();
            return this.quickStop(on, t);
        }
        q.last = t;
        if (!on) {
            if (q.onAt !== null && q.observed && !q.fired) {
                q.longest = Math.max(q.longest, t - q.onAt);
                q.pulses++;
            }
            q.onAt = null;
            q.armed = false;
            q.observed = false;
            if (q.offAt === null) q.offAt = t;
            return false;
        }
        if (q.onAt === null) {
            q.observed = q.offAt !== null;
            q.armed = q.observed && (q.pulses >= 2 || t - q.offAt >= QUICK_IDLE_MS);
            q.onAt = t;
            q.offAt = null;
        }
        if (!q.armed || q.fired || t - q.onAt < Math.max(QUICK_MIN_MS, 2 * q.longest + QUICK_MARGIN_MS)) return false;
        q.fired = true;
        return true;
    }

    timedStop(on, t) {
        if (on !== true && on !== false) { this.timed = null; return false; }
        if (!this.timed || (this.timed.last != null && (t < this.timed.last || t - this.timed.last > TIMED_SAMPLE_GAP_MS))) {
            this.timed = { last: null, off: false, from: null, fired: false };
        }
        const q = this.timed;
        q.last = t;
        if (!on) { q.off = true; q.from = null; return false; }
        if (!q.off || q.fired) return false;
        if (q.from === null) q.from = t;
        if (t - q.from < TIMED_STOP_MS) return false;
        q.fired = true;
        return true;
    }

    quickReset() { this.quick = null; this.timed = null; }

    /** How long the lever has to be held now to stop the strobe. */
    holdMs() { return Math.max(this.hold, 3 * (this.run ? this.run.longest : 0)); }

    /** A run shorter than this counts as the flashes' own (LEARN_MS, under half a shorter hold: a hold the strobe broke
     *  off is the lever and must not raise it, #317). */
    learnMs() { return Math.min(LEARN_MS, this.hold / 2); }

    flashSeen() {
        const r = this.run;
        return r && r.reads ? { reads: r.reads, on: r.ons / r.reads, onMax: r.onMax, hold: this.holdMs() } : null;
    }

    /** The strobe ended: its flashes are not pulls, and the next set starts after the beam was off ARM_MS. */
    flashEnd(t) { this.run = null; this.quickReset(); this.onAt = null; this.offAt = null; this.cool(t); }
}

/** Additional stop-only input from the car's directional-indicator status.
 * The caller uses the existing OEM indication decoder. This is indication
 * state, not a direct measurement of stalk position. An active unilateral
 * indication is an independent way to request cancellation; hazards and
 * unknown/non-directional values do not request cancellation.
 * The normal OEM turn indication is neither consumed nor modified.
 */
function indicatorStop(strobe, log) {
    let last = null;
    return (side) => {
        const direction = side === 'left' || side === 'right' ? side : null;
        const changed = direction !== null && direction !== last;
        last = direction;
        if (changed && strobe.running === 'strobe') {
            if (log) log.info('strobe: stop requested by directional indicator');
            strobe.stop('indicator');
            return true;
        }
        return false;
    };
}

module.exports = { Lever, beamOf, indicatorStop, pullsOf, holdOf, HOLDS, ARM_MS, PULSE_MS, GAP_MS, PULLS, COOL_MS, HOLD_MS, LEARN_MS };
