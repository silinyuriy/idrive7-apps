// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * The head unit's own network addresses, for people who reach it over SSH (I459, T551, Q62): every IPv4 address the
 * unit lists for itself, with the interface it is on, as the system gives them (os.networkInterfaces), no root and
 * no request to anything. Shown on the Share page only, never written into the report or its QR code: an address is
 * of use only to someone at the car. Nothing guessed: a unit that lists none gives an empty list. Never throws.
 *
 *   list(ifaces)  -> [{ name: 'wlan0', address: '192.168.1.20' }]   at most MAX, loopback left out
 *   line(list)    -> 'Head unit IP for SSH: wlan0 192.168.1.20, eth0 160.48.199.16' or ''
 */

const MAX = 3;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
// an interface name as Linux gives it; anything else is not drawn
const NAME = /^[A-Za-z0-9_.:-]{1,15}$/;

function list(ifaces) {
    let all = ifaces;
    if (!all) {
        try { all = require('os').networkInterfaces(); } catch (e) { all = null; }
    }
    const out = [];
    if (!all || typeof all !== 'object') return out;
    Object.keys(all).forEach((name) => {
        const addrs = Array.isArray(all[name]) ? all[name] : [];
        addrs.forEach((a) => {
            if (out.length >= MAX || !a || a.internal) return;
            if (a.family !== 'IPv4' && a.family !== 4) return;
            const ip = String(a.address || '');
            if (!IPV4.test(ip) || /^127\./.test(ip) || ip === '0.0.0.0') return;
            if (!NAME.test(name)) return;
            if (out.some((o) => o.address === ip)) return;
            out.push({ name: name, address: ip });
        });
    });
    return out;
}

function line(l) {
    if (!Array.isArray(l) || !l.length) return '';
    return 'Head unit IP for SSH: ' + l.map((o) => o.name + ' ' + o.address).join(', ');
}

module.exports = { list, line, MAX };
