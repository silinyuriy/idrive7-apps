// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Adding a link by phone: while the Add a link page is on the screen, the car serves one small page on the local
 * network and shows its address as a QR code. The phone opens it, the link is pasted there and saved in the car.
 *
 * - Runs only while that page is shown; stop() closes it. Nothing else is served (404).
 * - The address carries a one-time code (8 letters from crypto.randomBytes), new at every start. A wrong code
 *   10 times closes the page until the next start; 30 links at most per start.
 * - Bound to the car's own local address only, a request body of 4 KiB at most, every answer escaped.
 *
 *   const p = new PhonePage({ onAdd: (o) => result, log, port });   // result: { ok, why, name }
 *   p.start(); p.address(); p.stop();
 *
 * Node 8: no optional chaining, no object spread, no class fields.
 */
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const qs = require('querystring');

const PORT = 8096;
const MAX_BODY = 4096;
const MAX_BAD = 10;
const MAX_ADDS = 30;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0 and O, 1 and I

function code() {
    const b = crypto.randomBytes(8);
    let s = '';
    for (let i = 0; i < 8; i++) s += LETTERS[b[i] % LETTERS.length];
    return s;
}
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
function same(a, b) {
    a = Buffer.from(String(a || '')); b = Buffer.from(String(b || ''));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}
/** The car's address on the local network: the first IPv4 that is not its own loopback, or null. */
function localAddress(ifaces) {
    const all = ifaces || os.networkInterfaces();
    let best = null;
    Object.keys(all).forEach((n) => (all[n] || []).forEach((a) => {
        if (best || !a || a.internal || (a.family !== 'IPv4' && a.family !== 4)) return;
        if (/^169\.254\./.test(a.address)) return;   // no address given by a network
        best = a.address;
    }));
    return best;
}

function page(k, folders, note) {
    const opts = [''].concat(folders || []).map((f) => '<option value="' + esc(f) + '">' + (f ? esc(f) : 'No folder') + '</option>').join('');
    return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>Video: add a link</title><style>body{font:17px sans-serif;margin:0;padding:20px;background:#0d1b33;color:#eef2f8}' +
        'h1{font-size:22px}label{display:block;margin:16px 0 6px;color:#aab6c8}input,select{width:100%;box-sizing:border-box;font:17px sans-serif;padding:12px;border-radius:10px;border:1px solid #33496e;background:#13284a;color:#fff}' +
        'button{margin-top:20px;width:100%;padding:14px;font:bold 18px sans-serif;border:0;border-radius:12px;background:#4f8cff;color:#fff}p{color:#aab6c8}.n{color:#fff;background:#1d3a66;padding:12px;border-radius:10px}</style></head><body>' +
        '<h1>Add a link to the car</h1>' + (note ? '<p class="n">' + esc(note) + '</p>' : '') +
        '<form method="post" action="/add"><input type="hidden" name="k" value="' + esc(k) + '">' +
        '<label for="u">Link</label><input id="u" name="url" type="url" inputmode="url" autocomplete="off" required placeholder="https://...">' +
        '<label for="n">Name (you can leave it out)</label><input id="n" name="name" maxlength="80" autocomplete="off">' +
        '<label for="f">Folder</label><select id="f" name="folder">' + opts + '</select>' +
        '<button type="submit">Save in the car</button></form>' +
        '<p>Video files (MP4, MKV, WebM), live streams (m3u8), whole lists (m3u) and YouTube. Netflix, HBO and other protected services do not play.</p>' +
        '<p>Paget96 Garage by Danijel Markov (Paget96)</p></body></html>';
}

class PhonePage {
    constructor(o) {
        o = o || {};
        this.onAdd = o.onAdd || (() => ({ ok: false, why: 'not ready' }));
        this.log = o.log || { info() {}, warn() {} };
        this.port = o.port || PORT;
        this.host = o.host || null;          // tests: 127.0.0.1
        this.folders = o.folders || [];
        this.server = null; this.k = null; this.ip = null; this.bad = 0; this.adds = 0; this.closed = false; this.last = null;
    }
    running() { return !!this.server; }
    /** The address for the QR code, or null when the car has no local network (the page says so). */
    address() { return this.server && this.ip ? 'http://' + this.ip + ':' + this.port + '/add?k=' + this.k : null; }
    start() {
        if (this.server || this.closed) return;
        this.ip = this.host || localAddress();
        if (!this.ip) return;
        this.k = code(); this.bad = 0; this.adds = 0;
        const s = http.createServer((req, res) => this.handle(req, res));
        s.on('error', (e) => { this.log.warn('phone page: ' + (e && e.message || e)); if (this.server === s) this.server = null; });
        s.listen(this.port, this.ip);
        this.server = s;
        this.log.info('phone page on');
    }
    stop() {
        if (this.server) { try { this.server.close(); } catch (e) { /* closed */ } this.server = null; this.log.info('phone page off'); }
        this.closed = false;
    }
    send(res, status, body) {
        res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY',
            'Content-Security-Policy': 'default-src \'none\'; style-src \'unsafe-inline\'; form-action \'self\'', 'Referrer-Policy': 'no-referrer' });
        res.end(body);
    }
    refuse(res) {
        if (++this.bad >= MAX_BAD) { this.log.warn('phone page: too many wrong codes, closed until the page is opened again'); this.send(res, 403, 'Closed.'); this.closeSoon(); return; }
        this.send(res, 403, 'Scan the code on the car\'s screen again.');
    }
    closeSoon() { this.closed = true; const s = this.server; this.server = null; if (s) setTimeout(() => { try { s.close(); } catch (e) { /* closed */ } }, 50); }
    handle(req, res) {
        const u = req.url || '', q = u.indexOf('?'), path = q >= 0 ? u.slice(0, q) : u, query = qs.parse(q >= 0 ? u.slice(q + 1) : '');
        if (path !== '/add') return this.send(res, 404, 'Not here.');
        if (req.method === 'GET') return same(query.k, this.k) ? this.send(res, 200, page(this.k, this.folders)) : this.refuse(res);
        if (req.method !== 'POST') return this.send(res, 405, 'No.');
        let body = '', over = false;
        req.setEncoding('utf8');
        req.on('data', (d) => { if (over) return; body += d; if (body.length > MAX_BODY) { over = true; this.send(res, 413, 'Too long.'); req.destroy(); } });
        req.on('end', () => {
            if (over) return;
            const f = qs.parse(body);
            if (!same(f.k, this.k)) return this.refuse(res);
            if (this.adds >= MAX_ADDS) return this.send(res, 429, page(this.k, this.folders, 'That is enough for now: open Add a link in the car again for more.'));
            let r;
            try { r = this.onAdd({ url: String(f.url || ''), name: String(f.name || ''), folder: String(f.folder || '') }) || {}; } catch (e) { r = { ok: false, why: 'The car could not save it.' }; }
            if (r.ok) this.adds++;
            this.last = r;
            this.send(res, r.ok ? 200 : 400, page(this.k, this.folders, r.ok ? 'Saved in the car: ' + (r.name || 'your link') + '. Add another one?' : r.why || 'Not saved.'));
        });
    }
}

module.exports = { PhonePage, localAddress, page, esc, PORT, MAX_BAD, MAX_ADDS };
