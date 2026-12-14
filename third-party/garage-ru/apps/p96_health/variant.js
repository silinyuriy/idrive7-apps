// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Which cluster and which head unit this car has, read without root (I146, T206):
 *   - the cluster type is the one file name in /run/variant/kombi (high_4_1, ic_box_high, ic_box_mid, high_35up,
 *     mid_35up_apix; nicht_aktiv means no cluster variant is set)
 *   - the head unit variant is hwvariant= on /proc/cmdline (HIGH, MID, "HIGH F" ...)
 * Shown as the unit names them, nothing guessed: a file that is missing or unreadable gives null. Never throws.
 *
 *   read(fsLike) -> { cluster: 'high_4_1' | null, headUnit: 'HIGH' | null }
 *   line(v)      -> 'Head unit variant HIGH, cluster variant high_4_1.' or '' when neither is known
 */

const KOMBI_DIR = '/run/variant/kombi';
const CMDLINE = '/proc/cmdline';

/** A name fit to show: letters, digits, _ - . and single spaces, at most 32 characters. */
function clean(s) {
    const t = String(s == null ? '' : s).trim();
    return /^[A-Za-z0-9_.-]+( [A-Za-z0-9_.-]+)*$/.test(t) && t.length <= 32 ? t : null;
}

function clusterOf(names) {
    const list = (names || []).filter((n) => n && n[0] !== '.');
    if (list.length !== 1) return null;          // none, or more than one: not the one-file layout we know
    const n = clean(list[0]);
    return n && n !== 'nicht_aktiv' ? n : null;
}

function headUnitOf(cmdline) {
    const m = /(?:^|\s)hwvariant=(?:"([^"]*)"|(\S+))/.exec(String(cmdline || ''));
    return m ? clean(m[1] != null ? m[1] : m[2]) : null;
}

function read(fsLike) {
    const fs = fsLike || require('fs');
    let cluster = null, headUnit = null;
    try { cluster = clusterOf(fs.readdirSync(KOMBI_DIR)); } catch (e) { cluster = null; }
    try { headUnit = headUnitOf(fs.readFileSync(CMDLINE, 'utf8')); } catch (e) { headUnit = null; }
    return { cluster: cluster, headUnit: headUnit };
}

function line(v) {
    if (!v || (!v.headUnit && !v.cluster)) return '';
    const parts = [];
    if (v.headUnit) parts.push('head unit variant ' + v.headUnit);
    if (v.cluster) parts.push('cluster variant ' + v.cluster);
    const s = parts.join(', ');
    return s[0].toUpperCase() + s.slice(1) + '.';
}

module.exports = { read, line, clusterOf, headUnitOf, KOMBI_DIR, CMDLINE };
