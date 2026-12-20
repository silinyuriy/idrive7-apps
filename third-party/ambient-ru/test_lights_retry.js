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
// The door pulse has its own monotonic clock. Keep it in step with
// the simulated timers even when a test runs faster than real time.
process.hrtime = (start = [0,0]) => {
    const elapsed = ms * 1000000 - start[0] * 1e9 - start[1];
    const seconds = Math.floor(elapsed / 1e9);
    return [seconds, elapsed - seconds * 1e9];
};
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
    const store = {ambientKept:saved, g30Start:load('g30_start').PROOF, g30DoorV4:true, doorRed:['exit-door','busy-door'].includes(drive) ? 'on' : 'off',
        lightsKnown:locs.map((loc,i) => Object.assign(lin.place(loc), {bus:0,nad:i+1}))};
    const settings = {get:k=>store[k], set:(k,v)=>{store[k]=v;}, onChange(){}};
    const listeners = {}, ids = [], writes = [], watches = [];
    let recv, ready = false, calls = 0, confirmed = 0, rawSpeed = 0;
    let flagged = 0, memoryReads = 0, white = false;
    let busyUntil = 0, fault = false, lease = 0, gap = false;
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
            if (req.serviceID === 0x19) {
                assert.deepStrictEqual(d,[2,13]);
                memoryReads++;
                if (ms < busyUntil) {
                    if (drive === 'timeout') return 'NO_ERROR';
                    response.splice(0,3,127,25,33);
                } else if (drive === 'refused') response.splice(0,3,127,25,34);
                else if (drive === 'malformed') response.splice(0,3,89,2,255,128);
                else if (fault) response.splice(0,3,89,2,255,128,68,188,1);
                else response.splice(0,3,89,2,255);
            } else if (req.serviceID === 34 && d[0] === 241) {
                ids.push(ms);
                if (!ready && scenario !== 'map') response.splice(0,3,127,34,33);
                else response.push(15,38,128);
            } else if (req.serviceID === 34) {
                live.forEach(([b,r,g,blue],i) => response.push(locs[i],blue,g,r,b,0,0,0,0,0));
                while (response.length < 263) response.push(255,0,0,0,0,0,0,0,0,0);
                if (!ready) { response[87]=0; response[89]=response[91]=7; } // NAD 9
                if (white) response[128] = response[188] = 60;
                for (let i=0; i<flagged; i++) response[9+10*i]=response[11+10*i]=7;
            } else {
                writes.push(d);
                if (scenario === 'hold' && !d[2]) {
                    if (lease && ms >= lease) gap = true;
                    lease = d[3] && d[4] ? ms + d[8]*1000 : 0;
                }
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
    if (scenario === 'hold' || ['paired-exit','exit','late-reset','shutdown-lock','interrupted-exit','lease-expiry','exit-door','exit-white','sleep'].includes(drive)) {
        const state = n => emit('VehicleCondition',{statusConditionVehicle:n});
        ready = true;
        state(drive === 'ride' ? 7 : 10);
        await advance(5000);
        const first = writes.slice();
        assert.deepStrictEqual(first.map(w=>w[2]), [0,3,6,9,12,15,16,18,0]);
        const target = live.map(v=>v.slice());
        const firstCount = confirmed;
        if (scenario === 'hold') {
            assert.strictEqual(firstCount,1);
            assert(lease > ms && first[8][8] === 60);
            if (drive === 'ride') {
                // Ignition only, then auto-lock while moving. No Drive Ready
                // message to restart the scene or trigger renewal.
                rawSpeed = 22*64;
                speed();
                lock(2);
                for (let i=1; i<=3; i++) {
                    await advance(31000);
                    assert.deepStrictEqual(writes.slice(9), Array(i).fill(first[8]));
                    assert(!gap && lease > ms);
                }
                rawSpeed = 0;
                speed();
                lock(1);
                state(5);
                await advance(2000);
                assert.deepStrictEqual(live,target);
                assert.deepStrictEqual(writes.slice(9), Array(4).fill(first[8]));
                lock(2);
                const stopped = calls;
                await advance(65000);
                assert.strictEqual(calls,stopped);
                return;
            }
            if (drive === 'edge') {
                // Stop during the earlier 30 s read. A new job takes
                // precedence without renewing the same lease twice.
                await advance(25410);
                assert.strictEqual(ms-ids[ids.length-1],10,'in-flight reserve read');
                state(12); state(5);
                await advance(4000);
                assert.deepStrictEqual(writes.slice(9),[first[8]]);
                assert.deepStrictEqual(live,target);
                lock(2);
                await advance(3000);
                return;
            }
            const hard = ['fault','refused','malformed'].includes(drive);
            const reserve = drive === 'reserve';
            await advance(reserve ? 31500 : 16000);
            if (reserve) assert.deepStrictEqual(writes.slice(9), [first[8]],
                'renew the whole cabin before shutdown, with the original brightness and RGB untouched');
            const atStop = writes.length;
            flagged = pair % 2 ? 1 : 9;
            busyUntil = ms + (reserve ? 29000 : 7000);
            state(12); state(5);
            await advance(1200);
            if (!hard) state(3);
            await advance(4500);
            assert(memoryReads > 0);
            assert.deepStrictEqual(writes.slice(atStop), [], 'never hand back a verified scene on a busy/read timeout');
            if (drive === 'lock') {
                lock(2);
                const stopped = calls;
                await advance(69000);
                assert.strictEqual(calls,stopped);
                return;
            }
            if (drive === 'busy-door' || drive === 'expired') {
                const panel = open => emit('CentralLockingSystemAndPanelStatus',{
                    statusDoorSwitchDRD:open, statusDoorSwitchPSD:0,
                    statusDoorSwitchDRDR:0,statusDoorSwitchPSDR:0
                });
                const door = drive === 'busy-door';
                busyUntil = ms + (door ? 5200 : 36000);
                if (door) panel(1);
                await advance(door ? 3300 : 34500);
                if (door) {
                    const warning = writes.slice(atStop);
                    assert(warning.length >= 2 && warning.every(w => w[2] === 9 && w[3] === 1));
                    panel(0);
                } else {
                    assert(ms > lease && writes.length === atStop, 'let the lease expire if memory stays unavailable');
                    live.forEach(row=>row.splice(0,4,35,127,7,88));
                }
                flagged = 0;
                const from = writes.length, reads = memoryReads;
                await advance(9000);
                assert(memoryReads > reads);
                assert.deepStrictEqual(writes.slice(from),first,'one fresh group after a real change');
                assert.deepStrictEqual(live,target);
                lock(2);
                await advance(3500);
                return;
            }
            if (drive === 'fault') fault = true;
            if (drive === 'quiet' || drive === 'outage') flagged = 0;
            if (drive === 'outage') busyUntil = ms + 18500;
            const reads = memoryReads;
            await advance(reserve ? 29000 : drive === 'outage' ? 15500 : 6000);
            assert(memoryReads > reads, 'must recheck memory, even if the status flags disappear');
            if (hard) {
                assert.strictEqual(writes.length,atStop+1);
                assert.strictEqual(writes[atStop][3],0,'a confirmed fault or invalid reply must still release');
                return;
            }
            if (drive === 'outage') {
                assert.deepStrictEqual(writes.slice(atStop), [], 'do not refresh individual zones after 40 s');
                await advance(7500);
            }
            assert.deepStrictEqual(writes.slice(atStop), [first[8]], 'resume with one brightness keep and no RGB writes');
            assert(!gap && lease > ms,'continuous hold through temporary loss of fault memory');
            assert.deepStrictEqual(live,target);
            assert.strictEqual(confirmed,firstCount);
            lock(2);
            await advance(5000);
            return;
        }
        // A 60-second lease established on the road must not run down
        // during the transition. A single keep (FF) preserves BOTH hues.
        await advance(25000);
        const atStop = writes.length;
        state(12); state(5); state(5);
        emit('vehicleConditionNoCrc',{statusConditionVehicle:5});
        if (drive === 'shutdown-lock') {
            await advance(15);
            lock(2);
            const stop = calls;
            await advance(65000);
            assert.strictEqual(calls, stop, 'no late send from the in-flight check');
            assert.strictEqual(writes.length, atStop);
            return;
        }
        await advance(1000);
        if (drive === 'exit') {
            assert.deepStrictEqual(writes.slice(atStop), [first[8]], 'renew once at drive end without fading or changing RGB');
            assert.deepStrictEqual(live,target);
            assert.strictEqual(confirmed,firstCount);
        }
        state(3);
        const before = writes.length;
        if (drive === 'exit-door' || drive === 'exit-white') {
            const panel = open => emit('CentralLockingSystemAndPanelStatus',{
                statusDoorSwitchDRD:open, statusDoorSwitchPSD:0,
                statusDoorSwitchDRDR:0, statusDoorSwitchPSDR:0
            });
            white = true;
            if (drive === 'exit-door') panel(1);
            await advance(4800);
            const during = writes.slice(before);
            if (drive === 'exit-door') {
                assert(during.length >= 2, 'driver door signal is active');
                assert.deepStrictEqual(during.slice(0,2).map(w => w[4]), [100,0]);
            }
            assert(during.every(w => w[2] === 9 && w[3] === 1), 'no handback or broadcast over warning/white');
            assert.deepStrictEqual(live.filter((_,i) => i !== 8),target.filter((_,i) => i !== 8));
            white = false;
            if (drive === 'exit-door') panel(0);
            await advance(6200);
            assert.deepStrictEqual(live,target,'maintain scene after door and courtesy light');
            assert(!writes.slice(before).some(w => w[3] === 0 || (!w[2] && !w[4])), 'no release or blackout');
            lock(2);
            const count = calls;
            await advance(61000);
            assert.strictEqual(calls,count);
            return;
        }
        if (drive === 'sleep') {
            await advance(61000);
            const count = calls;
            await advance(64000);
            assert.strictEqual(calls,count,'do not wake an unlocked car');
            return;
        }
        if (drive === 'lease-expiry') {
            // The original 60 s hold runs out before parking lock.
            await advance(30500);
            assert.deepStrictEqual(writes.slice(atStop), [first[8],first[8]], 'extend a long stop without a per-zone sweep');
            assert.deepStrictEqual(live,target);
            lock(2);
            return;
        }
        if (drive === 'interrupted-exit') {
            // The first status can be incomplete while the car powers down.
            await advance(25);
            emit('statusCarSpeed2',{speedVehicleCentreOfGravity:65535});
            await advance(250);
            speed();
        }
        if (drive === 'paired-exit') {
            flagged = pair%2 ? 9 : 1;
            await advance(5200);
            assert(memoryReads > 0, 'paired status needs a fault check while leaving');
            assert.strictEqual(writes.length,before,'verified group must stay lit');
            assert.deepStrictEqual(live,target);
            lock(2);
            const count = calls;
            await advance(64000);
            assert.strictEqual(calls,count);
            return;
        }
        await advance(drive === 'exit' ? 1100 : 9200);
        assert.strictEqual(writes.length, before, 'no repeated refresh of a matching scene');
        live.forEach(row=>row.splice(0,4,35,127,7,88));
        await advance(drive === 'exit' ? 2300 : 4100);
        assert.deepStrictEqual(live,target,'late BDC reset while unlocked, '+drive);
        assert.deepStrictEqual(writes.slice(before), first,'recover only by a shared reveal');
        lock(2);
        const count=calls;
        await advance(61000);
        assert.strictEqual(calls,count,'no traffic after parking lock');
        assert.strictEqual(saved,store.ambientKept);
        return;
    }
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
    if (process.argv.includes('--hold')) {
        for (const drive of ['busy','timeout','quiet','lock','fault','outage','reserve','busy-door',
            'expired','ride','edge','refused','malformed'])
            for (let i=0; i<G.pairs.length; i++) await run('hold',i,false,drive);
        console.log('G30 hold reserve, transient failures, clean recovery, parking and real DTC for all 14 pairs OK');
        return;
    }
    for (const drive of ['interrupted-exit','lease-expiry','exit-door','exit-white','sleep','paired-exit','late-reset','exit','shutdown-lock'])
        for (let i=0; i<G.pairs.length; i++) await run('busy',i,false,drive);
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
    console.log('G30 late readiness, auto-lock with ignition only, drive end, exit, sleep and one common reveal for all 14 pairs OK');
})().catch(err=>{console.error(err); process.exitCode=1;});
