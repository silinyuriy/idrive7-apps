// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * lib/render.js: our apps try the Store's renderer first, then p96-renderd, then the rest of the kit's list, and go
 * back to the one ahead once it listens again.
 * Real unix sockets in a temporary folder stand in for the renderers; the kit's own RenderClient connects.
 *   node tests/render.test.js
 */
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const assert = require('assert');

if (process.platform === 'win32') {
    // Node on Windows takes a listen path as a named pipe, so a unix socket file in the temp folder
    // fails with EACCES. The head unit is Linux; this test runs there and in Docker or CI.
    console.log('skip render.test.js: unix sockets need Linux or macOS');
    process.exit(0);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p96rd-'));
const OURS = path.join(dir, 'p96.sock'), STORE = path.join(dir, 'store.sock'), COMMUNITY = path.join(dir, 'community.sock');
process.env.P96_RENDERD_SOCKET = OURS;
delete process.env.MGU_RENDERD_SOCKET;

const renderd = require('../kit/runtime/renderd');
const kitList = renderd.SOCKETS.slice();
const R = require('../lib/render');
let failed = 0;
function check(name, fn) {
    return Promise.resolve().then(fn).then(() => console.log('ok   ' + name), (e) => { failed++; console.log('FAIL ' + name + ': ' + (e && e.stack || e)); });
}


const log = { info() {}, warn() {}, error() {} };
function server(p) {
    const s = net.createServer((c) => { s.got = true; c.on('data', () => {}); });
    s.got = false;
    return new Promise((res) => s.listen(p, () => res(s)));
}
function close(s) { return new Promise((res) => s.close(() => res())); }
/** Connect a client; resolve with the name of the stand-in that saw it. */
function whoGets(servers, ms) {
    const c = new renderd.RenderClient('p96_test', log, { native: true });
    c.connect();
    return new Promise((res) => {
        const t0 = Date.now();
        const poll = setInterval(() => {
            const k = Object.keys(servers).find((n) => servers[n].got);
            if (k || Date.now() - t0 > ms) { clearInterval(poll); c.close(); res(k || null); }
        }, 20);
    });
}

(async () => {
    await check('ours first (owner 2026-12-04 04:04), then the Store renderer, then the rest of the kit\'s list', () => {
    const want = [OURS, '/run/mgu-render/render.sock'].concat(kitList.filter((s) => s !== '/run/mgu-render/render.sock'));
    assert.strictEqual(R.installed, true);
    assert.deepStrictEqual(renderd.SOCKETS, want);
    R.preferOurs();
    assert.deepStrictEqual(renderd.SOCKETS, want, 'twice: still once');
});
    // the rest use stand-in renderers in the temp folder, in the same order
    renderd.SOCKETS.splice(0, renderd.SOCKETS.length, OURS, STORE, COMMUNITY);
    await check('ours running: the app connects to p96-renderd', async () => {
        const s = { ours: await server(OURS), store: await server(STORE) };
        assert.strictEqual(renderd.RenderClient.available(), true);
        assert.strictEqual(await whoGets(s, 2000), 'ours');
        await close(s.ours); await close(s.store);
    });
    await check('ours not installed: the Store\'s renderer, as today', async () => {
        const s = { store: await server(STORE) };
        assert.strictEqual(await whoGets(s, 2000), 'store');
        await close(s.store);
    });
    await check('ours stopped (its socket file left behind): the next one', async () => {
        const s = { store: await server(STORE) };
        // a unix socket file nobody listens on (bound, never listened, the process gone)
        require('child_process').execFileSync('python3', ['-c', 'import socket,sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])', OURS]);
        assert.ok(fs.statSync(OURS).isSocket());
        assert.strictEqual(await whoGets(s, 8000), 'store');
        await close(s.store);
        try { fs.unlinkSync(OURS); } catch (e) { /* gone */ }
    });
    await check('no renderer at all: nothing to connect to (the kit draws in software)', () => {
        assert.strictEqual(renderd.RenderClient.available(), false);
    });
    await check('P96_RENDERD=off or MGU_RENDERD_SOCKET leave the kit\'s list alone', () => {
        const list = renderd.SOCKETS.splice(0, renderd.SOCKETS.length, 'a', 'b');
        process.env.P96_RENDERD = 'off';
        assert.strictEqual(R.preferOurs(), false);
        delete process.env.P96_RENDERD;
        process.env.MGU_RENDERD_SOCKET = '/x';
        assert.strictEqual(R.preferOurs(), false);
        delete process.env.MGU_RENDERD_SOCKET;
        assert.deepStrictEqual(renderd.SOCKETS, ['a', 'b']);
        renderd.SOCKETS.splice(0, 2, ...list);
    });
    await check('back home: after the renderer ahead restarts, the app moves back to it once it has listened 5 s', () => {
        const list = renderd.SOCKETS.splice(0, renderd.SOCKETS.length, STORE, OURS);
        // socket files for both (the kit's connect() counts the files that exist)
        const files = [STORE, OURS].map((p) => require('child_process').execFileSync('python3', ['-c', 'import socket,sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])', p]));
        assert.strictEqual(files.length, 2);
        let reconnects = 0;
        const c = { ready: true, path: OURS, opts: { native: true }, log, at: 1, reconnect() { reconnects++; } };
        let up = new Set([OURS]);
        const listen = () => up;
        assert.strictEqual(R.homeTick(c, 0, listen), null, 'nothing ahead listens');
        up = new Set([OURS, STORE]);
        assert.strictEqual(R.homeTick(c, 1000, listen), null, 'just seen');
        assert.strictEqual(R.homeTick(c, 5999, listen), null, 'not 5 s yet');
        assert.strictEqual(R.homeTick(c, 6000, listen), STORE);
        assert.strictEqual(c.at, 0, 'the first socket file');
        assert.strictEqual(reconnects, 1);
        // refused at once: back on ours within 30 s, held off 30 s, then 2 min, then it stays
        c.path = OURS;
        assert.strictEqual(R.homeTick(c, 8000, listen), null);
        assert.strictEqual(c._home.backs, 1);
        assert.strictEqual(R.homeTick(c, 14000, listen), null, 'held off');
        assert.strictEqual(R.homeTick(c, 38000, listen), STORE, 'after 30 s');
        assert.strictEqual(R.homeTick(c, 40000, listen), null);
        assert.strictEqual(c._home.backs, 2);
        assert.strictEqual(R.homeTick(c, 100000, listen), null, 'held off 2 min');
        R.homeTick(c, 158000, listen);
        assert.strictEqual(R.homeTick(c, 164000, listen), STORE, 'after 2 min');
        R.homeTick(c, 166000, listen);
        assert.strictEqual(c._home.stay, true, 'the third time it stays');
        assert.strictEqual(R.homeTick(c, 999000, listen), null);
        assert.strictEqual(reconnects, 3);
        // a good move: on the first socket, nothing more to do; closed: the watch stops
        const d = { ready: true, path: STORE, opts: {}, log, reconnect() { throw new Error('no'); } };
        assert.strictEqual(R.homeTick(d, 0, () => new Set([STORE, OURS])), null);
        assert.strictEqual(R.homeTick({ closed: true }, 0, listen), 'stop');
        assert.strictEqual(R.homeTick({ ready: true, path: OURS, opts: { socket: OURS } }, 0, listen), null, 'one socket on purpose');
        assert.strictEqual(R.homeTick(Object.assign({}, c, { _home: null, path: OURS }), 0, () => null), null, 'no table: stay');
        [STORE, OURS].forEach((p) => fs.unlinkSync(p));
        renderd.SOCKETS.splice(0, renderd.SOCKETS.length, ...list);
    });
    await check('listeningSockets reads the kernel\'s table: a listening socket is in it, a bound one is not', async () => {
        if (!fs.existsSync('/proc/net/unix')) return;
        const s = await server(OURS);
        require('child_process').execFileSync('python3', ['-c', 'import socket,sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])', STORE]);
        const up = R.listeningSockets();
        assert.ok(up.has(OURS));
        assert.ok(!up.has(STORE));
        await close(s); fs.unlinkSync(STORE);
    });
    await check('back home, end to end: the kit\'s client moves to the Store renderer once it is back', async () => {
        if (!fs.existsSync('/proc/net/unix')) return;
        const list = renderd.SOCKETS.splice(0, renderd.SOCKETS.length, STORE, OURS);
        const every = R.HOME.everyMs, steady = R.HOME.steadyMs;
        R.HOME.everyMs = 50; R.HOME.steadyMs = 200;
        const ready = (p) => new Promise((res) => {
            const s = net.createServer((c) => {
                s.got = true;
                c.on('data', (d) => {
                    if (d.readUInt32LE(0) !== 1) return;
                    const r = Buffer.alloc(24); r.writeUInt32LE(101, 0); r.writeUInt32LE(16, 4); r.writeUInt32LE(4, 8); r.writeUInt32LE(1920, 12); r.writeUInt32LE(720, 16);
                    c.write(r);
                });
            });
            s.got = false;
            s.listen(p, () => res(s));
        });
        const ours = await ready(OURS);
        const c = new renderd.RenderClient('p96_test', log, { native: true });
        const first = new Promise((res) => c.once('ready', res));
        c.connect();
        await first;
        assert.strictEqual(c.path, OURS);
        const store = await ready(STORE);
        const t0 = Date.now();
        while (!(c.ready && c.path === STORE) && Date.now() - t0 < 4000) await new Promise((res) => setTimeout(res, 25));
        assert.strictEqual(c.path, STORE, 'moved back');
        assert.ok(store.got);
        c.close(); await close(ours); await close(store);
        R.HOME.everyMs = every; R.HOME.steadyMs = steady;
        renderd.SOCKETS.splice(0, renderd.SOCKETS.length, ...list);
    });
    await check('P9: the HELLO asks for it, P9_READY turns it on, another renderer leaves it off', async () => {
        const hellos = [];
        const mk = (p9) => new Promise((res) => {
            const s = net.createServer((c) => {
                c.on('data', (d) => {
                    if (d.readUInt32LE(0) !== 1) return;
                    hellos.push(d.slice(8, 8 + d.readUInt32LE(4)).toString('latin1').replace(/\0+$/, ''));
                    const out = [];
                    if (p9) { const b = Buffer.alloc(16); b.writeUInt32LE(0x50390101, 0); b.writeUInt32LE(8, 4); b.writeUInt32LE(1, 8); b.writeUInt32LE(7, 12); out.push(b); }
                    const r = Buffer.alloc(24); r.writeUInt32LE(101, 0); r.writeUInt32LE(16, 4); r.writeUInt32LE(4, 8); r.writeUInt32LE(1920, 12); r.writeUInt32LE(720, 16);
                    out.push(r);
                    const all = Buffer.concat(out);
                    c.write(all.slice(0, 5)); setTimeout(() => c.write(all.slice(5)), 20);     // cut in two: the reader joins them
                });
            });
            s.listen(OURS, () => res(s));
        });
        for (const p9 of [true, false]) {
            const s = await mk(p9);
            const c = new renderd.RenderClient('p96_test', log, { native: true });
            const ready = new Promise((res) => c.on('ready', res));
            c.connect();
            await ready;
            assert.ok(/\0proto=mgu-render\/1\0p96=1$/.test(hellos[hellos.length - 1]), 'HELLO carries p96=1 after the native field, and the draw default (Off: nothing)');
            if (p9) assert.deepStrictEqual(c.p96, { version: 1, caps: 7 });
            else assert.strictEqual(c.p96, null);
            c.close(); await close(s);
        }
        const legacy = new renderd.RenderClient('x', log, {});
        assert.strictEqual(legacy._hello().toString(), 'x', 'a legacy HELLO stays the app id alone');
    });
    await check('P9 frames draw one polyline op; every other recorder the kit\'s line ops', () => {
        const { Recorder } = require('../kit/runtime/record');
        const pts = [[0, 0], [10, 5], [20, 0]];
        const a = new Recorder(100, 100); a.p96 = R.CAP.POLY;
        a.stroke(pts, 4, '#ff8028');
        const w = a.words();
        assert.strictEqual(w[0], 0x50390011);
        assert.strictEqual(w[3], 3);
        assert.strictEqual(w.length, 4 + 6);
        const b = new Recorder(100, 100);
        b.stroke(pts, 4, '#ff8028');
        assert.strictEqual(b.words()[0], 9, 'LINE');
        assert.strictEqual(b.words().length, 14);
        const c = new Recorder(100, 100); c.p96 = R.CAP.RCLIP;
        c.stroke(pts, 4, '#ff8028');
        assert.strictEqual(c.words()[0], 9, 'no POLY cap: LINE');
        assert.strictEqual(R.rclip(c, 0, 0, 10, 10, 4), true);
        assert.strictEqual(R.rclip(b, 0, 0, 10, 10, 4), false);
    });
    await check('Display.canvas marks a frame P9 only for an active P9 connection', () => {
        const { Display } = require('../kit/runtime/display');
        const d = Object.create(Display.prototype);
        d.recorders = new Map(); d.place = { scale: 1, full: false }; d.screen = {};
        d.own = () => false;
        let act = true;
        d.active = () => act;
        d.gpu = { p96: { caps: 3 } };
        assert.strictEqual(d.canvas(100, 100).p96, 3);
        d.gpu = { p96: null };
        assert.strictEqual(d.canvas(100, 100).p96, 0);
        d.gpu = { p96: { caps: 3 } }; act = false;
        assert.strictEqual(d.canvas(100, 100).p96, 0, 'software path: never');
    });
    await check('Draw only what changed: On adds p96draw=partial to the HELLO, a change reconnects once, Off (the default) says nothing', () => {
        const c = new renderd.RenderClient('p96_test', log, { native: true });
        assert.strictEqual(R.PARTIAL_DRAW_DEFAULT, 'off', 'Off by default (2026-12-04: whole-screen page left stale squares and a blank Settings)');
        assert.ok(/\0p96=1$/.test(c._hello().toString()), 'the first HELLO carries the default: nothing');
        let reconnects = 0;
        c.reconnect = () => { reconnects++; c._hello(); return true; };
        c.ready = true;
        R.partialDraw(c, false);
        assert.strictEqual(reconnects, 0, 'the default Off already sent: no reconnect');
        R.partialDraw(c, true);
        R.partialDraw(c, false);
        assert.strictEqual(reconnects, 2, 'On, then Off: a new HELLO each');
        assert.ok(/p96=1$/.test(c._hello().toString()), 'without the field: the conf decides');
        R.partialDraw(c, true);
        assert.strictEqual(reconnects, 3, 'On again: a new HELLO');
        assert.ok(/\0p96=1\0p96draw=partial$/.test(c._hello().toString()), 'the new HELLO asks for partial redraw');
        R.partialDraw(c, true); R.partialDraw(c, true);
        assert.strictEqual(reconnects, 3, 'every frame after: no more reconnects');
        const legacy = new renderd.RenderClient('x', log, {});
        legacy.p96drawWant = true;
        assert.strictEqual(legacy._hello().toString(), 'x', 'a legacy HELLO never carries it');
    });
    await check('Draw only what changed never set (no app.json declares it): the default, no reconnect after the first frame (F76)', () => {
        const at = (v) => ({ get: (k) => (k === 'partialDraw' ? v : undefined) });
        assert.strictEqual(R.partialDrawOn(at(undefined)), false, 'never set: Off, as the Display card shows it');
        assert.strictEqual(R.partialDrawOn(at(null)), false);
        assert.strictEqual(R.partialDrawOn(at('off')), false);
        assert.strictEqual(R.partialDrawOn(at('on')), true);
        const c = new renderd.RenderClient('p96_test', log, { native: true });
        c._hello();
        let reconnects = 0;
        c.reconnect = () => { reconnects++; return true; };
        c.ready = true;
        for (let i = 0; i < 5; i++) R.partialDraw(c, R.partialDrawOn(at(undefined)));
        assert.strictEqual(reconnects, 0, 'a new install reconnected after its first frame');
    });
    await check('performance overlay text: frames sent, the renderer\'s stats, which renderer', () => {
        const d = { gpuStats: { fps: 60, avgUs: 2100, maxUs: 4000 }, gpu: { p96: { caps: 7 } } };
        R.perfText(d, 1000); R.perfText(d, 1500);
        const t = R.perfText(d, 2001);
        assert.ok(/60 fps {2}2\.1 ms {2}max 4\.0 {2}p96-renderd$/.test(t), t);
    });
    await check('native frames: a picture after a P9 polyline or rounded clip is still turned to the native order', () => {
        const { nativeOps } = require('../kit/runtime/renderd');
        const f = new Float32Array(1), u = new Uint32Array(f.buffer);
        const fl = (x) => { f[0] = x; return u[0]; };
        // P9 polyline of 2 points, a rounded clip, then IMAGE (18): id x y w h a
        const w = Uint32Array.from([0x50390011, fl(2), 0xffffffff, 2, fl(0), fl(0), fl(10), fl(10),
            0x50390012, fl(0), fl(0), fl(5), fl(5), fl(1), 18, 77, fl(1), fl(2), fl(3), fl(4), fl(1)]);
        const o = nativeOps(w), at = 15;
        assert.strictEqual(o[at + 5], 77, 'the picture id did not move to the native place');
    });
    fs.rmSync ? fs.rmSync(dir, { recursive: true, force: true }) : null;
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
})();
