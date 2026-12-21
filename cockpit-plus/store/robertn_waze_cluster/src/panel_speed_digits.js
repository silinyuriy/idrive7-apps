// SPDX-License-Identifier: GPL-3.0-only
// Sport digits and rasterizer from Hyperionism, idrive7-cockpit-plus 0.9.29,
// bmw_font.js. Embedded sport digits and optional, read-only OEM digits.
'use strict';
const zlib = require('zlib');
const glyphCache = new Map(), GLYPH_CACHE_MAX = 96;
const EMPTY_ALPHA = new Uint8Array(0);

function parseTtf(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 64) return null;
    const numTables = buf.readUInt16BE(4);
    const tables = Object.create(null);
    for (let i = 0; i < numTables; i++) {
        const rec = 12 + i * 16;
        if (rec + 16 > buf.length) break;
        const tag = buf.toString('ascii', rec, rec + 4);
        tables[tag] = {
            off: buf.readUInt32BE(rec + 8),
            len: buf.readUInt32BE(rec + 12),
        };
    }
    if (!tables.head || !tables.hhea || !tables.hmtx || !tables.maxp || !tables.loca || !tables.glyf || !tables.cmap) {
        return null;
    }

    const headOff = tables.head.off;
    const unitsPerEm = buf.readUInt16BE(headOff + 18);
    if (unitsPerEm < 16 || unitsPerEm > 16384) return null;
    const indexToLocFormat = buf.readInt16BE(headOff + 50);

    const hheaOff = tables.hhea.off;
    const ascent = buf.readInt16BE(hheaOff + 4);
    const descent = buf.readInt16BE(hheaOff + 6);
    const numHMetrics = buf.readUInt16BE(hheaOff + 34);

    const numGlyphs = buf.readUInt16BE(tables.maxp.off + 4);

    // Parse cmap (prefer format 12 full Unicode, else format 4 BMP)
    const cmapBase = tables.cmap.off;
    const cmapNum = buf.readUInt16BE(cmapBase + 2);
    let fmt4Off = 0;
    let fmt12Off = 0;
    for (let i = 0; i < cmapNum; i++) {
        const rec = cmapBase + 4 + i * 8;
        const pid = buf.readUInt16BE(rec);
        const eid = buf.readUInt16BE(rec + 2);
        const subOff = cmapBase + buf.readUInt32BE(rec + 4);
        if (subOff + 4 > buf.length) continue;
        const fmt = buf.readUInt16BE(subOff);
        if (fmt === 12 && (pid === 3 || pid === 0)) fmt12Off = subOff;
        else if (fmt === 4 && (pid === 3 || pid === 0) && (!fmt4Off || (pid === 3 && eid === 1))) fmt4Off = subOff;
    }

    let cmapLookup = null;
    if (fmt12Off) {
        const nGroups = buf.readUInt32BE(fmt12Off + 12);
        const groupsOff = fmt12Off + 16;
        if (groupsOff + nGroups * 12 > buf.length) return null;
        cmapLookup = function (cp) {
            let lo = 0, hi = nGroups - 1;
            while (lo <= hi) {
                const mid = (lo + hi) >> 1;
                const gOff = groupsOff + mid * 12;
                const startCp = buf.readUInt32BE(gOff);
                if (cp < startCp) { hi = mid - 1; continue; }
                const endCp = buf.readUInt32BE(gOff + 4);
                if (cp > endCp) { lo = mid + 1; continue; }
                return (buf.readUInt32BE(gOff + 8) + (cp - startCp)) & 0xffff;
            }
            return 0;
        };
    } else if (fmt4Off) {
        const segCount = buf.readUInt16BE(fmt4Off + 6) >> 1;
        const endCodeOff = fmt4Off + 14;
        const startCodeOff = endCodeOff + segCount * 2 + 2;
        const idDeltaOff = startCodeOff + segCount * 2;
        const idRangeOff = idDeltaOff + segCount * 2;
        cmapLookup = function (cp) {
            if (cp > 0xffff) return 0;
            let lo = 0, hi = segCount - 1;
            while (lo <= hi) {
                const mid = (lo + hi) >> 1;
                const endCp = buf.readUInt16BE(endCodeOff + mid * 2);
                if (cp > endCp) { lo = mid + 1; continue; }
                const startCp = buf.readUInt16BE(startCodeOff + mid * 2);
                if (cp < startCp) { hi = mid - 1; continue; }
                const rangeOffset = buf.readUInt16BE(idRangeOff + mid * 2);
                const idDelta = buf.readInt16BE(idDeltaOff + mid * 2);
                if (rangeOffset === 0) return (cp + idDelta) & 0xffff;
                const glyphAddr = idRangeOff + mid * 2 + rangeOffset + (cp - startCp) * 2;
                if (glyphAddr + 2 > buf.length) return 0;
                const gid = buf.readUInt16BE(glyphAddr);
                return gid === 0 ? 0 : ((gid + idDelta) & 0xffff);
            }
            return 0;
        };
    } else {
        return null;
    }

    const hmtxOff = tables.hmtx.off;
    function advanceUnits(gid) {
        const idx = gid < numHMetrics ? gid : (numHMetrics - 1);
        return buf.readUInt16BE(hmtxOff + idx * 4);
    }

    const locaOff = tables.loca.off;
    const glyfBase = tables.glyf.off;
    function glyphSlice(gid) {
        if (gid < 0 || gid >= numGlyphs) return null;
        let g0, g1;
        if (indexToLocFormat === 0) {
            g0 = buf.readUInt16BE(locaOff + gid * 2) * 2;
            g1 = buf.readUInt16BE(locaOff + (gid + 1) * 2) * 2;
        } else {
            g0 = buf.readUInt32BE(locaOff + gid * 4);
            g1 = buf.readUInt32BE(locaOff + (gid + 1) * 4);
        }
        if (g1 <= g0 || glyfBase + g1 > buf.length) return null;
        return { off: glyfBase + g0, end: glyfBase + g1 };
    }

    function decodeContours(gid, depth) {
        if ((depth || 0) > 6) return [];
        const sl = glyphSlice(gid);
        if (!sl || sl.off + 10 > buf.length) return [];
        const nContours = buf.readInt16BE(sl.off);
        if (nContours === 0 || nContours > 64) return [];

        if (nContours > 0) {
            let p = sl.off + 10;
            const endPts = new Array(nContours);
            for (let i = 0; i < nContours; i++, p += 2) endPts[i] = buf.readUInt16BE(p);
            const numPts = endPts[nContours - 1] + 1;
            if (numPts > 1024 || endPts.some(x => x >= numPts)) return [];
            const insLen = buf.readUInt16BE(p);
            p += 2 + insLen;

            const flags = new Uint8Array(numPts);
            for (let i = 0; i < numPts; i++) {
                const fl = buf[p++];
                flags[i] = fl;
                if (fl & 0x08) {
                    const rep = buf[p++];
                    for (let r = 0; r < rep && i + 1 < numPts; r++) flags[++i] = fl;
                }
            }
            const xs = new Int16Array(numPts);
            let curX = 0;
            for (let i = 0; i < numPts; i++) {
                const fl = flags[i];
                if (fl & 0x02) {
                    const dx = buf[p++];
                    curX += (fl & 0x10) ? dx : -dx;
                } else if (!(fl & 0x10)) {
                    curX += buf.readInt16BE(p);
                    p += 2;
                }
                xs[i] = curX;
            }
            const ys = new Int16Array(numPts);
            let curY = 0;
            for (let i = 0; i < numPts; i++) {
                const fl = flags[i];
                if (fl & 0x04) {
                    const dy = buf[p++];
                    curY += (fl & 0x20) ? dy : -dy;
                } else if (!(fl & 0x20)) {
                    curY += buf.readInt16BE(p);
                    p += 2;
                }
                ys[i] = curY;
            }

            const contours = [];
            let start = 0;
            for (let c = 0; c < nContours; c++) {
                const end = endPts[c];
                const pts = [];
                for (let i = start; i <= end; i++) {
                    pts.push({ x: xs[i], y: ys[i], on: Boolean(flags[i] & 0x01) });
                }
                contours.push(pts);
                start = end + 1;
            }
            return contours;
        }

        return []; // Non-simple glyphs use the bundled fallback.
    }

    return { unitsPerEm, numGlyphs, ascent, descent, cmapLookup, advanceUnits, decodeContours };
}

function flattenContourToEdges(rawPts, scale, emboldenHalfPx, skewRatio, xStretch) {
    const n = rawPts.length;
    if (n < 2) return [];
    const skew = typeof skewRatio === 'number' && isFinite(skewRatio) ? skewRatio : 0;
    const xSc = typeof xStretch === 'number' && isFinite(xStretch) && xStretch > 0 ? xStretch : 1;
    // Expand implicit on-curve midpoints between consecutive off-curve control points
    const closed = [];
    for (let i = 0; i < n; i++) {
        const cur = rawPts[i];
        const nxt = rawPts[(i + 1) % n];
        closed.push(cur);
        if (!cur.on && !nxt.on) {
            closed.push({ x: (cur.x + nxt.x) * 0.5, y: (cur.y + nxt.y) * 0.5, on: true });
        }
    }
    // Ensure contour starts at an on-curve point
    let firstOn = 0;
    while (firstOn < closed.length && !closed[firstOn].on) firstOn++;
    let ordered;
    if (firstOn === closed.length) {
        const mid = { x: (closed[0].x + closed[1].x) * 0.5, y: (closed[0].y + closed[1].y) * 0.5, on: true };
        ordered = [mid].concat(closed);
    } else if (firstOn > 0) {
        ordered = closed.slice(firstOn).concat(closed.slice(0, firstOn));
    } else {
        ordered = closed;
    }

    // Screen space: x right, y down (baseline at y = 0); positive uy is higher up -> skew > 0 slants top right!
    const poly = [];
    const pushPt = (ux, uy) => {
        poly.push([ux * scale * xSc + uy * scale * skew + emboldenHalfPx, -uy * scale]);
    };

    let idx = 0;
    const len = ordered.length;
    pushPt(ordered[0].x, ordered[0].y);
    while (idx < len) {
        const p0 = ordered[idx];
        const p1 = ordered[(idx + 1) % len];
        if (p1.on) {
            pushPt(p1.x, p1.y);
            idx += 1;
        } else {
            const p2 = ordered[(idx + 2) % len];
            const x0 = p0.x * scale * xSc + p0.y * scale * skew + emboldenHalfPx, y0 = -p0.y * scale;
            const cx = p1.x * scale * xSc + p1.y * scale * skew + emboldenHalfPx, cy = -p1.y * scale;
            const x2 = p2.x * scale * xSc + p2.y * scale * skew + emboldenHalfPx, y2 = -p2.y * scale;
            const chord = Math.hypot(x2 - x0, y2 - y0) + Math.hypot(cx - x0, cy - y0);
            const steps = Math.max(2, Math.min(12, Math.ceil(chord / 2.5)));
            for (let s = 1; s <= steps; s++) {
                const t = s / steps;
                const mt = 1 - t;
                poly.push([
                    mt * mt * x0 + 2 * mt * t * cx + t * t * x2,
                    mt * mt * y0 + 2 * mt * t * cy + t * t * y2,
                ]);
            }
            idx += 2;
        }
    }

    const edges = [];
    for (let i = 0; i < poly.length - 1; i++) {
        const a = poly[i], b = poly[i + 1];
        if (Math.abs(a[1] - b[1]) < 1e-6) continue;
        edges.push([a[0], a[1], b[0], b[1]]);
    }
    return edges;
}

function rasterizeGlyph(ttf, cp, pxSize, emboldenRatio, skewRatio, xStretch) {
    const gid = ttf.cmapLookup(cp);
    const scale = pxSize / ttf.unitsPerEm;
    const embPx = emboldenRatio ? (pxSize * emboldenRatio) : 0;
    const xSc = typeof xStretch === 'number' && isFinite(xStretch) && xStretch > 0 ? xStretch : 1;
    const skewPad = (skewRatio && skewRatio > 0) ? (pxSize * skewRatio * 0.45) : 0;
    const adv = ttf.advanceUnits(gid) * scale * xSc + embPx + (skewRatio ? pxSize * 0.04 : 0);
    const contours = gid ? ttf.decodeContours(gid, 0) : [];
    if (!contours.length) {
        return { w: 0, h: 0, ox: 0, oy: 0, adv, bmp: null };
    }

    const allEdges = [];
    for (let i = 0; i < contours.length; i++) {
        const es = flattenContourToEdges(contours[i], scale, 0, skewRatio, xSc);
        for (let j = 0; j < es.length; j++) allEdges.push(es[j]);
    }
    if (!allEdges.length) {
        return { w: 0, h: 0, ox: 0, oy: 0, adv, bmp: null };
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < allEdges.length; i++) {
        const e = allEdges[i];
        if (e[0] < minX) minX = e[0];
        if (e[2] < minX) minX = e[2];
        if (e[0] > maxX) maxX = e[0];
        if (e[2] > maxX) maxX = e[2];
        if (e[1] < minY) minY = e[1];
        if (e[3] < minY) minY = e[3];
        if (e[1] > maxY) maxY = e[1];
        if (e[3] > maxY) maxY = e[3];
    }

    const ox = Math.floor(minX);
    const oy = Math.floor(minY);
    const extraW = (embPx > 0 ? Math.ceil(embPx) + 1 : 0) + (skewPad > 0 ? 1 : 0);
    const w = Math.max(1, Math.ceil(maxX) - ox + extraW);
    const h = Math.max(1, Math.ceil(maxY) - oy);
    if (!(w <= pxSize * 2 && h <= pxSize * 2 && adv > 0 && adv <= pxSize * 2)) {
        return { w: 0, h: 0, ox: 0, oy: 0, adv: 0, bmp: null };
    }
    const SUB_Y = 4;
    const SUB_X = 4;
    const covBuf = new Float32Array(w * h);

    for (let py = 0; py < h; py++) {
        for (let sy = 0; sy < SUB_Y; sy++) {
            const scanY = oy + py + (sy + 0.5) / SUB_Y;
            const xings = [];
            for (let i = 0; i < allEdges.length; i++) {
                const e = allEdges[i];
                const y0 = e[1], y1 = e[3];
                if ((y0 <= scanY && y1 > scanY) || (y1 <= scanY && y0 > scanY)) {
                    const dir = y1 > y0 ? 1 : -1;
                    const ix = e[0] + ((scanY - y0) / (y1 - y0)) * (e[2] - e[0]);
                    xings.push({ x: ix, dir });
                }
            }
            if (!xings.length) continue;
            xings.sort((a, b) => a.x - b.x);

            // Non-zero winding intervals
            let wind = 0;
            let spanStart = 0;
            for (let i = 0; i < xings.length; i++) {
                const prev = wind;
                wind += xings[i].dir;
                if (prev === 0 && wind !== 0) {
                    spanStart = xings[i].x;
                } else if (prev !== 0 && wind === 0) {
                    const xA = spanStart - ox;
                    const xB = xings[i].x - ox + embPx;
                    const p0 = Math.max(0, Math.floor(xA));
                    const p1 = Math.min(w - 1, Math.floor(xB));
                    for (let px = p0; px <= p1; px++) {
                        let hit = 0;
                        for (let sx = 0; sx < SUB_X; sx++) {
                            const sampleX = px + (sx + 0.5) / SUB_X;
                            if (sampleX >= xA && sampleX <= xB) hit++;
                        }
                        if (hit > 0) covBuf[py * w + px] += hit / (SUB_X * SUB_Y);
                    }
                }
            }
        }
    }

    const bmp = new Uint8Array(w * h);
    for (let i = 0; i < bmp.length; i++) {
        bmp[i] = Math.min(255, Math.round(covBuf[i] * 255));
    }
    return { w, h, ox, oy, adv, bmp };
}

const SPORT_FONT_B64 = 'nZbLqiQ3DIZfJdRah1hXy/0qRS8GAgmEQDZZDfPuQb5INZyBkNl9NCr716+L++v1z/XC1hpcXw78dr0+OOD36/X1atfr7jzgvm9EBTUEfMONOEBHgxZsAkZj8eDJEWNDikkAyRfjgLHCtSvYOkXFAiNAdNEb7psbgbLO30kcUBcL9+KBO+b9fsOF1+tmt5BMqudQSwod2pYWbSCjV8DKjtnAeJwDaXqAcaA4l5zxkOYMoivXUYjYwXgLcCtmB/IlgXgUE2ZW6pRspBDWTm5pFLZMqtsxUui4K5aeOwH7+l4MN8/kOJJrOpMjBW7LDefEYSCNtuterD3T74WjVdGtWH2kGHXNBpCWDYBUeR2KtjlVbrx56pbrddtoszGp5z0czbOZBIFs/+4jWVhBx86iUenlh95e8aZaLATYZcWYFWtqZivsFRH+bBTP81AGWMustMbtuw43AibLUm5EaqC7LTw86I/B2+yYpflullxBCHedHkz+6LqfGNqwMXt12LNkVnNk/TlHUtwHyBkS9eLW/3/Tz+k7tY3pmxxbhcyAc6u0x1Z5sOqOmeJ79Bv5FN+0PKWRwiTrLlhOcwVHrU9C6Jvn6R7WSPu0ZmeBz5rV+UWu2XPS0OJnxaj95JqNXXaGvD849920sLfcEN8v5gfbiZlJjln/tWqkxqu3mgZ6bI/nJsHx6MTaHr22h+T2qDKEjJSV2yPEj/5oOQK2PZjGxd6fr8rH9bpFpvjYniTbFEpUB5b9bWub57d/Ru+0+SJx1N1lG91Amu0vFGTvJENLZunAeNLxXCyS80CKgL5z4R+4gGRg24Zxbp+6/oqCrB3a4yX0fX90176SykxziGf1vLjJktE0avPxyAgKVw8jf1Y4HESXJ923jCnw1/mUz6HjuGaniX3AnpBo4kXUxg6Yn/4RnnP/5PmoPHX0Yh4/8JaHlnJvxf/lM8a+KqP/DjE213q0dF7qCLgXdTw4iLSa2Rjc84Hs54GsKW6Sntcfm1D1gZq6kjHuVN7K8Dgcc49UScVjJX0nTslCfcfMXH6Zzdzgfr+/ffsX';
let sportTtf = null;
let sportTried = false;

function loadSportVectorTtf() {
    if (sportTried) return sportTtf;
    sportTried = true;
    try {
        const raw = zlib.inflateRawSync(Buffer.from(SPORT_FONT_B64, 'base64')).toString('utf8');
        const obj = JSON.parse(raw);
        if (!obj || !obj.g) return null;
        const map = Object.create(null);
        const keys = Object.keys(obj.g);
        for (let i = 0; i < keys.length; i++) {
            const ch = keys[i];
            const cp = ch.charCodeAt(0);
            const entry = obj.g[ch];
            const adv = Number(entry[0]) || 0;
            const rawCs = Array.isArray(entry[1]) ? entry[1] : [];
            const contours = rawCs.map((c) => c.map((p) => ({ x: p[0], y: p[1], on: Boolean(p[2]) })));
            map[cp] = { adv, contours };
        }
        sportTtf = {
            unitsPerEm: Number(obj.u) || 1000,
            numGlyphs: keys.length,
            ascent: Number(obj.a) || 1000,
            descent: typeof obj.d === 'number' ? obj.d : -300,
            cmapLookup(cp) {
                return Object.prototype.hasOwnProperty.call(map, cp) ? cp : 0;
            },
            advanceUnits(gid) {
                return map[gid] ? map[gid].adv : 0;
            },
            decodeContours(gid) {
                return map[gid] ? map[gid].contours : [];
            },
        };
    } catch (e) {
        sportTtf = null;
    }
    return sportTtf;
}

function getOrRasterizeGlyph(ttf, fontTag, pxSize, emb, cp, skewRatio, xStretch) {
    const key = fontTag + ':' + pxSize + ':' + cp;
    const hit = glyphCache.get(key);
    if (hit !== undefined) return hit;

    const g = rasterizeGlyph(ttf, cp, pxSize, emb, skewRatio || 0, xStretch || 1);
    const scale = pxSize / ttf.unitsPerEm;
    const entry = {
        font: {
            size: pxSize,
            ascent: Math.round(ttf.ascent * scale),
            descent: Math.round(-ttf.descent * scale),
            atlasW: g.w,
            atlasH: g.h,
            alpha: g.bmp || EMPTY_ALPHA,
        },
        g: [0, 0, g.w, g.h, g.ox, g.oy, Math.round(g.adv * 100) / 100],
    };
    glyphCache.set(key, entry);
    if (glyphCache.size > GLYPH_CACHE_MAX) {
        const oldest = glyphCache.keys().next().value;
        glyphCache.delete(oldest);
    }
    return entry;
}

function digit(cp, size) {
    const ttf = loadSportVectorTtf();
    if (!ttf || !ttf.cmapLookup(cp)) return null;
    return getOrRasterizeGlyph(ttf, 'sport', size, 0, cp, 0, 1);
}
// As in Cockpit+, classic digits are read from the unit if available.
// No discovery, downloads, copying, user-supplied paths or persistent cache.
let classicFont;
function classic(cp, size) {
    if (cp < 48 || cp > 57) return null;
    try {
        if (classicFont === undefined) {
            classicFont = null;
            const fs = require('fs');
            const file = '/mnt/dataro/dataro2/hmi/common/font/BMWTARG.ttf';
            const st = fs.statSync(file);
            if (!st.isFile() || st.size > 4194304) return null;
            classicFont = parseTtf(fs.readFileSync(file));
        }
        if (!classicFont || !classicFont.cmapLookup(cp)) return null;
        const glyph = getOrRasterizeGlyph(classicFont, 'classic', size, 0.008, cp, 0, 1);
        return glyph.g[2] && glyph.g[3] && glyph.g[6] ? glyph : null;
    } catch (_) {
        classicFont = null;
        return null;
    }
}
module.exports = { digit, classic };
