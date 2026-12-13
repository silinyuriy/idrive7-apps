// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * A car that never says its vehicle state (F316): without it Lights could never tell the car is locked and left, so the
 * colour would be written again every 40 s and the body unit might not sleep. Such a car counts as left once it has not
 * driven and nobody has used the app for SILENT_MS. A car that says its state is judged by its state alone.
 *
 *   const s = new Silent(now);
 *   s.use(now)      the car drives, the app is on the screen or a show runs
 *   s.left(now)     true after SILENT_MS without use
 */
const SILENT_MS = 15 * 60000;

class Silent {
    constructor(now) { this.at = now; }
    use(now) { this.at = now; }
    left(now) {
        if (now < this.at) this.at = now;          // the clock was set back: counted from now
        return now - this.at >= SILENT_MS;
    }
}

module.exports = { Silent, SILENT_MS };
