// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Video's model: no car wiring, no drawing, so the PC tests run it as it is.
 *
 *   kindOf(url)       what a link is: a video file, a live stream (m3u8), a whole list (m3u), YouTube, another site,
 *                     a protected service that cannot play, or no link at all
 *   parseM3U(text)    the entries of a list with their pictures and groups, relative addresses resolved against the
 *                     list's own; isHLS(text) says when it is one live stream instead
 *   Links             the links kept in the car: add, rename, favourite, folder, remove, where each one stopped
 *   scanUsb, UsbFiles the video files on a USB stick, shown beside the links (Shelf) as the filter USB stick
 *   Park              the picture only while parked: the car standing still, by its own speed, for a few seconds
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const { URL } = require('url');      // the WHATWG parser, in Node 8 too

const isNum = (x) => typeof x === 'number' && isFinite(x);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

const MAX_LINKS = 500;
const MAX_NAME = 80;
const MAX_URL = 2000;
const FOLDERS = ['Films', 'Music', 'News', 'Kids', 'Sport'];

/* ---------- what a link is ---------- */

const FILE_EXT = { mp4: 'MP4', m4v: 'MP4', mkv: 'MKV', webm: 'WebM', mov: 'MOV', ts: 'TS' };
// encrypted video that only a licensed player may show: never through a link either
const PROTECTED = [/(^|\.)netflix\.com$/, /(^|\.)hbomax\.com$/, /(^|\.)max\.com$/, /(^|\.)disneyplus\.com$/, /(^|\.)primevideo\.com$/,
    /(^|\.)tv\.apple\.com$/, /(^|\.)hulu\.com$/, /(^|\.)paramountplus\.com$/, /(^|\.)peacocktv\.com$/, /(^|\.)skyshowtime\.com$/,
    /(^|\.)dazn\.com$/, /(^|\.)crunchyroll\.com$/, /(^|\.)canalplus\.com$/, /(^|\.)viaplay\.[a-z]+$/];
const AMAZON_VIDEO = /(^|\.)amazon\.[a-z.]+$/;
const YT_HOSTS = /^(www\.|m\.|music\.)?youtube\.com$|^youtu\.be$|^(www\.)?youtube-nocookie\.com$/;

/** A typed or pasted address as a full one, or null: only http and https, with a host. */
function normalize(s) {
    s = String(s == null ? '' : s).trim();
    if (!s || s.length > MAX_URL || /\s/.test(s)) return null;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) {
        if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/|$|\?)/i.test(s)) return null;
        s = 'https://' + s;
    }
    let u;
    try { u = new URL(s); } catch (e) { return null; }
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return null;
    return u.href;
}

/**
 * What a link is: { kind, label, ext } or { kind: 'bad' }.
 * kind: 'file' | 'hls' | 'list' | 'youtube' | 'ytlist' | 'ytchannel' | 'site' | 'protected' | 'bad'
 */
function kindOf(s) {
    const n = normalize(s);
    if (!n) return { kind: 'bad', label: 'not a link' };
    const u = new URL(n), host = u.hostname.toLowerCase(), p = (u.pathname || '/'), q = { v: u.searchParams.get('v'), list: u.searchParams.get('list') };
    if (PROTECTED.some((r) => r.test(host)) || (AMAZON_VIDEO.test(host) && /\/(gp\/video|video)\b/.test(p))) return { kind: 'protected', label: 'protected service' };
    if (YT_HOSTS.test(host)) {
        if (host === 'youtu.be' && p.length > 1) return { kind: 'youtube', label: 'YouTube' };
        if (/^\/(watch|shorts\/|live\/|embed\/)/.test(p) && (q.v || /^\/(shorts|live|embed)\/[^/]+/.test(p))) return { kind: 'youtube', label: 'YouTube' };
        if (q.list) return { kind: 'ytlist', label: 'YouTube playlist' };
        if (/^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)/.test(p)) return { kind: 'ytchannel', label: 'YouTube channel' };
        return { kind: 'site', label: 'YouTube' };
    }
    const ext = (p.match(/\.([a-z0-9]{2,4})$/i) || [])[1];
    const e = ext ? ext.toLowerCase() : '';
    if (e === 'm3u8') return { kind: 'hls', label: 'live stream (m3u8)' };
    if (e === 'm3u') return { kind: 'list', label: 'list (m3u)' };
    if (FILE_EXT[e]) return { kind: 'file', label: host + ', ' + FILE_EXT[e], ext: FILE_EXT[e] };
    return { kind: 'site', label: host };
}
/** Kinds the app keeps. A protected service and no link are refused with the reason. */
function refusal(k) {
    if (k.kind === 'protected') return 'Netflix, HBO, Disney+, Prime and other protected services do not play: their video is encrypted for licensed players only.';
    if (k.kind === 'bad') return 'That is not a link. It starts with http:// or https://, or a site name such as example.com/video.mp4.';
    return null;
}

/* ---------- a list (m3u, m3u8 master lists are streams, not lists) ---------- */

const MAX_ENTRIES = 2000;
const lines = (text) => String(text || '').replace(/^﻿/, '').split(/\r?\n/);
/** An HLS playlist (#EXT-X- tags, an m3u8 even when its name ends in m3u) is one stream to play, not a list. */
function isHLS(text) { return lines(text).some((l) => /^#EXT-X-/i.test(l.trim())); }
/**
 * An #EXTINF line: its name after the first comma outside quotes (a group-title="News, world" does not cut it), the
 * picture (tvg-logo) and the group (group-title).
 */
function extinf(line) {
    const body = line.slice(line.indexOf(':') + 1);
    let quote = false, cut = -1;
    for (let i = 0; i < body.length && cut < 0; i++) {
        if (body[i] === '"') quote = !quote;
        else if (body[i] === ',' && !quote) cut = i;
    }
    const head = cut < 0 ? body : body.slice(0, cut), attrs = {}, re = /([a-z0-9_-]+)="([^"]*)"/gi;
    let m;
    while ((m = re.exec(head))) attrs[m[1].toLowerCase()] = m[2];
    return { name: cut < 0 ? null : body.slice(cut + 1).trim(), logo: normalize(attrs['tvg-logo']), group: cleanName(attrs['group-title']) };
}
/**
 * The entries of an m3u list: [{ name, url, logo?, group? }], each address resolved against base. Left out: an HLS
 * playlist (one stream, see isHLS), lines that are no address, a relative address without a base to read it against,
 * and what does not play (protected services).
 */
function parseM3U(text, base) {
    const out = [];
    if (isHLS(text)) return out;
    let info = null;
    lines(text).some((raw) => {
        const line = raw.trim();
        if (!line) return false;
        if (/^#EXTINF:/i.test(line)) { info = extinf(line); return false; }
        if (line[0] === '#') return false;
        const i = info;
        info = null;
        if (/\s/.test(line) || (!base && !/^https?:\/\//i.test(line))) return false;
        let abs = line;
        if (base) { try { abs = new URL(line, base).href; } catch (e) { abs = null; } }
        const full = normalize(abs);
        if (!full || refusal(kindOf(full))) return false;
        const e = { name: cleanName(i && i.name) || nameFrom(full), url: full };
        if (i && i.logo) e.logo = i.logo;
        if (i && i.group) e.group = i.group;
        out.push(e);
        return out.length >= MAX_ENTRIES;
    });
    return out;
}

/* ---------- a link typed on the car's screen ---------- */

/**
 * The text after one key of the screen's keyboard: 'del' takes the last character away, 'clear' empties it, anything
 * else is added (a letter, or a piece such as 'https://' or '.com'). 'https://' and 'http://' go only at the start and
 * replace a scheme already typed. No spaces, and never longer than an address the app keeps.
 */
function typeKey(text, key) {
    text = String(text == null ? '' : text);
    key = String(key == null ? '' : key);
    if (key === 'del') return text.slice(0, -1);
    if (key === 'clear') return '';
    if (!key || /\s/.test(key)) return text;
    if (/^https?:\/\/$/.test(key)) text = key + text.replace(/^[a-z][a-z0-9+.-]*:\/*/i, '');
    else text += key;
    return text.length > MAX_URL ? text.slice(0, MAX_URL) : text;
}

/* ---------- names ---------- */

function cleanName(s) {
    s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    return s.length > MAX_NAME ? s.slice(0, MAX_NAME).trim() : s;
}
/** A name from the address when none is given: the file's name without its ending, or the site. */
function nameFrom(s) {
    const n = normalize(s);
    if (!n) return '';
    const u = new URL(n), last = decodeURIComponentSafe((u.pathname || '').split('/').filter(Boolean).pop() || '');
    const base = last.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_+]+/g, ' ').trim();
    return cleanName(base && !/^(index|playlist|master|watch)$/i.test(base) ? base : u.hostname.replace(/^www\./, ''));
}
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }

/** 1:04:33, 18:42, 0:07 */
function fmtTime(sec) {
    if (!isNum(sec) || sec < 0) return '--';
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60, two = (x) => (x < 10 ? '0' : '') + x;
    return h ? h + ':' + two(m) + ':' + two(s) : m + ':' + two(s);
}

/* ---------- the links kept in the car ---------- */

class Links {
    /** saved: the list as toJSON() gave it, or nothing. */
    constructor(saved) {
        const list = Array.isArray(saved) ? saved : (saved && Array.isArray(saved.links) ? saved.links : []);
        this.list = [];
        this.seq = saved && isNum(saved.seq) ? saved.seq : 0;
        list.forEach((l) => {
            if (!l || !normalize(l.url) || this.list.length >= MAX_LINKS) return;
            const k = kindOf(l.url);
            if (refusal(k)) return;
            this.list.push({ id: String(l.id || ++this.seq), url: normalize(l.url), name: cleanName(l.name) || nameFrom(l.url), kind: k.kind, label: k.label,
                folder: FOLDERS.indexOf(l.folder) >= 0 ? l.folder : '', fav: !!l.fav, added: isNum(l.added) ? l.added : 0,
                pos: isNum(l.pos) && l.pos > 0 ? l.pos : 0, dur: isNum(l.dur) && l.dur > 0 ? l.dur : 0, live: !!l.live, played: isNum(l.played) ? l.played : 0 });
        });
        this.list.forEach((l) => { const n = Number(l.id); if (isNum(n) && n > this.seq) this.seq = n; });
    }
    /** { ok, link } or { ok: false, why }. The same address again is the one already kept, renamed when a name came. */
    add(o, now) {
        o = o || {};
        const k = kindOf(o.url), why = refusal(k);
        if (why) return { ok: false, why: why };
        const u = normalize(o.url), had = this.list.filter((l) => l.url === u)[0];
        const name = cleanName(o.name), folder = FOLDERS.indexOf(o.folder) >= 0 ? o.folder : '';
        if (had) {
            if (name) had.name = name;
            if (folder) had.folder = folder;
            return { ok: true, link: had, again: true };
        }
        if (this.list.length >= MAX_LINKS) return { ok: false, why: 'The car keeps ' + MAX_LINKS + ' links at most. Remove some first.' };
        const link = { id: String(++this.seq), url: u, name: name || nameFrom(u), kind: k.kind, label: k.label, folder: folder, fav: false,
            added: isNum(now) ? now : 0, pos: 0, dur: 0, live: k.kind === 'hls', played: 0 };
        this.list.unshift(link);
        return { ok: true, link: link };
    }
    get(id) { return this.list.filter((l) => l.id === String(id))[0] || null; }
    remove(id) { const n = this.list.length; this.list = this.list.filter((l) => l.id !== String(id)); return this.list.length !== n; }
    rename(id, name) { const l = this.get(id), n = cleanName(name); if (!l || !n) return false; l.name = n; return true; }
    favourite(id, on) { const l = this.get(id); if (!l) return false; l.fav = on === undefined ? !l.fav : !!on; return true; }
    folder(id, f) { const l = this.get(id); if (!l || (f && FOLDERS.indexOf(f) < 0)) return false; l.folder = f || ''; return true; }
    /**
     * Where a video stopped, for "continue where I stopped". Near the end (the last 30 s or 97 %) it starts again from
     * the beginning next time; a live stream has no place to continue from.
     */
    position(id, sec, dur, now) {
        const l = this.get(id);
        if (!l) return false;
        if (isNum(dur) && dur > 0) { l.dur = dur; l.live = false; } else if (dur === Infinity || dur === 'live') l.live = true;
        if (isNum(now)) l.played = now;
        if (l.live || !isNum(sec) || sec < 0) { l.pos = 0; return true; }
        l.pos = l.dur && (sec > l.dur - 30 || sec > l.dur * 0.97) ? 0 : Math.floor(sec);
        return true;
    }
    /** Where to start: the place it stopped, when that is worth it (more than 20 s in). */
    resumeAt(id) { const l = this.get(id); return l && !l.live && l.pos > 20 ? l.pos : 0; }
    /** The filters on My links: All, Live, the folders that hold a link, Favourites when there is one. */
    filters() {
        const f = ['All'];
        if (this.list.some((l) => l.live || l.kind === 'hls')) f.push('Live');
        FOLDERS.forEach((x) => { if (this.list.some((l) => l.folder === x)) f.push(x); });
        if (this.list.some((l) => l.fav)) f.push('Favourites');
        return f;
    }
    shown(filter) {
        if (!filter || filter === 'All') return this.list.slice();
        if (filter === 'Live') return this.list.filter((l) => l.live || l.kind === 'hls');
        if (filter === 'Favourites') return this.list.filter((l) => l.fav);
        return this.list.filter((l) => l.folder === filter);
    }
    toJSON() { return { v: 1, seq: this.seq, links: this.list }; }
}

/* ---------- video files on a USB stick ---------- */

// Where a stick may be mounted on the head unit. Which one the car uses is not known yet: every root found and what was
// read in it goes to the log (main.js), so one drive with a stick in names it.
const USB_ROOTS = ['/media', '/run/media', '/mnt/usb', '/mnt/media', '/mnt/umass', '/fs/usb0'];
const USB_DEPTH = 4;          // a root, the stick's own folder, and two folders of films below it
const USB_MAX = 300;          // files listed at most
const USB_DIRS = 400;         // folders read at most in one look, so a stick full of folders cannot hold the app up
const USB_EXT = Object.assign({ avi: 'AVI' }, FILE_EXT);

/** A path on the stick as the address the player opens: file:// and the path, each part escaped. */
function fileUrl(p) { return 'file://' + String(p).split('/').map((s) => encodeURIComponent(s)).join('/'); }
/** A name from the file's own: no ending, _ and + as spaces. */
function fileName(p) {
    const last = String(p).split('/').pop() || '';
    return cleanName(last.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_+]+/g, ' ')) || 'Video';
}

/**
 * Every video file under the roots: [{ path, size }], sorted by path. fs is node's own (readdir and stat with a
 * callback), or a stand-in in the tests. Hidden files and folders (a dot first, the system's own) are left out, symbolic
 * links are not followed, and a folder that cannot be read is passed by. Resolves with { files, roots, dirs, cut }:
 * roots the ones that exist, dirs the folders read, cut when a limit was reached.
 */
function scanUsb(fs, roots, opts) {
    opts = opts || {};
    const depth = isNum(opts.depth) ? opts.depth : USB_DEPTH, max = isNum(opts.max) ? opts.max : USB_MAX, maxDirs = isNum(opts.dirs) ? opts.dirs : USB_DIRS;
    const files = [], found = [];
    let dirs = 0, cut = false;
    const readdir = (p) => new Promise((ok) => fs.readdir(p, (e, names) => ok(e ? null : names)));
    const lstat = (p) => new Promise((ok) => fs.lstat(p, (e, s) => ok(e ? null : s)));
    const join = (a, b) => (a === '/' ? '' : a.replace(/\/+$/, '')) + '/' + b;
    function walk(dir, level, isRoot) {
        if (files.length >= max || dirs >= maxDirs) { cut = true; return Promise.resolve(); }
        dirs++;
        return readdir(dir).then((names) => {
            if (!names) return null;
            if (isRoot) found.push(dir);
            names = names.filter((n) => n && n[0] !== '.' && !/^(\$RECYCLE\.BIN|System Volume Information|lost\+found)$/i.test(n)).sort();
            // one entry after the other: a stick is slow, and the head unit has other work
            return names.reduce((p, n) => p.then(() => {
                if (files.length >= max) { cut = true; return null; }
                const full = join(dir, n);
                return lstat(full).then((s) => {
                    if (!s || (s.isSymbolicLink && s.isSymbolicLink())) return null;
                    if (s.isDirectory()) return level + 1 < depth ? walk(full, level + 1, false) : null;
                    const ext = (n.match(/\.([a-z0-9]{2,4})$/i) || [])[1];
                    if (s.isFile() && ext && USB_EXT[ext.toLowerCase()] && s.size > 0) files.push({ path: full, size: s.size, ext: USB_EXT[ext.toLowerCase()] });
                    return null;
                });
            }), Promise.resolve());
        });
    }
    return (roots || USB_ROOTS).reduce((p, r) => p.then(() => walk(r, 0, true)), Promise.resolve())
        .then(() => ({ files: files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)), roots: found, dirs: dirs, cut: cut }));
}

/**
 * The videos on the stick, shown beside the links as the filter "USB stick". They are not links: they come from the
 * stick as it is now and go when it is taken out. Where each one stopped is kept by its path (places, saved by main.js),
 * so a film goes on where it stopped when the same stick comes back.
 */
const USB_PLACES = 200;
class UsbFiles {
    constructor(saved) {
        this.list = [];
        this.places = {};
        const p = saved && saved.places;
        if (p && typeof p === 'object') Object.keys(p).slice(-USB_PLACES).forEach((k) => {
            const x = p[k];
            if (x && isNum(x.pos) && x.pos >= 0 && isNum(x.dur) && x.dur >= 0) this.places[k] = { pos: x.pos, dur: x.dur, t: isNum(x.t) ? x.t : 0 };
        });
    }
    /** The files of a new look at the stick (scanUsb's files). True when the list changed. */
    set(files) {
        const was = this.list.map((l) => l.path).join('\n');
        this.list = (files || []).map((f) => {
            const at = this.places[f.path] || {};
            return { id: 'usb:' + f.path, path: f.path, url: fileUrl(f.path), name: fileName(f.path), kind: 'file', label: 'USB stick, ' + (f.ext || 'video'),
                usb: true, folder: '', fav: false, added: 0, pos: at.pos || 0, dur: at.dur || 0, live: false, played: at.t || 0 };
        });
        return was !== this.list.map((l) => l.path).join('\n');
    }
    get(id) { return this.list.filter((l) => l.id === String(id))[0] || null; }
    /** As Links.position: near the end it starts again from the beginning next time. */
    position(id, sec, dur, now) {
        const l = this.get(id);
        if (!l) return false;
        if (isNum(dur) && dur > 0) l.dur = dur;
        if (isNum(now)) l.played = now;
        l.pos = !isNum(sec) || sec < 0 || (l.dur && (sec > l.dur - 30 || sec > l.dur * 0.97)) ? 0 : Math.floor(sec);
        delete this.places[l.path];
        this.places[l.path] = { pos: l.pos, dur: l.dur, t: l.played };
        const keys = Object.keys(this.places);
        if (keys.length > USB_PLACES) keys.slice(0, keys.length - USB_PLACES).forEach((k) => { delete this.places[k]; });
        return true;
    }
    resumeAt(id) { const l = this.get(id); return l && l.pos > 20 ? l.pos : 0; }
    toJSON() { return { v: 1, places: this.places }; }
}

const USB_FILTER = 'USB stick';
/**
 * What My links shows: the links kept in the car, and the stick's videos under the filter USB stick while one with
 * videos is in. Everything else (adding, removing, favourites) is the links' own.
 */
// found: what a YouTube search found (youtube.js Found, ids 'yt:'): opened like a link, never kept and no place kept
class Shelf {
    constructor(links, usb, found) { this.links = links; this.usb = usb; this.found = found || null; }
    get list() { return this.links.list; }   // Links.remove gives it a new array
    filters() { const f = this.links.filters(); if (this.usb && this.usb.list.length) f.push(USB_FILTER); return f; }
    shown(filter) { return filter === USB_FILTER ? (this.usb ? this.usb.list.slice() : []) : this.links.shown(filter); }
    get(id) {
        const s = String(id);
        if (/^yt:/.test(s)) return this.found ? this.found.get(s) : null;
        return /^usb:/.test(s) ? (this.usb ? this.usb.get(id) : null) : this.links.get(id);
    }
    resumeAt(id) { return /^yt:/.test(String(id)) ? 0 : /^usb:/.test(String(id)) ? (this.usb ? this.usb.resumeAt(id) : 0) : this.links.resumeAt(id); }
    position(id, sec, dur, now) {
        if (/^yt:/.test(String(id))) return false;
        return /^usb:/.test(String(id)) ? !!this.usb && this.usb.position(id, sec, dur, now) : this.links.position(id, sec, dur, now);
    }
    /** Is this address one of the links kept in the car already. */
    kept(url) { const u = normalize(url); return !!u && this.links.list.some((l) => l.url === u); }
    add(o, now) { return this.links.add(o, now); }
    remove(id) { return this.links.remove(id); }
    favourite(id, on) { return this.links.favourite(id, on); }
}

/* ---------- the picture only while parked ---------- */

const PARK_HOLD_MS = 5000;   // standing this long before the picture comes
const SPEED_OLD_MS = 15000;  // a speed older than this, while not standing, is not known
const STILL_KMH = 1;
/**
 * The picture shows only while the car stands, by its own speed, for PARK_HOLD_MS. No speed from the car means no
 * picture: the safe side. It goes the moment the car moves. Sound goes on either way.
 */
class Park {
    constructor(holdMs) { this.hold = isNum(holdMs) ? holdMs : PARK_HOLD_MS; this.speed = null; this.at = 0; this.still = 0; }
    /** The car's speed in km/h (null: not known) at time t. */
    feed(kmh, t) {
        if (!isNum(kmh) || kmh < 0 || kmh > 400) { this.speed = null; this.still = 0; this.at = t; return; }
        const standing = kmh < STILL_KMH;
        if (!standing) this.still = 0;
        else if (!this.still || this.speed === null || this.speed >= STILL_KMH) this.still = t;
        this.speed = kmh; this.at = t;
    }
    /** 'parked' (picture), 'driving' (sound only), 'unknown' (no speed: sound only). */
    state(t) {
        if (this.speed === null) return 'unknown';
        // the car sends its speed when it changes: a standing car may go quiet, a moving one keeps sending
        if (this.speed >= STILL_KMH) return t - this.at > SPEED_OLD_MS ? 'unknown' : 'driving';
        return t - this.still >= this.hold ? 'parked' : 'driving';
    }
    picture(t) { return this.state(t) === 'parked'; }
}

/* ---------- demo ---------- */

const Demo = {
    links() {
        const l = new Links();
        [['https://www.youtube.com/watch?v=demo0001', 'Alpine pass, onboard', '', 1122, 673, true],
            ['https://streams.example.com/live/sports.m3u8', 'Sports channel', 'Sport'],
            ['https://media.example.com/holiday-2025.mp4', 'Holiday 2025', 'Films', 2530, 506],
            ['https://www.youtube.com/watch?v=demo0002', 'Workshop talk', '', 3873],
            ['https://tv.example.com/news.m3u8', 'News', 'News'],
            ['https://www.youtube.com/watch?v=demo0003', 'Night drive mix', 'Music', 7868, 6690, true],
            ['https://www.youtube.com/playlist?list=demo0004', 'Cartoons', 'Kids'],
            ['https://files.example.com/garage-build-3.mkv', 'Garage build, part 3', '', 1611]].reverse().forEach((q) => {
            const r = l.add({ url: q[0], name: q[1], folder: q[2] }, 0);
            if (q[3]) l.position(r.link.id, q[4] || 0, q[3]);
            if (q[5]) l.favourite(r.link.id, true);
        });
        return l;
    },
};

module.exports = { isNum, clamp, normalize, kindOf, refusal, isHLS, parseM3U, typeKey, cleanName, nameFrom, fmtTime, Links, Park, Demo, FOLDERS, MAX_LINKS, MAX_NAME, PARK_HOLD_MS,
    scanUsb, fileUrl, fileName, UsbFiles, Shelf, USB_ROOTS, USB_FILTER, USB_MAX };
