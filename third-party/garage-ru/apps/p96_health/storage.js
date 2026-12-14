// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * How worn the head unit's own storage (its eMMC) is, read without root from the two files the kernel gives
 * every eMMC (I459, T551):
 *   - /sys/block/mmcblk0/device/life_time: two values "0x01 0x02", the wear of the two cell types A and B in tenths
 *     of the rated life (0x01 means 0 to 10% used ... 0x0A 90 to 100%, 0x0B past it; 0x00 means not given)
 *   - /sys/block/mmcblk0/device/pre_eol_info: the spare blocks, 0x01 normal, 0x02 warning (80% used), 0x03 urgent
 * As the JEDEC eMMC standard defines them. Shown only when the unit gives them, nothing guessed: a file that is
 * missing, unreadable or says "not defined" gives null. Never throws.
 *
 *   read(fsLike) -> { life: 1..11 | null, eol: 1..3 | null }   life: the higher of A and B
 *   line(s)      -> 'Head unit storage: 10 to 20% of its rated life used, spare blocks normal.' or ''
 */

const DIR = '/sys/block/mmcblk0/device';
const LIFE = DIR + '/life_time';
const EOL = DIR + '/pre_eol_info';

/** One value as the kernel prints it ("0x02" or "2"), within lo..hi, else null. */
function num(s, lo, hi) {
    const t = String(s == null ? '' : s).trim();
    if (!/^(0x[0-9a-fA-F]{1,2}|[0-9]{1,3})$/.test(t)) return null;
    const n = parseInt(t, t.startsWith('0x') ? 16 : 10);
    return n >= lo && n <= hi ? n : null;
}

/** life_time text -> the higher of the two given values (1..11), or null when neither is given. */
function lifeOf(text) {
    const parts = String(text == null ? '' : text).trim().split(/\s+/);
    if (parts.length < 1 || parts.length > 2) return null;
    const v = parts.map((p) => num(p, 1, 11)).filter((n) => n != null);
    return v.length ? Math.max.apply(null, v) : null;
}

function eolOf(text) { return num(text, 1, 3); }

function read(fsLike) {
    const fs = fsLike || require('fs');
    let life = null, eol = null;
    try { life = lifeOf(fs.readFileSync(LIFE, 'utf8')); } catch (e) { life = null; }
    try { eol = eolOf(fs.readFileSync(EOL, 'utf8')); } catch (e) { eol = null; }
    return { life: life, eol: eol };
}

const EOL_WORDS = { 1: 'spare blocks normal', 2: 'spare blocks running low', 3: 'spare blocks almost used up' };

function line(s) {
    if (!s || (s.life == null && s.eol == null)) return '';
    const parts = [];
    if (s.life != null) parts.push(s.life === 11 ? 'past its rated life' : (s.life - 1) * 10 + ' to ' + s.life * 10 + '% of its rated life used');
    if (s.eol != null) parts.push(EOL_WORDS[s.eol]);
    return 'Head unit storage: ' + parts.join(', ') + '.';
}

module.exports = { read, line, lifeOf, eolOf, LIFE, EOL };
