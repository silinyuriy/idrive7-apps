'use strict';
/* apps/ambient_config/lever.js: three quick flasher pulls count once; one or two do not, nor the high beam held, a set
 * that starts too soon after the beam was on, pulls too far apart, or a set in the pause after one. */
const assert = require('assert');
const path = require('path');
const { Lever, beamOf, ARM_MS, PULSE_MS, GAP_MS, COOL_MS, HOLD_MS } = require(path.join(__dirname, '..', '..', 'apps', 'ambient_config', 'lever.js'));

let n = 0;
const ok = (c, m) => { assert(c, m); n++; console.log('ok   ' + m); };
const pull = (lv, t, ms) => { lv.beam(true, t); return lv.beam(false, t + ms); };
/* three pulls of 0.3 s, 0.4 s apart, from t: whether the last one made the set */
const three = (lv, t) => [pull(lv, t, 300), pull(lv, t + 700, 300), pull(lv, t + 1400, 300)];
const lv = new Lever();
lv.beam(false, 0);
ok(three(lv, ARM_MS + 100).join() === 'false,false,true', 'off 1 s, then three quick pulls: the third makes the set, the first two not');
lv.beam(false, 5000);
ok(!pull(lv, 6200, 300) && !pull(lv, 6900, 300), 'one or two pulls: nothing');
ok(!pull(lv, 6900 + 300 + GAP_MS + 200, 300), 'a third pull too long after the second: no set (a new one starts)');
lv.beam(false, 30000);
ok(!pull(lv, 31100, PULSE_MS + 500), 'the high beam held 2 s: not a pull');
ok(!three(lv, 31100 + PULSE_MS + 500 + 200)[2], 'a set starting 0.2 s after the high beam: not off for 1 s, does not count');
lv.beam(false, 40000);
lv.cool(41000);
ok(!three(lv, 41100)[2], 'within the pause after a set: does not count');
lv.beam(false, 45000);
ok(three(lv, 46100)[2], 'after the pause: counts again');
ok(beamOf('EIN') === true && beamOf('AUS') === false && beamOf(1) === true && beamOf(0) === false && beamOf('UNGUELTIG') === null, 'the signal by name or number');
const l2 = new Lever();
l2.beam(false, 0); l2.beam(null, 500); l2.beam(false, 600);
ok(!three(l2, 1200)[2], 'unknown in between: armed again only after 1 s off');
// while the strobe flashes: its own flashes (on 0.1 s, off 0.1 s, read every 0.1 s) never stop it, the lever held does
const l3 = new Lever();
const flashFor = (lv, t0, ms) => { let hit = false; for (let t = t0; t < t0 + ms; t += 100) hit = lv.flashing(Math.floor((t - t0) / 100) % 2 === 0, t) || hit; return hit; };
ok(!flashFor(l3, 0, 10000), 'the strobe\'s flashes alone: no stop');
let stopAt = null;
for (let t = 10000; t < 10000 + HOLD_MS + 500 && stopAt === null; t += 100) if (l3.flashing(true, t)) stopAt = t;
ok(stopAt !== null && stopAt - 10000 >= HOLD_MS, 'the lever held while it flashes: stops it after ' + HOLD_MS / 1000 + ' s');
const l4 = new Lever();
ok(!flashFor(l4, 0, 600) && !l4.flashing(true, 600) && !l4.flashing(true, 600 + HOLD_MS - 100), 'held a little less: not yet');
// the strobe's last flashes, then it ends: no new start from them
const l5 = new Lever();
l5.beam(false, 0);
l5.beam(true, 1500); l5.beam(false, 1600); l5.beam(true, 1800); l5.beam(false, 1900);
l5.flashEnd(2000);
ok(!l5.beam(true, 2100) && !l5.beam(false, 2200) && !three(l5, 2300)[2], 'just after the strobe ends: its flashes and pulls start nothing');
l5.beam(false, 6000);
ok(three(l5, 7100)[2], 'a while later: three pulls start it again');

/* Directional-indicator stop-only path (OEM indication state, not lamp PWM). */
const { indicatorStop } = require(path.join(__dirname, '..', '..', 'apps', 'ambient_config', 'lever.js'));
let stopped = 0;
const fakeStrobe = { running: null, stop() { stopped++; } };
const observe = indicatorStop(fakeStrobe, { info() {} });
ok(!observe('left') && stopped === 0, 'idle direction cannot start or stop');
fakeStrobe.running = 'strobe';
ok(!observe('left') && stopped === 0, 'old direction is not a new request');
ok(!observe(null) && !observe('both') && stopped === 0, 'neutral / hazard do not stop');
ok(observe('right') && stopped === 1, 'new right indication cancels');
ok(!observe('right') && stopped === 1, 'duplicate not a new request');
observe(null);
ok(observe('left') && stopped === 2, 'new left indication cancels');
ok(!observe('both') && stopped === 2, 'hazard itself does not cancel');
fakeStrobe.running = 'show'; ok(!observe('left') && stopped === 2, 'show unchanged');
observe(null); fakeStrobe.running = 'sequence'; ok(!observe('right') && stopped === 2, 'sequence unchanged');
observe(null); fakeStrobe.running = 'stealth'; ok(!observe('left') && stopped === 2, 'stealth unchanged');
fakeStrobe.running = null; observe(null);
fakeStrobe.running = 'strobe'; ok(observe('left') && stopped === 3, 'a later strobe can be cancelled');
ok(!observe('unknown') && stopped === 3, 'unknown does not stop');
// Experimental stop path: only continuous, longer-than-observed input.
const qs = new Lever();
let hit = false;
for (let t = 0; t <= 2000; t += 100) hit = qs.quickStop(t % 200 === 100, t) || hit;
ok(!hit, 'short self-flashes do not trigger the experimental stop');
let first = null;
for (let t = 2100; t <= 3000; t += 100) if (qs.quickStop(true, t) && first === null) first = t;
ok(first === 2600, 'single sustained pull after short self-flashes requests stop at 500 ms');
ok(!qs.quickStop(true, 3100), 'one request only per run');
qs.flashEnd(3200);
ok(!qs.quickStop(true, 3300), 'reset after the strobe ends; no new stop or start from stale high');
const quiet = new Lever();
for (let t = 0; t <= 1100; t += 100) quiet.quickStop(false, t);
let quietHit = false;
for (let t = 1200; t <= 1700; t += 100) quietHit = quiet.quickStop(true, t) || quietHit;
ok(quietHit, 'one sustained pull on a previously quiet combined signal can cancel');
const stale = new Lever();
ok(!stale.quickStop(false, 0) && !stale.quickStop(false, 1000) && !stale.quickStop(true, 1100) && !stale.quickStop(true, 2200), 'late samples cannot arm or trigger a stop');
const unknown = new Lever();
for (let t = 0; t <= 1100; t += 100) unknown.quickStop(false, t);
ok(!unknown.quickStop(true, 1200) && !unknown.quickStop(null, 1300) && !unknown.quickStop(true, 1400) && !unknown.quickStop(true, 1700) && !unknown.quickStop(true, 2000), 'unknown resets the experimental evidence');
const long = new Lever();
let longHit = false;
for (let t = 0; t <= 4000; t += 100) longHit = long.quickStop(t % 1000 >= 400, t) || longHit;
ok(!longHit, 'repeat long self-flashes train the adaptive threshold without cancelling');
let longPull = false;
for (let t = 4100; t <= 6000; t += 100) longPull = long.quickStop(true, t) || longPull;
ok(longPull, 'longer-than-observed continuous state can still cancel a slow pattern');
console.log('ambient lever: ' + n + ' checks pass');
