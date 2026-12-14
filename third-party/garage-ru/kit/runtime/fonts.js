'use strict';
/**
 * fonts.js - loads the pre-baked glyph atlases (kit/runtime/fonts/*.json,
 * made by kit/tools/bake_fonts.py) and picks the best size for a request.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const DIR = path.join(__dirname, 'fonts');
const families = Object.create(null);

function family(name) {
    if (families[name] !== undefined) return families[name];
    let fam = null;
    try {
        const j = JSON.parse(fs.readFileSync(path.join(DIR, name + '.json'), 'utf8'));
        fam = j.sizes.map((s) => ({
            size: s.size, ascent: s.ascent, descent: s.descent, atlasW: s.atlasW, atlasH: s.atlasH,
            glyphs: s.glyphs, _alpha: s.alpha, alpha: null, family: name, cacheKey: j.cacheKey || '',
        }));
    } catch (e) { fam = null; }
    families[name] = fam;
    return fam;
}

/** True when every character of text has a glyph in this baked size (the biggest sizes hold only numbers). */
function covers(f, text) {
    for (const ch of text) { const cp = ch.codePointAt(0); const s = f.glyphs[cp] ? cp : standIn(cp); if (s == null || !f.glyphs[s]) return false; }
    return true;
}

/**
 * Smallest baked size >= requested (downscaling looks better), else largest. With text: only sizes that have all of
 * its glyphs (iDrive 8 draws the page about 1.4 times bigger, and a word at 42 px then asked for the 110 px size,
 * which has digits only: "Open" came out as "Op"); none has them all, then as before.
 */
function get(name, size, text) {
    // Shared supplemental atlases avoid duplicating glyphs in every numeric size.
    if (text && /[\u1100-\u11ff\u3130-\u318f\ua960-\ua97f\uac00-\ud7ff]/.test(text)) name = 'korean';
    else if (text && /[\u3000-\u9fff\uff00-\uffef]/.test(text)) name = 'cjk';
    else if (text && /[\u0400-\u04ff]/.test(text)) name = 'cyrillic';
    const fam = family(name) || family('label');
    if (!fam) return null;
    let best = null;
    for (const f of fam) if (f.size >= size && (!best || f.size < best.size)) best = f;
    if (!best) best = fam[fam.length - 1];
    if (text && !covers(best, String(text))) {
        let up = null, down = null;
        for (const f of fam) {
            if (!covers(f, String(text))) continue;
            if (f.size >= size && (!up || f.size < up.size)) up = f;
            if (!down || f.size > down.size) down = f;
        }
        best = up || down || best;
    }
    if (!best.alpha) best.alpha = zlib.inflateSync(Buffer.from(best._alpha, 'base64'));
    return best;
}

/*
 * GPU pieces of a tall atlas. The renderer keeps every app's atlases in one shared texture of two
 * 1024 x 4096 columns, first come first served, until it restarts. The Korean atlas (1024 x 2976)
 * needs one stretch of 2976 rows; once the English atlases of the apps running before it (HUD,
 * cluster, numbers) took more than 1120 rows of each column, it no longer fitted and every app's
 * Hangul was blank ("glyph atlas texture full") while Latin text still showed. Pieces of at most
 * PIECE_H rows fit in the gaps. Each piece is its own atlas (its own id, the same for every app
 * with this font file); the software path and measuring keep the whole atlas.
 */
const PIECE_H = 512;

function pieces(f) {
    if (f._pieces !== undefined) return f._pieces;
    if (!(f.atlasH > PIECE_H)) return (f._pieces = null);
    if (!f.alpha) f.alpha = zlib.inflateSync(Buffer.from(f._alpha, 'base64'));
    const drawn = Object.keys(f.glyphs).filter((k) => f.glyphs[k][2] && f.glyphs[k][3])
        .sort((a, b) => f.glyphs[a][1] - f.glyphs[b][1]);
    const list = [], of = Object.create(null);
    let cur = null;
    for (const k of drawn) {
        const g = f.glyphs[k];
        if (!cur || g[1] + g[3] > cur.y0 + PIECE_H) { cur = { y0: g[1], y1: g[1] + g[3] }; list.push(cur); }
        if (g[1] + g[3] > cur.y1) cur.y1 = g[1] + g[3];
        of[k] = list.length - 1;
    }
    f._pieceOf = of;
    f._pieces = list.map((p, i) => ({
        size: f.size, ascent: f.ascent, descent: f.descent, atlasW: f.atlasW, atlasH: p.y1 - p.y0,
        glyphs: f.glyphs, alpha: f.alpha.subarray(p.y0 * f.atlasW, p.y1 * f.atlasW), family: f.family,
        // the index before other characters: atlasId() sets the lowest bit, so keys ending in .0 / .1 met
        cacheKey: (f.cacheKey || '') + '/piece' + i + 'of' + list.length + 'x' + PIECE_H, y0: p.y0,
    }));
    return f._pieces;
}

/** The piece of f's atlas with glyph cp (f itself when f is short enough); its rows start at .y0. */
function piece(f, cp) {
    const p = pieces(f);
    if (!p) return f;
    const i = f._pieceOf[cp];
    return i === undefined ? f : p[i];
}

/** Whether a family's atlas is there (get() falls back to 'label' for one that isn't). */
function has(name) { return !!family(name); }

/*
 * A character's glyph: the baked one, else its plain stand-in (mgu-store PR 214: curly quotes, the no-break space and
 * hyphens drew as '?' where the font has no glyph for them), else '?'.
 */
const STAND_IN = { 0x2018: 39, 0x2019: 39, 0x201A: 44, 0x201C: 34, 0x201D: 34, 0x201E: 34, 0x00A0: 32, 0x202F: 32, 0x2009: 32, 0x2010: 45, 0x2011: 45, 0x2212: 45,
    0x0218: 83, 0x0219: 115, 0x021A: 84, 0x021B: 116 };
/*
 * An accented Latin letter the font lacks draws as its base letter (a road name "Königstraße" came out "K?nigstra?e",
 * F339): one character per code from U+00C0 to U+017F, '.' where there is none. A table, because Node 8 on the head
 * unit may have no ICU for normalize('NFD').
 */
const LATIN_BASE = 'AAAAAAACEEEEIIIIDNOOOOO.OUUUUY.saaaaaaaceeeeiiiidnooooo.ouuuuy.yAaAaAaCcCcCcCcDdDdEeEeEeEeEeGgGg' +
    'GgGgHhHhIiIiIiIiIi..JjKkkLlLlLlLlLlNnNnNn.NnOoOoOoOoRrRrRrSsSsSsSsTtTtTtUuUuUuUuUuUuWwYyYZzZzZz.';
function standIn(cp) {
    if (STAND_IN[cp] != null) return STAND_IN[cp];
    const b = cp >= 0xC0 && cp < 0x180 ? LATIN_BASE.charCodeAt(cp - 0xC0) : 46;
    return b === 46 ? null : b;
}
function code(f, cp) { if (f.glyphs[cp]) return cp; const s = standIn(cp); return s != null && f.glyphs[s] ? s : 63; }
function glyph(f, cp) { return f.glyphs[code(f, cp)]; }

function measure(f, s) {
    let w = 0;
    for (const ch of s) { const g = glyph(f, ch.codePointAt(0)); if (g) w += g[6]; }
    return w;
}

module.exports = { get, has, measure, piece, glyph, code, PIECE_H };
