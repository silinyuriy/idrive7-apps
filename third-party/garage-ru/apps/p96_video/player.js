// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Video's side of the player. The player itself (p96-player: open the address, decode, the picture to the renderer,
 * the sound to the car) is a native program that comes in its own step; this file is how the app speaks to it, so the
 * controls, the picture only while parked and the way back after a lost connection are the app's and are tested on a
 * PC with a stand-in program (tests/p96_video_player.test.js).
 *
 * One JSON object per line, both ways.
 *   to the player:    { cmd: 'picture', on }        the picture on or off; off until the app says on
 *                     { cmd: 'open', url, at }      play from at seconds (0: the start; a live stream ignores it);
 *                                                   url: http(s), or file:// and the escaped path of a file on a USB stick
 *                     { cmd: 'pause' } { cmd: 'resume' } { cmd: 'seek', at } { cmd: 'stop' }
 *   from the player:  { ev: 'playing', dur, live }  it plays (dur in seconds; live: a stream without an end)
 *                     { ev: 'pos', at }             where it is, about once a second
 *                     { ev: 'paused' } { ev: 'end' }
 *                     { ev: 'stall' }               waiting for data (the internet went away or is slow)
 *                     { ev: 'error', why, net }     it cannot go on; net: because of the connection
 *
 * The picture: 'picture' is sent first to every new player program and again on every change, so the program never
 * shows a picture the app has not allowed. The app allows it only while parked (model.js Park); sound goes on either way.
 *
 * A lost connection: a stall longer than STALL_MS, an error with net, or the program ending while it played starts it
 * again where it was, after 2, 5, 10, 20 and 30 s. Five tries without one second played, and it stops with the reason.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */

const STALL_MS = 10000;
const RETRY_MS = [2000, 5000, 10000, 20000, 30000];
const SKIP_S = 10;
const PREV_RESTART_S = 5;   // Previous within the first seconds goes to the link before, later to this one's start
const MAX_LINE = 4096;

const isNum = (x) => typeof x === 'number' && isFinite(x);

/**
 * new Player({ start, log, now })
 *   start(): a started program as { write(line), kill(), on(ev, fn) } with ev 'line' (one line from it) and 'exit';
 *            null when there is none. main.js gives it the real program, the tests a stand-in.
 *
 * state: 'idle' | 'opening' | 'playing' | 'paused' | 'stalled' | 'retry' | 'failed' | 'ended'
 */
class Player {
    constructor(opts) {
        opts = opts || {};
        this.startProc = opts.start;
        this.log = opts.log || { info() {}, warn() {} };
        this.now = opts.now || Date.now;
        this.proc = null;
        this.pic = false;
        this.reset();
    }
    reset() {
        this.state = 'idle'; this.id = null; this.url = null; this.at = 0; this.dur = 0; this.live = false;
        this.why = null; this.tries = 0; this.retryAt = 0; this.stallAt = 0;
    }
    busy() { return ['opening', 'playing', 'paused', 'stalled', 'retry'].indexOf(this.state) >= 0; }
    send(o) { if (this.proc) { try { this.proc.write(JSON.stringify(o)); } catch (e) { this.log.warn('player write: ' + e); } } }
    /** A new program for this link: the picture's state first, then the address. */
    spawn(t) {
        this.kill();
        let p = null;
        try { p = this.startProc ? this.startProc() : null; } catch (e) { this.log.warn('player start: ' + e); }
        if (!p) { this.state = 'failed'; this.why = 'The player did not start.'; return false; }
        this.proc = p;
        p.on('line', (s) => { if (this.proc === p) this.heard(s, this.now()); });
        p.on('exit', () => { if (this.proc === p) { this.proc = null; this.gone(this.now()); } });
        this.send({ cmd: 'picture', on: this.pic });
        this.send({ cmd: 'open', url: this.url, at: this.live ? 0 : this.at });
        this.state = 'opening'; this.stallAt = t;
        return true;
    }
    kill() { const p = this.proc; this.proc = null; if (p) { try { p.kill(); } catch (e) { /* gone already */ } } }

    /** Play a link from at seconds (the place it stopped, or 0). */
    open(link, at, t) {
        if (!link || !link.url) return false;
        this.reset();
        this.id = link.id; this.url = link.url; this.live = !!link.live; this.dur = link.dur || 0;
        this.at = isNum(at) && at > 0 ? at : 0;
        return this.spawn(isNum(t) ? t : this.now());
    }
    pause() { if (this.state === 'playing') { this.send({ cmd: 'pause' }); this.state = 'paused'; } }
    resume() { if (this.state === 'paused') { this.send({ cmd: 'resume' }); this.state = 'playing'; } }
    toggle() { if (this.state === 'playing') this.pause(); else if (this.state === 'paused') this.resume(); }
    /** To a place in seconds, inside the video; a live stream has none. */
    seek(at) {
        if (this.live || !this.busy() || !isNum(at)) return false;
        this.at = Math.max(0, this.dur ? Math.min(at, this.dur - 1) : at);
        this.send({ cmd: 'seek', at: this.at });
        return true;
    }
    skip(d) { return this.seek(this.at + (isNum(d) ? d : SKIP_S)); }
    stop() { if (this.proc) this.send({ cmd: 'stop' }); this.kill(); this.reset(); }
    /** The picture on or off: sent only when it changes (and to every new program, see spawn). */
    picture(on) { on = !!on; if (on !== this.pic) { this.pic = on; this.send({ cmd: 'picture', on: on }); } }

    heard(line, t) {
        if (typeof line !== 'string' || line.length > MAX_LINE) return;
        let m;
        try { m = JSON.parse(line); } catch (e) { return; }
        if (!m || typeof m.ev !== 'string') return;
        if (m.ev === 'playing') {
            if (m.live) { this.live = true; this.dur = 0; } else if (isNum(m.dur) && m.dur > 0) this.dur = m.dur;
            this.state = 'playing'; this.why = null;
        } else if (m.ev === 'pos' && isNum(m.at) && m.at >= 0) {
            this.at = m.at; this.tries = 0;
            if (this.state === 'stalled' || this.state === 'opening') this.state = 'playing';
        } else if (m.ev === 'paused') this.state = 'paused';
        else if (m.ev === 'end') { this.kill(); this.state = 'ended'; this.at = 0; } else if (m.ev === 'stall') {
            if (this.state !== 'stalled') { this.state = 'stalled'; this.stallAt = t; }
        } else if (m.ev === 'error') {
            const why = typeof m.why === 'string' && m.why ? m.why.slice(0, 200) : 'The video could not be played.';
            if (m.net) this.lost(t, why);
            else { this.kill(); this.state = 'failed'; this.why = why; }
        }
    }
    /** The program ended by itself: while playing that is a lost connection until the tries run out. */
    gone(t) {
        if (this.busy() && this.state !== 'paused') this.lost(t, 'The player stopped.');
        else if (this.state === 'paused') { this.state = 'failed'; this.why = 'The player stopped.'; }
    }
    lost(t, why) {
        this.kill();
        if (this.tries >= RETRY_MS.length) {
            this.state = 'failed';
            this.why = 'No connection: ' + why + ' Play tries again.';
            return;
        }
        this.state = 'retry'; this.why = why; this.retryAt = t + RETRY_MS[this.tries]; this.tries++;
    }
    /** Call often (each frame): a long stall counts as a lost connection, and a due try starts the program again. */
    tick(t) {
        if ((this.state === 'stalled' || this.state === 'opening') && t - this.stallAt > STALL_MS) this.lost(t, 'The video stopped coming.');
        else if (this.state === 'retry' && t >= this.retryAt) this.spawn(t);
    }
    /** What the page says, or null. */
    says(t) {
        if (this.state === 'opening') return 'Opening...';
        if (this.state === 'stalled') return 'Waiting for the internet...';
        if (this.state === 'retry') return 'The connection went. Trying again in ' + Math.max(1, Math.ceil((this.retryAt - t) / 1000)) + ' s.';
        if (this.state === 'failed') return this.why;
        if (this.state === 'ended') return 'The end.';
        return null;
    }
}

/**
 * The link Previous or Next goes to in the list shown (the filter on My links): Previous within the first seconds of a
 * video goes to the one before, later it starts this one again (returns its own id). Null at either end.
 */
function neighbour(list, id, d, at) {
    const i = list.map((l) => l.id).indexOf(id);
    if (i < 0) return null;
    if (d < 0 && isNum(at) && at > PREV_RESTART_S) return id;
    const j = i + (d < 0 ? -1 : 1);
    return j >= 0 && j < list.length ? list[j].id : null;
}

/** A program started from a file, its lines read one by one: the real player for main.js. */
function program(file, spawn) {
    const cp = spawn('' + file, [], { stdio: ['pipe', 'pipe', 'ignore'] });
    const fns = { line: [], exit: [] };
    let buf = '';
    cp.stdout.setEncoding('utf8');
    cp.stdout.on('data', (s) => {
        buf += s;
        let n;
        while ((n = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, n).trim(); buf = buf.slice(n + 1); if (l) fns.line.forEach((f) => f(l)); }
        if (buf.length > MAX_LINE) buf = '';
    });
    let ended = false;
    const end = () => { if (!ended) { ended = true; fns.exit.forEach((f) => f()); } };
    cp.on('exit', end);
    cp.on('error', end);
    cp.stdin.on('error', () => {});
    return {
        write: (l) => { if (!ended) cp.stdin.write(l + '\n'); },
        kill: () => { try { cp.kill(); } catch (e) { /* gone */ } },
        on: (ev, f) => { if (fns[ev]) fns[ev].push(f); },
    };
}

module.exports = { Player, neighbour, program, STALL_MS, RETRY_MS, SKIP_S, PREV_RESTART_S };
