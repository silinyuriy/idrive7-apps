// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * mapsig.js - the speed limit map list (maps.json on the release `maps`) is signed with our own key, so a list from
 * anywhere else is never taken, whatever the TLS check let through (F338). speedmaps.yml signs the exact bytes it
 * uploads and puts the signature beside them as maps.json.sig: ECDSA P-256 over SHA-256, DER, in base64.
 * The list names each pack's sha256, so a checked list also checks the pack. Node 8 compatible.
 *
 *   const sig = require('lib/mapsig');
 *   sig.verify(listBytes, sigText)   true only when sigText is our signature of exactly these bytes
 */
const crypto = require('crypto');

const PUBLIC_KEY = [
    '-----BEGIN PUBLIC KEY-----',
    'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE0Ot7Ght7sCRyUzFRY2MjB661VQA8',
    'EzynXurtmt3zentVglWdH+5ROQI8l3VNH14AeBVPXH1SvnWBxsJhu6jIFQ==',
    '-----END PUBLIC KEY-----',
    ''
].join('\n');

const SIG_FILE = 'maps.json.sig';
const MAX_SIG = 200;

/** Is sigText (base64, spaces and line ends allowed) our signature of bytes (a Buffer or a string)? Never throws. */
function verify(bytes, sigText, key) {
    try {
        if (bytes == null || typeof sigText !== 'string') return false;
        const b64 = sigText.replace(/\s+/g, '');
        if (!b64 || b64.length > MAX_SIG || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return false;
        const v = crypto.createVerify('SHA256');
        v.update(typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : bytes);
        return v.verify(key || PUBLIC_KEY, b64, 'base64') === true;
    } catch (e) {
        return false;
    }
}

/** The signature of bytes with a private key (PEM), in base64: speedmaps.yml and the tests. */
function sign(bytes, privateKey) {
    const s = crypto.createSign('SHA256');
    s.update(typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : bytes);
    return s.sign(privateKey, 'base64');
}

module.exports = { verify, sign, PUBLIC_KEY, SIG_FILE };
