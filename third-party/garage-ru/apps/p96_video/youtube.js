// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Video's YouTube part: a link from YouTube (or another site) is asked of yt-dlp for the address the player opens, and
 * YouTube is searched without signing in. yt-dlp is a program of its own (p96-ytdlp beside main.js, delivered with the
 * app's package in its own step); this file only starts it with fixed arguments, reads its JSON and turns its errors into
 * words. It is its own file so YouTube can be taken out without touching the rest (see the plan: YouTube breaks when
 * YouTube changes something, until yt-dlp is updated).
 *
 *   needs(kind)              does a link of this kind go through yt-dlp first (YouTube, a playlist, a channel, a site)
 *   resolveArgs(url)         the arguments for one video's address (a playlist or a channel: its first video)
 *   searchArgs(words)        the arguments for a search on YouTube
 *   parseResolved(text)      { ok, url, dur, live, title } from yt-dlp's -j line, or { ok: false }
 *   parseSearch(text)        the videos found, as entries for the page (id 'yt:' and YouTube's own id)
 *   explain(err, site)       yt-dlp's error as words: { why, net, unsupported }
 *   typeWords(text, key)     the search typed on the screen's keyboard
 *   YouTube                  resolve(url) and search(words), each with a short memory, through run()
 *   Found                    what a search found, beside the links (Shelf, model.js)
 *   run(cmd, args, ms, spawn) the real program for main.js: its output, its error text, killed after ms
 *
 * The words searched for never go to the log; only how many were found.
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */

const RESOLVE_MS = 30000;
const SEARCH_MS = 30000;
const RESOLVED_KEEP_MS = 50 * 60000;   // YouTube's addresses hold for hours; asked again after this
const SEARCH_KEEP_MS = 10 * 60000;
const KEEP_MAX = 40;
const FOUND_MAX = 8;                   // one page of tiles
const MAX_WORDS = 100;
const MAX_OUT = 4 * 1024 * 1024;
const MAX_ADDRESS = 16000;
// one file with picture and sound (the player opens one address), not above the screen's 720, AV1 last (no decoder found)
const FORMAT = 'best[height<=720][vcodec!^=av01]/best[height<=720]/best';

const isNum = (x) => typeof x === 'number' && isFinite(x);
const VIA = ['youtube', 'ytlist', 'ytchannel', 'site'];
function needs(kind) { return VIA.indexOf(kind) >= 0; }

function resolveArgs(url) {
    return ['-j', '--no-playlist', '--playlist-items', '1', '--no-warnings', '--no-progress', '-f', FORMAT, '--', String(url)];
}
/** The search words as YouTube is asked for them: one line, single spaces, at most MAX_WORDS. Empty: nothing to ask. */
function cleanWords(s) {
    s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    return s.length > MAX_WORDS ? s.slice(0, MAX_WORDS).trim() : s;
}
function searchArgs(words) {
    return ['--flat-playlist', '-J', '--no-warnings', '--no-progress', '--', 'ytsearch' + FOUND_MAX + ':' + cleanWords(words)];
}

const httpAddress = (u) => typeof u === 'string' && u.length <= MAX_ADDRESS && /^https?:\/\/[^\s]+$/i.test(u);
/** The first line of -j output that is one video with an address (a playlist gives one line per video). */
function parseResolved(text) {
    const rows = String(text || '').split(/\r?\n/);
    for (let i = 0; i < rows.length; i++) {
        let o;
        try { o = JSON.parse(rows[i]); } catch (e) { continue; }
        if (!o || typeof o !== 'object' || !httpAddress(o.url)) continue;
        const live = o.is_live === true || o.live_status === 'is_live';
        return { ok: true, url: o.url, dur: !live && isNum(o.duration) && o.duration > 0 ? o.duration : 0, live: live,
            title: typeof o.title === 'string' ? o.title.slice(0, 200) : '' };
    }
    return { ok: false };
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const clean = (s, n) => String(typeof s === 'string' ? s : '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
/** One entry the page shows: its own id keeps it apart from the links ('yt:' and YouTube's id). */
function entry(o) {
    const live = o.live === true || o.live_status === 'is_live';
    return { id: 'yt:' + o.id, url: 'https://www.youtube.com/watch?v=' + o.id, name: clean(o.title, 80) || 'YouTube video', kind: 'youtube',
        label: clean(o.channel || o.uploader, 60) || 'YouTube', yt: true, folder: '', fav: false, added: 0, pos: 0,
        dur: !live && isNum(o.duration) && o.duration > 0 ? o.duration : 0, live: live, played: 0 };
}
/** The videos of a -J search: only entries with a YouTube id, each once, at most a page. */
function parseSearch(text) {
    let o;
    try { o = JSON.parse(String(text || '')); } catch (e) { return null; }
    if (!o || !Array.isArray(o.entries)) return null;
    const seen = {}, out = [];
    o.entries.forEach((x) => {
        if (!x || typeof x !== 'object' || !YT_ID.test(String(x.id)) || seen[x.id] || out.length >= FOUND_MAX) return;
        if (x.ie_key && x.ie_key !== 'Youtube') return;   // a channel or a playlist in the results
        seen[x.id] = true;
        out.push(entry(x));
    });
    return out;
}

/**
 * yt-dlp's error text as words for the page. net: the internet, tried again by pressing Play; unsupported: yt-dlp does
 * not know the site, so a site's link is given to the player as it is.
 */
function explain(err, site) {
    const e = String(err || '');
    if (/Unsupported URL/i.test(e)) return { why: 'This site is not known for video.', unsupported: true };
    if (/Sign in to confirm|confirm your age|age.restricted|inappropriate for some users/i.test(e)) {
        return { why: 'YouTube wants a sign in for this video, and Video never signs in.' };
    }
    if (/Private video|Video unavailable|not available|has been removed|members.only|Join this channel|This live event will begin/i.test(e)) {
        return { why: 'This video is not available.' };
    }
    if (/getaddrinfo|Name or service not known|Temporary failure in name resolution|Network is unreachable|timed out|Connection (refused|reset)|Unable to download (API|webpage)|HTTP Error 5\d\d/i.test(e)) {
        return { why: 'No internet: ' + (site ? 'the site' : 'YouTube') + ' could not be asked. Play tries again.', net: true };
    }
    return { why: site ? 'The site did not give its video.' : 'YouTube did not give this video. It works again once Video is updated.' };
}
/** The first error line, short, for the log (never the address or the search words: yt-dlp puts the id there at most). */
function errLine(err) {
    const l = String(err || '').split(/\r?\n/).filter((x) => /ERROR/.test(x))[0] || String(err || '').split(/\r?\n/)[0] || '';
    return l.replace(/https?:\/\/\S+/g, '<address>').slice(0, 160);
}

/** The search typed on the screen: letters, digits, the symbols, single spaces (none first), 'del' and 'clear'. */
function typeWords(text, key) {
    text = String(text == null ? '' : text);
    key = String(key == null ? '' : key);
    if (key === 'del') return text.slice(0, -1);
    if (key === 'clear') return '';
    if (key === ' ' || key === 'space') return text && !/ $/.test(text) && text.length < MAX_WORDS ? text + ' ' : text;
    if (!key || /[\s\u0000-\u001f\u007f]/.test(key)) return text;
    text += key;
    return text.length > MAX_WORDS ? text.slice(0, MAX_WORDS) : text;
}

/**
 * new YouTube({ run, now, log }): run(args, ms) resolves with { code, out, err, why } (why: 'start' when the program
 * did not start, 'time' when it was stopped after ms, 'big' when its output was too much).
 */
class YouTube {
    constructor(o) {
        o = o || {};
        this.runIt = o.run;
        this.now = o.now || Date.now;
        this.log = o.log || { info() {}, warn() {} };
        this.kept = {};      // address -> { at, r }
        this.found = {};     // words -> { at, list }
        this.flying = {};    // address -> the promise already asking
    }
    ask(args, ms) {
        let p;
        try { p = Promise.resolve(this.runIt(args, ms)); } catch (e) { p = Promise.resolve({ code: -1, out: '', err: String(e), why: 'start' }); }
        return p.then((r) => r || { code: -1, out: '', err: '', why: 'start' }, (e) => ({ code: -1, out: '', err: String(e), why: 'start' }));
    }
    static trim(map) {
        const k = Object.keys(map);
        if (k.length > KEEP_MAX) k.sort((a, b) => map[a].at - map[b].at).slice(0, k.length - KEEP_MAX).forEach((x) => { delete map[x]; });
    }
    /** The address the player opens for a link: { ok, url, dur, live, title } or { ok: false, why, net, unsupported }. */
    resolve(url, site) {
        const t = this.now(), had = this.kept[url];
        if (had && t - had.at < RESOLVED_KEEP_MS) return Promise.resolve(had.r);
        if (this.flying[url]) return this.flying[url];
        const p = this.ask(resolveArgs(url), RESOLVE_MS).then((r) => {
            delete this.flying[url];
            if (r.why === 'start') return { ok: false, why: 'The YouTube part did not start.' };
            if (r.why === 'time') return { ok: false, why: (site ? 'The site' : 'YouTube') + ' did not answer in ' + RESOLVE_MS / 1000 + ' s. Play tries again.', net: true };
            const got = r.code === 0 ? parseResolved(r.out) : { ok: false };
            if (got.ok) {
                this.kept[url] = { at: this.now(), r: got };
                YouTube.trim(this.kept);
                this.log.info('youtube: address found' + (got.live ? ', live' : ''));
                return got;
            }
            const x = explain(r.err, site);
            this.log.warn('youtube: no address: ' + (errLine(r.err) || 'exit ' + r.code));
            return { ok: false, why: x.why, net: !!x.net, unsupported: !!x.unsupported };
        });
        this.flying[url] = p;
        return p;
    }
    /** Videos for the words: { ok, list } or { ok: false, why }. */
    search(words) {
        const w = cleanWords(words), t = this.now();
        if (!w) return Promise.resolve({ ok: false, why: 'Type what to look for.' });
        const had = this.found[w.toLowerCase()];
        if (had && t - had.at < SEARCH_KEEP_MS) return Promise.resolve({ ok: true, list: had.list });
        return this.ask(searchArgs(w), SEARCH_MS).then((r) => {
            if (r.why === 'start') return { ok: false, why: 'The YouTube part did not start.' };
            if (r.why === 'time') return { ok: false, why: 'YouTube did not answer in ' + SEARCH_MS / 1000 + ' s. Search again.' };
            const list = r.code === 0 ? parseSearch(r.out) : null;
            if (!list) {
                this.log.warn('youtube: search failed: ' + (errLine(r.err) || 'exit ' + r.code));
                const x = explain(r.err, false);
                return { ok: false, why: x.net ? 'No internet: YouTube could not be asked.' : 'YouTube did not answer the search. It works again once Video is updated.' };
            }
            this.found[w.toLowerCase()] = { at: this.now(), list: list };
            YouTube.trim(this.found);
            this.log.info('youtube: search, ' + list.length + ' found');
            return { ok: true, list: list };
        });
    }
}

/** What the last search found, shown on the YouTube page and opened like a link (ids 'yt:'). Not kept in the car. */
class Found {
    constructor(list) { this.list = Array.isArray(list) ? list.slice(0, FOUND_MAX) : []; }
    set(list) { this.list = Array.isArray(list) ? list.slice(0, FOUND_MAX) : []; }
    get(id) { return this.list.filter((l) => l.id === String(id))[0] || null; }
    static demo() {
        return new Found([['dQa1Lk0trk1', 'G20 on track, full lap', 'Channel A', 552], ['dQa1Lk0trk2', 'First track day tips', 'Channel B', 880],
            ['dQa1Lk0trk3', 'Brakes after 10 laps', 'Channel C', 475], ['dQa1Lk0trk4', 'B48 on the limit', 'Channel D', 1263],
            ['dQa1Lk0trk5', 'Wet line explained', 'Channel E', 747], ['dQa1Lk0trk6', 'Tyre pressures', 'Channel F', 511],
            ['dQa1Lk0trk7', 'Onboard, evening', 'Channel G', 1876], ['dQa1Lk0trk8', 'Cool down lap', 'Channel H', 348]]
            .map((q) => entry({ id: q[0], title: q[1], channel: q[2], duration: q[3] })));
    }
}
const DEMO_WORDS = 'g20 track day';

/** A program started with fixed arguments (never a shell): its output and error text, stopped after ms. */
function run(cmd, args, ms, spawn) {
    const file = Array.isArray(cmd) ? cmd[0] : cmd, pre = Array.isArray(cmd) ? cmd.slice(1) : [];
    return new Promise((resolve) => {
        let out = '', err = '', done = false, cp = null, timer = null;
        const end = (code, why) => {
            if (done) return;
            done = true;
            if (timer) clearTimeout(timer);
            resolve({ code: code, out: out, err: err, why: why });
        };
        try { cp = spawn('' + file, pre.concat(args), { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { err = String(e); end(-1, 'start'); return; }
        const stop = (why) => { try { cp.kill(); } catch (e) { /* gone */ } end(-1, why); };
        timer = setTimeout(() => stop('time'), ms);
        cp.stdout.setEncoding('utf8');
        cp.stderr.setEncoding('utf8');
        cp.stdout.on('data', (s) => { out += s; if (out.length > MAX_OUT) stop('big'); });
        cp.stderr.on('data', (s) => { if (err.length < 16000) err += s; });
        cp.on('error', (e) => { err += String(e && e.message || e); end(-1, 'start'); });
        cp.on('close', (code) => end(typeof code === 'number' ? code : -1, null));
    });
}

module.exports = { needs, resolveArgs, searchArgs, cleanWords, parseResolved, parseSearch, explain, errLine, typeWords, YouTube, Found, run, DEMO_WORDS,
    FORMAT, FOUND_MAX, MAX_WORDS, RESOLVE_MS, SEARCH_MS, RESOLVED_KEEP_MS, SEARCH_KEEP_MS };
