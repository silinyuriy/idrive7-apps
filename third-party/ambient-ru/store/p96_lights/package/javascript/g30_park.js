// SPDX-License-Identifier: GPL-3.0-only
'use strict';

// Central locking, not the boot lid, the key button or a door contact.
// Same wire enum as Standby. An unknown value is never proof of unlock.
function lockOf(x) {
    if (Number.isInteger(x)) return x === 1 ? false : x >= 2 && x <= 12 ? true : null;
    if (typeof x !== 'string' || /(^|_)(NICHT|NOT)_/.test(x)) return null;
    if (/(^|_)(UNLOCKED|UNSECURED|ENTRIEGELT)$/.test(x)) return false;
    return /(^|_)(LOCKED|SECURED|VERRIEGELT|GESICHERT)$/.test(x) ? true : null;
}

class Parking {
    constructor(now, grace) {
        this.now = now;
        this.grace = grace;
        this.state = null;
        this.lock = null;
        this.sealed = false;
        this.exitAt = null;
    }

    // A real drive end may skip 12, 7 or 5. Duplicate reports from the
    // two condition subscriptions must not restart any timer.
    condition(n) {
        const old = this.state;
        if (n === old) return false;
        this.state = n;
        this.exitAt = null;
        if (n <= 2) {
            // Preserve a confirmed lock. An old unlocked state is not
            // evidence that the next parking cycle is also unlocked.
            if (this.lock === true) this.sealed = true;
            this.lock = null;
        } else if (n === 3) {
            if (this.lock === true) this.sealed = true;
            if (old > 3 && !this.sealed && this.lock === false) this.exitAt = this.now();
        } else if (n === 8 || n === 10) {
            this.sealed = false;
        }
        return old > 3 && !this.sealed && (n === 5 || n === 12 ||
            (n === 7 && (old === 8 || old === 10 || old === 12)) || this.exitAt !== null);
    }

    panel(v, moving) {
        if (!v || !Object.prototype.hasOwnProperty.call(v, 'statusCentralLockingSystem')) return;
        const old = this.lock;
        this.lock = lockOf(v.statusCentralLockingSystem);
        if (this.lock !== false) this.exitAt = null;
        if (this.lock === false) this.sealed = false;
        // Automatic locking while driving is not a new parking lock
        // when the same panel is repeated after the engine stops.
        // Some drives report ignition (7) throughout. Motion can classify
        // a new lock, never clear a parking lock or override a drive end.
        const autoLock = this.state === 8 || this.state === 10 ||
            (this.state === 7 && moving === true);
        if (this.lock === true && old !== true && !autoLock) this.sealed = true;
    }

    disconnected() {
        this.lock = null;
        this.exitAt = null;
    }

    finishing() {
        if (this.state !== 3 || this.exitAt === null || this.lock !== false || this.sealed) return false;
        const elapsed = this.now() - this.exitAt;
        if (elapsed < 0 || elapsed >= this.grace) this.exitAt = null;
        return this.exitAt !== null;
    }
}

// Complement the normal door-close repair if the BDC has already changed
// the cabin while a door is still open. Only the previously verified look
// is eligible. Never stage a selection or broadcast over a warning strip.
async function checkOpen(lights, current) {
    const start = require('./g30_start'), lin = require('./lin');
    const sample = lights._groupSample, scene = lights.scene;
    const valid = () => current() && !lights.held && !lights._stopped && lights.scene === scene &&
        !lights._starting && !lights._startPending && !lights._doorReturns.size && !lights._own.size &&
        !lights._moving(50, true) && lights.bdc === lin.BDC && lights._groupSample === sample &&
        !(lights._overs && Array.from(lights._overs.values()).some(o => !o.door));
    const exact = (a,b) => a && b && a.every((v,i)=>v === b[i]);
    if (!sample || !scene || !valid() || sample.level !== scene.upper.bright ||
        sample.level !== scene.lower.bright || !exact(sample.base, scene.lower.rgb) ||
        !exact(sample.accent, scene.upper.rgb)) return;
    const did = lin.BUSES[0].read;
    const raw = await require('./turns').exclusive(lights.diag, physical => {
        if (valid()) return physical(lin.BDC, 0x22, did, 800,
            u => u && u[0] === 0x62 && u[1] === did[0] && u[2] === did[1],
            {maxRetries:0, hardTimeoutMs:800, callTimeoutMs:800});
    });
    if (!raw || !valid()) return;
    let live;
    try { live = start.inventory(raw); } catch (e) { return; }
    const warnings = lights._overs ? Array.from(lights._overs.values()) : [];
    const due = lights.now();
    for (const l of lights.lights) {
        if (warnings.some(o => o.test(l))) continue;
        const got = live[l.nad - 1], was = sample.zones[l.nad - 1];
        if (got.bright === was.bright && got.rgb.every((v,i) => Math.abs(v-was.rgb[i]) <= 3)) continue;
        // Reuse the writer's cancellable repair queue. One pass, interleaved
        // with door signals. The writer always takes the *current* colour.
        lights._doorReturns.set(l, {cabin:true, closed:due, sent:due, due});
    }
    if (lights._doorReturns.size) {
        lights._frame = null;
        lights._kick();
    }
}

module.exports = { Parking, lockOf, checkOpen };
