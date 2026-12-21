'use strict';

const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const N = require('../src/hud_nav_route');
const E = require('../src/hud_eta_route');
const recorded = require('./fixtures/recorded-carplay-maneuvers.json');
const copy = (v) => JSON.parse(JSON.stringify(v));
let assertions = 0;
function eq(actual, wanted, label) { assert.deepStrictEqual(actual, wanted, label); assertions++; }
function ok(value, label) { assert.ok(value, label); assertions++; }
const sample = () => copy(recorded.samples[0].reply);
function reply(events) { return { GuidanceEventListError: 'NO_ERROR', viewContent: [{ eventsInView: events }] }; }
function turn(dir, distance, unit) { return { intersection: { direction: dir, formattedDistance: { distance: distance, unit: unit }, unreliable: false } }; }

function parserTests() {
    const bytes = fs.readFileSync(path.join(__dirname, '../src/redline_nav.js'));
    eq(crypto.createHash('sha256').update(bytes).digest('hex'), '2d26bb40d6656342a3866c984216513b0e98bc585cf7f4ff5107da36cf7325ed', 'complete Redline decoder copied without alteration');
    eq(recorded.samples.length, 149, 'all recorded G21/Apple Maps event replies included');
    const counts = {};
    recorded.samples.forEach((s) => {
        const m = N.decodeNext(s.reply);
        ok(m && m.label && m.distance, 'recorded next maneuver + distance, source line ' + s.line);
        counts[m.kind] = (counts[m.kind] || 0) + 1;
        eq(Object.keys(m).sort(), ['kind', 'dir', 'geom', 'exit', 'exitAngle', 'side', 'distance', 'label'].sort(), 'no roads, route IDs or destination metrics in output');
    });
    eq(counts, { turn: 90, branch: 41, roundabout: 13, destination: 5 }, 'recorded kinds retained');
    eq(N.decodeNext(recorded.samples[0].reply), { kind: 'turn', dir: 'LEFT', geom: null, exit: null, exitAngle: null, side: null, distance: '1 км', label: 'Налево' }, 'first real maneuver');
    eq(N.decodeNext(recorded.samples[1].reply).distance, '900 м', 'rawDistance stays 1; formattedDistance controls display');
    [0, 900, 999999, 4294967295].forEach((raw) => {
        const r = sample(); r.viewContent[0].eventsInView[0].intersection.formattedDistance.rawDistance = raw;
        r.viewContent[0].eventsInView[0].intersection.distanceToDestination = 43210;
        eq(N.decodeNext(r).distance, '1 км', 'raw distance and distance to final destination never replace maneuver distance');
    });
    eq(N.decodeNext(reply([turn(5, '200', 4)])).label, 'Направо', 'numeric direction and unit use existing catalog decoder');
    eq(N.decodeNext(reply([turn('RIGHT', '½ mi', 'MILE_UK')])).distance, '0,5 мили', 'existing fraction decoding is preserved');
    const missingDistance = N.decodeNext(reply([turn('RIGHT', '200', 'NONE')]));
    eq(missingDistance.distance, null, 'unknown unit never guessed');
    ['-1', '4294967295', '12<script>', '1\n2'].forEach((v) => eq(N.decodeNext(reply([turn('LEFT', v, 'METER')])).distance, null, 'invalid displayed quantity omitted'));
    eq(N.decodeNext(reply([turn('UNKNOWN', '20', 'METER'), turn('RIGHT', '70', 'METER')])), null, 'unknown first direction never skipped in favor of second turn');
    eq(N.decodeNext(reply([{ futureKind: { formattedDistance: { distance: '20', unit: 'METER' } } }, turn('RIGHT', '70', 'METER')])), null, 'unknown first maneuver is not guessed');
    eq(N.decodeNext(reply([{ futureKind: {} }, turn('RIGHT', '70', 'METER')])), null, 'unknown first event without distance still does not expose second maneuver');
    eq(N.decodeNext(reply([{}, turn('RIGHT', '70', 'METER')])), null, 'malformed first event not skipped');
    const unreliable = turn('LEFT', '200', 'METER'); unreliable.intersection.unreliable = true;
    eq(N.decodeNext(reply([unreliable, turn('RIGHT', '70', 'METER')])), null, 'unreliable first maneuver hidden');
    eq(N.decodeNext(reply([{ laneGuiding: {} }, turn('RIGHT', '70', 'METER')])).label, 'Направо', 'known non-maneuver entries skipped by established decoder');
    eq(N.decodeNext(reply([{ maneuver: turn('LEFT', '45', 'METER') }])).distance, '45 м', 'published optional maneuver union wrapper');
    [null, {}, reply([]), { GuidanceEventListError: 'ERROR', viewContent: sample().viewContent }].forEach((r) => eq(N.decodeNext(r), null, 'absent/error/empty response hides'));
    const round = N.decodeNext(reply([{ roundabout: { exitNumber: 2, formattedDistance: { distance: '100', unit: 'METER' } } }]));
    eq(round.label, 'Круг: съезд 2', 'reported roundabout exit');
    eq(round.side, null, 'unknown traffic side does not become left-hand traffic');
    eq(round.exitAngle, null, 'missing exit angle does not become zero');
    const unknownDestination = N.decodeNext(reply([{ destinationManeuver: { formattedDistance: { distance: '100', unit: 'METER' } } }]));
    eq(unknownDestination.label, 'Пункт маршрута', 'unknown final/stopover flag remains neutral');
    eq(unknownDestination.dir, null, 'missing destination side does not become CENTER');
    eq(N.decodeNext(reply([{ vehicleTransportation: { formattedDistance: { distance: '100', unit: 'METER' } } }])), null, 'missing transportation type does not become ferry');
}

function gateTests() {
    const t = new E.RouteTracker();
    t.field('carplay', 'projectedGuidanceActive', true, 0);
    eq(t.navigationState().active, false, 'maneuver requires explicit provider even if ETA would allow a phone fallback');
    t.field('guidance', 'guidingProvider', 1, 0);
    eq(t.navigationState().active, true, 'explicit CAR_PLAY plus active phone; ETA need not exist');
    eq(t.snapshot(0), null, 'strict maneuver gate independent of absent ETA');
    t.field('androidauto', 'projectedGuidanceActive', true, 0);
    eq(t.navigationState().active, false, 'conflicting active Android Auto blocks CarPlay maneuver');
    t.field('androidauto', 'projectedGuidanceActive', false, 0);
    t.field('carplay', 'projectedGuidanceMetadataAvailable', false, 0);
    eq(t.navigationState().active, false, 'metadata explicitly unavailable');
    t.field('carplay', 'projectedGuidanceMetadataAvailable', true, 0);
    eq(t.navigationState().active, true, 'metadata restored');
    t.available('guidance', false);
    eq(t.navigationState().active, false, 'provider service loss blocks maneuvers');
    t.field('guidance', 'guidingProvider', 'CAR_PLAY', 0);
    t.available('carplay', false);
    eq(t.navigationState().active, false, 'phone service loss blocks maneuvers');
    const adapter = new E.HudEtaRoute({}, {}), events = [];
    adapter.on('navigation', (s) => events.push(s)); adapter.running = true;
    adapter._publish();
    adapter.tracker.field('guidance', 'guidingProvider', 'CAR_PLAY', 0);
    adapter.tracker.field('carplay', 'projectedGuidanceActive', true, 0); adapter._publish();
    eq(events.map((s) => s.active), [false, true], 'navigation event emitted even when ETA snapshot stays null');
    adapter.running = false; adapter._publish();
    eq(events[2].active, false, 'route adapter stop emits inactive gate');
}

function trackerTests() {
    const monotonic = new N.HudNavRoute({}, {});
    eq(monotonic.now, require('../src/redline_nav').mono, 'production freshness uses Redline monotonic clock, not the system date');
    const t = new N.NavigationTracker();
    t.receive(sample(), 0, t.sequence);
    eq(t.snapshot(0), null, 'inactive cannot display a maneuver');
    t.gate({ active: true, epoch: 1 }); const token = t.sequence;
    t.receive(sample(), 100, token);
    ok(t.snapshot(3099), 'visible before 3 second expiry');
    eq(t.snapshot(3100), null, '3 second expiry boundary');
    eq(t.snapshot(99), null, 'clock reversal does not prolong freshness');
    t.receive(sample(), 1100, token);
    ok(t.snapshot(4000), 'new query confirms same maneuver and refreshes freshness');
    t.gate({ active: false, epoch: 1 });
    eq(t.snapshot(1101), null, 'cancel clears immediately');
    t.gate({ active: true, epoch: 1 });
    t.receive(sample(), 1102, token);
    eq(t.snapshot(1102), null, 'late response before cancellation cannot resurrect even with same upstream epoch');
    t.receive(sample(), 1103, t.sequence);
    ok(t.snapshot(1103), 'new request in the new active route accepted');
    t.receive(reply([]), 1104, t.sequence);
    eq(t.snapshot(1104), null, 'empty route list clears immediately');
    t.receive(sample(), 1105, t.sequence);
    t.gate({ active: true, epoch: 2 });
    eq(t.snapshot(1106), null, 'provider/route epoch change clears immediately');
    t.gate({ active: true });
    eq(t.active, false, 'invalid gate cannot activate');
}

function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise: promise, resolve: resolve, reject: reject }; }
function settle(n) { return new Promise((resolve) => { let left = n || 25; const step = () => { if (--left <= 0) resolve(); else setImmediate(step); }; setImmediate(step); }); }
class Clock {
    constructor() { this.time = 0; this.next = 1; this.jobs = {}; }
    later(fn, ms) { const id = this.next++; this.jobs[id] = { at: this.time + ms, fn: fn }; return id; }
    cancel(id) { delete this.jobs[id]; }
    advance(ms) { this.time += ms; Object.keys(this.jobs).filter((id) => this.jobs[id].at <= this.time).forEach((id) => { const j = this.jobs[id]; if (j) { delete this.jobs[id]; j.fn(); } }); }
    options(route) { return { route: route, now: () => this.time, setTimeout: (f, ms) => this.later(f, ms), clearTimeout: (id) => this.cancel(id) }; }
}
class Gate extends EventEmitter {
    constructor(active) { super(); this.state = { active: active === true, epoch: 1 }; }
    navigationState() { return this.state; }
    set(active, epoch) { this.state = { active: active, epoch: epoch === undefined ? this.state.epoch : epoch }; this.emit('navigation', this.state); }
}
function builders(options) {
    const o = options || {}, calls = [], p = { closed: 0, init: () => Promise.resolve(), waitUntilAvailable: () => Promise.resolve(), shutdown: () => { p.closed++; return Promise.resolve(); } };
    const b = { calls: calls, proxy: p, next: null, result: sample(), builds: 0, typedCalls: 0 };
    p.queryContent = () => { b.typedCalls++; throw new Error('typed method argument shape not proven'); };
    if (!o.noNative) p._someIpProxy = { callMethod: (method, params, timeout) => {
        calls.push({ method: method, params: copy(params), timeout: timeout });
        if (b.next) { const next = b.next; b.next = null; return next.promise; }
        return Promise.resolve(copy(b.result));
    } };
    b.buildTypedProxy = (iface, instance) => {
        eq([iface, instance], [N.SERVICE.iface, N.SERVICE.instance], 'only new read service requested');
        b.builds++; return o.lateBuild ? o.lateBuild.promise : Promise.resolve(p);
    };
    return b;
}

async function adapterTests() {
    let c = new Clock(), gate = new Gate(false), b = builders(), warnings = [];
    let n = new N.HudNavRoute(b, { warn: (s) => warnings.push(s) }, c.options(gate));
    await n.start();
    eq(b.builds, 0, 'disabled guidance opens no method proxy');
    gate.emit('navigation', { active: false, warming: true, epoch: 1 }); await settle();
    eq(b.builds, 1, 'early CarPlay preparation opens the read service once');
    eq(b.calls.length, 0, 'no maneuver query before metadata');
    eq(n.snapshot(), null, 'no content during preparation');
    gate.set(true); await settle();
    eq(b.builds, 1, 'active route reuses the prepared service');
    eq(b.calls.length, 1, 'active gate initiates first read');
    eq(b.calls[0].method, 'queryContent', 'only read method');
    eq(b.calls[0].timeout, 900, 'same method timeout as existing Redline');
    eq(b.calls[0].params.viewConfigs[0].viewport.startPoint.anchorPoint.standardReferencePoint, 'CCP', 'view starts at current car position');
    eq(b.calls[0].params.viewConfigs[0].minimumUpdateIntervalMs, 1000, 'same 1 Hz rate as existing Redline');
    eq(n.snapshot().distance, '1 км', 'adapter shows real reply');
    for (let i = 0; i < 3; i++) { c.advance(250); await settle(); }
    eq(b.calls.length, 1, 'no polls between 1 Hz intervals');
    c.advance(250); await settle();
    eq(b.calls.length, 2, 'next read after one second');
    const late = deferred(); b.next = late;
    c.advance(1000); await settle();
    eq(b.calls.length, 3, 'one delayed request outstanding');
    gate.set(false); eq(n.snapshot(), null, 'cancel visible immediately before response');
    gate.set(true, 2); await settle();
    eq(b.calls.length, 3, 'no overlapping request while old one pending');
    late.resolve(sample()); await settle();
    eq(n.snapshot(), null, 'old route reply rejected');
    c.advance(250); await settle();
    eq(b.calls.length, 4, 'new route gets its own fresh query');
    ok(n.snapshot(), 'new route accepted');
    b.result = reply([]); c.advance(1000); await settle();
    eq(n.snapshot(), null, 'empty live list clears card');
    b.result = sample(); c.advance(1000); await settle();
    ok(n.snapshot(), 'fresh list recovers');
    const quickFailure = deferred(); b.next = quickFailure;
    c.advance(1000); await settle();
    const before = n.tracker.at;
    quickFailure.reject(Error('transport')); await settle();
    ok(n.snapshot(), 'single fast transport error retains the latest fresh sample');
    eq(n.tracker.at, before, 'failed reads cannot renew the validity period');
    c.advance(250); await settle();
    ok(n.snapshot() && n.tracker.at > before, 'next tick recovers with a fresh sample');
    warnings.length = 0;
    const timedOut = deferred(); b.next = timedOut;
    c.advance(1000); await settle(); c.advance(900); await settle();
    eq(n.snapshot(), null, 'method failure clears card, never retains outdated turn');
    ok(warnings.length === 1 && warnings[0].indexOf('LEFT') < 0, 'warning contains no raw route data');
    timedOut.resolve(sample()); await settle();
    eq(n.snapshot(), null, 'timed out late response cannot restore card');
    await n.stop(); await settle();
    eq(b.proxy.closed, 1, 'stop releases proxy');
    eq(gate.listenerCount('navigation'), 0, 'stop releases shared gate listener');
    eq(Object.keys(c.jobs).length, 0, 'stop releases timers');
    eq(b.typedCalls, 0, 'typed method signature never guessed');

    c = new Clock(); gate = new Gate(true); b = builders({ noNative: true }); warnings = [];
    n = new N.HudNavRoute(b, { warn: (s) => warnings.push(s) }, c.options(gate));
    await n.start(); await settle();
    eq(n.snapshot(), null, 'unsupported SDK wrapper fails closed');
    eq(b.typedCalls, 0, 'no speculative typed fallback');
    eq(b.proxy.closed, 1, 'unsupported proxy released');
    eq(warnings.length, 1, 'unsupported transport warns once without raw payload');
    c.advance(1000); await settle(); eq(b.builds, 1, 'unavailable service not retried at 1 Hz');
    await n.stop(); await settle();

    const lateBuild = deferred(); c = new Clock(); gate = new Gate(true); b = builders({ lateBuild: lateBuild });
    n = new N.HudNavRoute(b, {}, c.options(gate));
    const starting = n.start(); await settle(); const stopping = n.stop();
    lateBuild.resolve(b.proxy); await starting; await stopping; await settle();
    eq(b.proxy.closed, 1, 'proxy built after stop released');
    eq(b.calls.length, 0, 'late setup never polls after stop');
    eq(Object.keys(c.jobs).length, 0, 'late setup leaves no timers');

    c = new Clock(); gate = new Gate(true); b = builders();
    const queued = []; gate._native = (fn) => new Promise((resolve, reject) => queued.push(() => Promise.resolve().then(fn).then(resolve, reject)));
    n = new N.HudNavRoute(b, {}, c.options(gate));
    const ready = n.start();
    queued.shift()(); await settle(); queued.shift()(); await settle(); queued.shift()(); await settle();
    eq(queued.length, 1, 'read shares existing ETA native queue');
    gate.set(false); queued.shift()(); await ready; await settle();
    eq(b.calls.length, 0, 'queued query rechecks active gate before native call');
    const stopped = n.stop(); queued.shift()(); await stopped;
    eq(b.proxy.closed, 1, 'shared native queue also serializes shutdown');
}

async function main() { parserTests(); gateTests(); trackerTests(); await adapterTests(); console.log('HUD next maneuver: ' + assertions + ' assertions passed on ' + process.version); }
main().catch((e) => { console.error(e && e.stack || e); process.exitCode = 1; });
