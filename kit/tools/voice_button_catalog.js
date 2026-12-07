#!/usr/bin/env node
'use strict';
// Read-only metadata discovery, on Node 8 or desktop. Never opens a CAN,
// SOME/IP or diagnostic connection. Reports schema, not live button values.
const fs = require('fs');
const DEFAULT = '/etc/oap/someip/someip-interfaces.json';
const VOICE = /voice|speech|sds|sprach|ptt|push.?to.?talk|microphon/i;
const INPUT = /button|key|switch|press|control.?element|steering.?wheel|multifunction|mfl|bedien|taste/i;
const WHEEL = /steering.?wheel|multifunction|mfl|lenkrad/i;
function signature(db, ref, seen, depth) {
    if (typeof ref !== 'string' || seen.indexOf(ref) >= 0 || depth > 7) return [];
    const d = db.datatypes[ref];
    if (!d || typeof d !== 'object') return [ref];
    const next = seen.concat(ref), result = [ref];
    if (d.items && typeof d.items === 'object') result.push(...Object.keys(d.items));
    for (const m of Array.isArray(d.members) ? d.members : []) {
        if (typeof m.name === 'string') result.push(m.name);
        result.push(...signature(db, m.dataRef, next, depth + 1));
    }
    for (const name of ['dataRef','elementDataRef','baseType','extends']) {
        result.push(...signature(db, d[name], next, depth + 1));
    }
    return result;
}
function types(db, def) {
    const refs = [def.dataRef, def.typeRef, def.elementDataRef];
    // Broadcast parameter structures can use named parameter maps or arrays.
    for (const key of ['parameters','arguments','members']) {
        const p = def[key];
        if (!p || typeof p !== 'object') continue;
        for (const k of Object.keys(p)) {
            const v = p[k];
            if (v && typeof v === 'object') refs.push(v.dataRef, v.typeRef);
        }
    }
    return Array.from(new Set([].concat(...refs.map(r => signature(db, r, [], 0)))));
}
function identifier(v) {
    // Limit output to wire identifiers. Never copy arbitrary configuration.
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 65535) return v;
    if (typeof v === 'string' && /^(?:0x[0-9a-f]{1,4}|[0-9]{1,5})$/i.test(v)) return v;
    return null;
}
function candidates(db) {
    if (!db || !db.interfaces || !db.datatypes) throw Error('Expected BMW catalog interfaces and datatypes');
    const rows = [];
    for (const name of Object.keys(db.interfaces).sort()) {
        const iface = db.interfaces[name];
        if (!iface || typeof iface !== 'object') continue;
        for (const kind of ['fields','events','methods']) {
            const group = iface[kind] || {};
            for (const field of Object.keys(group).sort()) {
                const f = group[field];
                if (!f || typeof f !== 'object') continue;
                const symbols = types(db,f);
                const combined = [name,field].concat(symbols).join(' ');
                const voice = VOICE.test(combined), wheel = WHEEL.test(combined);
                if (!(voice && INPUT.test(combined)) && !(wheel && INPUT.test(combined))) continue;
                const evidence = voice && wheel ? 'voice-and-wheel-candidate' :
                    voice ? 'voice-input-candidate' : 'wheel-input-candidate';
                rows.push({interface:name, serviceId:identifier(iface.serviceId), kind, field,
                    id:identifier(f.id), getterId:identifier(f.getter && f.getter.id),
                    notifierId:identifier(f.notifier && f.notifier.id),
                    setterId:identifier(f.setter && f.setter.id),
                    symbols:symbols.filter(s => /^[A-Za-z0-9_.:-]{1,160}$/.test(s)).slice(0,120), evidence});
            }
        }
    }
    return rows;
}
if (require.main === module) {
    try {
        const db = JSON.parse(fs.readFileSync(process.argv[2] || DEFAULT,'utf8'));
        process.stdout.write(JSON.stringify({schema:1,readOnly:true, candidates:candidates(db)},null,2)+'\n');
    } catch (e) { process.stderr.write('voice-button catalog: '+e.message+'\n'); process.exitCode=1; }
}
module.exports = {candidates, signature};
