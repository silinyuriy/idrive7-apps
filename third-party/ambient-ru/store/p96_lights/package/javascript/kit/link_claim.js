'use strict';
/**
 * link_claim.js - a write to the car goes before every other app's reads.
 *
 * The head unit has one diagnostic transport (TASU) for every app, and it takes one request at a time: a request
 * that comes while it is busy is turned away (APP_REQUEST_TEMPORARILY_NOT_ACCEPTED). Apps that only read (Datalog,
 * Health, Standby, HUD, ...) ask again 25 ms after each answer, so with a few of them running the transport was
 * nearly never free, and a write from Lights was turned away try after try: on the owner's G20 the drive mode colours
 * did not follow the mode after a start ("transport refused: APP_REQUEST_TEMPORARILY_NOT_ACCEPTED" on the By drive
 * mode card, 2026-12-12), and later in the drive, once the readers had gone quiet, they did.
 *
 *   - A process that writes (diag.js send() with opts.urgent) touches /dev/shm/mgu-link/<pid> before each write. On
 *     tmpfs: a head unit start clears it. A claim not touched for FRESH_MS counts for nothing (the writer is done or
 *     stopped).
 *   - Every other request (diag.js send() without urgent) waits while another process's claim is fresh, at most
 *     YIELD_MAX_MS for one request, so a long light show still leaves the readers about one request a second.
 *   - A process never waits for its own claim. Where the folder cannot be made or written, nothing waits.
 *
 *   LinkClaim.touch()            this process is about to write
 *   LinkClaim.others()           true while another process's claim is fresh
 *   await LinkClaim.yieldTo()    wait while another process writes (at most YIELD_MAX_MS); resolves with ms waited
 */
const fs = require('fs');
const path = require('path');

const FRESH_MS = 1500, YIELD_MAX_MS = 1000, STEP_MS = 40, TOUCH_EVERY_MS = 250, LOOK_EVERY_MS = 40;

const dir = () => process.env.MGU_LINK_CLAIMS || '/dev/shm/mgu-link';
const own = () => String(process.pid);
let made = null, touched = 0, looked = 0, seen = false;
const clock = { now: () => Date.now() };

function ready() {
    const d = dir();
    if (made === d) return true;
    try {
        try { fs.mkdirSync(d); } catch (e) { if (e.code !== 'EEXIST') throw e; }
        try { fs.chmodSync(d, 0o1777); } catch (e) { /* another app's folder: it is already open to all */ }
        made = d;
        return true;
    } catch (e) { return false; }
}

function touch() {
    const t = clock.now();
    if (t - touched < TOUCH_EVERY_MS) return;
    touched = t;
    if (!ready()) return;
    try { fs.writeFileSync(path.join(dir(), own()), String(t)); } catch (e) { /* nothing waits for us */ }
}

function others() {
    const t = clock.now();
    if (t - looked < LOOK_EVERY_MS) return seen;
    looked = t;
    seen = false;
    let names;
    try { names = fs.readdirSync(dir()); } catch (e) { return false; }
    for (const n of names) {
        if (n === own() || n.indexOf('.') >= 0) continue;
        let at = NaN;
        try { at = Number(fs.readFileSync(path.join(dir(), n), 'utf8')); } catch (e) { continue; }
        if (at > t - FRESH_MS && at <= t + 1000) { seen = true; break; }
    }
    return seen;
}

async function yieldTo() {
    const t0 = clock.now();
    while (others() && clock.now() - t0 < YIELD_MAX_MS) await new Promise((res) => setTimeout(res, STEP_MS));
    return clock.now() - t0;
}

/** For the tests: forget what was made, touched and seen. */
function reset() { made = null; touched = 0; looked = 0; seen = false; }

module.exports = { touch, others, yieldTo, reset, clock, FRESH_MS, YIELD_MAX_MS };
