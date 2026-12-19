// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// Exercise the packaged app's headless AUTOSTART with no ignition change,
// foreground UI or provider event that could conceal an exhausted retry.
const assert = require('assert');
const path = require('path');
const appPath = file => require.resolve(path.resolve(process.argv[2], file));
const load = file => require(appPath(file));
const locs = require('../../kit/tools/fixtures/ambient_sync_trace_20261208.json').requests[0][7];
const G = load('g30'), lin = load('lin');
let app;
require.cache[appPath('kit/mgu')] = {loaded:true, exports:{run(a) { app = a; }}};
load('kit/link_claim').touch = () => {};
load('comfort').colouring = () => false;
load('garage_app');

// Let asynchronous work settle between timer callbacks. Advance one
// simulated clock for the scheduler, the diagnostic queue and the driver.
const turn = setImmediate;
let ms = 0;
const timers = new Set();
function schedule(fn, wait, repeat) {
    const t = { fn, at:ms + wait, repeat, unref() { return this; } };
    timers.add(t);
    return t;
}
global.setTimeout = (fn, delay) => schedule(fn, delay || 1, 0);
global.setInterval = (fn, delay) => schedule(fn, delay, delay);
global.setImmediate = fn => schedule(fn, 0, 0);
global.clearInterval = global.clearTimeout = global.clearImmediate = t => timers.delete(t);
Date.now = () => 1700000000000 + ms;
async function advance(duration) {
    const until = ms + duration;
    for (;;) {
        await new Promise(resolve => turn(resolve));
        let next;
        for (const t of timers) if (t.at <= until && (!next || t.at < next.at)) next = t;
        if (!next) { ms = until; return; }
        ms = next.at;
        if (next.repeat) next.at += next.repeat; else timers.delete(next);
        next.fn();
    }
}

async function run(scenario, pair, lockDuringWait, drive) {
    timers.clear();
    ms = 0;
    const saved = {scene:G.make(pair,70), regions:{}, sent:true};
    const store = {ambientKept:saved, g30Start:load('g30_start').PROOF, g30DoorV4:true,
        lightsKnown:locs.map((loc,i) => Object.assign(lin.place(loc), {bus:0,nad:i+1}))};
    const settings = {get:k=>store[k], set:(k,v)=>{store[k]=v;}, onChange(){}};
    const listeners = {}, ids = [], writes = [], watches = [];
    let recv, ready = false, calls = 0, confirmed = 0, rawSpeed = 0;
    const speedSource = {available:true, proxy:{}};
    const live = locs.map(() => [50,30,20,10]);
    const signals = {
        async watch(iface, instance, handlers) {
            if (scenario === 'watch' && handlers.statusCarSpeed2) {
                watches.push(ms);
                if (!ready) return {error:'unavailable'};
            }
            for (const k of Object.keys(handlers)) (listeners[k] || (listeners[k]=[])).push(handlers[k]);
            return handlers.statusCarSpeed2 ? speedSource : {available:true, proxy:{}};
        },
        async proxy() { return {}; },
        async on(p, name, fn) { recv = fn; },
        async onAvailable(p, fn) { fn(true); },
        async call(p, method, req) {
            calls++;
            const d = Array.from(req.udsData);
            const response = [req.serviceID + 64, d[0], d[1]];
            if (req.serviceID === 34 && d[0] === 241) {
                ids.push(ms);
                if (!ready && scenario !== 'map') response.splice(0,3,127,34,33);
                else response.push(15,38,128);
            } else if (req.serviceID === 34) {
                live.forEach(([b,r,g,blue],i) => response.push(locs[i],blue,g,r,b,0,0,0,0,0));
                while (response.length < 263) response.push(255,0,0,0,0,0,0,0,0,0);
                if (!ready) { response[87]=0; response[89]=response[91]=7; } // NAD 9
            } else {
                writes.push(d);
                live.forEach((v,i) => {
                    if (d[2] && d[2] !== i+1) return;
                    v[0] = d[4];
                    if (d[5] !== 255) v.splice(1,3,...d.slice(5,8));
                });
            }
            setTimeout(() => recv({udsResponse:[0,0,0,0,0,0,64,0,0].concat(response)}), 30);
            return 'NO_ERROR';
        }
    };
    const emit = (key,v) => (listeners[key] || []).forEach(fn=>fn(v));
    const lock = n => emit('CentralLockingSystemAndPanelStatus',{statusCentralLockingSystem:n});
    const speed = () => emit('statusCarSpeed2',{speedVehicleCentreOfGravity:rawSpeed});
    const log = {warn(){}, info(s){ if (s.includes('проверены во всех 19 зонах')) confirmed++; }};
    const existing = new Set(process.listeners('exit'));
    await app.background({app:{startReason:'AUTOSTART'}, dataDir:__dirname, settings, signals, log});
    for (const fn of process.listeners('exit')) if (!existing.has(fn)) process.removeListener('exit',fn);
    await advance(100);
    lock(1);
    emit('VehicleCondition',{statusConditionVehicle:5});
    emit('CentralLockingSystemAndPanelStatus',{statusDoorSwitchDRD:0,statusDoorSwitchPSD:0,
        statusDoorSwitchDRDR:0,statusDoorSwitchPSDR:0});
    speed();
    const poll = setInterval(speed,2000);
    if (drive) {
        // The car is driving, but VehicleCondition stays at ignition (7).
        emit('VehicleCondition',{statusConditionVehicle:7});
        await advance(5000);
        rawSpeed = 22*64;
        speed();
        if (drive === 'stale') clearInterval(poll);
        await advance(4900);
        if (drive === 'invalid') { rawSpeed = 65535; speed(); }
        if (drive === 'stopped') { rawSpeed = 0; speed(); }
        if (drive === 'offline') speedSource.available = false;
        lock(2);
        if (drive !== 'moving' && drive !== 'late') {
            // A later speed report cannot reopen a sealed parking session.
            const locked = calls;
            ready = true;
            speedSource.available = true;
            rawSpeed = 22*64;
            speed();
            await advance(25000);
            assert.strictEqual(calls,locked,drive);
            assert.deepStrictEqual(writes,[]);
            return;
        }
        const probes = ids.length;
        await advance(75000);
        assert(ids.length > probes + 4,'no BDC retries after auto-lock, pair ' + pair);
    } else await advance(120000);
    assert.deepStrictEqual(writes, [], 'no write before readiness');
    if (scenario === 'watch') {
        assert(watches.length > 10 && !ids.length);
        assert.deepStrictEqual(watches.slice(0,7),[0,500,2000,5000,11000,21000,31000]);
    } else if (scenario === 'map') {
        assert(ids.length > 8, 'retry unstable maps beyond five attempts');
    } else if (!drive) {
        assert(ids.length > 30, 'retry busy BDC without another event');
        // Four reads per busy attempt. Back off outside the diagnostic turn.
        for (let i=4; i<ids.length; i+=4) {
            const wait = ids[i]-ids[i-1]-30;
            const expected = [500,1500,3000,6000][i/4-1] || 10000;
            assert(wait >= expected && wait <= expected+250, 'unexpected pause '+wait);
        }
    }
    if (lockDuringWait) {
        lock(2);
        const locked = [calls,watches.length];
        ready = true;
        await advance(32000);
        assert.deepStrictEqual([calls,watches.length],locked,'no retries while locked');
        assert.deepStrictEqual(writes,[]);
        lock(1);
    } else {
        // The module becomes ready silently, with no new ignition, lock,
        // door or availability event. A suspended retry would get stuck.
        ready = true;
    }
    await advance(20000);
    assert.strictEqual(confirmed,1);
    if (drive === 'late') {
        emit('VehicleCondition',{statusConditionVehicle:8});
        await advance(20000);
        assert.strictEqual(confirmed,1,'no second start when readiness arrives late');
    }
    assert.deepStrictEqual(writes.map(w => w[2]), [0,3,6,9,12,15,16,18,0]);
    assert(writes.slice(0,8).every(w => w[3] === 1 && w[4] === 0));
    assert.deepStrictEqual(writes[8].slice(3,8),[1,70,255,255,255]);
    live.forEach((v,i) => assert.deepStrictEqual(v, [70].concat(
        G.pairs[pair][G.accents.includes(i+1)?1:2].map(n => Math.min(n,254)))));
    assert.strictEqual(listeners.statusCarSpeed2.length,1);
    assert.strictEqual(store.ambientKept,saved);
}

(async () => {
    for (const kind of ['busy','map','watch']) {
        await run(kind,2,false);
        await run(kind,9,true);
    }
    assert.strictEqual(G.pairs.length,14);
    for (let i=0; i<G.pairs.length; i++) {
        await run('busy',i,false,'moving');
        await run('busy',i,false,'late');
    }
    for (const drive of ['stale','invalid','stopped','offline']) await run('busy',2,false,drive);
    console.log('G30 late readiness, auto-lock with ignition only, parking and one common reveal for all 14 pairs OK');
})().catch(err=>{console.error(err); process.exitCode=1;});
