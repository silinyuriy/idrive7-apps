'use strict';

const assert = require('assert');
const R = require('../src/hud_eta_route');
const recorded = require('./fixtures/recorded-formatted-distance.json');
const schema = require('./fixtures/schema-destination-info.json');
const copy = (v) => JSON.parse(JSON.stringify(v));
const sample = () => copy(schema.waypoints);
const destination = () => sample()[1];
const expected = { arrival: '18:42', duration: '12 мин', distance: '8,4 км' };
const withoutArrival = { arrival: null, duration: '12 мин', distance: '8,4 км' };
function showClock(h, m, s) { return { statusDisplayClockTimeDate: 1, displayHour: h, displayMinute: m, displaySecond: s === undefined ? 0 : s }; }
function advancingClock(clock) {
    const secs = (18 * 3600 + 30 * 60 + Math.floor(clock.time / 1000)) % 86400;
    return showClock(Math.floor(secs / 3600), Math.floor(secs / 60) % 60, secs % 60);
}
let assertions = 0;
function eq(actual, wanted, label) { assert.deepStrictEqual(actual, wanted, label); assertions++; }
function ok(value, label) { assert.ok(value, label); assertions++; }

function parserTests() {
    eq(R.decodeDestination(destination()), expected, 'published DestinationInfo shape');
    const list = sample();
    list.push({ isCheckeredFlag: false, travelTime: 30 });
    eq(R.decodeDestination(R.finalDestination(list)), expected, 'final flag wins over a later non-final item');
    eq(R.finalDestination([{ isCheckeredFlag: 'false' }, { travelTime: 60 }]), { travelTime: 60 }, 'string false is not a flag');
    eq(R.finalDestination([]), null, 'empty route');
    eq(R.finalDestination({}), null, 'non-array is not a route');
    recorded.samples.forEach((v, i) => eq(R.distanceOf(v.formattedDistance).text, i ? '900 м' : '1 км', 'recorded display distance, not rawDistance'));
    [0, 1, 900, 4294967295, -1].forEach((raw) => {
        const d = destination(); d.formattedDistance.rawDistance = raw;
        eq(R.decodeDestination(d), expected, 'rawDistance never changes or clears display');
    });
    eq(R.distanceOf({ distance: '1.2', unit: 1 }), { text: '1,2 км', zero: false }, 'numeric unit');
    eq(R.distanceOf({ distance: '450', unit: { name: 'FEET' } }).text, '450 фут', 'named enum wrapper');
    eq(R.distanceOf({ distance: '1,234', unit: 'MILE_US' }).text, '1,234 мили', 'ambiguous separator preserved');
    eq(R.distanceOf({ distance: '1\u202f234', unit: 'METER' }).text, '1 234 м', 'thin grouping space');
    ['NONE', 0, 'UNKNOWN', 'toString', '__proto__', null].forEach((u) => eq(R.distanceOf({ distance: '12', unit: u }), null, 'unknown unit'));
    ['-1', 'Infinity', 'NaN', '4294967295', '12<script>', '12\n3', '', '1e3'].forEach((d) => eq(R.distanceOf({ distance: d, unit: 'KM' }), null, 'invalid distance'));
    eq(R.decodeDestination({ travelTime: 60, formattedDistance: { distance: '12', unit: 'NONE' } }), { arrival: null, duration: '1 мин', distance: null }, 'invalid distance does not hide duration');
    [undefined, null, NaN, Infinity, -1, 4294967295, 604800, true, ''].forEach((n) => eq(R.decodeDestination({ travelTime: n }), null, 'absent or invalid duration'));
    eq(R.decodeDestination({ travelTime: 59 }), { arrival: null, duration: '< 1 мин', distance: null }, 'positive seconds do not become zero minutes');
    eq(R.decodeDestination({ travelTime: 61 }).duration, '2 мин', 'minutes rounded up');
    eq(R.decodeDestination({ travelTime: 3600 }).duration, '1 ч', 'whole hour');
    eq(R.decodeDestination({ travelTime: 3660 }).duration, '1 ч 1 мин', 'hours and minutes');
    [-1, 24, 1.5, 4294967295].forEach((h) => {
        const d = destination(); d.estimatedArrivalTime.time.hour = h;
        eq(R.decodeDestination(d).arrival, null, 'invalid arrival hour');
    });
    [-1, 60, 0.5].forEach((m) => {
        const d = destination(); d.estimatedArrivalTime.time.minute = m;
        eq(R.decodeDestination(d).arrival, null, 'invalid arrival minute');
    });
    ['date', 'time'].forEach((part) => {
        const d = destination(); d.estimatedArrivalTime[part].invalid = true;
        eq(R.decodeDestination(d).arrival, null, 'explicit invalid time/date');
    });
    eq(R.decodeDestination({ estimatedArrivalTime: { time: { hours: 0, minutes: 5 }, includedTimeOffset: 12345 } }), { arrival: '00:05', duration: null, distance: null }, 'midnight alias; unknown offset not interpreted');
    const done = destination(); done.travelTime = 0; done.formattedDistance.distance = '0';
    eq(R.decodeDestination(done), null, 'explicit zero seconds and distance ends route');
    eq(R.decodeDestination({ formattedDistance: { distance: '0', unit: 'METER' } }), { arrival: null, duration: null, distance: '0 м' }, 'missing time is not zero time');
    eq(R.decodeDestination({ travelTime: 720 }), { arrival: null, duration: '12 мин', distance: null }, 'no wall-clock arrival fabricated');
}

function activeTracker() {
    const t = new R.RouteTracker();
    t.available('projected', true);
    t.available('carplay', true);
    t.field('guidance', 'guidingProvider', 'CAR_PLAY', 0);
    t.field('carplay', 'projectedGuidanceActive', true, 0);
    t.field('clock', 'statusShowTimeDate', showClock(18, 30), 0);
    return t;
}

function trackerTests() {
    let t = new R.RouteTracker();
    t.field('clock', 'statusShowTimeDate', showClock(18, 30), 0);
    t.field('projected', 'waypoints', sample(), 0);
    eq(t.snapshot(0), null, 'route data alone cannot enable HUD');
    t.field('carplay', 'projectedGuidanceActive', true, 1);
    t.field('projected', 'waypoints', sample(), 2);
    eq(t.snapshot(2), expected, 'fresh getter after initial active flag');
    t.field('guidance', 'guidingProvider', 'CAR_PLAY', 3);
    eq(t.snapshot(3), expected, 'late confirmation of the same phone retains the route');
    eq(t.snapshot(50000), expected, 'reported arrival stays fixed as wall time passes');
    [15000, 30000, 89000].forEach((now) => t.field('projected', 'waypoints', sample(), now));
    eq(t.snapshot(90001), expected, 'strictly before TTL boundary');
    eq(t.snapshot(90002), null, 'unchanged getter snapshots do not prolong TTL');
    const update = sample(); update[1].travelTime = 660;
    t.field('projected', 'waypoints', update, 90003);
    eq(t.snapshot(90003).duration, '11 мин', 'changed data resumes freshness');
    eq(t.snapshot(90000), null, 'clock moving backwards never extends TTL');

    t = activeTracker(); t.field('projected', 'waypoints', sample(), 10);
    const beforeStop = t.epoch;
    t.field('carplay', 'projectedGuidanceActive', false, 20);
    eq(t.snapshot(20), null, 'stop is immediate');
    t.field('carplay', 'projectedGuidanceActive', true, 21);
    t.field('projected', 'waypoints', update, 22, beforeStop);
    eq(t.snapshot(22), null, 'late getter from cancelled route is dropped');
    t.field('projected', 'waypoints', sample(), 23);
    eq(t.snapshot(23), null, 'old identical event cannot resurrect cache');
    t.field('projected', 'waypoints', update, 24);
    eq(t.snapshot(24).duration, '11 мин', 'new route data accepted');
    t.field('carplay', 'projectedGuidanceMetadataAvailable', false, 25);
    eq(t.snapshot(25), null, 'metadata false hides immediately');
    t.field('carplay', 'projectedGuidanceMetadataAvailable', true, 26);
    t.field('projected', 'waypoints', update, 27);
    eq(t.snapshot(27), null, 'restored metadata does not restore old cache');
    t.field('projected', 'waypoints', sample(), 28);
    eq(t.snapshot(28), expected, 'changed metadata payload accepted');
    t.available('androidauto', false);
    eq(t.snapshot(29), expected, 'missing optional Android Auto does not hide CarPlay');
    t.available('projected', false);
    eq(t.snapshot(30), null, 'projection service lost');
    t.available('projected', true);
    t.field('projected', 'waypoints', sample(), 31);
    eq(t.snapshot(31), null, 'reconnect does not renew identical old route');
    t.field('projected', 'waypoints', update, 32);
    ok(t.snapshot(32), 'fresh route after reconnect');

    t = activeTracker(); t.field('projected', 'waypoints', sample(), 0);
    const beforeSwitch = t.epoch;
    t.available('androidauto', true);
    t.field('androidauto', 'projectedGuidanceActive', true, 1);
    t.field('guidance', 'guidingProvider', 2, 2);
    eq(t.snapshot(2), null, 'provider change clears route');
    t.field('projected', 'waypoints', update, 3, beforeSwitch);
    eq(t.snapshot(3), null, 'old provider getter discarded');
    t.field('projected', 'waypoints', update, 4);
    eq(t.snapshot(4).duration, '11 мин', 'optional AA schema accepted with explicit active flag');
    t.field('androidauto', 'projectedGuidanceActive', false, 5);
    eq(t.snapshot(5), null, 'stale CarPlay true cannot override explicit AA provider');
    t.field('guidance', 'guidingProvider', 'OTHER', 6);
    t.field('projected', 'waypoints', sample(), 7);
    eq(t.snapshot(7), null, 'unknown provider not guessed');

    t = activeTracker(); t.field('projected', 'waypoints', sample(), 0);
    t.field('projected', 'waypoints', [], 1);
    eq(t.snapshot(1), null, 'empty waypoints clear immediately');
    t.field('projected', 'waypoints', sample(), 2);
    eq(t.snapshot(2), null, 'old reply after empty route is blocked');
    const circular = []; circular.push(circular);
    t.field('projected', 'waypoints', circular, 3);
    eq(t.snapshot(3), null, 'malformed payload does not crash tracker');
}

function clockTests() {
    eq(R.clockSeconds(showClock(18, 30, 45)), 66645, 'typed KombiIF display fields');
    [0, 2, 14, 15, 255, -1].forEach((status) => {
        const c = showClock(18, 30); c.statusDisplayClockTimeDate = status;
        eq(R.clockSeconds(c), null, 'clock status does not show valid time');
    });
    [['displayHour', -1], ['displayHour', 24], ['displayMinute', 60], ['displaySecond', 60], ['displaySecond', null]].forEach((bad) => {
        const c = showClock(18, 30); c[bad[0]] = bad[1];
        eq(R.clockSeconds(c), null, 'invalid car clock field');
    });
    function routeAt(h, m, sec, travel) {
        const w = sample(); w[1].estimatedArrivalTime.time.hour = h; w[1].estimatedArrivalTime.time.minute = m;
        w[1].estimatedArrivalTime.time.seconds = sec || 0;
        if (travel !== undefined) w[1].travelTime = travel;
        return w;
    }
    let t = activeTracker();
    const utc = routeAt(15, 42);
    utc[1].estimatedArrivalTime.includedTimeOffset = { valid: false, timeZoneOffset: 0, daylightSavingOffset: 0 };
    t.field('projected', 'waypoints', utc, 0);
    eq(t.snapshot(0), expected, 'UTC payload corrected against car UTC+3 clock');
    t.field('clock', 'statusShowTimeDate', showClock(18, 40), 20000);
    eq(t.snapshot(20000), expected, 'later clock change never slides an already checked ETA');
    t.field('projected', 'waypoints', utc, 21000);
    eq(t.snapshot(21000), expected, 'same snapshot is not checked again on poll');
    t.field('projected', 'waypoints', routeAt(15, 42, 0, 660), 21001);
    eq(t.snapshot(21001).arrival, null, 'changed snapshot is checked against the new clock; arbitrary mismatch hidden');

    t = activeTracker(); t.field('projected', 'waypoints', routeAt(13, 12), 0);
    eq(t.snapshot(0).arrival, '18:42', 'half-hour timezone difference');
    t = activeTracker(); t.field('projected', 'waypoints', routeAt(18, 27), 0);
    eq(t.snapshot(0).arrival, '18:42', 'quarter-hour timezone difference');
    t = activeTracker(); t.field('projected', 'waypoints', routeAt(18, 29), 0);
    eq(t.snapshot(0).arrival, '18:42', '13-minute difference: quarter-hour minus 120 seconds');
    t = activeTracker(); t.field('projected', 'waypoints', routeAt(18, 25), 0);
    eq(t.snapshot(0).arrival, '18:42', '17-minute difference: quarter-hour plus 120 seconds');
    t = activeTracker(); t.field('projected', 'waypoints', routeAt(18, 29, 1), 0);
    eq(t.snapshot(0).arrival, null, 'quarter-hour minus 121 seconds is rejected');
    t = activeTracker(); t.field('projected', 'waypoints', routeAt(18, 24, 59), 0);
    eq(t.snapshot(0).arrival, null, 'quarter-hour plus 121 seconds is rejected');
    t = activeTracker(); t.field('projected', 'waypoints', routeAt(18, 35), 0);
    eq(t.snapshot(0), withoutArrival, 'seven-minute mismatch keeps real duration and distance');
    t = activeTracker(); t.field('projected', 'waypoints', routeAt(18, 40), 0);
    eq(t.snapshot(0).arrival, '18:40', 'two-minute inclusive tolerance');
    t = activeTracker(); t.field('projected', 'waypoints', routeAt(18, 39, 59), 0);
    eq(t.snapshot(0).arrival, null, 'two minutes one second is not accepted');

    t = activeTracker(); t.available('clock', false);
    t.field('projected', 'waypoints', sample(), 0);
    eq(t.snapshot(0), withoutArrival, 'no clock: arrival withheld, duration and distance kept');
    t.field('clock', 'statusShowTimeDate', showClock(18, 30, 15), 15000);
    eq(t.snapshot(15000), expected, 'late clock validates once against route receipt time');
    t.field('clock', 'statusShowTimeDate', showClock(19, 30), 16000);
    eq(t.snapshot(16000), expected, 'subsequent clock does not recompute the prior payload');
    t = activeTracker(); t.field('projected', 'waypoints', sample(), 30000);
    eq(t.snapshot(30000).arrival, '18:42', 'clock exactly 30 seconds old accepted');
    t = activeTracker(); t.field('clock', 'statusShowTimeDate', showClock(18, 30), 25000);
    t.field('projected', 'waypoints', sample(), 30001);
    eq(t.snapshot(30001), withoutArrival, 'identical frozen clock getter cannot renew clock freshness');
    t.field('clock', 'statusShowTimeDate', showClock(18, 30, 32), 32000);
    eq(t.snapshot(32000), expected, 'pending payload accepted after a fresh clock');
    t = activeTracker(); t.available('clock', false);
    t.field('projected', 'waypoints', sample(), 1000);
    t.available('clock', true);
    t.field('clock', 'statusShowTimeDate', showClock(18, 30), 2000);
    eq(t.snapshot(2000), withoutArrival, 'same frozen clock cannot resurrect after service loss');
    t.field('clock', 'statusShowTimeDate', showClock(18, 30, 3), 3000);
    eq(t.snapshot(3000), expected, 'changed clock after loss validates pending route');
    t = activeTracker(); t.field('clock', 'statusShowTimeDate', { statusDisplayClockTimeDate: 15 }, 1000);
    t.field('projected', 'waypoints', sample(), 1001);
    t.field('clock', 'statusShowTimeDate', showClock(18, 30), 1002);
    eq(t.snapshot(1002), withoutArrival, 'invalid status cannot make identical cached clock fresh');
    t.field('clock', 'statusShowTimeDate', showClock(18, 30, 2), 2000);
    eq(t.snapshot(2000), expected, 'fresh tick recovers invalidated clock');
    t = activeTracker(); t.field('projected', 'waypoints', routeAt(18, 42, 0, 0), 0);
    eq(t.snapshot(0), { arrival: null, duration: null, distance: '8,4 км' }, 'arrival without positive travelTime is unverified');

    t = activeTracker(); t.field('clock', 'statusShowTimeDate', showClock(23, 50), 0);
    t.field('projected', 'waypoints', routeAt(0, 10, 0, 1200), 0);
    eq(t.snapshot(0).arrival, '00:10', 'arrival comparison wraps through midnight');
    t = activeTracker(); t.field('clock', 'statusShowTimeDate', showClock(23, 50), 0);
    t.field('projected', 'waypoints', routeAt(21, 10, 0, 1200), 0);
    eq(t.snapshot(0).arrival, '00:10', 'UTC+3 correction wraps through midnight');
    t = activeTracker(); t.field('clock', 'statusShowTimeDate', showClock(18, 30, 59), 0);
    t.field('projected', 'waypoints', routeAt(15, 32, 0, 61), 0);
    eq(t.snapshot(0).arrival, '18:32', 'seconds are included before formatting corrected arrival');
}

function deferred() {
    let resolve, reject;
    const promise = new Promise((a, b) => { resolve = a; reject = b; });
    return { promise: promise, resolve: resolve, reject: reject };
}
function settle(n) {
    return new Promise((resolve) => {
        let left = n || 15;
        const step = () => { if (--left <= 0) resolve(); else setImmediate(step); };
        setImmediate(step);
    });
}

class Clock {
    constructor() { this.time = 0; this.next = 1; this.jobs = {}; }
    later(fn, ms) { const id = this.next++; this.jobs[id] = { at: this.time + ms, fn: fn }; return id; }
    cancel(id) { delete this.jobs[id]; }
    advance(ms) {
        this.time += ms;
        const ids = Object.keys(this.jobs).filter((id) => this.jobs[id].at <= this.time);
        ids.forEach((id) => { const job = this.jobs[id]; if (job) { delete this.jobs[id]; job.fn(); } });
    }
    options() { return { now: () => this.time, setTimeout: (f, ms) => this.later(f, ms), clearTimeout: (id) => this.cancel(id) }; }
}

function mockBuilders(options) {
    const o = options || {}, proxies = {}, calls = [], values = {
        projected: { waypoints: [] }, carplay: { projectedGuidanceActive: false, projectedGuidanceMetadataAvailable: true },
        guidance: { guidingProvider: 'CAR_PLAY' }, androidauto: { projectedGuidanceActive: false, projectedGuidanceMetadataAvailable: true },
        clock: { statusShowTimeDate: o.clock ? () => advancingClock(o.clock) : showClock(18, 30) }
    };
    const make = (service) => {
        const p = { failed: false, closed: 0, unsubscribed: 0, init: () => Promise.resolve(), waitUntilAvailable: () => p.failed ? Promise.reject(new Error('disconnected')) : Promise.resolve(), shutdown: () => { p.closed++; return Promise.resolve(); } };
        service.fields.forEach((name) => {
            let id = 0;
            const f = { callbacks: {}, reads: 0, next: null };
            f.subscribe = (cb) => { if (o.noSubscribe === name) return Promise.reject(new Error('no subscription')); f.callbacks[++id] = cb; return Promise.resolve(id); };
            f.unsubscribe = (sid) => { delete f.callbacks[sid]; p.unsubscribed++; return Promise.resolve(); };
            f.getValue = () => { f.reads++; if (f.next) { const d = f.next; f.next = null; return d.promise; } const v = values[service.source][name]; return Promise.resolve(copy(typeof v === 'function' ? v() : v)); };
            f.setValue = () => { throw new Error('writes are forbidden'); };
            f.emit = (value) => { values[service.source][name] = copy(value); Object.keys(f.callbacks).forEach((k) => f.callbacks[k](value)); };
            p[name] = f;
        });
        proxies[service.source] = p;
        return p;
    };
    return {
        proxies: proxies, calls: calls, values: values,
        buildTypedProxy: (iface, instance) => {
            const s = R.SERVICES.filter((v) => v.iface === iface && v.instance === instance)[0];
            assert.ok(s, 'only documented service instances are requested');
            calls.push(s.source);
            if (s.source === 'androidauto' && !o.androidauto) return Promise.reject(new Error('optional Android Auto absent'));
            return Promise.resolve(make(s));
        }
    };
}

async function startupTests() {
    for (const delay of [2240, 3746]) {
        const c = new Clock(), b = mockBuilders({ clock: c, androidauto: true });
        const app = new R.HudEtaRoute(b, {}, c.options());
        await app.start(); await settle();
        const cp = b.proxies.carplay, wp = b.proxies.projected.waypoints;
        if (delay === 3746) b.proxies.guidance.guidingProvider.emit('NONE');
        cp.projectedGuidanceMetadataAvailable.emit(false);
        cp.projectedGuidanceActive.emit(true);
        wp.emit(sample());
        c.advance(delay); await settle();
        eq(app.snapshot(), null, 'no early cached ETA while waiting for metadata');
        const reads = wp.reads;
        cp.projectedGuidanceMetadataAvailable.emit(true);
        await settle();
        eq(wp.reads, reads + 1, 'metadata triggers a fresh read without waiting for the next timer');
        b.proxies.guidance.guidingProvider.emit('CAR_PLAY');
        eq(app.snapshot(), expected, 'first route survives delayed provider and idle Android Auto');
        cp.projectedGuidanceActive.emit(false);
        cp.projectedGuidanceMetadataAvailable.emit(false);
        cp.projectedGuidanceActive.emit(true);
        wp.emit(sample());
        cp.projectedGuidanceMetadataAvailable.emit(true);
        await settle();
        eq(app.snapshot(), null, 'a previous route remains blocked after warmup');
        await app.stop();
    }
    const c = new Clock(), b = mockBuilders({ clock: c, androidauto: true });
    const app = new R.HudEtaRoute(b, {}, c.options());
    await app.start(); await settle();
    const cp = b.proxies.carplay, metadata = cp.projectedGuidanceMetadataAvailable;
    metadata.emit(false); cp.projectedGuidanceActive.emit(true);
    b.values.projected.waypoints = sample();
    b.values.carplay.projectedGuidanceMetadataAvailable = true;
    c.advance(1000); await settle();
    eq(app.snapshot(), expected, 'startup polling recovers a missed metadata signal');
    metadata.emit(false);
    c.advance(9000); await settle();
    const reads = metadata.reads;
    c.advance(1000); await settle();
    eq(metadata.reads, reads, 'fast polling ends even if metadata remains unavailable');
    cp.projectedGuidanceActive.emit(false);
    metadata.emit(true); await settle();
    eq(app.snapshot(), null, 'late metadata after cancellation is ignored');
    await app.stop();
    eq(Object.keys(c.jobs).length, 0, 'startup timers are released');
}

async function prepareTests() {
    const c = new Clock(), b = mockBuilders({ androidauto: true });
    const a = new R.HudEtaRoute(b, {}, c.options());
    const events = [];
    a.on('prepare', on => events.push([on, c.time]));
    await a.start(); await settle();
    const p = b.proxies.guidance.guidingProvider, cp = b.proxies.carplay.projectedGuidanceActive;
    eq(events, [], 'provider getter alone never arms');
    p.emit('NONE'); p.emit('CAR_PLAY');
    eq(events, [[true, 0]], 'live CarPlay provider arrives before active');
    eq(a.navigationState().active, false, 'preparation does not invent navigation');
    eq(a.snapshot(), null, 'no ETA from provider');
    c.advance(2000); await settle();
    eq(events.slice(-1), [[false, 2000]], 'unconfirmed lead expires');
    p.emit('CAR_PLAY');
    eq(events.length, 2, 'unchanged provider cannot renew');
    p.emit('NONE'); p.emit('CAR_PLAY'); cp.emit(false);
    eq(events.slice(-1), [[false, 2000]], 'explicit cancellation during lead');
    cp.emit(true);
    for (let n = 0; n < 5; n++) { c.advance(4000); await settle(); }
    eq(events.slice(-5).map(e => e[0]), [true,true,true,true,true], 'renew beyond 12 seconds on fresh active samples');
    p.emit('ANDROID_AUTO');
    eq(events.slice(-1)[0][0], false, 'a different provider releases immediately');
    cp.emit(false); p.emit('CAR_PLAY'); cp.emit(true);
    b.proxies.carplay.failed = true;
    c.advance(4000); await settle();
    eq(events.slice(-1)[0][0], false, 'no renewal on loss of CarPlay');
    await a.stop();
    const c2 = new Clock(), b2 = mockBuilders({androidauto:true});
    const a2 = new R.HudEtaRoute(b2, {}, c2.options()), renewed = [];
    a2.on('prepare', v => renewed.push(v));
    await a2.start(); await settle();
    b2.proxies.carplay.projectedGuidanceActive.getValue = null;
    b2.proxies.carplay.projectedGuidanceActive.emit(true);
    c2.advance(10000); await settle();
    eq(renewed,[true,false],'cached active flag cannot extend preparation');
    await a2.stop();
}

async function adapterTests() {
    const clock = new Clock(), b = mockBuilders({ clock: clock }), warnings = [];
    const app = new R.HudEtaRoute(b, { warn: (s) => warnings.push(s) }, clock.options());
    const changes = []; app.on('change', (s) => changes.push(s));
    const prepare = []; app.on('prepare', on => prepare.push(on));
    await app.start(); await settle();
    eq(app.snapshot(), null, 'adapter starts without route');
    const built = b.calls.length;
    await app.start(); eq(b.calls.length, built, 'start is idempotent');
    const cp = b.proxies.carplay, nav = b.proxies.projected;
    cp.projectedGuidanceMetadataAvailable.emit(false);
    cp.projectedGuidanceActive.emit(true);
    eq(prepare.slice(-1),[true],'early CarPlay flag before metadata');
    eq(app.snapshot(),null,'early preparation does not fake route data');
    cp.projectedGuidanceMetadataAvailable.emit(true); nav.waypoints.emit(sample());
    eq(app.snapshot(), expected, 'real subscription path publishes route');
    ok(changes.length > 0, 'change event reaches runtime');
    ok(warnings.some((s) => /androidauto/.test(s)), 'optional source unavailable reported without route values');

    // A poll's old true must not undo the newer false subscription event.
    const oldFlag = deferred(); cp.projectedGuidanceActive.next = oldFlag;
    clock.advance(15000); await settle();
    cp.projectedGuidanceActive.emit(false);
    oldFlag.resolve(true); await settle();
    const modified = sample(); modified[1].travelTime = 660;
    nav.waypoints.emit(modified);
    eq(app.snapshot(), null, 'old flag getter cannot restart a cancelled route');
    cp.projectedGuidanceActive.emit(true); nav.waypoints.emit(sample());
    eq(app.snapshot(), expected, 'new session accepts changed route');

    // A route query begun in the previous session may arrive after off/on.
    const oldRoute = deferred(); nav.waypoints.next = oldRoute;
    clock.advance(15000); await settle();
    cp.projectedGuidanceActive.emit(false); cp.projectedGuidanceActive.emit(true);
    oldRoute.resolve(modified); await settle();
    eq(app.snapshot(), null, 'route getter from earlier epoch is discarded');
    nav.waypoints.emit(modified);
    eq(app.snapshot().duration, '11 мин', 'current subscription recovers after old query');

    // Equal getter responses over 90 seconds never extend the original data.
    for (let i = 0; i < 6; i++) { clock.advance(15000); await settle(); }
    eq(app.snapshot(), null, 'adapter hides frozen route despite successful polls');
    nav.waypoints.emit(sample());
    eq(app.snapshot(), expected, 'changed data returns; arrival at two-minute tolerance is accepted');
    nav.failed = true;
    clock.advance(15000); await settle();
    eq(app.snapshot(), null, 'service availability/read failure clears route');
    ok(nav.closed > 0 && nav.unsubscribed > 0, 'failed service disposed and unsubscribed');

    await app.stop(); await settle();
    eq(app.snapshot(), null, 'stopped adapter is empty');
    eq(Object.keys(clock.jobs).length, 0, 'all scheduled timers cleaned at stop');
    ok(cp.closed > 0 && cp.unsubscribed >= 2, 'stop releases phone proxy subscriptions');
    cp.projectedGuidanceActive.emit(true); nav.waypoints.emit(sample());
    eq(app.snapshot(), null, 'callbacks after stop cannot revive route');

    // Lack of subscription support still permits safe, epoch-checked getters.
    const c2 = new Clock(), b2 = mockBuilders({ noSubscribe: 'waypoints' });
    b2.values.carplay.projectedGuidanceActive = true;
    b2.values.projected.waypoints = sample();
    const a2 = new R.HudEtaRoute(b2, {}, c2.options());
    await a2.start(); await settle(); c2.advance(1000); await settle();
    eq(a2.snapshot(), expected, 'getter fallback works after flags are established');
    await a2.stop(); await settle();
    eq(Object.keys(c2.jobs).length, 0, 'fallback adapter timers cleaned');

    // Stopping while a builder is pending must dispose the late proxy.
    const c3 = new Clock(), late = deferred();
    let closed = 0, buildsAfterStop = 0;
    const a3 = new R.HudEtaRoute({ buildTypedProxy: () => { buildsAfterStop++; return late.promise; } }, {}, c3.options());
    const start = a3.start(); await settle(); await a3.stop();
    late.resolve({ shutdown: () => { closed++; return Promise.resolve(); } });
    await start; await settle();
    ok(closed > 0, 'late proxy after stop is released');
    eq(buildsAfterStop, 1, 'queued builders are not invoked after stop');
    eq(a3.snapshot(), null, 'late builder cannot re-enable stopped adapter');
    eq(Object.keys(c3.jobs).length, 0, 'pending startup timers settle cleanly');

    // A hung native builder must not prevent later services from starting.
    const c4 = new Clock(), hung = deferred(), b4 = mockBuilders({ clock: c4 });
    let firstProjection = true, timedOutClosed = 0;
    const a4 = new R.HudEtaRoute({ buildTypedProxy: (iface, instance) => {
        if (/ProjectedModeGuiding$/.test(iface) && firstProjection) { firstProjection = false; return hung.promise; }
        return b4.buildTypedProxy(iface, instance);
    } }, {}, c4.options());
    const initial = a4.start(); await settle(); c4.advance(3000); await settle(); await initial;
    ok(b4.proxies.carplay, 'CarPlay setup survives another service builder timeout');
    b4.proxies.carplay.projectedGuidanceActive.emit(true);
    b4.values.projected.waypoints = sample();
    hung.resolve({ shutdown: () => { timedOutClosed++; return Promise.resolve(); } });
    await settle();
    eq(timedOutClosed, 1, 'late timed-out builder is disposed exactly once');
    c4.advance(1000); await settle();
    eq(a4.snapshot(), expected, 'service can recover after a builder timeout');
    await a4.stop(); await settle();
    eq(Object.keys(c4.jobs).length, 0, 'recovered service leaves no timers');

    // A subscription id can arrive after its timeout and even after stop.
    const c5 = new Clock(), b5 = mockBuilders(), subscription = deferred();
    const build5 = b5.buildTypedProxy;
    b5.buildTypedProxy = (iface, instance) => build5(iface, instance).then((p) => {
        if (p.waypoints) p.waypoints.subscribe = (cb) => { p.waypoints.callbacks[77] = cb; return subscription.promise; };
        return p;
    });
    const a5 = new R.HudEtaRoute(b5, {}, c5.options());
    const waiting = a5.start(); await settle(); c5.advance(3000); await settle(); await waiting;
    await a5.stop(); subscription.resolve(77); await settle();
    eq(b5.proxies.projected.waypoints.callbacks, {}, 'late subscription id is unsubscribed after stop');
    eq(a5.snapshot(), null, 'late subscription does not revive stopped adapter');
    eq(Object.keys(c5.jobs).length, 0, 'late subscription leaves no timers');

    // A delayed clock getter may not overwrite a newer subscribed car clock.
    const c6 = new Clock(), b6 = mockBuilders({ clock: c6 }), clockReply = deferred();
    const a6 = new R.HudEtaRoute(b6, {}, c6.options());
    await a6.start(); await settle();
    b6.proxies.carplay.projectedGuidanceActive.emit(true);
    b6.proxies.projected.waypoints.emit(sample());
    b6.proxies.clock.statusShowTimeDate.next = clockReply;
    c6.advance(15000); await settle();
    b6.proxies.clock.statusShowTimeDate.emit(showClock(18, 30, 15));
    clockReply.resolve(showClock(15, 30, 15)); await settle();
    const newer = sample(); newer[1].travelTime = 660; newer[1].estimatedArrivalTime.time.minute = 41;
    b6.proxies.projected.waypoints.emit(newer);
    eq(a6.snapshot().arrival, '18:41', 'older clock getter cannot replace the newer clock event');
    await a6.stop(); await settle();
    eq(Object.keys(c6.jobs).length, 0, 'clock subscriptions and timers released');
}


// Real route and maneuver adapters feeding the actual text compositor.
// The phone can emit provider, destination and active in any order.
// Exercise both an already visible map and an asynchronously arriving map.
async function firstRouteDisplay() {
    const { Client, status } = require('./renderer_mock');
    const { HudEtaRuntime } = require('../src/hud_eta_runtime');
    const N = require('../src/hud_nav_route');
    const turn = require('./fixtures/recorded-carplay-maneuvers.json').samples[0].reply;
    for (const order of ['paw','pwa','apw','awp','wap','wpa']) {
        for (const earlyMap of [false,true]) {
            const c = new Clock(), b = mockBuilders({clock:c, androidauto:true});
            const route = new R.HudEtaRoute(b, {}, c.options());
            let ready = false;
            const navigation = new N.HudNavRoute({buildTypedProxy() {
                return {init() {}, waitUntilAvailable() {}, shutdown() {},
                    callMethod() { return ready ? copy(turn) : null; }};
            }}, {}, Object.assign(c.options(), {route}));
            const cr = new Client(), runtime = new HudEtaRuntime({client:cr, route, navigation,
                settingsFile:false, now:() => c.time, setInterval:() => 1, clearInterval() {}});
            runtime.start(); cr.emit('ready'); await route.start(); await settle();
            if (earlyMap) cr.emit('status', status());
            const provider = b.proxies.guidance.guidingProvider;
            const cp = b.proxies.carplay, waypoints = b.proxies.projected.waypoints;
            provider.emit('NONE'); cp.projectedGuidanceMetadataAvailable.emit(false);
            const events = {p:() => provider.emit('CAR_PLAY'),
                a:() => cp.projectedGuidanceActive.emit(true), w:() => waypoints.emit(sample())};
            for (const event of order) { events[event](); await settle(); }
            eq(cr.visible().length, 0, order + ': no invented content while waiting for the phone');
            ready = true;
            c.advance(1000); await settle();
            if (!earlyMap) eq(cr.visible().length, 0, order + ': wait for confirmed geometry');
            cr.emit('status', status());
            const rows = cr.visible().map(l => l.text);
            eq(rows.length, 3, order + ': all layers on first route');
            ok(rows[0].includes(N.decodeNext(turn).label), 'recognized maneuver is visible');
            eq(rows.slice(1), ['Прибытие 18:42', '12 мин · 8,4 км'], 'fresh ETA and distance');
            cp.projectedGuidanceActive.emit(false);
            eq(cr.visible().length, 0, order + ': immediate cancellation');
            runtime.stop(); await settle();
            eq(Object.keys(c.jobs).length, 0, 'clean shutdown');
        }
    }
}

async function firstRouteTests() {
    const N = require('../src/hud_nav_route');
    const turn = require('./fixtures/recorded-carplay-maneuvers.json').samples[0].reply;
    const c = new Clock(), b = mockBuilders({clock:c, androidauto:true});
    const route = new R.HudEtaRoute(b, {}, c.options());
    let queries = 0, builds = 0, next = null;
    const nav = new N.HudNavRoute({buildTypedProxy(iface) {
        eq(iface, N.SERVICE.iface, 'use the independent maneuver service');
        if (++builds === 1) return Promise.reject(new Error('provider is still waking'));
        return {init() {}, waitUntilAvailable() {}, shutdown() {}, callMethod(method) {
            eq(method, 'queryContent', 'only query live maneuvers');
            queries++;
            return next ? next.promise : copy(turn);
        }};
    }}, {}, Object.assign(c.options(), {route}));
    await route.start(); await nav.start(); await settle();
    const f = b.proxies.carplay, provider = b.proxies.guidance.guidingProvider;
    f.projectedGuidanceMetadataAvailable.emit(false);
    f.projectedGuidanceActive.emit(true);
    b.values.projected.waypoints = sample();
    await settle();
    for (let i=0; i<3; i++) { c.advance(1000); await settle(); }
    ok(nav.snapshot(), 'first route gets a live maneuver even if the ETA ready flag never rises');
    eq(route.snapshot(), expected, 'a successful current turn triggers a new waypoint read');
    eq(builds, 2, 'one transient failure recovers without cancelling the route');
    const q = queries;
    c.advance(250); await settle();
    eq(queries, q, 'no extra maneuver queries between ticks');
    next = deferred();
    c.advance(1000); await settle();
    f.projectedGuidanceActive.emit(false);
    next.resolve(copy(turn)); await settle();
    eq(nav.snapshot(), null, 'late maneuver after cancellation discarded');
    eq(route.snapshot(), null, 'late maneuver cannot revive ETA');
    next = null;
    f.projectedGuidanceActive.emit(true); await settle();
    eq(nav.snapshot(), null, 'unchanged cached turn from last route blocked while warming');
    eq(route.snapshot(), null, 'old destination is blocked too');
    provider.emit('ANDROID_AUTO');
    f.projectedGuidanceMetadataAvailable.emit(true);
    const before = queries;
    c.advance(2000); await settle();
    eq(queries, before, 'conflicting provider blocks early queries');
    await nav.stop(); await route.stop(); await settle();
    eq(Object.keys(c.jobs).length, 0, 'all first-route timers released');

    const c2 = new Clock(), b2 = mockBuilders({clock:c2, androidauto:true});
    const r2 = new R.HudEtaRoute(b2, {}, c2.options());
    await r2.start(); await settle();
    b2.proxies.guidance.guidingProvider.emit('NONE');
    b2.proxies.projected.waypoints.emit(sample());
    b2.values.carplay.projectedGuidanceActive = true; // missed notification
    b2.values.guidance.guidingProvider = 'CAR_PLAY';
    c2.advance(1000); await settle();
    c2.advance(1000); await settle();
    eq(r2.navigationState().active, true, 'first waypoint wakes the missed active and provider getters');
    eq(r2.snapshot(), expected, 'first notification before route flags survives a fresh read');
    await r2.stop();

    const c3 = new Clock(), b3 = mockBuilders({clock:c3, androidauto:true});
    const r3 = new R.HudEtaRoute(b3, {}, c3.options());
    await r3.start(); await settle();
    b3.values.carplay.projectedGuidanceActive = true;
    b3.values.carplay.projectedGuidanceMetadataAvailable = false;
    for (let i=0; i<4; i++) { c3.advance(1000); await settle(); }
    const state = r3.navigationState();
    ok(state.probe, 'a completely missed active notification is recovered for CarPlay');
    const pending = deferred(), wp = b3.proxies.projected.waypoints;
    wp.next = pending;
    const projected = r3.records.find(r => r.service.source === 'projected');
    const read = r3._read(projected);
    await settle();
    r3.confirmTurn(state.epoch);
    await settle();
    pending.resolve(sample());
    await read; await settle();
    eq(r3.snapshot(), null, 'pre-confirmation getter cannot resurrect a stale waypoint');
    wp.emit(sample()); await settle();
    eq(r3.snapshot(), expected, 'new waypoint is accepted after confirmation');
    c3.advance(11000);
    eq(r3.snapshot(), null, 'stale CarPlay heartbeat clears probe-based guidance');
    await r3.stop();

    // Warmup can overlap a cached idle getter and a live first destination.
    const c4 = new Clock(), b4 = mockBuilders({clock:c4, androidauto:true});
    const r4 = new R.HudEtaRoute(b4, {}, c4.options());
    await r4.start(); await settle();
    const old = sample(); old[1].travelTime = 900;
    b4.values.projected.waypoints = old;
    const service = r4.records.find(r => r.service.source === 'projected');
    await r4._read(service);
    b4.proxies.projected.waypoints.emit(sample());
    await r4._read(service);
    b4.values.carplay.projectedGuidanceActive = true;
    c4.advance(1000); await settle();
    eq(r4.snapshot(), expected, 'a changed destination survives an idle poll before the first active signal');
    await r4.stop();
}

async function transientReadTests() {
    for (const source of ['carplay', 'guidance', 'projected']) {
        const clock = new Clock(), b = mockBuilders({clock, androidauto:true});
        const app = new R.HudEtaRoute(b, {}, clock.options());
        await app.start(); await settle();
        const cp = b.proxies.carplay, wp = b.proxies.projected.waypoints;
        cp.projectedGuidanceActive.emit(true); wp.emit(sample()); await settle();
        const rec = app.records.find(r => r.service.source === source);
        const field = b.proxies[source][rec.service.fields[0]];
        const get = field.getValue, age = app.tracker.at, epoch = app.tracker.epoch;
        let calls = 0;
        field.getValue = () => ++calls === 1 ? Promise.reject(Error('transport')) : get();
        clock.advance(250); await app._read(rec); await settle();
        eq(calls, 2, source+' one immediate getter retry');
        eq(app.tracker.at, age, source+' duplicate reply cannot renew ETA');
        eq(app.snapshot(), expected, source+' no trip loss');
        eq(app.tracker.epoch, epoch, source+' no maneuver reset');
        const late = deferred();
        calls = 0;
        field.getValue = () => ++calls === 1 ? Promise.reject(Error('transport')) : late.promise;
        const wait = app._read(rec); await settle();
        eq(calls, 2, 'retry in flight');
        cp.projectedGuidanceActive.emit(false);
        eq(app.snapshot(),null,'real cancellation wins now');
        late.resolve(source === 'projected' ? sample() : source === 'guidance' ? 'CAR_PLAY' : true);
        await wait; await settle();
        eq(app.snapshot(),null,'late retry cannot revive cancelled trip');
        await app.stop(); await settle();
        eq(Object.keys(clock.jobs).length,0,'retry timer cleared');
    }
    const c = new Clock(), b = mockBuilders({clock:c,androidauto:true});
    const app = new R.HudEtaRoute(b, {}, c.options());
    await app.start(); await settle();
    const wp = b.proxies.projected.waypoints;
    b.proxies.carplay.projectedGuidanceActive.emit(true); wp.emit(sample()); await settle();
    let calls=0;
    wp.getValue=()=>++calls===1 ? Promise.reject(Error('transport')) : new Promise(()=>{});
    const pending=app._read(app.records.find(r=>r.service.source==='projected'));
    await settle(); c.advance(250); await pending; await settle();
    eq(app.snapshot(),null,'hung retry is bounded');
    eq(calls,2,'no retry loop');
    await app.stop();
}

async function sharedStartupTests() {
    // Exercise the real two-consumer adapters. The phone can supply typed
    // values without sending *any* of the corresponding notifications.
    const { SharedRoute } = require('../src/cluster_fullview');
    const { SharedNavigation } = require('../src/panel_navigation');
    const { SharedHud: HudEtaRuntime } = require('../src/panel_navigation');
    const { PanelTelemetry } = require('../src/panel_telemetry');
    const { validate } = require('../src/panel_settings');
    const { Client, status } = require('./renderer_mock');
    const fixture = require('./fixtures/recorded-carplay-maneuvers.json').samples[0].reply;
    // Synthetic moving trip. Alternate missing reads with normal ones and
    // check the painted layers, including change events between video frames.
    const { OverlayRenderer } = require('../src/panel_renderer');
    const moving = ['lanes','miss','alternate','fallback','frozen','near','unknown','unreliable',
        'other','withdraw','cancel','arrival','expired','late','emptyTwice',
        'twoMisses','cached','changedDirection','wrongDistance','lateDart','hung','revised','silent',
        'mixed','otherId','badId','wrapped','edge350','hardError','finalWithdraw'];
    const stopped = ['g30DoubleNull','g30LateIdentity','g30NoReply','g30NoProvider','g30NoActive','g30RepeatMiss','g30RealStop','g30Priority',
        'g30Late','g30MissingSpeed','g30NewProvider','g30Arrived','g30Conflict',
        'g30Recovered','g30SpeedAge','g30Video','g30Queue','g30Cancel','g30Repeat','g30Limit','g30Roll','g30Replace','g30Busy',
        'g30Trace','g30Faults','g30InvalidAlt','g30Repeated','g30Timeout','g30Metadata','g30Move','g30Stop','g30Service','g30Expired','g30Getter','g30Empty','g30Reroute','g30Fallback','idleGap','idleFinal','idleTimeout','idleRoll','idleStale','idleBadSpeed',
        'idleCancel','idleWithdraw','idleProvider','idleTurn','idleUnknown','idleArrival','idleError','idleDestination','idleCountdown','idleTurnFirst','idleEarlyCancel'];
    for (const test of moving.concat(stopped)) {
        const stationary = stopped.includes(test);
        let speed = 0;
        const c = new Clock(), b = mockBuilders({clock:c,androidauto:true});
        const data = sample(), dest = data[1];
        delete dest.estimatedArrivalTime;
        dest.travelTime = 780;
        dest.formattedDistance.distance = '6';
        const reply = copy(fixture), turn = reply.viewContent[0].eventsInView[0].intersection;
        turn.direction = 'RIGHT';
        turn.formattedDistance.distance = '1.8';
        if (stationary) turn.formattedDistance = {unit:'METER',distance:'190'};
        if (test.startsWith('g30')) {
            turn.formattedDistance.distance='220';
            turn.direction='LEFT';
        }
        if (test==='g30Video') {
            turn.formattedDistance.distance='30';
            turn.direction='RIGHT';
            dest.travelTime=3720;
            dest.estimatedArrivalTime=destination().estimatedArrivalTime;
            Object.assign(dest.estimatedArrivalTime.time,{hour:11,minute:15});
            b.values.clock.statusShowTimeDate=()=>{
                const seconds=44+Math.floor(c.time/1000);
                return showClock(10,13+Math.floor(seconds/60),seconds%60);
            };
            dest.formattedDistance.distance='39';
        }
        if (test === 'near') turn.formattedDistance = {unit:'METER',distance:'60'};
        if (test === 'edge350') turn.formattedDistance = {unit:'METER',distance:'350'};
        if (test === 'badId') turn.uid = {unknown:true};
        let response = reply, fallback = null;
        const notes = [], log = {info:msg=>notes.push(msg)};
        const calls = [], route = new SharedRoute(b,log,c.options());
        const navigation = new SharedNavigation({buildTypedProxy() {
            return {init(){},waitUntilAvailable(){},shutdown(){},callMethod(method, params) {
                const types = params.viewConfigs[0].viewport.includedTypes;
                calls.push([c.time,types.includes('INCLUDE_LANE_GUIDINGS')]);
                if (response instanceof Error) throw response;
                if (response && response.then) return response;
                return copy(response);
            }};
        }}, {}, Object.assign(c.options(), {route}));
        const cfg = validate(test==='g30Video' ?
            {mapHostMode:'fullview_dials',turnCardPlate:'glass',etaPillPlate:'glass',wideAlign:'right'} :
            {mapHostMode:'fullview_dials'});
        const panel = new PanelTelemetry(route,navigation,cfg,{},()=>{});
        const drawn = new OverlayRenderer({log:{}});
        let ref = 0;
        const lost = [];
        drawn.cr = {image:()=>++ref,pixels:()=>true,drop(){},set(id,o) {
            if (o.visible === false) lost.push([c.time,id]);
        }};
        drawn.wazeShowing = true;
        drawn.hostingState = 'live';
        const paint = () => drawn.render(panel.model(c.time),cfg,c.time);
        panel.now = () => c.time;
        const cr = new Client(), hud = new HudEtaRuntime({client:cr,route,navigation,
            settingsFile:false, now:() => c.time, setInterval:() => 1, clearInterval() {}});
        hud.start(); cr.emit('ready');
        await route.usePanel(true); await navigation.usePanel(true); await settle(30);
        const cp = b.proxies.carplay, wp = b.proxies.projected.waypoints;
        const rec = route.records.find(r=>r.service.source==='projected');
        const g = b.proxies.guidance;
        const final = test==='fallback' || test==='finalWithdraw' || test==='idleFinal';
        g.finalDestinationInfo = {getValue:()=>fallback};
        function state() {
            const l = drawn.layers;
            return [!!(l.guidance_turn_card && l.guidance_turn_card.visible),
                !!(l.eta_pill && l.eta_pill.visible), cr.visible().length];
        }
        async function advance(ms,stable) {
            for(let i=0;i<ms;i+=250) {
                c.advance(250); await settle();
                if (speed !== undefined) panel.hub.ctx.speed(stationary ? speed : 58+Math.floor(c.time/1000));
                cr.emit('status', status()); paint();
                if (stable) eq(state(),[true,true,2],test+' missing row at '+c.time);
            }
        }
        await advance(1000);
        const turnFirst = test==='idleTurnFirst' || test==='idleEarlyCancel';
        if (final) fallback = dest;
        else if (!turnFirst) b.values.projected.waypoints = data;
        cp.projectedGuidanceActive.emit(true);
        await settle(30);
        await advance(1000);
        route.on('change',paint); navigation.on('change',paint);
        if (turnFirst) {
            eq(state(),[true,false,1],'maneuver visible before first ETA');
            response={viewContent:[]};
            await advance(4000);
            eq(state(),[true,false,1],'short view gap before trip row');
            if (test==='idleEarlyCancel') {
                wp.emit([]);
                await advance(1250);
                eq(state(),[false,false,0],'withdrawal before ETA invalidates parked turn');
            } else {
                wp.emit(data);
                await advance(1000,true);
                eq(lost,[],'no maneuver drop when first ETA arrives');
            }
            response=reply;
            wp.emit(data);
            await advance(1000);
            lost.length=0;
        }
        eq(state(),[true,true,test==='g30Video'?3:2],test+' initial rows');
        eq(cr.visible()[1].text,test==='g30Video'?'Прибытие 11:15':'13 мин · 6 км','no made-up time');
        const start = route.tracker.at, epoch = route.tracker.epoch;
        const lanes = {viewContent:[{eventsInView:[{laneGuiding:{}}]}]};
        if (test.startsWith('g30')) {
            const meta=cp.projectedGuidanceMetadataAvailable;
            const at=navigation.tracker.at;
            if (test==='g30DoubleNull') {
                response=null;
                await advance(1000,true);
                await advance(1000);
                eq(navigation.guidance(),null,'a second missing method reply cannot keep the last turn');
                eq(state(),[false,true,1],'ETA remains while both turns are gone');
            } else if (test==='g30LateIdentity') {
                const wait=deferred(), item=route.records.find(r=>r.service.source==='carplay');
                cp.projectedGuidanceActive.next=wait;
                const read=route._read(item);
                await settle();
                cp.projectedGuidanceActive.emit(false);
                wait.resolve(null);
                await read; paint();
                eq(state(),[false,false,0],'late getter after cancellation cannot restore the trip');
                eq(!!item.emptyIdentity,false,'stale getter does not consume the next verification');
            } else if (test==='g30NoReply') {
                const seen=[];
                route.on('diagnostic',code=>seen.push(code));
                response=null;
                await advance(1000,true);
                eq(navigation.tracker.at,at,'a null result does not renew the turn');
                eq(seen.includes('empty'),true,'missing maneuver exported without payload');
                response=reply;
                await advance(1250,true);
                eq(lost,[],'no HUD or cluster loss from one missing method result');
            } else if (['g30NoProvider','g30NoActive','g30RepeatMiss','g30RealStop'].includes(test)) {
                const phone=test==='g30NoActive'||test==='g30RealStop';
                const src=phone?'carplay':'guidance';
                const key=phone?'projectedGuidanceActive':'guidingProvider';
                const item=route.records.find(r=>r.service.source===src);
                const seen=[];
                route.on('diagnostic',code=>seen.push(code));
                b.values[src][key]=phone?{projectedGuidanceActive:null}:{};
                const last=route.activeAt;
                await route._read(item); paint();
                eq(route.activeAt,last,'an empty getter is not a heartbeat');
                eq(route.tracker.epoch,epoch,'missing getter keeps route generation');
                eq(state(),[true,true,2],test+' missing getter');
                eq(seen.includes('empty'),true,'missing identity recorded');
                if (test==='g30RepeatMiss'||test==='g30RealStop') {
                    if (test==='g30RealStop') cp.projectedGuidanceActive.emit(false);
                    else await route._read(item);
                    paint();
                    eq(state(),[false,false,0],test+' both displays must clear');
                } else {
                    b.values[src][key]=phone?true:'CAR_PLAY';
                    await advance(1500,true);
                    eq(lost,[],'one missing identity read does not blank both displays');
                }
            } else if (test==='g30Priority') {
                const order=[], wait=deferred();
                const tasks=Array.from({length:24},(_,i)=>route._panelNative(()=>{
                    order.push(i);
                    if (i===0) return wait.promise;
                }));
                await settle();
                const turnRead=route._native(()=>order.push('turn'));
                eq(order,[0],'no concurrent proxy setup');
                wait.resolve();
                await Promise.all(tasks.concat(turnRead));
                eq(order.slice(0,3),[0,'turn',1],'navigation goes before pending optional setups');
                eq(order.length,25,'all panel calls complete');
            } else if (test==='g30Video') {
                // IMG_0824, 4 Hz observations. The last outage is cut short.
                // These are synthetic SDK inputs, not telemetry from the car.
                const windows=[[6000,6750,10500],[13500,14250,17000],[20000,20750,23500],
                    [26250,27250,31250],[34250,35000,35000]];
                for (let ms=0;ms<35000;ms+=50) {
                    const gap=windows.find(w=>ms>=w[0] && ms<w[2]);
                    response=!gap ? reply : ms<gap[1] ? {} : lanes;
                    if (gap && ms===gap[0]) wp.emit({waypoints:[]});
                    if (gap && ms===gap[0]+250) meta.emit(false);
                    if (ms===14000) {
                        dest.estimatedArrivalTime.time.minute=16;
                        b.proxies.clock.statusShowTimeDate.emit(showClock(10,14));
                    }
                    if (gap && ms===gap[1]) { meta.emit(true); wp.emit(data); }
                    c.advance(50); await settle();
                    if (ms%750===0) panel.hub.ctx.speed(0);
                    cr.emit('status',status()); paint();
                    eq(state(),[true,true,3],test+' missing at '+ms);
                    eq(navigation.guidance().distance,'30 м','correct instruction throughout');
                    eq(route.snapshot().arrival,ms<14250 ? '11:15' : '11:16','arrival refreshed without blanking');
                    eq(cr.visible()[2].text,'1 ч 2 мин · 39 км','same destination');
                    eq(route.tracker.epoch,epoch,'no phantom trip reset');
                }
                eq(lost,[],'neither card hidden, even between frames');
                cp.projectedGuidanceActive.emit(false);
                eq(state(),[false,false,0],'explicit stop wins during final gap');
            } else if (['g30Late','g30MissingSpeed','g30NewProvider','g30Arrived','g30Conflict',
                'g30Recovered','g30SpeedAge'].includes(test)) {
                const wait=deferred();
                if (test==='g30SpeedAge') {
                    speed=undefined;
                    await advance(1750,true);
                }
                wp.emit([]);
                response=lanes;
                await advance(250,true);
                if (test==='g30Recovered') {
                    // Only the re-read sees the same trip. No new push.
                    b.values.projected.waypoints=data;
                    await advance(2250,true);
                    eq(route.tracker.at,start,'confirmation cannot renew an unchanged ETA');
                    eq(lost,[],'no flicker while checking a notification');
                } else {
                    if (test==='g30Late') {
                        wp.next=wait;
                        await advance(1000,true);
                        await advance(250);
                        wait.resolve(data);
                        await settle();
                    }
                    if (test==='g30MissingSpeed') panel.hub.ctx.speed(null);
                    if (test==='g30SpeedAge') await advance(500);
                    if (test==='g30NewProvider') g.guidingProvider.emit('OTHER');
                    if (test==='g30Arrived') wp.emit([{travelTime:0,formattedDistance:{distance:'0',unit:'METER'}}]);
                    if (test==='g30Conflict') b.proxies.androidauto.projectedGuidanceActive.emit(true);
                    paint();
                    eq(state(),[false,false,0],test+' must end the gap immediately');
                    eq(!!route.withdrawal,false,'no verification left for an inactive stop');
                    await advance(1750);
                    eq(state(),[false,false,0],test+' no cancelled data may return');
                }
            } else if (test==='g30Queue') {
                const wait=deferred();
                route.nativeQueue=wait.promise;
                await advance(4250,true);
                eq(navigation.tracker.at,at,'waiting for a read cannot renew a maneuver');
                wait.resolve(); await settle(40);
                await advance(1250,true);
                eq(lost,[],'native queue contention cannot blank a parked turn');
            } else if (['g30Cancel','g30Repeat','g30Limit','g30Roll','g30Replace','g30Busy'].includes(test)) {
                const wait=deferred();
                if (test==='g30Busy') { wp.next=wait; route._read(rec); await settle(); }
                wp.emit([]);
                response=lanes;
                await advance(500,true);
                if (test==='g30Busy') {
                    wp.emit(data); wait.resolve([]); await settle();
                    await advance(2000,true);
                    eq(lost,[],'older empty getter cannot replace a new notification');
                } else if (test==='g30Replace') {
                    const other=copy(data);
                    other[1].formattedDistance.distance='25';
                    wp.emit(other); paint();
                    eq(state(),[false,true,1],'never retain a turn across changed destination');
                    eq(route.snapshot().distance,'25 км','immediate trip change');
                } else {
                    if (test==='g30Cancel') cp.projectedGuidanceActive.emit(false);
                    if (test==='g30Repeat') wp.emit([]);
                    if (test==='g30Roll') panel.hub.ctx.speed(2);
                    if (test==='g30Limit') await advance(1000);
                    paint();
                    eq(state(),[false,false,0],test+' ends confirmation');
                    await advance(1250);
                    eq(state(),[false,false,0],'cannot resurrect a stopped route');
                }
            } else if (test==='g30Trace') {
                const windows=[[4000,4800,7600],[10200,11200,15800],[18000,19000,20400]];
                let distance='220';
                for (let ms=0;ms<20400;ms+=50) {
                    const gap=windows.find(w=>ms>=w[0] && ms<w[2]);
                    if (ms===15800) turn.formattedDistance.distance='160';
                    response=!gap ? reply : ms<gap[1] ? {} : lanes;
                    if (gap && ms===gap[0]) {
                        b.values.projected.waypoints=[];
                        await route._read(rec);
                    }
                    if (gap && ms===gap[0]+250) meta.emit(false);
                    if (gap && ms===gap[1]) { meta.emit(true); wp.emit(data); }
                    c.advance(50); await settle();
                    if (ms%750===0) panel.hub.ctx.speed(0);
                    cr.emit('status',status()); paint();
                    eq(state(),[true,true,2],'turn and ETA at '+ms+' ms');
                    const text=navigation.guidance().distance;
                    if (ms>=15800 && text==='160 м') distance='160';
                    eq(text,distance+' м','only reported distances at '+ms);
                }
                eq(distance,'160','fresh distance wins');
                eq([route.tracker.epoch,route.tracker.at],[epoch,start],'no new route or fictitious ETA');
                eq(lost,[],'no hide even between the 408 sampled frames');
                console.log('PASS 408 G30 frames, three simultaneous losses and turn-only gaps');
            } else if (test==='g30Faults') {
                response=new Error('no event read');
                await advance(2250,true);
                eq(navigation.tracker.at,at,'missed queries are not fresh replies');
                await advance(2000);
                eq(navigation.guidance(),null,'disconnected reader cannot keep a turn');
            } else if (test==='g30Repeated') {
                wp.getValue=()=>Promise.reject(Error('temporary read failure'));
                await route._read(rec);
                eq(state(),[true,true,2],'first read failure');
                await route._read(rec);
                eq(state(),[false,false,0],'repeated failure drops service');
            } else if (test==='g30Getter') {
                const get=wp.getValue;
                wp.getValue=()=>Promise.reject(Error('temporary read failure'));
                await route._read(rec);
                eq(state(),[true,true,2],'getter failure does not disconnect a subscribed trip');
                wp.getValue=get;
                await advance(1500,true);
                eq(route.tracker.at,start,'retry cannot refresh trip age');
            } else if (test==='g30Fallback' || test==='g30InvalidAlt') {
                // Only the panel can show this optional source.
                cp.projectedGuidanceActive.emit(false);
                response={viewContent:[]};
                await advance(1000);
                const next=copy(data);
                next[1].travelTime--;
                b.values.projected.waypoints=next;
                cp.projectedGuidanceActive.emit(true);
                await advance(1000);
                let dart={maneuver:{intersection:turn}};
                g.conclusiveDart={getValue:()=>dart};
                g.nextIntersection={getValue:()=>null};
                await navigation.readAlternate();
                eq(navigation.guidance().distance,'220 м','first alternate');
                dart=null;
                for (let i=0;i<5;i++) {
                    await advance(1000);
                    await navigation.readAlternate(); paint();
                    eq(state(),[true,true,1],'alternate only on panel');
                }
                dart={maneuver:{intersection:{direction:'RIGHT',formattedDistance:{distance:'160',unit:'METER'}}}};
                await advance(1000); await navigation.readAlternate();
                eq(navigation.guidance().dir,'RIGHT','new alternate wins');
                if (test==='g30InvalidAlt') {
                    response={viewContent:[{eventsInView:[{unknown:{}}]}]};
                    await advance(1250); await navigation.readAlternate();
                    eq(navigation.guidance(),null,'unknown maneuver blocks pending dart');
                }
                cp.projectedGuidanceActive.emit(false);
                eq(navigation.guidance(),null,'alternate cleared on cancel');
            } else {
                const wait=deferred();
                response=test==='g30Timeout' ? wait.promise : test==='g30Empty' ? {} : lanes;
                await advance(2000,true);
                if(test==='g30Timeout') {
                    response=reply;
                    await advance(1500,true);
                    wait.resolve({viewContent:[]}); await settle();
                    eq(navigation.guidance().distance,'220 м','late timeout ignored');
                } else {
                    if(test==='g30Metadata') await advance(2500,true);
                    meta.emit(false);
                    eq(state(),[true,true,2],'optional metadata after passive window');
                    eq([route.tracker.epoch,navigation.tracker.at],[epoch,at],'no refreshed evidence');
                    if (test==='g30Move') speed=1;
                    if (test==='g30Stop') cp.projectedGuidanceActive.emit(false);
                    if (test==='g30Service') {
                        b.proxies.carplay.failed=true;
                        await route._read(route.records.find(r=>r.service.source==='carplay'));
                    }
                    if (test==='g30Reroute') {
                        const other=copy(data);
                        other[1].formattedDistance.distance='9';
                        wp.emit(other);
                    }
                    if (test==='g30Expired') await advance(11000);
                    await advance(500);
                    if (['g30Stop','g30Service'].includes(test)) eq(state(),[false,false,0],'hard loss clears both');
                    else if (['g30Move','g30Reroute','g30Expired'].includes(test))
                        eq(navigation.guidance(),null,'invalid parked turn forgotten');
                    else eq(state(),[true,true,2],'same stopped route');
                }
            }
        } else if (stationary) {
            // The vehicle stops at 190 m. Both getters drop out, followed
            // by an ETA-only recovery and then the original intersection.
            response = lanes;
            fallback = null;
            if (!final) {
                b.values.projected.waypoints = [];
                await route._read(rec);
            }
            const at = navigation.tracker.at;
            await advance(4000,true);
            eq([route.tracker.epoch,route.tracker.at,navigation.tracker.at],[epoch,start,at],
                'passive windows do not count as new evidence');
            if (test==='idleGap' || final || turnFirst) {
                if (final) fallback=dest;
                else b.values.projected.waypoints=data;
                response={viewContent:[]};
                await advance(4000,true);
                response=reply;
                await advance(1250,true);
                eq(navigation.guidance().distance,'190 м','recovered without choosing again');
                eq(lost,[],'no hide between renders at rest');
            } else if (test==='idleDestination' || test==='idleCountdown') {
                const revised = copy(data);
                revised[1].travelTime -= 60;
                if (test==='idleDestination') revised[1].formattedDistance.distance = '42';
                b.values.projected.waypoints = revised;
                wp.emit(revised);
                await advance(1000);
                eq(state(),[test==='idleCountdown',true,test==='idleCountdown'?2:1],
                    'never pair a held turn with changed remaining distance');
            } else if (test==='idleTimeout') {
                await advance(9000);
                eq(state(),[false,false,0],'a long silence expires both rows');
            } else if (test==='idleTurn' || test==='idleUnknown' || test==='idleError') {
                b.values.projected.waypoints=data;
                const next=copy(reply);
                next.viewContent[0].eventsInView[0].intersection.direction='LEFT';
                response=test==='idleTurn' ? next : test==='idleError' ?
                    {GuidanceEventListError:'NOT_AVAILABLE',viewContent:[]} :
                    {viewContent:[{eventsInView:[{futureTurn:{}}]}]};
                await advance(1000);
                if (test==='idleTurn') eq(navigation.guidance().dir,'LEFT','new turn supersedes held turn');
                else eq(state(),[false,true,1],'never bridge invalid turn data');
            } else {
                if (test==='idleCancel') cp.projectedGuidanceActive.emit(false);
                if (test==='idleWithdraw') wp.emit([]);
                if (test==='idleProvider') g.guidingProvider.emit('OTHER');
                if (test==='idleArrival') wp.emit([{travelTime:0,formattedDistance:{distance:'0',unit:'METER'}}]);
                if (test==='idleRoll') speed=1;
                if (test==='idleStale') speed=undefined;
                if (test==='idleBadSpeed') speed=null;
                if (['idleRoll','idleBadSpeed','idleStale'].includes(test))
                    await advance(test==='idleStale'?3500:1250);
                eq(state(),[false,false,0],test+' ends parked grace');
                speed=0;
                await advance(1000);
                eq(state(),[false,false,0],'a later zero cannot resurrect held data');
            }
        } else if (['twoMisses','cached','changedDirection','wrongDistance','lateDart','otherId','badId','wrapped'].includes(test)) {
            const next = copy(turn), hook = deferred();
            if (test!=='cached') next.formattedDistance.distance='1.7';
            if (test==='changedDirection') next.direction='LEFT';
            if (test==='otherId') next.uid='2';
            response = lanes;
            g.conclusiveDart={getValue:()=>test==='lateDart'?hook.promise:{maneuver:{intersection:next}}};
            g.nextIntersection={getValue:()=>({distance:test==='wrongDistance'?turn.formattedDistance:next.formattedDistance})};
            if (test==='wrapped') {
                g.conclusiveDart.getValue=()=>({conclusiveDart:{maneuver:{intersection:next}}});
                g.nextIntersection.getValue=()=>({nextIntersection:{distance:next.formattedDistance}});
            }
            await advance(1000,true);
            if (test==='lateDart') {
                cp.projectedGuidanceActive.emit(false);
                hook.resolve({maneuver:{intersection:next}}); await settle();
                eq(state(),[false,false,0],'late alternate cannot resurrect the route');
            } else if (test==='twoMisses' || test==='wrapped') {
                await advance(1000,true);
                eq(navigation.guidance().distance,'1,7 км','validated progress during missing turns');
                eq(cr.visible()[0].text,'Направо · 1,7 км','fresh progress on HUD');
                eq(route.recentTurn,null,'no route proof from optional fields');
                response=reply;
                turn.formattedDistance.distance='1.6';
                await advance(1000,true);
                eq(navigation.guidance().distance,'1,6 км','main source resumes');
                eq(lost,[],'no hide, even between ticks');
            } else {
                await advance(2000);
                eq(state(),[false,true,1],'cached or inconsistent readings cannot renew a turn');
                await navigation.readAlternate();
                eq(navigation.guidance(),null,'a late poll cannot resurrect a cached turn');
            }
        } else if (test === 'mixed') {
            // Drop both sources in the same interval, twice. Watch every
            // paint as well as the final state after the good responses.
            for (let i=0;i<2;i++) {
                response = lanes;
                b.values.projected.waypoints = [];
                await route._read(rec);
                b.values.projected.waypoints = data;
                await advance(1000,true);
                response = reply;
                await advance(1000,true);
            }
            eq(notes,['Maps guidance: recheck waypoints','Maps guidance: recheck turn'],
                'throttled diagnostics without personal data');
            eq(lost,[],'overlapping losses cannot hide either layer');
        } else if (test === 'lanes') {
            for (let i=0;i<10;i++) {
                response = [0,3,8].includes(i) ? lanes : i===6 ? {viewContent:[]} : reply;
                if (i===6) turn.formattedDistance.distance='1.7';
                await advance(1000,true);
                if (response !== reply) eq(route.recentTurn,null,'no fabricated proof');
            }
            ok(calls.some(v=>!v[1]),'switch to turn-only view after a mid-route gap');
            ok(calls.every((v,i)=>!i || v[0]-calls[i-1][0]>=1000),'no extra polls');
            eq(cr.visible()[0].text,'Направо · 1,7 км','new distance');
            eq(lost,[],'no transient hide');
        } else if (final) {
            const f = route.records.find(r=>r.service.source==='guidance');
            const at = f.finalTrip.trip.at;
            if (test==='finalWithdraw') {
                fallback = {travelTime:0,formattedDistance:{distance:'0',unit:'METER'}};
                await advance(1000);
                eq(route.snapshot(),null,'a real arrival is not an empty fallback read');
            } else {
                fallback = null;
                await advance(1000,true);
                fallback = dest;
                await advance(1250,true);
                eq(f.finalTrip.trip.at,at,'fallback retry cannot extend trip life');
                eq(lost,[],'fallback never toggles visibility');
                fallback = null;
                await advance(6000);
                eq(state(),[true,false,1],'repeated empty final clears only trip');
                ok(notes.includes('Maps guidance: recheck final'),'fallback diagnostic');
            }
        } else if (['miss','emptyTwice','late','cancel','withdraw','arrival','hung','revised'].includes(test)) {
            b.values.projected.waypoints = [];
            await route._read(rec); paint();
            eq(state(),[true,true,2],'one unconfirmed read cannot drop both rows');
            const hook = deferred();
            if (['late','hung','revised'].includes(test)) wp.next = hook;
            if (test==='cancel') cp.projectedGuidanceActive.emit(false);
            if (test==='withdraw') wp.emit([]);
            if (test==='arrival') wp.emit([{travelTime:0,formattedDistance:{distance:'0',unit:'METER'}}]);
            if (test==='miss') b.values.projected.waypoints = data;
            if (['cancel','withdraw','arrival'].includes(test)) {
                eq(state(),[false,false,0],test+' clears immediately');
            } else {
                await advance(1000,test==='miss');
                if (test==='hung') {
                    await advance(1000);
                    eq(route.snapshot(),null,'a hung recheck cannot keep the trip alive');
                    hook.resolve(data); await settle();
                    eq(route.snapshot(),null,'old read after expiry');
                } else if (test==='revised') {
                    dest.travelTime = 710;
                    wp.emit(data);
                    hook.resolve([]); await settle();
                    eq(route.snapshot().duration,'12 мин','live notification wins');
                    eq(lost,[],'no transient hide on revision');
                } else if (test==='late') {
                    cp.projectedGuidanceActive.emit(false);
                    hook.resolve(data); await settle();
                    eq(state(),[false,false,0],'late getter after stop');
                } else if (test==='miss') {
                    eq([route.tracker.epoch,route.tracker.at],[epoch,start],'no TTL or epoch reset');
                    eq(lost,[],'no transient blank');
                } else eq(route.snapshot(),null,'confirmed empty getter clears trip');
            }
        } else {
            response = test==='silent' ? {viewContent:[{eventsInView:[]}]} : lanes;
            if (test==='unknown') response = {viewContent:[{eventsInView:[{futureTurn:{}},{intersection:turn}]}]};
            if (test==='unreliable') { turn.unreliable=true; response=reply; }
            if (test==='hardError') response={GuidanceEventListError:'NOT_AVAILABLE',viewContent:[]};
            await advance(1000);
            if (['near','edge350','unknown','unreliable','hardError'].includes(test)) {
                eq(state(),[false,true,1],test+' clears the arrow immediately');
            } else {
                eq(state(),[true,true,2],'brief gap');
                if (test==='other') {
                    g.guidingProvider.emit('OTHER');
                    eq(state(),[false,false,0],'provider change wins');
                } else if (test==='alternate') {
                    const next=copy(reply);
                    next.viewContent[0].eventsInView[0].intersection.direction='LEFT';
                    response=next;
                    await advance(1000);
                    eq(navigation.guidance().dir,'LEFT','new maneuver wins immediately');
                } else {
                    if (test==='frozen') navigation.raw=null;
                    await advance(2000);
                    eq(state(),[false,true,1],test+' cannot extend last good turn');
                }
            }
        }
        route.removeListener('change',paint); navigation.removeListener('change',paint);
        panel.stop(); hud.stop(); await navigation.usePanel(false); await route.usePanel(false); await settle();
        eq(Object.keys(c.jobs).length,0,test+' clean shutdown');
    }
    console.log('PASS '+moving.length+' moving and '+stopped.length+' stopped CarPlay / cluster / HUD cases');

    // One destination entry, no second route selection. Run both surfaces
    // through their real shared adapters and a fake read-only transport.
    const firstSelection = ['early','providerLast','wrapped','beforeCancel','lostEarly','wrongEarly',
        'lanes','placeholder','noContent','alternateCancelled','foreign','sameCache','twoSources',
        'finalOnly','finalCleared','oldFinal','lateFinal','finalError','finalDirect','finalAccess',
        'countdown','unchanged','withdrawCountdown','afterCancel','changingEta','staleBefore',
        'lateMetadata','finalAgain','emptyBefore','primaryWins','coldFinal','lateFalse','lateFalseCancelled','lateFalseEmpty','lateFalseStale'];
    for (const test of firstSelection) {
        const c = new Clock(), b = mockBuilders({clock:c, androidauto:true});
        const inputs = b.values;
        inputs.guidance.guidingProvider = 'NONE';
        inputs.carplay.projectedGuidanceMetadataAvailable = false;
        const lateFalse = test.indexOf('lateFalse') === 0;
        if (lateFalse) inputs.carplay.projectedGuidanceMetadataAvailable = true;
        if (test === 'coldFinal') {
            inputs.carplay.projectedGuidanceActive = true;
            inputs.guidance.guidingProvider = 'CAR_PLAY';
        }
        const route = new SharedRoute(b, {}, c.options());
        const calls = [], delayed = deferred(), waiting = deferred();
        let fallback = ['oldFinal','coldFinal'].includes(test) ? destination() : null;
        const passive = ['lanes','placeholder','noContent','alternateCancelled'].includes(test);
        const navigation = new SharedNavigation({buildTypedProxy() {
            return {init() {},waitUntilAvailable() {},shutdown() {},callMethod(method, params) {
                const viewport = params.viewConfigs[0].viewport;
                const filtered = !viewport.includedTypes.includes('INCLUDE_LANE_GUIDINGS');
                calls.push([method,filtered,c.time,navigation.tracker.sequence]);
                if (passive && !filtered) {
                    if (test === 'noContent') return {};
                    const key = test === 'lanes' ? 'laneGuiding' : 'placeholderElement';
                    return {viewContent:[{eventsInView:Array(6).fill({[key]:{}})}]};
                }
                if (test === 'alternateCancelled') return delayed.promise;
                if (test === 'lateFalseEmpty' && calls.length > 1) return {viewContent:[]};
                if (lateFalse || passive || ['wrapped','finalOnly','finalCleared','oldFinal','lateFinal','finalError','finalAccess'].includes(test))
                    return copy(fixture);
                return {viewContent:[{eventsInView:[]}]};
            }};
        }}, {}, Object.assign(c.options(), {route}));
        const panel = new PanelTelemetry(route,navigation,validate({mapHostMode:'fullview_dials'}),{},()=>{});
        const cr = new Client(), hud = new HudEtaRuntime({client:cr,route,navigation,
            settingsFile:false, now:() => c.time, setInterval:() => 1, clearInterval() {}});
        hud.start(); cr.emit('ready');
        await route.usePanel(true); await navigation.usePanel(true); await settle(30);
        async function wait(ms) {
            for(let i=0;i<ms;i+=250) { c.advance(250); await settle(); cr.emit('status', status()); }
        }
        const {carplay:cp,guidance:g,projected:p} = b.proxies;
        g.finalDestinationInfo = {getValue() {
            if (test === 'finalError') return Promise.reject(Error('unsupported'));
            return fallback;
        }};
        if (test === 'finalAccess') Object.defineProperty(g,'finalDestinationInfo',{
            get() { throw new Error('optional field unavailable'); }
        });
        await wait(1250);
        const early = ['early','beforeCancel','lostEarly','wrongEarly','foreign','sameCache'].includes(test);
        if (early) p.waypoints.emit(sample());
        if (test === 'beforeCancel' || test === 'sameCache') cp.projectedGuidanceActive.emit(false);
        if (test === 'sameCache') await wait(8250);
        if (test === 'lostEarly') p.waypoints.emit([]);
        if (test === 'wrongEarly') inputs.projected.waypoints[1].travelTime = 1500;
        if (test === 'lostEarly') inputs.projected.waypoints = sample();
        if (test === 'early') await wait(1250); // an idle false poll is not a stop event
        eq(route.snapshot(),null,'no early ETA before the active phone');
        const wrapped = test === 'wrapped';
        cp.projectedGuidanceActive.emit(wrapped ? {projectedGuidanceActive:true} : true);
        if (test === 'providerLast') p.waypoints.emit(sample());
        if (lateFalse || passive || test === 'twoSources' || wrapped)
            inputs.projected.waypoints = wrapped ? {waypoints:sample()} : sample();
        if (test === 'twoSources') fallback = {finalDestinationInfo:destination()};
        if (['finalOnly','finalCleared','lateMetadata','finalAgain','emptyBefore','primaryWins'].includes(test))
            fallback = destination();
        if (test === 'finalDirect') fallback = {time:destination().estimatedArrivalTime.time,travelTime:720};
        const countdown = ['countdown','unchanged','withdrawCountdown','afterCancel','changingEta','staleBefore'].includes(test);
        if (countdown) inputs.projected.waypoints = sample();
        if (test === 'lateFinal') fallback = waiting.promise;
        g.guidingProvider.emit(wrapped ? {guidingProvider:'CAR_PLAY'} : test === 'foreign' ? 'OTHER' : 'CAR_PLAY');
        if (lateFalse) {
            await wait(500);
            ok(route.snapshot() && navigation.snapshot(),'initial pair before late metadata flag');
            if (test === 'lateFalseEmpty') await wait(1000);
            if (test === 'lateFalseStale') c.time += 3250; // no fresh response
            cp.projectedGuidanceMetadataAvailable.emit(false);
            if (test === 'lateFalseStale' || test === 'lateFalseEmpty') {
                eq(route.snapshot(),null,'no old trip after missing turn evidence');
                cp.projectedGuidanceActive.emit(false);
            }
            if (test === 'lateFalseCancelled') {
                cp.projectedGuidanceActive.emit(false);
                eq(route.snapshot(),null,'immediate cancellation overrides recent turn');
                eq(navigation.snapshot(),null,'no maneuver after cancellation');
            }
        }
        if (test === 'emptyBefore') p.waypoints.emit([]);
        if (test === 'coldFinal') fallback.travelTime--;
        if (countdown) {
            await wait(1250);
            eq(route.snapshot(),null,'a static getter alone is not a trip');
            if (test === 'withdrawCountdown') { p.waypoints.emit([]); inputs.projected.waypoints = sample(); }
            if (test === 'afterCancel') {
                cp.projectedGuidanceActive.emit(false);
                cp.projectedGuidanceActive.emit(true);
            }
            if (test === 'staleBefore') await wait(9000);
            if (test === 'changingEta') inputs.projected.waypoints[1].estimatedArrivalTime.time.minute++;
            if (test !== 'unchanged') inputs.projected.waypoints[1].travelTime -= test === 'staleBefore' ? 100 : 1;
        }
        if (['lateMetadata','finalAgain','primaryWins'].includes(test)) {
            await wait(1500);
            ok(route.snapshot(),'first destination via Guidance');
            if (test === 'lateMetadata') cp.projectedGuidanceMetadataAvailable.emit(true);
            if (test === 'primaryWins') {
                const primary = sample();
                primary[1].formattedDistance.distance = '7.5';
                p.waypoints.emit(primary);
            }
            if (test === 'finalAgain') {
                fallback = null;
                await wait(4500);
                eq(route.snapshot(),null,'withdrawn final destination');
                fallback = destination();
            }
        }
        if (['alternateCancelled','lateFinal'].includes(test)) {
            await wait(test === 'alternateCancelled' ? 1500 : 1000);
            cp.projectedGuidanceActive.emit(false);
            delayed.resolve(copy(fixture)); waiting.resolve(destination());
        }
        if (test === 'finalCleared') {
            await wait(2500); ok(route.snapshot(),'fresh final destination');
            p.waypoints.emit([]);
        }
        await wait(3500);
        const view = panel.model(c.time).telemetry.hudNav, visible = cr.visible().map(l=>l.text);
        const checkTurn = ['lateFalse','lanes','placeholder','noContent','wrapped','finalOnly','finalCleared','oldFinal','finalError','finalAccess'].includes(test);
        const checkTrip = ['lateFalse','early','providerLast','wrapped','lanes','placeholder','noContent','twoSources','finalOnly',
            'finalDirect','countdown','lateMetadata','emptyBefore','primaryWins','coldFinal'].includes(test);
        eq(!!view.eta,checkTrip,test+' first trip on panel');
        eq(!!view.show,checkTurn,test+' first maneuver on panel');
        eq(visible.length,(checkTurn?1:0)+(checkTrip?2:0),test+' HUD row count');
        if (checkTurn) eq(view.show.dir,'LEFT',test+' nearest maneuver');
        const summary = test === 'finalDirect' ? '12 мин' : test === 'primaryWins' ? '12 мин · 7,5 км' : '12 мин · 8,4 км';
        if (checkTrip) eq(visible.slice(-2),['Прибытие 18:42',summary],test+' HUD trip');
        if (passive) eq(calls.slice(0,2).map(row=>row[1]),[false,true],test+' missing first event');
        if (test === 'foreign') eq(calls,[],'no foreign queries');
        ok(calls.every((v,i)=>v[0]==='queryContent' && (!i || v[3]!==calls[i-1][3] || v[2]-calls[i-1][2]>=1000)),test+' one 1 Hz reader');
        cp.projectedGuidanceActive.emit(false); await wait(1250);
        eq(cr.visible().length,0,test+' cancel clears both consumers');
        eq(panel.model(c.time).telemetry.hudNav.routeActive,false,test+' no cached destination');
        panel.stop(); hud.stop(); await navigation.usePanel(false); await route.usePanel(false); await settle();
        eq(Object.keys(c.jobs).length,0,test+' no new timer');
    }
    console.log('PASS '+firstSelection.length+' first-selection cases on cluster / HUD');
    const cases = ['cold','metadata','idle','late','alternate','busy','stopped','other','cache','failed','empty','dropped','missingFlag','expired','lateEta','cancelPending',
        'second','stuck','probeEmpty','hudOnly','panelOnly','invalid','silent','noView','cancelEmpty','liveTrip','oldTrip','missedProvider',
        'eventError','lostAndroidStop','cancelTrip','changedTrip','busyTrip','repeatedCancel','conflict','withdrawn'];
    for (const scenario of cases) {
        const c = new Clock(), b = mockBuilders({clock:c, androidauto:true});
        const inputs = b.values;
        inputs.guidance.guidingProvider = 'NONE';
        inputs.carplay.projectedGuidanceMetadataAvailable = false;
        if (scenario === 'cache') inputs.projected.waypoints = sample();
        const reasons = [], log = { info:m=>reasons.push(m) };
        const route = new SharedRoute(b, log, c.options());
        const reply = copy(fixture), body = reply.viewContent[0].eventsInView[0].intersection;
        if (scenario === 'alternate') {
            body.turnDirection = body.direction;
            body.direction = 'NONE';
        }
        let queries = 0, builds = 0, closes = 0;
        const verify = ['liveTrip','cancelTrip','changedTrip','busyTrip','repeatedCancel','withdrawn'].includes(scenario);
        const stuck = ['stuck','eventError','probeEmpty','hudOnly','panelOnly','cancelEmpty','noView'].includes(scenario);
        const navigation = new SharedNavigation({buildTypedProxy() {
            const firstProxy = ++builds === 1;
            return {init() {},waitUntilAvailable() {},shutdown() {closes++;},callMethod(method) {
                eq(method,'queryContent','only the read method is called');
                queries++;
                if (scenario === 'invalid') return {viewContent:[{eventsInView:[{invalid:{}}, {intersection:body}]}]};
                if (scenario === 'eventError' && firstProxy) return {GuidanceEventListError:'UNAVAILABLE'};
                if (scenario === 'noView' && firstProxy) return {GuidanceEventListError:'NO_ERROR',viewContent:[]};
                if (verify || ['silent','oldTrip'].includes(scenario) || (stuck && firstProxy))
                    return {viewContent:[{eventsInView:[]}]};
                if (scenario === 'failed' && queries <= 5) throw Error('not registered yet');
                return copy(reply);
            }};
        }}, log, Object.assign(c.options(), {route}));
        const panel = new PanelTelemetry(route, navigation, validate({mapHostMode:'fullview_dials'}), {}, () => {});
        const cr = new Client(), hud = new HudEtaRuntime({client:cr,route,navigation,
            settingsFile:false, now:() => c.time, setInterval:() => 1, clearInterval() {}});
        const dropped = new Map(), send = cr.set.bind(cr);
        if (['dropped','lateEta','cancelPending'].includes(scenario)) cr.set = (ref, opts) => {
            if (opts.visible === true) {
                dropped.set(ref, (dropped.get(ref)||0)+1);
                if (dropped.get(ref) < 3) return;
            }
            send(ref, opts);
        };
        if (scenario !== 'panelOnly') { hud.start(); cr.emit('ready'); }
        if (scenario !== 'hudOnly') { await route.usePanel(true); await navigation.usePanel(true); }
        await settle(30);
        async function waitFor(ms) {
            for(let i=0;i<ms;i+=250) {
                c.advance(250); await settle();
                cr.emit('status', status());
            }
        }
        if (scenario === 'idle') await waitFor(30000);
        const wp = b.proxies.projected.waypoints;
        const cp = b.proxies.carplay, provider = b.proxies.guidance.guidingProvider;
        const pending = deferred();
        if (scenario === 'busy') {
            wp.next = pending;
            route._read(route.records.find(r => r.service.source === 'projected'));
            await settle();
        }
        if (!['empty','lateEta','liveTrip','oldTrip'].includes(scenario)) inputs.projected.waypoints = sample();
        if (scenario === 'missingFlag') cp.projectedGuidanceMetadataAvailable.getValue = () => Promise.reject(Error('not available'));
        if (scenario === 'expired') {
            const record = route.records.find(r => r.service.source === 'projected');
            await route._read(record);
            await waitFor(9250);
            await route._read(record);
            eq(cr.visible().length,0,'no presentation from idle getter');
        }
        if (scenario === 'metadata') {
            // Missed waypoint notification. The first idle poll races a
            // real route. Its subsequent fresh notification must be usable.
            await route._read(route.records.find(r => r.service.source === 'projected'));
            wp.emit(sample());
        }
        if (scenario === 'missedProvider') provider.emit('OTHER');
        if (scenario === 'lostAndroidStop' || scenario === 'conflict') {
            b.proxies.androidauto.projectedGuidanceActive.emit(true);
            if (scenario === 'lostAndroidStop') inputs.androidauto.projectedGuidanceActive = false;
        }
        if (scenario === 'oldTrip') {
            wp.next = pending;
            route._read(route.records.find(r => r.service.source === 'projected'));
            await settle();
        }
        const announced = !['cold','idle','missingFlag'].includes(scenario);
        if (announced) cp.projectedGuidanceActive.emit(true);
        inputs.carplay.projectedGuidanceActive = true;
        inputs.carplay.projectedGuidanceMetadataAvailable = !verify && !['alternate','stopped','probeEmpty','invalid','silent','liveTrip','oldTrip'].includes(scenario);
        if (scenario === 'late') await waitFor(9250);
        inputs.guidance.guidingProvider = scenario === 'other' ? 'OTHER' : 'CAR_PLAY';
        if (announced && !['late','missedProvider'].includes(scenario)) provider.emit(inputs.guidance.guidingProvider);
        if (verify) {
            if (scenario === 'busyTrip') {
                wp.next = pending;
                route._read(route.records.find(r => r.service.source === 'projected'));
                await settle();
            }
            wp.emit(sample()); // live projected destination, event list is not ready
            eq(route.snapshot(),null,'a second current read is required');
            if (scenario === 'busyTrip') pending.resolve([]);
            if (scenario === 'cancelTrip' || scenario === 'repeatedCancel') {
                wp.next = pending;
                await waitFor(1000);
                cp.projectedGuidanceActive.emit(false);
                if (scenario === 'repeatedCancel') cp.projectedGuidanceActive.emit(true);
                pending.resolve(sample());
            }
            if (scenario === 'withdrawn') {
                wp.emit([]);
                inputs.projected.waypoints = sample(); // old getter after the clearing event
            }
            if (scenario === 'changedTrip') inputs.projected.waypoints[1].travelTime = 1500;
        }
        if (scenario === 'oldTrip') pending.resolve(sample()); // pre-active getter
        if (scenario === 'busy') pending.resolve([]);
        if (scenario === 'stopped') cp.projectedGuidanceActive.emit(false);
        const timeout = {lostAndroidStop:4000, missedProvider:3500, silent:14000, failed:15750, idle:5000, late:5000, dropped:5000, missingFlag:5000,
            lateEta:3500, cancelPending:1000};
        if (scenario === 'cancelEmpty') {
            await waitFor(2250);
            cp.projectedGuidanceActive.emit(false);
        }
        await waitFor(timeout[scenario] || (stuck ? 5500 : 2250));
        if (scenario === 'lateEta') {
            eq(cr.visible().length,1,'turn before ETA after two lost sends');
            wp.emit(sample());
            await waitFor(2000);
        }
        if (scenario === 'second') {
            ok(panel.model(c.time).telemetry.hudNav.eta,'first trip');
            cp.projectedGuidanceActive.emit(false);
            await waitFor(2250);
            eq(cr.visible().length,0,'cancel clears the first trip');
            const another = sample();
            another[1].formattedDistance.distance = '7.3';
            wp.emit(another); // destination races ahead of the second active flag
            await waitFor(1000);
            eq(cr.visible().length,0,'early destination is not displayed');
            cp.projectedGuidanceActive.emit(true);
            await waitFor(2000);
        }
        const distance = scenario === 'second' ? '7,3 км' : '8,4 км';
        const visible = cr.visible().map(l => l.text), nav = panel.model(c.time).telemetry.hudNav;
        if (scenario === 'cancelPending') {
            eq(visible.length,0,'cancel while first HUD visibility is pending');
            ok(nav.show && nav.eta,'cluster receives data before cancellation');
        } else if (scenario === 'hudOnly') {
            eq(visible.length,3,'HUD independent of cluster paint loop');
        } else if (scenario === 'panelOnly') {
            ok(nav.show && nav.eta,'cluster without HUD');
        } else if (scenario === 'liveTrip' || scenario === 'busyTrip') {
            ok(nav.eta && !nav.show,'live trip without invented turn');
            eq(visible.length,2,'HUD trip without maneuver');
        } else if (verify || ['stopped','other','invalid','silent','cancelEmpty','oldTrip','conflict'].includes(scenario)) {
            if (scenario === 'silent') {
                eq(builds,2,'only one first-turn reconnect');
                eq(reasons,['Maps guidance: event list unavailable, reconnecting',
                    'Maps guidance: waiting for metadata'],'bounded startup diagnostics, no route data');
            }
            if (scenario === 'invalid' || scenario === 'cancelEmpty') eq(builds,1,'no reconnect past stop or bad maneuver');
            eq(visible.length,0,scenario+' hides HUD'); ok(!nav.show && !nav.eta,scenario+' hides panel');
        } else if (['cache','empty','expired'].includes(scenario)) {
            eq(nav.eta,null,scenario+' may not supply ETA');
            ok(nav.show && visible.length===1,scenario+' fresh turn is independent');
        } else {
            ok(nav.show && nav.show.dir === 'LEFT',scenario+' panel first turn');
            ok(nav.eta && nav.eta.distance === distance,scenario+' panel first destination');
            eq(visible.length,3,scenario+' HUD turn and ETA rows');
            eq(visible.slice(1),['Прибытие 18:42','12 мин · '+distance],scenario+' first HUD trip');
        }
        if (stuck && scenario !== 'cancelEmpty') eq([builds,closes],[2,1],scenario+' one clean reconnect');
        if (scenario === 'dropped' || scenario === 'lateEta') {
            await waitFor(2000);
            eq(Array.from(dropped.values()),[3,3,3],'exactly two retries per lost first HUD row');
        }
        cp.projectedGuidanceActive.emit(false);
        await waitFor(2500);
        eq(cr.visible().length,0,scenario+' cancelled HUD');
        eq(panel.model(c.time).telemetry.hudNav.routeActive,false,scenario+' cancelled cluster');
        panel.stop(); hud.stop();
        await navigation.usePanel(false); await route.usePanel(false); await settle();
        eq(Object.keys(c.jobs).length,0,scenario+' released both consumers');
    }
    console.log('PASS shared first trip on cluster / HUD ('+cases.join(', ')+')');
}

async function main() {
    await sharedStartupTests();
    await transientReadTests();
    await firstRouteTests();
    await firstRouteDisplay();
    parserTests(); trackerTests(); clockTests(); await startupTests(); await prepareTests(); await adapterTests();
    process.stdout.write('HUD ETA route: ' + assertions + ' assertions passed on ' + process.version + '\n');
}
main().catch((e) => { process.stderr.write((e && e.stack || e) + '\n'); process.exitCode = 1; });
