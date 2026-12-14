// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * durable.js - a saved file survives a power cut (F215). The head unit sends no stop when the car switches off (F204),
 * so a file written a moment before may still sit in the page cache: renamed but empty or old after the cut.
 *
 *   writeWhole(file, data, opts)   data to file.<pid>.tmp, flushed to the disk (fsync), renamed over file, then the
 *                                  folder flushed so the rename itself is kept. opts: { mode, fs }
 *
 * A reader never sees half a file (the rename) and after the call the new file is on the disk. A file system that
 * cannot flush (a host preview, a fake fs in a test) still gets the temp file and the rename. Node 8.
 */
const nodeFs = require('fs');
const path = require('path');

function flushDir(fs, dir) {
    let fd = null;
    try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); } catch (e) { /* a folder cannot be flushed here: the file is */ }
    finally { if (fd !== null) try { fs.closeSync(fd); } catch (e) { /* closed */ } }
}

function writeWhole(file, data, opts) {
    const o = opts || {}, fs = o.fs || nodeFs;
    const tmp = file + '.' + process.pid + '.tmp';
    if (typeof fs.openSync !== 'function' || typeof fs.fsyncSync !== 'function') {
        fs.writeFileSync(tmp, data, o.mode != null ? { mode: o.mode } : undefined);
        if (o.mode != null && typeof fs.chmodSync === 'function') try { fs.chmodSync(tmp, o.mode); } catch (e) { /* the umask's mode stays */ }
        fs.renameSync(tmp, file);
        return;
    }
    const fd = fs.openSync(tmp, 'w', o.mode != null ? o.mode : 0o666);
    try {
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
        let at = 0;
        while (at < buf.length) at += fs.writeSync(fd, buf, at, buf.length - at);
        fs.fsyncSync(fd);
    } catch (e) {
        try { fs.closeSync(fd); } catch (x) { /* closed */ }
        try { fs.unlinkSync(tmp); } catch (x) { /* gone */ }
        throw e;
    }
    fs.closeSync(fd);
    if (o.mode != null) try { fs.chmodSync(tmp, o.mode); } catch (e) { /* the umask's mode stays */ }
    fs.renameSync(tmp, file);
    flushDir(fs, path.dirname(file));
}

module.exports = { writeWhole };
