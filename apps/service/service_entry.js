'use strict';
// Explicit, local-only historical service entry. Uses the kit's sheet controls;
// input works with touch and the iDrive controller without the native keyboard.
const G = require('./kit/gauges');
const { withAlpha } = require('./kit/canvas');
const { wrapText } = require('./kit/text-layout');
const { format } = require('./kit/i18n');
const View = require('./own_view');

function create(options) {
    const o = options, initial = View.day(o.now());
    const sh = {
        title: 'Record previous service', focus: 0, controller: false,
        values: { mileage: '', date: initial.replace(/\./g, '') }, active: 'mileage', replace: true,
        review: null, error: '', targets: [],
        field(key) { this.active = key; this.replace = true; this.error = ''; return null; },
        type(key) {
            let value = this.values[this.active];
            if (key === 'Clear') value = '';
            else if (key === 'Delete') value = value.slice(0, -1);
            else value = (this.replace ? '' : value) + key;
            this.values[this.active] = value.slice(0, this.active === 'date' ? 8 : 7);
            this.replace = false; this.error = ''; return null;
        },
        check() {
            const result = o.check(this.values);
            this.error = result.error || '';
            if (!result.error) { this.review = result; this.focus = 0; this.controller = false; }
            return null;
        },
        save() {
            const result = o.save(this.values);
            this.error = result.error || '';
            return result.error ? null : 'close';
        },
        back() {
            if (this.review) { this.review = null; this.error = ''; this.focus = 0; return null; }
            return 'close';
        },
        move(d) { this.controller = true; this.focus = Math.max(0, Math.min(this.targets.length - 1, this.focus + d)); },
        press() { const target = this.targets[this.focus]; return target ? target.act() : null; },
        top() { return this.focus === 0; },
        draw(r, t) {
            const targets = [], panel = { x: 24, y: 44, w: 1552, h: 468 };
            G.panel(r, t, panel.x, panel.y, panel.w, panel.h, null);
            G.boundedText(r, 'Record previous service', 48, 92, 34, t.text, 1472, { font: 'bold' });
            G.boundedText(r, o.item.name, 48, 132, 27, t.text, 1472, { font: 'bold' });
            G.boundedText(r, 'Personal journal only. BMW service indicators and CBS are not changed.', 48, 164, 20, t.dim, 1472);
            const button = (key, label, x, y, w, h, act, primary) => {
                const i = targets.length, on = this.controller && this.focus === i;
                r.roundRect(x, y, w, h, 10, withAlpha(primary ? t.accent : '#ffffff', primary ? 0.30 : 0.08));
                r.strokeRoundRect(x, y, w, h, 10, on ? 3 : 1, on ? t.accent : withAlpha(primary ? t.accent : '#ffffff', 0.30));
                G.boundedText(r, label, x + w / 2, y + h / 2 + 9, 24, t.text, w - 24, { align: 'center', font: 'bold' });
                targets.push({ key, x, y, w, h, act });
            };
            const lines = (text, x, y, width, color) => {
                wrapText(r, text, 20, width).forEach((line, i) => r.text(line, x, y + i * 26, 20, color, { literal: true }));
            };
            if (this.review) {
                const entry = this.review.entry;
                r.text('Check the service entry', 48, 216, 26, t.text, { font: 'bold' });
                r.text('Mileage at service', 48, 270, 21, t.dim);
                r.text(View.km(entry.km) + ' km', 660, 270, 30, t.text, { align: 'right', font: 'bold' });
                r.text('Service date', 48, 320, 21, t.dim);
                r.text(View.day(entry.at), 660, 320, 30, t.text, { align: 'right', font: 'bold' });
                lines(this.review.previous ? 'A later service is already recorded. Its date and mileage remain the basis of the interval.' : 'The interval will be counted from this service date and mileage.', 810, 250, 720, t.dim);
                lines(this.error || 'Save this entry to the personal journal?', 48, 384, 1450, this.error ? t.crit : t.text);
                button('cancel', 'Cancel', 48, 450, 320, 50, () => 'close');
                button('edit', 'Edit entry', 390, 450, 320, 50, () => this.back());
                button('save', 'Save service entry', 1070, 450, 466, 50, () => this.save(), true);
            } else {
                const field = (key, label, value, y) => {
                    const i = targets.length, on = this.active === key;
                    r.roundRect(48, y, 680, 80, 10, withAlpha(t.accent, on ? 0.15 : 0.04));
                    r.strokeRoundRect(48, y, 680, 80, 10, this.controller && this.focus === i ? 3 : 1.5, on ? t.accent : t.dim);
                    r.text(label, 68, y + 26, 20, t.dim);
                    r.text(value, 68, y + 63, 31, t.text, { font: 'bold' });
                    targets.push({ key, x: 48, y, w: 680, h: 80, act: () => this.field(key) });
                };
                const raw = this.values.date.padEnd(8, '_');
                field('mileage', 'Mileage at service, km', this.values.mileage ? View.km(Number(this.values.mileage)) : '--', 188);
                field('date', 'Service date (DD.MM.YYYY)', raw.slice(0, 2) + '.' + raw.slice(2, 4) + '.' + raw.slice(4), 280);
                const odo = o.odometer();
                const hint = G.isNum(odo) ? format('Current odometer: {0} km', View.km(odo)) : 'The current odometer is unavailable. Check the service mileage carefully.';
                lines(this.error || hint, 48, 396, 680, this.error ? t.crit : t.dim);
                ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Delete'].forEach((key, i) => {
                    button('key-' + key, key, 842 + i % 3 * 236, 188 + Math.floor(i / 3) * 64, 224, 52, () => this.type(key));
                });
                button('cancel', 'Cancel', 48, 450, 320, 50, () => 'close');
                button('review', 'Check entry', 390, 450, 338, 50, () => this.check(), true);
                G.boundedText(r, 'Select a field, then enter its digits.', 842, 480, 20, t.dim, 696);
            }
            this.targets = targets;
            return targets;
        },
    };
    return sh;
}

module.exports = { create };
