// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The words for fault codes from the internet (owner 2026-12-09 05:34: a button that gives the faults their words, and
 * a note that it needs the internet). Only when the user taps it, never by itself.
 *
 * The head unit has no internet of its own: the MGU Store's mgu-uplink gives it to an app whose package asks for it
 * (app.json "internet": true), through a phone's hotspot or a tethered phone. While it is online it writes its lease to
 * the app's data folder (uplink.json: { interface, ip, router, dns[] }); no file, no connection. The unit's own
 * resolver does not reach the internet, so the name is looked up through the lease's DNS servers.
 *
 * What is asked: one file per unit, faults/<unit address in hex>.json from the Garage's own pages, { "<code>": [short,
 * words] }. Nothing about the car is sent: not the codes, not the car. What comes back is kept in the data folder
 * (fault_texts.json), so the words stay when the car is offline. Texts are shown as text, nothing in them runs.
 *
 * The clock of a head unit may be days off: a certificate "not valid yet" is taken only while the clock is surely wrong
 * (see datesOnly) and the host name matches it (tls.checkServerIdentity); an expired one never (F338). https only, one host, no redirects, a size limit and a limit on every wait.
 * Node 8: builtins only.
 */
const fs = require('fs');
const path = require('path');
const tls = require('tls');
const https = require('https');
const Uplink = (function () { try { return require('./garage_uplink'); } catch (e) { return require('../../lib/uplink'); } })();   // the DNS lookup (F354, F340)

const HOST = 'paget96.github.io';
const BASE = '/Paget96-Garage/faults/';
const WAIT_MS = 15000, MAX_BYTES = 2 * 1024 * 1024;
const CACHE = 'fault_texts.json';
/*
 * The clock can be trusted to be at least this: the day this rule was written, or the day this file was put on the car,
 * whichever is later. Earlier than that, the head unit's clock is wrong (F338).
 */
const CLOCK_FLOOR = (function () {
    let t = Date.UTC(2026, 11, 11);
    try { t = Math.max(t, fs.statSync(__filename).mtime.getTime()); } catch (e) { /* the day it was written */ }
    return t;
})();

/**
 * May a certificate whose only reported fault is authErr be taken at the time now? Only "not valid yet", and only while
 * the clock is earlier than CLOCK_FLOOR, so it is surely wrong. OpenSSL reports one error: a self made certificate past
 * its date reports only the date, so "expired" is never taken, and with a clock that can be right nothing is (F338).
 */
function datesOnly(authErr, now, floor) {
    return authErr === 'CERT_NOT_YET_VALID' && now < (floor === undefined ? CLOCK_FLOOR : floor);
}

/** The uplink's lease: { dns: [ip] } while online, else null. */
function lease(dataDir) {
    for (const f of [dataDir && path.join(dataDir, 'uplink.json'), '/run/mgu-uplink/lease.json']) {
        if (!f) continue;
        try {
            const l = JSON.parse(fs.readFileSync(f, 'utf8'));
            const d = (Array.isArray(l.dns) ? l.dns : []).filter(Uplink.dnsServer);   // an address, or one with a port (F340)
            // own: the uplink wrote this app's own lease, so it lets this app out; the shared one alone does not say so
            if (d.length) return { dns: d, own: f !== '/run/mgu-uplink/lease.json' };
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
    if (/CERT_HAS_EXPIRED|CERT_NOT_YET_VALID/.test(code)) return 'the server could not be checked (' + code + ', is the car\'s clock right?)';
    if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT/.test(code)) return 'the server could not be reached (' + code + (e && e.address ? ' ' + e.address : '') + ')';
    return code;
}

/** One GET of https://HOST + p through the lease's DNS: the body as text, or an Error with a reason a person reads. */
function get(p, dnsServers, loose) {
    return new Promise((resolve, reject) => {
        const lookup = lookupVia(dnsServers);
        let done = false;
        const end = (e, v) => { if (done) return; done = true; clearTimeout(t); if (e) reject(e); else resolve(v); };
        const req = https.get({ host: HOST, path: p, lookup: lookup, servername: HOST, rejectUnauthorized: !loose, timeout: WAIT_MS,
            headers: { 'User-Agent': 'Paget96-Garage-Health', Accept: 'application/json' } }, (res) => {
            if (loose) {
                const s = res.socket, c = s && s.getPeerCertificate && s.getPeerCertificate();
                if (!c || !(s.authorized || datesOnly(String(s.authorizationError), Date.now())) || tls.checkServerIdentity(HOST, c)) { res.destroy(); return end(new Error('the server could not be checked')); }
            }
            if (res.statusCode === 404) { res.resume(); return end(null, null); }
            if (res.statusCode !== 200) { res.resume(); return end(new Error('the server answered ' + res.statusCode)); }
            let n = 0;
            const parts = [];
            res.on('data', (b) => { n += b.length; if (n > MAX_BYTES) { res.destroy(); end(new Error('too large')); } else parts.push(b); });
            res.on('end', () => end(null, Buffer.concat(parts).toString('utf8')));
            res.on('error', end);
        });
        const t = setTimeout(() => { req.abort(); end(new Error('no answer in time')); }, WAIT_MS);
        req.on('error', (e) => end(e));
    });
}

/** A code as Health keeps it: hex digits in capitals, no 0x in front ("0x12abcd" and "0X12ABCD" are 12ABCD). */
const codeKey = (k) => String(k).trim().replace(/^0x/i, '').toUpperCase();

/** Only { code: [short, words] } of plain short strings passes; the codes are written one way (F236). */
function clean(text) {
    let o;
    try { o = JSON.parse(text); } catch (e) { return {}; }
    const out = {};
    if (!o || typeof o !== 'object') return out;
    Object.keys(o).forEach((raw) => {
        const v = o[raw], k = codeKey(raw);
        if (!/^[0-9A-F]{4,8}$/.test(k) || !Array.isArray(v) || v.length !== 2) return;
        if (typeof v[0] !== 'string' || typeof v[1] !== 'string' || v[0].length > 60 || v[1].length > 300) return;
        out[k] = [v[0], v[1]];
    });
    return out;
}

/** The words kept from earlier: { "<addr hex>": { "<code>": [short, words] } }. */
function load(dataDir) {
    try { const o = JSON.parse(fs.readFileSync(path.join(dataDir, CACHE), 'utf8')); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
}

/**
 * Fetches the words for the units (addresses) and keeps them. Resolves { got: number of units read, missing: units the
 * server has no file for, error: why nothing came, or null, texts: all kept }.
 */
async function fetchTexts(dataDir, units, o) {
    const opt = o || {}, getter = opt.get || get, l = opt.lease || lease(dataDir);
    const texts = load(dataDir);
    if (!l) return { got: 0, missing: [], error: 'offline', texts: texts };
    let got = 0, error = null;
    const missing = [];
    for (const a of units) {
        const key = a.toString(16).toUpperCase().padStart(2, '0');
        let body = null;
        try {
            try { body = await getter(BASE + key + '.json', l.dns, false); } catch (e) {
                if (!datesOnly(e && e.code, (opt.now || Date.now)())) throw e;
                body = await getter(BASE + key + '.json', l.dns, true);
            }
        } catch (e) {
            error = failWords(e);
            if (l.own === false) error += '. The uplink is online but has not let Health out yet: restart the head unit once';
            break;
        }
        if (body == null) { missing.push(a); continue; }
        texts[key] = clean(body);
        got++;
    }
    if (got) { try { fs.writeFileSync(path.join(dataDir, CACHE), JSON.stringify(texts)); } catch (e) { /* kept for now only */ } }
    return { got: got, missing: missing, error: error, texts: texts };
}

module.exports = { lease, fetchTexts, load, clean, codeKey, lookupVia, failWords, datesOnly, HOST, BASE, CLOCK_FLOOR };
