// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Paget96 Garage renderer link: our apps draw through p96-renderd (renderer/) when it is installed and running, and
 * through the renderers they always used when it is not. Loaded once by lib/ui.js; ships as garage_render.js beside
 * an app's main.js (tools/build.py). It adds to the kit (kit/) at load.
 *
 * Which renderer, in order (the kit's RenderClient goes down its socket list):
 *   1. mgu-render    /run/mgu-render/render.sock   the Store's renderer (mgu-render/1: the kit's full layout, touch)
 *   2. p96-renderd   /run/p96-renderd/render.sock   ours, beside the others (own socket, ivi ids, touch table)
 *   3. the rest of the kit's list (idrive7-renderd, /run/mgu-renderd/renderd.sock, the upstream dialect)
 * The kit's own list has idrive7-renderd first. On the owner's car (2026-11-26 20:37) that meant the upstream
 * dialect: no mgu-render/1, so the kit's standard frame, the page got no touch at all and only the HMI's tabs and
 * the knob worked. With the Store's renderer ahead of it, the kit runs the screen and the page gets touch.
 *   4. software      the kit draws into the HMI's image when no socket answers (as today)
 * A socket file nobody listens on (a stopped renderer) passes to the next one: the kit's own fallback. A car with
 * only the Store's renderer sees no change at all: our socket is not there, so the list is the kit's.
 * The kit stays on whichever socket it reached, so a restart of the renderer ahead (each Store update of it, a
 * crash) used to leave every app on the next one until the app itself restarted. Back home (below, after mgu-store
 * PR 230): while an app is on a socket further down the list, the one ahead is looked for every 2 s, and once
 * something has listened there for 5 s the app reconnects to it.
 *
 * P9, our protocol extensions (renderer/src/proto.h): the app asks for them in its HELLO ("p96=1" beside
 * "proto=mgu-render/1"; other renderers ignore the field) and p96-renderd answers P9_READY with what it can draw. Only
 * frames for a connection that got P9_READY carry P9 ops (cv.p96 holds its caps, set per frame in Display.canvas);
 * every other frame, cached layer and renderer gets the kit's own ops, so nothing changes where ours is not running.
 *   poly(cv, pts, width, c)        one polyline, round caps and joins, not darker where see-through segments meet;
 *                                  every cv.stroke / cv.polyline on a P9 frame goes this way by itself
 *   rclip(cv, x, y, w, h, r)       what follows clipped to a rounded rect, until cv.noclip()
 *
 * Partial redraw (setting 'partialDraw', Display card, "Draw only what changed (beta)", On by default, owner
 * 2026-12-02 03:25): On adds "p96draw=partial" to the HELLO and p96-renderd then draws only what changed in this
 * app's frames (renderer/src/damage.h); a unit without buffer age or swap with damage gets whole frames anyway. Off
 * says nothing and the renderer's conf decides (partial_redraw, whole frames). A change reconnects, so the new HELLO
 * takes effect at once; the first HELLO goes out with the default. Other renderers ignore the field.
 *
 * Performance overlay (setting 'perfOverlay', Display card, off by default): a small pill at the page's bottom left
 * with the frames sent a second and the renderer's fps and ms a frame (its STATS, any renderer), and which renderer
 * draws. Costs a few ops a frame while on, nothing while off.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
function kit(name) {
    try { return require('./kit/' + name); }                                 // inside a built app
    catch (e) { return require('../kit/runtime/' + name); }     // in the Paget96 Garage repo (demo, tests)
}

const P96_SOCKET = process.env.P96_RENDERD_SOCKET || '/run/p96-renderd/render.sock';
const MGU_RENDER_SOCKET = '/run/mgu-render/render.sock';   // the Store's renderer

let renderd = null;
try { renderd = kit('renderd'); } catch (e) { renderd = null; }

/**
 * Put our socket first in the kit's list, once. Not when the kit is pointed at one renderer on purpose
 * (MGU_RENDERD_SOCKET: the emulator, a test): that one stays the only one.
 */
function preferOurs() {
    if (!renderd || !Array.isArray(renderd.SOCKETS) || process.env.MGU_RENDERD_SOCKET) return false;
    if (process.env.P96_RENDERD === 'off') return false;
    const list = renderd.SOCKETS;
    // ours first (owner 2026-12-04 04:04: "stavi nas render kao default u svim aplikacijama"); Settings, Display,
    // Renderer, GPU puts the Store's first again (pickRenderer). Before: the Store's first (2026-11-26 20:57, no page tap
    // arrived with ours first then)
    [MGU_RENDER_SOCKET, P96_SOCKET].forEach((sock) => {
        const at = list.indexOf(sock);
        if (at >= 0) list.splice(at, 1);
        list.unshift(sock);
    });
    return true;
}
const installed = preferOurs();

/* ---------- P9 ---------- */
const P9_READY = 0x50390101, E_ERROR = 103;
/** the setting's default (lib/ui.js reads it from here), also what the first HELLO says before the app's settings are read */
const PARTIAL_DRAW_DEFAULT = 'off';
const CAP = { POLY: 1, RCLIP: 2, SAME_FRAME: 4, PICTURES: 8 };
const OP_P9_POLY = 0x50390011, OP_P9_RCLIP = 0x50390012;

function patchClient() {
    if (!renderd || !renderd.RenderClient || renderd.RenderClient.prototype._p96) return false;
    const RC = renderd.RenderClient.prototype;
    RC._p96 = true;
    const hello = RC._hello, data = RC._data;
    // a new connection: no P9 until this renderer says so
    RC._hello = function () {
        this.p96 = null;
        const b = hello.call(this);
        this.p96drawSent = false;
        if (!this.opts || !this.opts.native || process.env.P96_RENDERD_P9 === 'off') return b;
        const parts = [b, Buffer.from([0]), Buffer.from('p96=1')];
        if (this.p96drawWant === undefined ? PARTIAL_DRAW_DEFAULT === 'on' : this.p96drawWant) { parts.push(Buffer.from([0]), Buffer.from('p96draw=partial')); this.p96drawSent = true; }
        return Buffer.concat(parts);
    };
    // P9_READY comes before READY; the kit's reader skips a type it does not know, so it is looked for here first
    RC._data = function (d) {
        const buf = this.inbuf && this.inbuf.length ? Buffer.concat([this.inbuf, d]) : d;
        let o = 0;
        while (buf.length - o >= 8) {
            const type = buf.readUInt32LE(o), len = buf.readUInt32LE(o + 4);
            if (buf.length - o < 8 + len) break;
            if (type === P9_READY && len >= 8) {
                this.p96 = { version: buf.readUInt32LE(o + 8), caps: buf.readUInt32LE(o + 12) };
                if ((this.p96.caps & CAP.PICTURES) && len >= 16) { this.p96.pics = buf.readUInt32LE(o + 16); this.p96.bytes = buf.readUInt32LE(o + 20); }
                if (this.log && this.log.info) this.log.info('renderd: p96-renderd, P9 ' + this.p96.version + ' caps ' + this.p96.caps);
            }
            else if (type === E_ERROR && this._refused) this._refused(buf.toString('utf8', o + 8, o + 8 + len));
            o += 8 + len;
        }
        return data.call(this, d);
    };
    return true;
}

/* ---------- the pictures the renderer holds ---------- */
/*
 * A renderer holds at most 64 pictures an app (ours from 0.3.7 on 320, and says so: renderer/src/gfx.h) and refuses the next one; the kit took a refused one
 * for sent, so it never came (Drift in a slide used 270: owner 2026-12-08, it lags and pictures are missing). Here the app
 * holds PICS of them and BYTES, the one drawn longest ago is dropped for a new one (message 11), never one of this frame or
 * the last, and a refused one is sent again later. Upstream's dialect has no such message: as before there.
 *   upload(id)    a picture made ahead goes to the renderer now, so the frame that first draws it sends nothing (true: sent)
 *   holds()       how many pictures the app may keep there now
 * An app that is not on the screen gives most of them back (HIDDEN_BYTES stay): the memory is shared by all apps.
 */
const PICS = 60, BYTES = 40 << 20, BYTES_MOST = 72 << 20, HIDDEN_BYTES = 12 << 20, DROP_IMAGE = 11, AGAIN_MS = 1000;
let current = null;
const picsOf = (c) => (c && c.p96 && c.p96.pics > PICS + 4 ? c.p96.pics - 4 : PICS);
const bytesOf = (c) => (c && c.p96 && c.p96.bytes ? Math.max(BYTES, Math.min(BYTES_MOST, c.p96.bytes)) : BYTES);
const holds = () => picsOf(current);
function patchPictures() {
    if (!renderd || !renderd.RenderClient || renderd.RenderClient.prototype._p96pics) return false;
    const RC = renderd.RenderClient.prototype, ensure = RC._ensureImage, reset = RC._reset, frame = RC.frame;
    RC._p96pics = true;
    const book = (c) => c.p96pics || (c.p96pics = { held: new Map(), bytes: 0, n: 0, not: new Map() });   // held: id -> { b, n }, the longest unused first
    const forget = (c, id) => { const B = book(c), it = B.held.get(id); if (it) { B.held.delete(id); B.bytes -= it.b; } c.sent.image.delete(id); };
    RC._reset = function () { this.p96pics = null; return reset.call(this); };
    /** Drops the longest unused until b more bytes fit; false: the rest is on the screen. */
    RC._roomFor = function (b) {
        const B = book(this), pics = picsOf(this), bytes = bytesOf(this);
        for (const old of B.held) {
            if (B.held.size < pics && B.bytes + b <= bytes) return true;
            if (old[1].n >= B.n - 1) return false;
            forget(this, old[0]);
            this._write(this._u32msg(DROP_IMAGE, [old[0]]));
        }
        return true;
    };
    /** The app is not on the screen: the longest unused go until HIDDEN_BYTES are left. */
    RC._p96hidden = function () {
        if (!this.ready || !this.native || this.visible || !this.p96pics) return;
        for (const old of this.p96pics.held) {
            if (this.p96pics.bytes <= HIDDEN_BYTES) return;
            forget(this, old[0]);
            this._write(this._u32msg(DROP_IMAGE, [old[0]]));
        }
    };
    RC._ensureImage = function (id) {
        const im = recmod && recmod.imageById.get(id);
        if (!this.native || !im || !im.data) return ensure.call(this, id);
        const B = book(this), b = im.w * im.h * 4, was = B.held.get(id);
        if (B.not.has(id)) { if (Date.now() < B.not.get(id)) return undefined; B.not.delete(id); }
        if (was) { B.held.delete(id); B.bytes -= was.b; }
        else this._roomFor(b);
        B.held.set(id, { b: b, n: B.n }); B.bytes += b;
        return ensure.call(this, id);
    };
    RC.frame = function (r) { current = this; book(this).n++; return frame.call(this, r); };
    // what the renderer says about a picture (patchClient's reader)
    RC._refused = function (text) {
        const m = /(?:image|pixmap) (\d+)/.exec(text);
        if (m) { forget(this, Number(m[1])); book(this).not.set(Number(m[1]), Date.now() + AGAIN_MS); }
    };
    return true;
}
function upload(id) {
    const c = current;
    if (!c || !c.ready || !c.native || !c.placement || !c.visible) return false;
    // not while the last ones are still on their way: the frames go first
    if (c.sock && c.sock.bufferSize > (1 << 20)) return false;
    const im = recmod && recmod.imageById.get(id);
    if (!im || c.sent.image.get(id) === im.ver || (!c.sent.image.has(id) && !c._roomFor(im.w * im.h * 4))) return false;
    c._ensureImage(id);
    return true;
}

/* ---------- back to the preferred renderer (mgu-store PR 230's idea, from the app's side) ---------- */

/**
 * everyMs: how often an app on a lower socket looks; steadyMs: how long a listener must be there before the app
 * moves (a renderer that is still starting, or crashing in a loop, is not one to move to); backMs: an app back on a
 * lower socket this soon after a move "came straight back" (the renderer ahead refused it), and is then held off
 * holdMs[n] after its n-th time; after the last one it stays where it is, as 230 does.
 */
const HOME = { everyMs: 2000, steadyMs: 5000, backMs: 30000, holdMs: [0, 30000, 120000] };

/**
 * The unix socket paths something listens on, from the kernel's table (/proc/net/unix: flags 00010000 is a socket
 * that accepts, state 01 unconnected). Read, not connected to: a test connection would be one more client the
 * renderer has to drop. null where the table cannot be read (not Linux): then the app stays where it is.
 */
function listeningSockets() {
    let text;
    try { text = require('fs').readFileSync('/proc/net/unix', 'utf8'); } catch (e) { return null; }
    const out = new Set();
    text.split('\n').forEach((line) => {
        const f = line.trim().split(/\s+/);
        if (f.length >= 8 && (parseInt(f[3], 16) & 0x10000) && f[5] === '01') out.add(f.slice(7).join(' '));
    });
    return out;
}

function isSocketFile(p) { try { return require('fs').statSync(p).isSocket(); } catch (e) { return false; } }

/**
 * One look for client c at now: 'stop' once it is closed, else the socket it was sent back to, or null. listen()
 * gives the listening paths (listeningSockets, or a stand-in in tests). Only for the kit's socket list: a client
 * pointed at one socket or a file is left alone.
 */
function homeTick(c, now, listen) {
    if (c.closed) return 'stop';
    if (!renderd || !Array.isArray(renderd.SOCKETS) || (c.opts && (c.opts.socket || c.opts.file))) return null;
    const h = c._home || (c._home = { seen: null, at: 0, backs: 0, holdUntil: 0, movedTo: null, movedAt: 0, stay: false });
    if (!c.ready || !c.path) return null;
    const list = renderd.SOCKETS, i = list.indexOf(c.path);
    if (h.movedTo !== null) {
        const want = list.indexOf(h.movedTo);
        if (i > want && now - h.movedAt < HOME.backMs) {
            h.backs++;
            if (h.backs >= HOME.holdMs.length) h.stay = true;
            else h.holdUntil = now + HOME.holdMs[h.backs];
            if (c.log && c.log.warn) c.log.warn('renderd: ' + h.movedTo + ' refused us again' + (h.stay ? ', staying on ' + c.path : ''));
            h.movedTo = null;
        } else if (now - h.movedAt >= HOME.backMs) h.movedTo = null;
    }
    if (i <= 0 || h.stay) { h.seen = null; return null; }
    const up = listen();
    if (!up) return null;
    let target = null;
    for (let j = 0; j < i && target === null; j++) if (up.has(list[j])) target = list[j];
    if (target === null) { h.seen = null; return null; }
    if (h.seen !== target) { h.seen = target; h.at = now; return null; }
    if (now - h.at < HOME.steadyMs || now < h.holdUntil) return null;
    // the kit's connect() takes the at-th of the socket files that exist, in list order
    const files = list.filter(isSocketFile), k = files.indexOf(target);
    if (k < 0) return null;
    c.at = k;
    h.seen = null; h.movedTo = target; h.movedAt = now;
    if (c.log && c.log.info) c.log.info('renderd: ' + target + ' is back, moving there from ' + c.path);
    c.reconnect();
    return target;
}

/** Looks every HOME.everyMs for the life of client c (from its first connect()), never keeping the app alive. */
function watchHome(c) {
    if (c._homeTimer || (c.opts && (c.opts.socket || c.opts.file))) return;
    c._homeTimer = setInterval(() => {
        let r = null;
        try { if (c._p96hidden) c._p96hidden(); } catch (e) { /* the connection went */ }
        try { r = homeTick(c, Date.now(), listeningSockets); } catch (e) { r = null; }
        if (r === 'stop') { clearInterval(c._homeTimer); c._homeTimer = null; }
    }, HOME.everyMs);
    if (c._homeTimer.unref) c._homeTimer.unref();
}

function patchHome() {
    if (!renderd || !renderd.RenderClient || renderd.RenderClient.prototype._p96home) return false;
    if (process.env.MGU_RENDERD_SOCKET) return false;      // one renderer on purpose (the emulator, a test)
    const RC = renderd.RenderClient.prototype, connect = RC.connect;
    RC._p96home = true;
    RC.connect = function () { const r = connect.apply(this, arguments); watchHome(this); return r; };
    return true;
}
const home = patchHome();

let display = null;
try { display = kit('display'); } catch (e) { display = null; }

function patchDisplay() {
    if (!display || !display.Display || display.Display.prototype._p96) return false;
    const D = display.Display.prototype;
    D._p96 = true;
    const canvas = D.canvas, send = D._send;
    // what the frame being recorded may use: the caps of a P9 connection it goes to, else nothing
    D.canvas = function (w, h) {
        const r = canvas.call(this, w, h);
        r.p96 = this.active() && this.gpu && this.gpu.p96 ? this.gpu.p96.caps : 0;
        return r;
    };
    D._send = function (name, out, softImage, force) {
        if (this.settings && this.settings.get('perfOverlay') && this.gpu && out && out.words) overlay(this, out);
        if (this.gpu && this.settings) partialDraw(this.gpu, partialDrawOn(this.settings));
        if (this.gpu && this.settings) pickRenderer(this.gpu, this.settings.get('renderer'));
        return send.call(this, name, out, softImage, force);
    };
    return true;
}

/*
 * Which renderer draws (Settings, Display, Renderer; owner 2026-12-04 04:01: the car's report showed every app on the
 * Store's renderer, in layer mode, so nothing of p96-renderd's whole-screen page ran): 'garage' puts p96-renderd
 * first, anything else the Store's renderer first (as before). A change reconnects once, to the first one there.
 */
let rendererWant = null;
function pickRenderer(gpu, v) {
    // 'auto' is ours (an install that saved the old default 'auto' gets ours too, owner 2026-12-04 04:12); 'store' the Store's
    const want = v === 'store' ? 'store' : v === 'software' ? rendererWant || 'garage' : 'garage';
    if (want === rendererWant || !renderd || !Array.isArray(renderd.SOCKETS) || process.env.MGU_RENDERD_SOCKET) return;
    rendererWant = want;
    const list = renderd.SOCKETS, order = want === 'garage' ? [MGU_RENDER_SOCKET, P96_SOCKET] : [P96_SOCKET, MGU_RENDER_SOCKET];
    order.forEach((sock) => { const at = list.indexOf(sock); if (at >= 0) list.splice(at, 1); list.unshift(sock); });
    const first = list.filter((p) => { try { return require('fs').statSync(p).isSocket(); } catch (e) { return false; } })[0];
    if (first && gpu.path && gpu.path !== first && typeof gpu.reconnect === 'function') gpu.reconnect();
}

/**
 * The partial redraw setting, On or not. Never set (no app.json declares it, so the kit's settings hold nothing for
 * it) is the default, as lib/ui.js shows it: read as Off, the first frame reconnected every app right after it was
 * shown, the layer gone and every upload sent again (F76).
 */
function partialDrawOn(settings) {
    const v = settings && settings.get ? settings.get('partialDraw') : undefined;
    return (v === undefined || v === null ? PARTIAL_DRAW_DEFAULT : v) === 'on';
}
/** The app's partial redraw choice to its renderer: a new HELLO (reconnect) when it differs from the one sent. */
function partialDraw(gpu, on) {
    gpu.p96drawWant = on;
    if (!!gpu.p96drawSent !== on && gpu.ready && gpu.opts && gpu.opts.native && typeof gpu.reconnect === 'function') gpu.reconnect();
}

/** One polyline through pts ([[x, y], ...]) on a P9 frame; false: not here (the caller draws it the kit's way). */
function poly(cv, pts, width, c) {
    if (cv && cv.__zk) { const k = cv.__zk, ay = cv.__zy || 0; return poly(cv.__raw, pts.map((p) => [p[0] * k, ay + (p[1] - ay) * k]), width * k, c); }
    if (!cv || !(cv.p96 & CAP.POLY) || !cv._grow || !pts || pts.length < 2 || !recmod) return false;
    const n = pts.length;
    cv._grow(4 + n * 2);
    const u = cv.u, f = cv.f;
    let i = cv.n;
    u[i++] = OP_P9_POLY; f[i++] = width; u[i++] = recmod.pack(c); u[i++] = n;
    for (let k = 0; k < n; k++) { f[i++] = pts[k][0]; f[i++] = pts[k][1]; }
    cv.n = i;
    return true;
}
/** What follows clipped to a rounded rect on a P9 frame (ends with cv.noclip()); false: not here. */
function rclip(cv, x, y, w, h, r) {
    if (cv && cv.__zk) { const k = cv.__zk, ay = cv.__zy || 0; return rclip(cv.__raw, x * k, ay + (y - ay) * k, w * k, h * k, r * k); }
    if (!cv || !(cv.p96 & CAP.RCLIP) || !cv._grow) return false;
    cv._grow(6);
    const u = cv.u, f = cv.f, i = cv.n;
    u[i] = OP_P9_RCLIP; f[i + 1] = x; f[i + 2] = y; f[i + 3] = w; f[i + 4] = h; f[i + 5] = r;
    cv.n = i + 6;
    return true;
}

let recmod = null;
try { recmod = kit('record'); } catch (e) { recmod = null; }

/* ---------- performance overlay ---------- */
const perf = { t: 0, sent: 0, rate: 0, text: '' };
/** The overlay's text from what the display knows: frames sent a second, the renderer's STATS. */
function perfText(d, now) {
    perf.sent++;
    if (now - perf.t >= 1000) {
        perf.rate = perf.t ? Math.round(perf.sent * 1000 / (now - perf.t)) : 0;
        perf.t = now; perf.sent = 0;
        const g = d.gpuStats, who = d.gpu && d.gpu.p96 ? 'p96-renderd' : d.gpu && d.gpu.path ? String(d.gpu.path).split('/').pop() : 'renderer';
        perf.text = perf.rate + ' sent/s' + (g ? '  ' + g.fps + ' fps  ' + (g.avgUs / 1000).toFixed(1) + ' ms  max ' + (g.maxUs / 1000).toFixed(1) : '') + (g && g.zeroCopy != null ? (g.zeroCopy ? '  zero-copy' : '  readback') : '') + '  ' + who;
    }
    return perf.text;
}
function overlay(d, out) {
    const txt = perfText(d, Date.now());
    if (!txt || !out.roundRect || !out.text) return;
    const w = Math.ceil(out.textWidth ? out.textWidth(txt, 15, { font: 'bold' }) : txt.length * 8) + 28;
    out.roundRect(14, 520 - 40, w, 28, 14, [0, 0, 0, 190]);
    out.text(txt, 28, 520 - 21, 15, [120, 230, 160, 255], { font: 'bold', literal: true });
}

/* every line the kit, lib/ui.js and the apps draw (Recorder.stroke and polyline: one LINE op a segment, darker where
   see-through segments overlap) is one P9 polyline on a P9 frame */
function patchRecorder() {
    if (!recmod || !recmod.Recorder || recmod.Recorder.prototype._p96) return false;
    const RP = recmod.Recorder.prototype, polyline = RP.polyline;
    RP._p96 = true;
    // the opacity in force, so a part can be fainter inside a page that fades (faded below)
    const alpha = RP.alpha, reset = RP.reset;
    RP.alpha = function (a) { this.p96alpha = a; return alpha.call(this, a); };
    RP.reset = function () { this.p96alpha = 1; return reset.call(this); };
    RP.polyline = function (pts, width, c) { return poly(this, pts, width, c) ? this : polyline.call(this, pts, width, c); };
    return true;
}

/** draw() at k (0..1) of the opacity the page has now. */
function faded(cv, k, draw) {
    const raw = cv.__raw || cv, was = raw.p96alpha === undefined ? 1 : raw.p96alpha;
    cv.alpha(was * k); draw(); cv.alpha(was);
}

const p9 = { client: patchClient(), pictures: patchPictures(), display: patchDisplay(), recorder: patchRecorder() };

module.exports = { P96_SOCKET, installed, preferOurs, pickRenderer, p9, CAP, poly, rclip, faded, upload, holds, PICS, perfText, partialDraw, partialDrawOn, PARTIAL_DRAW_DEFAULT,
    HOME, home, homeTick, listeningSockets };
