// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * mapget.js - the speed limit map of the region the car is in, fetched once over the MGU Store's Internet uplink
 * (T303): only while Speed limit is on and the car is in a region it has no map for. The list (maps.json) and the packs
 * are on the Garage's own release `maps` (.github/workflows/speedmaps.yml).
 *
 * What is asked: maps.json, then one <id>.p96l.gz. Nothing about the car is sent: the region is picked here from the
 * list, by the position the car already has. The pack is checked against the list's sha256 before it is used, unpacked
 * next to it and swapped in whole, so a broken download never leaves half a map. Unpacked it may be at most UNPACK_RATIO
 * times its download and never more than UNPACK_MAX, so a pack that unpacks without end cannot fill the disk (F338).
 *
 * Network (as Health's online.js): no internet of its own; the uplink's lease (uplink.json in the data folder) gives
 * the DNS servers. https only, github.com and the one host GitHub sends release files from, at most two redirects,
 * size limits, a time limit on every wait. Node 8: builtins only.
 */
const fs = require('fs');
const path = require('path');
const tls = require('tls');
const https = require('https');
const Uplink = (function () { try { return require('./garage_uplink'); } catch (e) { return require('../../lib/uplink'); } })();   // the DNS lookup (F354, F340)
const zlib = require('zlib');
const crypto = require('crypto');
const urlm = require('url');

const LIST = 'https://github.com/Paget96/Paget96-Garage/releases/download/maps/maps.json';
const HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'];
const WAIT_MS = 30000, LIST_MAX = 1024 * 1024, PACK_MAX = 400 * 1024 * 1024;
const UNPACK_RATIO = 10, UNPACK_MAX = 1024 * 1024 * 1024;   // a real pack unpacks to a few times its download
/*
 * The clock can be trusted to be at least this: the day this rule was written, or the day this file was put on the car,
 * whichever is later. Earlier than that, the head unit's clock is wrong (F338).
 */
const CLOCK_FLOOR = (function () {
    let t = Date.UTC(2026, 11, 11);
    try { t = Math.max(t, fs.statSync(__filename).mtime.getTime()); } catch (e) { /* the day it was written */ }
    return t;
})();
const AGAIN_MS = 10 * 60 * 1000;     // after a failure, the next try

/** The uplink's lease: { dns: [ip] } while online, else null. */
function lease(dataDir) {
    for (const f of [dataDir && path.join(dataDir, 'uplink.json'), '/run/mgu-uplink/lease.json']) {
        if (!f) continue;
        try {
            const l = JSON.parse(fs.readFileSync(f, 'utf8'));
            const d = (Array.isArray(l.dns) ? l.dns : []).filter(Uplink.dnsServer);   // an address, or one with a port (F340)
            if (d.length) return { dns: d };
        } catch (e) { /* not there: offline */ }
    }
    return null;
}

/* Names are looked up through the lease's DNS servers, then public ones: lib/uplink.js lookupVia (F354). */
const lookupVia = Uplink.lookupVia;
/** Why a request failed, in words: the name lookup or the server, with the code. */
function failWords(e) {
    const code = String((e && (e.code || e.message)) || e);
    if (e && e.step === 'name') return 'the name could not be looked up (' + code + ')';
    if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT/.test(code)) return 'the server could not be reached (' + code + (e && e.address ? ' ' + e.address : '') + ')';
    return code;
}

/**
 * May a certificate whose only reported fault is authErr be taken at the time now? Only "not valid yet", and only while
 * the clock is earlier than CLOCK_FLOOR, so it is surely wrong. OpenSSL reports one error: a self made certificate past
 * its date reports only the date, so "expired" is never taken, and with a clock that can be right nothing is (F338).
 */
function datesOnly(authErr, now, floor) {
    return authErr === 'CERT_NOT_YET_VALID' && now < (floor === undefined ? CLOCK_FLOOR : floor);
}

/**
 * One GET, following at most two redirects to the allowed hosts. Calls onData(chunk) as it comes (the caller keeps or
 * writes it); resolves the byte count. A head unit's clock may be wrong: see datesOnly for the one fault forgiven, and
 * then the host name must still match.
 */
function get(url, dnsServers, onData, max, hops) {
    hops = hops || 0;
    return new Promise((resolve, reject) => {
        let u;
        try { u = new urlm.URL(url); } catch (e) { return reject(new Error('not an allowed address')); }
        if (u.protocol !== 'https:' || HOSTS.indexOf(u.hostname) < 0) return reject(new Error('not an allowed address'));
        const lookup = lookupVia(dnsServers);
        let done = false, t = null;
        const end = (e, v) => { if (done) return; done = true; clearTimeout(t); if (e) reject(e); else resolve(v); };
        const idle = () => { clearTimeout(t); t = setTimeout(() => { req.abort(); end(new Error('no answer in time')); }, WAIT_MS); };
        const req = https.get({ host: u.hostname, path: u.pathname + u.search, lookup: lookup, servername: u.hostname, rejectUnauthorized: false,
            headers: { 'User-Agent': 'Paget96-Garage-HUD' } }, (res) => {
            const s = res.socket, c = s && s.getPeerCertificate && s.getPeerCertificate();
            const authErr = s && s.authorizationError ? String(s.authorizationError) : null;
            if (authErr && !datesOnly(authErr, Date.now())) {
                res.destroy();
                return end(new Error('the server could not be checked (' + authErr + (/CERT_HAS_EXPIRED|CERT_NOT_YET_VALID/.test(authErr) ? ', is the car\'s clock right?' : '') + ')'));
            }
            if (!c || tls.checkServerIdentity(u.hostname, c)) { res.destroy(); return end(new Error('the server could not be checked')); }
            if ([301, 302, 303, 307, 308].indexOf(res.statusCode) >= 0 && res.headers.location) {
                res.resume();
                if (hops >= 2) return end(new Error('too many redirects'));
                done = true; clearTimeout(t);
                return get(new urlm.URL(res.headers.location, url).href, dnsServers, onData, max, hops + 1).then(resolve, reject);
            }
            if (res.statusCode !== 200) { res.resume(); return end(new Error('the server answered ' + res.statusCode)); }
            let n = 0;
            res.on('data', (b) => { idle(); n += b.length; if (n > max) { res.destroy(); end(new Error('too large')); } else { try { onData(b); } catch (e) { res.destroy(); end(e); } } });
            res.on('end', () => end(null, n));
            res.on('error', end);
        });
        idle();
        req.on('error', (e) => end(e));
    });
}

/** maps.json's packs, only well formed entries. */
function packsOf(text) {
    let o;
    try { o = JSON.parse(text); } catch (e) { return []; }
    return ((o && o.packs) || []).filter((p) => p && /^[a-z0-9_-]{1,40}$/.test(p.id) && /^[a-z0-9_-]{1,40}\.p96l\.gz$/.test(p.file) &&
        /^[0-9a-f]{64}$/.test(p.sha256) && Array.isArray(p.box) && p.box.length === 4 && p.box.every((v) => typeof v === 'number') &&
        typeof p.gzBytes === 'number' && p.gzBytes > 0 && p.gzBytes <= PACK_MAX);
}
/** The packs whose area holds the position, the smallest first (a state before its country). */
function packsAt(packs, lat, lon) {
    return packs.filter((p) => lat >= p.box[0] && lat <= p.box[2] && lon >= p.box[1] && lon <= p.box[3])
        .sort((a, b) => (a.box[2] - a.box[0]) * (a.box[3] - a.box[1]) - (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]));
}

class MapGet {
    /** o: { dataDir, log, now, get (tests), lease (tests) } */
    constructor(o) {
        this.o = o || {};
        this.dir = path.join(this.o.dataDir, 'maps');
        this.log = this.o.log || { info() {}, warn() {} };
        this.now = this.o.now || (() => Date.now());
        this.get = this.o.get || get;
        this.busy = false;
        this.state = { step: 'idle', text: null, pct: null };
        this.failT = null;
        this.list = null;
        this.tried = {};          // pack ids fetched in this run (once each; one that failed is tried again)
    }
    /** For the screen: { step: idle | list | download | done | offline | none | error, text, pct }. */
    view() { return this.state; }
    _set(step, text, pct) { this.state = { step: step, text: text, pct: pct === undefined ? null : pct }; if (this.o.onChange) this.o.onChange(this.state); }
    /**
     * The car is at (lat, lon) and has no map for it: fetch the list (once) and this region's pack. Resolves the file
     * written, or null. One at a time; after a failure not again for 10 minutes.
     */
    async need(lat, lon) {
        if (this.busy || (this.failT !== null && this.now() - this.failT < AGAIN_MS)) return null;
        const l = this.o.lease ? this.o.lease() : lease(this.o.dataDir);
        if (!l) { this._set('offline', 'The map for this region needs the internet once: connect a phone (How to use).'); return null; }
        this.busy = true;
        let p = null;
        try {
            if (!this.list) {
                this._set('list', 'Looking for the map of this region');
                const parts = [];
                await this.get(LIST, l.dns, (b) => parts.push(b), LIST_MAX);
                this.list = packsOf(Buffer.concat(parts).toString('utf8'));
            }
            p = packsAt(this.list, lat, lon).filter((x) => !this.tried[x.id])[0];
            if (!p) { this._set('none', 'No map for this region yet.'); this.failT = this.now(); return null; }
            this.tried[p.id] = true;
            return await this._fetch(p, l);
        } catch (e) {
            // a pack that failed is the one tried again in 10 minutes, not skipped for a larger one or "no map" (F347)
            if (p) delete this.tried[p.id];
            this.failT = this.now();
            this.log.warn('speed limit map: ' + (e && e.message || e));
            this._set('error', 'The map could not be fetched: ' + failWords(e) + '. It tries again in 10 minutes.');
            return null;
        } finally { this.busy = false; }
    }
    async _fetch(p, l) {
        try { fs.mkdirSync(this.dir); } catch (e) { /* there */ }
        const part = path.join(this.dir, p.id + '.part'), final = path.join(this.dir, p.id + '.p96l');
        const mb = (p.gzBytes / 1048576).toFixed(1);
        this._set('download', 'Fetching the map of ' + p.name + ' (' + mb + ' MB)', 0);
        const hash = crypto.createHash('sha256'), gz = zlib.createGunzip(), out = fs.createWriteStream(part);
        let got = 0, opened = 0, tooLarge = null, stop = null;
        const most = Math.min(UNPACK_MAX, p.gzBytes * UNPACK_RATIO);
        const unpacked = new Promise((res, rej) => { stop = rej; out.on('finish', res); out.on('error', rej); gz.on('error', rej); });
        unpacked.catch(() => { /* awaited below, or the download failed first */ });
        gz.on('data', (b) => {
            opened += b.length;
            if (opened > most && !tooLarge) {
                tooLarge = new Error('the map unpacks larger than it may (over ' + Math.round(most / 1048576) + ' MB)');
                gz.unpipe(out); out.end(); stop(tooLarge);
            }
        });
        gz.pipe(out);
        try {
            await this.get(LIST.replace(/maps\.json$/, p.file), l.dns, (b) => {
                if (tooLarge) throw tooLarge;
                hash.update(b); got += b.length; gz.write(b);
                const pct = Math.min(99, Math.floor(got * 100 / p.gzBytes));
                if (pct !== this.state.pct) this._set('download', 'Fetching the map of ' + p.name + ' (' + mb + ' MB)', pct);
            }, PACK_MAX);
            gz.end();
            await unpacked;
            if (hash.digest('hex') !== p.sha256) throw new Error('the file did not arrive whole');
            fs.renameSync(part, final);
        } catch (e) {
            try { gz.destroy && gz.destroy(); out.destroy && out.destroy(); } catch (x) { /* closed */ }
            try { fs.unlinkSync(part); } catch (x) { /* none */ }
            throw e;
        }
        this.log.info('speed limit map: ' + p.id + ' ' + p.built + ', ' + got + ' bytes');
        this._set('done', 'Map of ' + p.name + ', ' + p.built + '.');
        return final;
    }
}

module.exports = { MapGet, packsOf, packsAt, lease, get, lookupVia, failWords, datesOnly, LIST, HOSTS, UNPACK_RATIO, UNPACK_MAX, CLOCK_FLOOR };
