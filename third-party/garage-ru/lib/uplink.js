// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The internet for a Garage app, made as simple as the MGU Store lets an app make it (owner 2026-12-09 19:52: "people
 * will not know they have to open the MGU Store").
 *
 * The head unit's own connection is BMW's; an app reaches the internet only through the MGU Store's Internet uplink
 * (mgu-store native/mgu-uplink/README.md). What an app may do (native/mgu-updater/README.md, "The socket"):
 * - read the uplink's state: /run/mgu-uplink/status.json (0644, present while the uplink runs);
 * - ask the Store's updater to install a component, with its requirements: {"op":"install","id"} on
 *   /dev/shm/mgu-updater/updater.sock, which every OAP app may use. So the uplink is installed from our own dialog.
 * What only the Store may do (its secret): switch the uplink's Wi-Fi on, join or forget a network, restart the unit.
 * So a phone hotspot over Wi-Fi needs one visit to MGU Store, Settings, Wi-Fi; a phone on USB needs nothing there
 * (the uplink takes an Android phone with USB tethering on, or an iPhone with Personal Hotspot on, by itself).
 *
 * Node 8: builtins only.
 */
const fs = require('fs');
const dns = require('dns');
const net = require('net');

const STATUS_FILE = '/run/mgu-uplink/status.json';
const UPDATER_SOCK = '/dev/shm/mgu-updater/updater.sock';
const UPLINK_ID = 'mgu-uplink';

const USB = 'Easiest: plug your phone in by USB and turn on USB tethering (Android) or Personal Hotspot (iPhone). Nothing to set up.';
const WIFI = 'Over the phone\'s Wi-Fi hotspot instead: once, in MGU Store, Settings, Wi-Fi, choose Use Wi-Fi and pick your hotspot with its password. '
    + 'After that the car joins it by itself whenever it is on.';

/** The uplink's own state, or null while it does not run. */
function status(file) {
    try { const o = JSON.parse(fs.readFileSync(file || STATUS_FILE, 'utf8')); return o && typeof o === 'object' ? o : null; } catch (e) { return null; }
}

/**
 * One request to the Store's updater: resolves the first state (or error) that answers it, null when the updater is not
 * there or says nothing in time. req without rid gets one.
 */
function updater(req, o) {
    const opt = o || {}, sock = opt.sock || UPDATER_SOCK, wait = opt.waitMs || 8000;
    const rid = req.rid || ('g' + Date.now().toString(36));
    return new Promise((resolve) => {
        let done = false, buf = '';
        const c = net.connect(sock);
        const end = (v) => { if (done) return; done = true; clearTimeout(t); try { c.destroy(); } catch (e) { /* closed */ } resolve(v); };
        const t = setTimeout(() => end(null), wait);
        c.on('error', () => end(null));
        c.on('connect', () => {
            c.write(JSON.stringify({ op: 'hello', id: opt.app || 'p96', version: opt.version || '0' }) + '\n');
            c.write(JSON.stringify(Object.assign({}, req, { rid: rid })) + '\n');
        });
        c.on('data', (b) => {
            buf += b.toString('utf8');
            let k;
            while ((k = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, k); buf = buf.slice(k + 1);
                let m = null;
                try { m = JSON.parse(line); } catch (e) { continue; }
                if (m && m.rid === rid) return end(m);
            }
        });
    });
}

/** The uplink's row in the updater's state: { status, error, pendingReboot } or null. */
function uplinkRow(state) {
    const r = state && Array.isArray(state.components) ? state.components.find((c) => c && c.id === UPLINK_ID) : null;
    return r ? { status: r.status, error: r.error || null, pendingReboot: !!r.pendingReboot, busy: !!(state.busy && state.busy.id === UPLINK_ID) || !!r.queued } : null;
}

/** Asks the Store to install the uplink. Resolves { ok, text } in words for the driver. */
async function install(o) {
    const m = await updater({ op: 'install', id: UPLINK_ID }, o);
    if (!m) return { ok: false, text: 'The MGU Store did not answer. Open MGU Store, find Internet uplink under Head-unit tools and install it there.' };
    if (m.type === 'error') return { ok: false, text: 'The MGU Store did not install it: ' + String(m.error || 'no reason given').slice(0, 160) + '.' };
    const r = uplinkRow(m);
    if (r && r.error) return { ok: false, text: 'The MGU Store did not install it: ' + String(r.error).slice(0, 160) + '.' };
    return { ok: true, text: 'The MGU Store is installing Internet uplink. When it is done, restart the head unit once (MGU Store, Settings, '
        + 'Restart head unit). Then: ' + USB };
}

/**
 * Why an app has no internet, from the uplink's state: { title, text, install } (install: true when the uplink is not
 * there, so the dialog offers to install it).
 */
function why(file) {
    const st = status(file);
    if (!st) return { title: 'Internet uplink needed', install: true,
        text: 'The car\'s own connection is only for BMW. Garage apps go online through the MGU Store\'s Internet uplink, which is not on this car yet '
            + '(or waits for a restart of the head unit). Install it from here, restart the head unit once, then: ' + USB };
    const w = st.wifi && typeof st.wifi === 'object' ? st.wifi : null, err = (s) => (typeof s === 'string' && s ? s.slice(0, 160) : '');
    if (st.state === 'online') return { title: 'Online, but not for this app',
        text: 'The uplink is online, but this app is not on its list yet. Update or install the app again from the MGU Store, wait ten seconds and try again.' };
    if (st.state === 'trust-needed') return { title: 'Tap Trust on the iPhone', text: (err(st.error) || 'Tap Trust on the iPhone and enter its passcode') + '. Then try again.' };
    if (st.state === 'busy' || st.state === 'error' || (st.state === 'connecting' && st.device))
        return { title: 'Not connected yet', text: 'The uplink is setting up ' + ((st.device && st.device.name) || 'the connection') + (err(st.error) ? ': ' + err(st.error) : '') + '. Try again in a moment.' };
    if (w && (w.link === 'connecting' || w.link === 'connected')) return { title: 'Joining ' + (w.ssid || 'the hotspot'), text: 'The car is joining the hotspot' + (err(w.error) ? ': ' + err(w.error) : '') + '. Try again in a moment.' };
    if (w && w.enabled && Array.isArray(w.saved) && w.saved.length) return { title: 'No connection', text: 'The car knows ' + w.saved.slice(0, 3).join(', ')
        + ', but none is in range. Turn the phone\'s hotspot on and try again in a moment. Or: ' + USB };
    return { title: 'Phone not connected', text: USB + '\n\n' + WIFI };
}

/*
 * Names are looked up through the uplink's DNS servers (the lease's: the phone's), then through public ones over the same
 * uplink: a phone's tethering DNS may refuse (owner 2026-12-09 22:00, "ECONNREFUSED" with the phone connected), or stay
 * silent, and Node 8 waits 5 s a try and tries again before it gives up on one (F354). So one server is asked at a time;
 * a refusal moves on at once, a silence after DNS_STEP_MS asks the next one too (the silent one may still answer), and
 * after DNS_ALL_MS the lookup ends. "No such name" is final. An error says which step failed, so a person can tell the
 * name lookup from the server: e.step = 'name'.
 */
const PUBLIC_DNS = ['1.1.1.1', '8.8.8.8'];
const DNS_STEP_MS = 1500, DNS_ALL_MS = 6000;
const FINAL = ['ENOTFOUND', 'ENODATA'];

/** A lease's DNS entry: an address, or one with a port (127.0.0.1:5354, [::1]:5354), as setServers takes it (F340). */
function dnsServer(s) {
    if (typeof s !== 'string') return false;
    if (net.isIP(s)) return true;
    const m = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(s) || /^\[([0-9a-fA-F:.]+)\]:(\d{1,5})$/.exec(s);
    return !!m && net.isIP(m[1]) > 0 && +m[2] >= 1 && +m[2] <= 65535;
}

/** A lookup function for http(s).get's lookup option, through servers and then the public ones; o: { stepMs, allMs }. */
function lookupVia(servers, o) {
    const opt = o || {}, stepMs = opt.stepMs || DNS_STEP_MS, allMs = opt.allMs || DNS_ALL_MS;
    const own = (servers || []).filter(dnsServer);
    const order = own.concat(PUBLIC_DNS.filter((x) => own.indexOf(x) < 0));
    return (host, lo, cb) => {
        if (typeof lo === 'function') { cb = lo; lo = {}; }
        let i = 0, waiting = 0, done = false, first = null, stepT = null, allT = null;
        const asked = [];
        const end = (e, a) => {
            if (done) return;
            done = true; clearTimeout(stepT); clearTimeout(allT);
            asked.forEach((r) => { try { r.cancel(); } catch (x) { /* gone */ } });
            if (e) { e.step = 'name'; return cb(e); }
            // (newer Node asks for every address at once: all)
            if (lo && lo.all) cb(null, a.map((x) => ({ address: x, family: 4 }))); else cb(null, a[0], 4);
        };
        const next = () => {
            clearTimeout(stepT);
            if (done) return;
            if (i >= order.length) { if (!waiting) end(first || new Error('no address')); return; }
            const r = new dns.Resolver();
            try { r.setServers([order[i++]]); } catch (e) { first = first || e; return next(); }
            asked.push(r); waiting++;
            r.resolve4(host, (e, a) => {
                waiting--;
                if (done) return;
                if (!e && a && a.length) return end(null, a);
                first = first || e || new Error('no address');
                if (e && FINAL.indexOf(e.code) >= 0) return end(e);
                next();
            });
            stepT = setTimeout(next, stepMs);
        };
        allT = setTimeout(() => { const e = new Error('no answer from any DNS server'); e.code = 'ETIMEOUT'; end(first && first.code && first.code !== 'ECANCELLED' ? first : e); }, allMs);
        next();
    };
}

module.exports = { status, updater, uplinkRow, install, why, dnsServer, lookupVia, PUBLIC_DNS, DNS_STEP_MS, DNS_ALL_MS, STATUS_FILE, UPDATER_SOCK, UPLINK_ID };
