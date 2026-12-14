// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * stopsig.js - a stop from outside is written to the app's log before the app goes (I391). Without a handler Node
 * ends at once on SIGTERM or SIGINT and not even process 'exit' runs, so a stop for memory or by the Store left no
 * line at all. With it the app still ends at once, with the usual code (128 + the signal's number), and the 'exit'
 * line follows.
 *
 *   require('./stopsig').watch(process, (msg) => fileLog('WARN', msg));
 */

const SIGNALS = { SIGINT: 2, SIGTERM: 15 };

/** proc: process (or a stand in with on, exit, memoryUsage); note(msg): writes one log line. Never throws. */
function watch(proc, note) {
    Object.keys(SIGNALS).forEach((sig) => {
        try {
            proc.on(sig, () => {
                let rss = '';
                try { rss = ' rss=' + Math.round(proc.memoryUsage().rss / 1048576) + 'MB'; } catch (e) { /* no number */ }
                try { note('stopped by ' + sig + rss); } catch (e) { /* the log is best effort */ }
                proc.exit(128 + SIGNALS[sig]);
            });
        } catch (e) { /* a platform without this signal */ }
    });
}

module.exports = { watch, SIGNALS };
