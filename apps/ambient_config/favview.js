'use strict';
/* Favourite slots: 5 columns x 2 rows, local confirmation and stable hit targets.
 * No global G.button confirmation state; every action redraws explicitly.
 * Dependencies injected so all slot and touch/controller targets can be tested offline.
 */
const { FAVS } = require('./control');
const CONFIRM_MS = 5000;
// Display exactly the saved sRGB bytes, not a nearest name or a LIN encoding.
function savedHex(rgb) {
    if (!Array.isArray(rgb) || rgb.length !== 3 || !rgb.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) return '—';
    return '#' + rgb.map(n => ('0' + n.toString(16)).slice(-2)).join('').toUpperCase();
}
class FavouriteView {
    constructor(opts) {
        this.control = opts.control; this.G = opts.G; this.withAlpha = opts.withAlpha;
        this.nearest = opts.nearest; this.translate = opts.translate; this.names = opts.names;
        this.redraw = opts.redraw; this.now = opts.now || Date.now;
        this.pending = null;
        this.select = opts.select || ((slot) => this.control.useFav(slot));
    }
    reset() { this.pending = null; }
    expire() {
        if (this.pending && this.now() >= this.pending.until) { this.reset(); return true; }
        return false;
    }
    deleteAt(slot, expected) {
        const f = this.control.favs()[slot];
        this.expire();
        if (!f || JSON.stringify(f) !== expected) {
            this.reset(); return this.redraw();
        }
        const p = this.pending;
        if (p && p.slot === slot && p.expected === expected) {
            this.reset(); this.control.dropFav(slot, expected);
        } else {
            this.pending = { slot, expected, until: this.now() + CONFIRM_MS };
        }
        return this.redraw();
    }
    draw(cv, t, current) {
        this.expire();
        const G = this.G, c = this.control, favs = c.favs(), mine = JSON.stringify(current);
        const tr = this.translate;
        G.panel(cv, t, 24, 44, 1552, 468, 'Favourites');
        cv.text(favs.filter(Boolean).length + ' / ' + FAVS, 1552, 72, 20, t.dim, { align: 'right' });
        for (let slot = 0; slot < FAVS; slot++) {
            const x = 44 + (slot % 5) * 304, y = 92 + Math.floor(slot / 5) * 206;
            const w = 292, h = 190, f = favs[slot], expected = f ? JSON.stringify(f) : null;
            const on = f && c.on() && expected === mine;
            const confirm = this.pending && this.pending.slot === slot && this.pending.expected === expected;
            cv.roundRect(x, y, w, h, 14, on ? this.withAlpha(t.accent, 0.22) : this.withAlpha('#ffffff', 0.06));
            cv.text(String(slot + 1), x + 12, y + 169, 20, t.dim, { font: 'bold' });
            if (!f) {
                cv.text('Empty', x + w / 2, y + 72, 25, t.dim, { align: 'center', font: 'bold' });
                G.button(cv, t, x + 54, y + 128, 226, 48, tr('Save'), () => {
                    this.reset(); c.saveFav(slot); return this.redraw();
                }, { key: 'fav-save-' + slot });
                continue;
            }
            cv.roundRect(x + 12, y + 12, 48, 42, 8, f.upper.rgb);
            cv.roundRect(x + 12, y + 60, 48, 42, 8, f.lower.rgb);
            // Translate each colour before composition; long pairs never share a single line.
            G.boundedText(cv, tr(this.nearest(f.upper.rgb)), x + 70, y + 29, 20, t.text, 208, { font: 'bold' });
            G.boundedText(cv, savedHex(f.upper.rgb), x + 70, y + 49, 17, t.dim, 208, { literal: true });
            G.boundedText(cv, tr(this.nearest(f.lower.rgb)), x + 70, y + 77, 20, t.text, 208, { font: 'bold' });
            G.boundedText(cv, savedHex(f.lower.rgb), x + 70, y + 97, 17, t.dim, 208, { literal: true });
            const brightness = f.upper.bright === f.lower.bright ? f.upper.bright + '%' : f.upper.bright + '% / ' + f.lower.bright + '%';
            G.boundedText(cv, tr(this.names[f.kind] || 'Solid') + ', ' + brightness, x + 12, y + 123, 19, t.dim, 268);
            if (cv.target) cv.target(x, y, w, 130, () => {
                this.reset();
                const live = c.favs()[slot];
                if (live && JSON.stringify(live) === expected) this.select(slot,live);
                return this.redraw();
            }, 'fav-' + slot);
            G.button(cv, t, x + 108, y + 136, 172, 44, confirm ? 'Confirm' : 'Delete',
                () => this.deleteAt(slot, expected),
                { key: 'del-' + slot, primary: !!confirm, color: confirm ? t.crit : undefined });
        }
    }
}
module.exports = { FavouriteView, CONFIRM_MS, savedHex };
