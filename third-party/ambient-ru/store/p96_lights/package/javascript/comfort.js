// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * comfort.js: is another tool colouring the cabin? The Comfort tool (behind IterioDev's Ambient Light and Seats apps) writes
 * the same light modules as Lights, so with both on the cabin jumps between two colours.
 *
 * colouring(fs) -> true while that tool runs (its socket is there) and its own colour or its drive mode colours are on.
 * Only files are looked at. Never connect to the socket: a client coming or going makes the tool act on the seats.
 * Running with settings that cannot be read counts as on; no settings file yet: off.
 */
const SOCKET = '/run/iteriodev-comfort/ctl.sock', DATA = '/var/opt/iteriodev-comfort/data.json';

function colouring(fs) {
    try { if (!fs.existsSync(SOCKET)) return false; } catch (e) { return false; }
    let text;
    try { text = fs.readFileSync(DATA, 'utf8'); } catch (e) { return e.code !== 'ENOENT'; }
    try {
        const a = JSON.parse(text).ambient;
        return !!(a && (a.on || (a.modes && a.modes.on)));
    } catch (e) { return true; }
}

module.exports = { colouring, SOCKET, DATA };
