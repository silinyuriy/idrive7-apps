// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Lights' pages: pure drawing from the values, so the same code draws the head unit and the screenshots.
 *
 *   draw(cv, v, st, t, act)
 *     v:   { armed, moving (true, false or null: no speed yet), ambient: { state, n, scene }, lamps: { kind, running,
 *          note }, presets, preset, beat (the beat the preview shows), flash: { pattern, rate } }
 *     st:  { page: 'main' | 'help' | 'settings', tab, topic, settings, status, statusColor, demo, now }
 *     act: { tab(i), help(), settings(), back(), topic(i), set(k, v), colour(rgb), effect(kind), bright(d), carOwn(),
 *            pick(i), play(), stop(), demoOff(), looksOpen(on), looksPick(i), looksSave(), looksRename(), looksKey(k),
 *            looksNameSave(), looksNameCancel(), looksDelete(), looksDeleteYes(), looksDeleteNo() }
 *          v.looks: { open, list (looks.js, 8 places), sel, note, name ({ text } while naming), ask (Delete asked), on ([bool x 8]) }
 *
 * Everything that switches a light goes through the gate in main.js: armed in Settings, the car standing still for
 * the sequences and the flashes. Until it is armed the pages show what would happen on the drawing only.
 */
function ui() {
    try { return require('./garage_ui'); }
    catch (e) { return require('../../lib/ui'); }
}
const UI = ui();
const E = (function () { try { return require('./garage_engine'); } catch (e) { return require('../../lib/engine'); } })();
const UNITS = (function () { try { return require('./garage_units'); } catch (e) { return require('../../lib/units'); } })();
const PR = require('./presets');
const PF = require('./profiles');
const CVW = require('./carview');
const LIN = require('./lin');
const SC = require('./scenes');
const G30 = require('./g30');
const LK = require('./looks');
const C = UI.C, T = UI.CONTENT_TOP, L = UI.MARGIN, R = UI.W - UI.MARGIN;
// the shared control face of the OS X pass (lib/ui.js: buttons, pickers, inset fields)
const ctlFace = UI.ctlFace;
const lit = { literal: true };
const TITLE = 'LIGHTS RU';
const TABS = ['Ambient', 'Shows', 'Outside'];

const APP_ROWS = [
    { key: 'doorRed', label: 'Open door red', hint: 'The line on an open door blinks red, as the car\'s own warning does', type: 'choice', default: 'on',
        options: [['on', 'On'], ['off', 'Off']] },
    { key: 'doorTwo', label: 'Open door red, second strip', hint: 'For a door line in two parts: both blink, about half as fast', type: 'choice', default: 'off',
        options: [['off', 'Off'], ['on', 'On']] },
    // the charge light (charge.js, D43): off by default
    { key: 'chargeLight', label: 'Charge light', hint: 'While a hybrid or electric car charges, the cabin fills to the charge level for a few seconds at each 10 %. Needs the Electric app', type: 'choice', default: 'off',
        options: [['off', 'Off'], ['on', 'On']] },
    // the high beam flashes from the stalk (stalk.js): off until a number of pulls is set
    { key: 'stalkFlash', label: 'Flashes from the stalk', hint: 'Parked: this many quick pulls of the high beam stalk start the Flash show you played last. Hold the stalk 2 s to stop it', type: 'choice', default: 'off',
        options: [['off', 'Off'], ['2', '2 pulls'], ['3', '3 pulls'], ['4', '4 pulls'], ['5', '5 pulls']] },
    // the one Units choice of every Garage app (lib/units.js, T52): the headlights' temperature in the Strobe notes
    UNITS.ROW,
];

/*
 * The cabin's regions (owner, 2026-11-27 00:38: door pockets, doors, roof, rear doors, under ...): every ambient light
 * the body controller has belongs to one, by its name (lin.js); a region shows only when this car has a light in it.
 */
const REGIONS = [
    ['dash', 'Dash', /^Dash/], ['frontDoors', 'Front doors', /front door (line|decor)|door backlit decor/], ['rearDoors', 'Rear doors', /rear door (line|decor)/],
    ['pockets', 'Door pockets', /pocket/], ['handles', 'Door handles', /handle/], ['console', 'Console', /Console|Centre stack|Gear selector|Cupholder/],
    ['seats', 'Seat backs', /seat back/], ['roof', 'Roof', /Sunroof|Roof/], ['pillars', 'B-pillars', /B-pillar/], ['blades', 'Light blades', /Light blade/],
];
// a name of each region's lights, so colourOf finds the region's own colour for the rendered cabin
// where each region sits, 0 the dash to 1 the rear doors, for the effects that move through the cabin
const REGION_Y = { dash: 0.05, console: 0.25, frontDoors: 0.32, handles: 0.38, pockets: 0.42, pillars: 0.5, roof: 0.55, seats: 0.62, rearDoors: 0.78 };
function regionOf(light) { const n = (light && light.name) || ''; const r = REGIONS.filter((q) => q[2].test(n))[0]; return r ? r[0] : 'other'; }
/*
 * Two chips that colour several regions in one tap (I373): Lines, the door lines, the dash and the decor, and Backlight,
 * the lights behind things (door pockets and handles). Each region can still take its own colour after.
 */
const GROUPS = [['lines', 'Lines', ['dash', 'frontDoors', 'rearDoors', 'blades']], ['backlight', 'Backlight', ['pockets', 'handles']]];
// a light the car lists without a name we know (lin.js calls it Light and its place): a chip of its own, 'loc|<place>'
const UNNAMED = /^Light [0-9A-F]+$/;
const locKey = (light) => 'loc|' + light.loc;
/** The regions a chip colours: a group's that this car has, else the chip's own. lights: as regionsOf. */
function membersOf(key, lights) {
    const g = GROUPS.filter((q) => q[0] === key)[0];
    if (!g) return [key];
    const have = new Set((lights && lights.length ? lights : LIN.sample()).map(regionOf));
    return g[2].filter((k) => have.has(k));
}
/** Whether a light is in the region (or is the one light) of a key. */
function inRegion(light, key) {
    const m = /^loc\|(\d+)$/.exec(key || '');
    return m ? !!light && light.loc === Number(m[1]) : regionOf(light) === key;
}
/** A light's own colour, when it or its region has one (rc: region key -> { rgb, bright }). */
function ownOf(light, rc) { return (light && light.loc != null && rc[locKey(light)]) || rc[regionOf(light)] || null; }
/** The regions this car has: [[key, label]], All first, then Lines and Backlight where the car has two or more of their
 *  regions, the regions, and a chip for each light without a name. lights: the body controller's list (none yet: All only). */
function regionsOf(lights) {
    const list = lights || [], have = new Set(list.map(regionOf));
    const groups = GROUPS.filter((g) => g[2].filter((k) => have.has(k)).length >= 2).map((g) => [g[0], g[1]]);
    const unnamed = list.filter((l) => l && l.loc != null && UNNAMED.test(l.name || '')).map((l) => [locKey(l), 'Other: light 0x' + ('0' + l.loc.toString(16).toUpperCase()).slice(-2)]);
    return [['all', 'All']].concat(groups, REGIONS.filter((r) => have.has(r[0])).map((r) => [r[0], r[1]]), unnamed);
}
/** The colour a chip shows: its region's own, or for a group the one all its regions share. */
function chipOwn(key, rc, lights) {
    const ms = membersOf(key, lights);
    if (ms.length === 1 && ms[0] === key) return rc[key] || null;
    const first = rc[ms[0]];
    return first && ms.every((k) => rc[k] && same(rc[k].rgb, first.rgb)) ? first : null;
}

const COLOURS = [['Red', [255, 30, 20]], ['Orange', [255, 110, 0]], ['Amber', [255, 170, 30]], ['White', [255, 245, 230]],
    ['Ice', [120, 200, 255]], ['Blue', [30, 80, 255]], ['Purple', [150, 40, 255]], ['Green', [40, 220, 90]]];
// cross: a change of mode fades into the new colour over 1.5 s (on by default)
const MODE_COLOURS = { on: false, cross: true, comfort: COLOURS[5][1], sport: COLOURS[0][1], eco: COLOURS[7][1] }, MODE_ROWS = [['comfort', 'Comfort'], ['sport', 'Sport'], ['eco', 'Eco Pro']];
const EFFECTS = [['solid', 'Solid'], ['breathing', 'Breathe'], ['rainbow', 'Rainbow'], ['wave', 'Wave'], ['fade', 'Fade']];
const SPEEDS = [[1, 'Slow'], [2, 'Normal'], [3, 'Fast']];

/* ---------- the info popups (the (i) on every card, as in the other apps) ---------- */

const INFO = {
    ambient: { label: 'Ambient light', title: 'Any colour on the ambient light', draw: (cv, x, y, w, h, t) => band(cv, x + 24, y + h / 2, w - 48, hsv((t * 40) % 360)),
        text: 'The ambient lights hang on two light buses of the body controller. Lights writes a colour to every light of a bus at once, then single lights that differ: about five writes a second.\n\n' +
            'Lines colours the door lines, the dash and the decor in one tap, Backlight the door pockets and handles; each region can still take its own colour after. A light the car lists without a name we know has a chip of its own, Other with its number.\n\n' +
            'Fade goes slowly through 2 to 5 colours of your choice: tap a place under Fade through, then a colour above to fill it; + adds one, a second tap on the place picked takes it out. Slow, Normal or Fast; it is still about five writes a second, so it is soft rather than quick.\n\nThe car\'s own colour gives every light back to the car, as do Stop all and leaving the app.',
        note: 'In the car now: what the car\'s own Ambient light menu is set to, read from the car (the number is the car\'s colour slot).' },
    party: { label: 'Party', title: 'Light sequences over the car\'s own lamps', draw: (cv, x, y, w, h, t) => lampPreview(cv, x + 20, y, w - 40, h, PR.lit(PR.DEFAULTS[0], Math.floor(t * 4) % PR.BEATS)),
        text: 'Each beat switches its lamps on for 30 to 150 ms; the body controller switches every one off again by itself. So a lamp is never left on, even if the app stops in the middle.\n\nThe cabin\'s colour row lays a colour over every ambient light on its beats. It goes out beat by beat with the lamps, over the same link to the car, so a show with many lamps or colours runs slower on the car than in the picture. Smooth fades the picture only: the car gets one colour a beat.\n\nA run goes round and stops by itself after 30 s, when the car moves, when you leave the app, or with Stop. After it the lamps rest as long as they ran, at least 10 s.' },
    modes: { label: 'Drive mode', title: 'A colour for each drive mode', draw: null,
        text: 'On, a change of drive mode puts that mode\'s colour on the whole cabin: the same writes as a colour you tap. Off by default, and nothing is sent once the car is locked and left.\n\nThe own colour of a region goes with the next change of mode, and Rainbow and Fade become Solid in the mode\'s colour. A colour you tap on the Ambient page, or The car\'s own colour, is for now: it stays until the next change of mode and changes nothing here. Stop all turns this off.\n\nFade into the new colour (on by default): at a change of mode the cabin goes from the colour it had into the new one over 1.5 s instead of at once.' },
    looks: { label: 'Saved looks', title: 'The whole cabin, kept for later', draw: null,
        text: 'A look keeps every region\'s colour, the effect, how bright and the drive mode colours, as the cabin shows them when you save it. Up to 8. A tap puts a look on: the same writes as picking those colours yourself, and nothing once the car is locked and left or while BMW colours only is on.\n\n' +
            'Save the cabin puts what the cabin shows now into the place picked (Save over it) or into the first empty place. Rename and Delete act on the place picked. Looks are kept on this head unit only.' },
    bmw: { label: 'BMW colours', title: 'Only the car\'s own colours', draw: null,
        text: 'On, Lights gives every light back to the car and writes no colour of its own: no colour, effect, drive mode colour, open door red, charge light or show colour. A number moves the car\'s own Ambient light menu to that colour, as the menu itself does, and the car does the rest: its white entry light, the reading light, going to sleep.\n\nWhich colour a number is depends on the car and its coding. Before the first change Lights keeps the colour the car was on, and Back to puts it on again. Nothing is sent in the demo or while the car is locked and left.' },
    edit: { label: 'Edit a show', title: 'Beat by beat', draw: null,
        text: 'A row per lamp and one for the cabin\'s colour; tap a beat to switch that lamp on in it, tap the colour row to step through the colours. Beat sets how long each beat lasts: 150 ms is the fastest the car allows. Smooth fades each beat into the next in the picture; on the car the lamps only switch on and off and the cabin takes one colour a beat, so there it steps.\n\nThe ready made shows stay as they are; Copy and edit makes one of yours from any of them.' },
    flash: { label: 'Flash', title: 'High beam flashes', draw: (cv, x, y, w, h, t) => band(cv, x + 24, y + h / 2, w - 48, LAMP_COL.high, Math.floor(t * 3) % 2),
        text: 'The car\'s own high beam, each flash under 150 ms and switched off by the car itself. For a show on private ground, never on a public road. Stops after 30 s, when the car moves, or with Stop all.\n\nFogs side to side (a G05 or G06 only): the front fogs, three flashes on the left, then three on the right. Only with the ignition on and the engine off (switch on without the brake).' },
    live: { label: 'Lamps now', title: 'Which output is lit, and how bright', draw: null,
        text: 'Always read live from the headlight units and the body controller while this page is open, every second or so, reads only: each LED channel of the headlights with its brightness in % (PWM), and the body controller\'s lamp outputs that are on.\n\nSwitch the lights with the car\'s own switch and watch which one changes.' },
    outside: { label: 'Outside lights', title: 'The car\'s own light settings', draw: null,
        text: 'These are settings in the body controller\'s coding, not something the app switches for a moment: both rear fog lights (one is the European rule), how often the indicator flashes on a tap, the lights fully off, and the rear lights with the daytime lights.\n\nLights reads them from your car first. Writing them comes after that, each with a full backup of the coding, a read back and a one-tap undo.' },
};

/* ---------- previews of the selected colours and lamps ---------- */

const LAMP_COL = { high: [255, 255, 240], fog: [255, 250, 220], cornL: [255, 250, 220], cornR: [255, 250, 220], indL: [255, 160, 20], indR: [255, 160, 20],
    parkL: [255, 245, 230], parkR: [255, 245, 230], brake: [255, 30, 20], reverse: [255, 255, 255], rearFog: [255, 40, 30] };

// A preview only. Reading the scene here never starts the output or sends commands.
function band(cv, x, y, w, rgb, level) {
    const k = Math.max(0, Math.min(1, level == null ? 1 : level));
    cv.roundRect(x, y - 5, w, 10, 5, C.row);
    if (!rgb || !k) return;
    const c = (a) => rgb.slice(0, 3).concat([Math.round(a * k)]);
    cv.roundRect(x - 4, y - 9, w + 8, 18, 9, c(22));
    cv.roundRect(x - 2, y - 7, w + 4, 14, 7, c(45));
    cv.roundRect(x, y - 5, w, 10, 5, c(255));
}

// Paired functions retain their left and right indicators.
const LAMP_ROWS = [
    ['Дальний свет', 'high'], ['Стоп-сигналы', 'brake'],
    ['Передние ПТФ', 'fog'], ['Задние ПТФ', 'rearFog'],
    ['Свет в повороте', 'cornL', 'cornR'], ['Задний ход', 'reverse'],
    ['Поворотники', 'indL', 'indR'], ['Габаритные огни', 'parkL', 'parkR']
];
function lampPreview(cv, x, y, w, h, on) {
    const width = (w - 28) / 2, step = h / 4;
    LAMP_ROWS.forEach((pair, i) => {
        const row = pair[1] === 'rearFog' && 'rearFogR' in on ? pair.concat('rearFogR') : pair;
        const left = x + (i % 2) * (width + 28), mid = y + step * (Math.floor(i / 2) + 0.5);
        const compact = step < 48, offset = compact ? Math.round(width * 0.68) : 0;
        const count = row.length - 1, span = (width - offset + 12) / count;
        const label = 'rearFogR' in on && row[1] === 'brake' ? 'Задние огни'
            : 'rearFogR' in on && row[1] === 'parkL' ? 'Дневные огни' : row[0];
        UI.fitText(cv, label, left, mid + (compact ? 5 : -5), compact ? 15 : 16, C.soft, lit, compact ? offset - 12 : width);
        row.slice(1).forEach((fn, j) => {
            const c = on instanceof Set ? (on.has(fn) && LAMP_COL[fn]) : on[fn];
            band(cv, left + offset + span * j, mid + (compact ? 0 : 10), span - 12, c, c && c[3]);
        });
    });
}

/* ---------- the gate, said in words ---------- */

/**
 * Stop all: on every page while anything of ours runs (owner, 2026-11-27 00:37: a safeguard if the app hangs mid-show).
 * It stops the sequence or the flashes and gives the ambient light back to the car.
 */
function stopAll(cv, v, x, y, act) {
    const busy = (v.lamps && v.lamps.running) || (v.ambient && v.ambient.ours);
    if (!busy) return 0;
    const w = 170;
    ctlFace(cv, x - w, y, w, 48, 'bad');
    cv.text('Stop all', x - w / 2, y + 31, 19, C.onAccent, { font: 'bold', align: 'center', literal: true });
    if (cv.target) cv.target(x - w, y, w, 48, act.stopAll, 'lstopall', 8);
    return w;
}

/**
 * A refusal in plain words: the transport's own code (APP_REQUEST_TEMPORARILY_NOT_ACCEPTED) ran past the card into
 * the next one on the owner's G20 (2026-12-12) and said nothing to a driver.
 */
function plainErr(e) {
    const s = String(e == null ? '' : e);
    if (/TEMPORARILY_NOT_ACCEPTED|BUSY/i.test(s)) return 'the car\'s link was busy, Lights tries again';
    if (/CAR_PARKED/.test(s)) return 'the car is parked, Lights tries again when it wakes';
    return s.replace(/^transport refused: /, 'refused: ').slice(0, 60);
}

function gateLine(v, what) {
    // no arming (owner 2026-12-02 01:52: the app works at once): a line only when something holds it back (the demo
    // has its DEMO pill, the car moving holds the shows), else nothing
    if (!v.armed) return null;
    if (what === 'ambient') {
        const a = v.ambient || {};
        if (a.comfort) return ['The Comfort tool colours the cabin. Turn its ambient light off to use this.', C.red];
        if (a.looking && !a.n) return ['Looking for the car\'s ambient lights...', C.dim];
        // The G30 pane already reports the current result or a scheduled
        // retry. Never promise another attempt for a cancelled selection.
        if (a.error && v.schemesOpen && v.start && v.start.pending && v.start.note) return null;
        if (a.error) return ['The car did not take the colour: ' + plainErr(a.error), C.amber];
        if (a.hung && a.state !== 'none') return ['The car did not answer when the colour of its light was read. Look again tries once more.', C.amber];
        if (a.state === 'none') return ['The car\'s ambient lights did not answer. Lights asks again every 2 minutes.', C.amber];
        // blind (lights.js _tryBlind): the body module took a test write but never said which lights it has, so nothing
        // proves the colour shows (a 2023 XM on iDrive 8, 2026-12-11: the cabin stayed blue): say so, BMW colours beside
        if (a.blind) return ['Not confirmed by the car. Cabin not changing? Try BMW colours.', C.amber];
    }
    if (what !== 'ambient' && v.moving !== false) return [v.moving ? 'Only while the car stands still.' : 'Waiting for the car\'s speed: stand still with the engine on.', C.amber];
    if (v.lamps && v.lamps.note) return [v.lamps.note, v.lamps.noteType === 'warn' ? C.amber : C.dim];
    return null;
}

/* ---------- Ambient ---------- */

// Group by the same rules as the output. G30 accents differ from the generic LIN parts.
function cabinPreview(cv, x, y, w, h, scene, lights, colourOf, stock, single) {
    if (stock) {
        cv.text('Цвета задаёт автомобиль', x + w / 2, y + h / 2, 20, C.soft, { align: 'center', literal: true });
        return;
    }
    const rows = single ? [[]] : [[], []], mapped = scene.g30 && G30.matches(lights);
    lights.forEach((l) => {
        const top = mapped ? G30.accents.indexOf(l.nad) >= 0 : SC.partOf(l) === 'upper';
        rows[single || top ? 0 : 1].push(colourOf(l));
    });
    const half = h / rows.length;
    rows.forEach((row, i) => {
        if (!row.length) row.push(colourOf({ part: i ? 'lower' : 'upper', name: i ? 'Console' : 'Dash' }));
        const one = row[0], rgb = one && SC.hex(one.rgb).toUpperCase();
        const uniform = one && row.every(c => c && c.bright === one.bright && SC.hex(c.rgb).toUpperCase() === rgb);
        const text = uniform ? rgb : row.some(Boolean) ? 'По зонам' : 'Авто';
        const mid = Math.round(y + (i + 0.5) * half);
        cv.text(single ? 'Весь салон' : i ? 'Нижние контуры' : 'Верхние контуры', x, mid - 5, 20, C.text, lit);
        cv.text(text, x + w, mid - 5, 19, C.soft, { align: 'right', literal: true });
        const cells = uniform ? [one] : row, step = (w + 10) / cells.length;
        cells.forEach((c, j) => band(cv, x + j * step, mid + 14, step - 10, c && c.rgb, c && c.bright / 100));
    });
}

function pageAmbient(cv, v, st, t, act) {
    const lw = UI.pw(640), s = (v.ambient && v.ambient.scene) || {}, up = s.upper || { rgb: COLOURS[4][1], bright: 70 };
    UI.card(cv, L, T, lw, UI.hh(), 'Ambient light', { info: INFO.ambient });
    const shown = v.ambient && v.ambient.lights || [];
    const rc = v.regionColours || {};
    const colourOf = (light) => {
        const own = ownOf(light, rc);
        if (own) return { rgb: own.rgb, bright: own.bright };
        if (s.own) return null;
        if (s.g30 && s.kind === 'solid') return SC.lightAt(s, light, 0);
        // the effect exactly as the car runs it (scenes.js lightAt, the same code that writes the lights), each region
        // at its place front to back, so Wave rolls through the cabin and Breathe and Rainbow move as on the car
        // (owner 2026-12-02 02:16 and 02:50: the preview showed no effect as it really is)
        if (s.kind && s.kind !== 'solid') {
            const y = light.y != null ? light.y : REGION_Y[regionOf(light)] != null ? REGION_Y[regionOf(light)] : 0.5;
            return SC.lightAt(Object.assign({}, s, { upper: up, lower: s.lower || up }), { part: light.part || 'upper', name: light.name, y: y }, t * 1000);
        }
        return SC.partOf(light) === 'lower' && s.lower ? s.lower : up;
    };
    const g = gateLine(v, 'ambient');
    const am = v.ambient || {};
    const g30Layout = G30.matches(am.lights) && !am.blind;
    // In BMW-only mode the app can be running before module discovery.
    // The remembered layout is for menu numbering only, never LIN control.
    const g30Menu = g30Layout || !!(v.bmw && v.bmw.g30 && (am.blind || !am.lights || !am.lights.length));
    if (g && !g30Layout) UI.fitText(cv, g[0], L + 20, T + UI.hh() - 16, 14, g[1], lit, lw - 40);
    // what the car's own menu says now, and which lights the body controller has (read from the car)
    const hue = /^hue (\d+)$/.exec(v.carAmbient), slot = /^colour (\d+) of the car menu$/.exec(v.carAmbient);
    const rawSlot = (v.bmw && v.bmw.slot) || (slot ? Number(slot[1]) : Number(v.carAmbient));
    const menuSlot = g30Menu && G30.stockNumber(rawSlot, v.bmw && v.bmw.order);
    const carSet = menuSlot ? 'Схема BMW ' + menuSlot : hue ? 'Оттенок BMW ' + hue[1] : slot ? 'Схема BMW ' + slot[1] :
        v.carAmbient != null ? 'Схема BMW ' + v.carAmbient : null;
    const found = v.ambient && v.ambient.n ? 'Найдено модулей — ' + v.ambient.n : null;
    const pair = g30Layout && !(v.bmw && v.bmw.on) && G30.pairs[G30.pairIndex(s, rc)];
    const status = am.blind ? 'Lights not listed by the car: one colour for the whole cabin' :
        [pair ? pair[0] : carSet, found].filter(Boolean).join(' · ');
    if (g && g30Layout) UI.fitText(cv, g[0], L + 20, T + 58, 15, g[1], lit, lw - 40);
    else if (status) UI.fitText(cv, status, L + 20, T + 58, 15, C.dim, lit, lw - 40);
    let bx = L + 20;
    if (v.armed && (am.state === 'none' || am.hung) && !am.looking && !am.comfort) bx += UI.button(cv, bx, T + UI.hh() - 90, 'Look again', act.lookAgain, { key: 'llook' }) + 12;
    // the colours go blind on this car: BMW colours (the car's own menu, a write the car answers for) one tap away
    if (v.armed && am.blind && !am.comfort && !(v.bmw && (v.bmw.on || v.bmw.open))) UI.button(cv, bx, T + UI.hh() - 90, 'Try BMW colours', () => act.bmwOpen(true), { key: 'lbmwtry' });
    stopAll(cv, v, L + lw - 20, T + UI.hh() - 74, act);
    // Open door red on this page too, not only in Settings (owner 2026-12-11: "zasto nemamo ovo u ambijentalnom delu"):
    // the same setting, the line on an open door blinks red until it shuts
    // (above Look again or Try BMW colours when one shows: Try BMW colours sat under it, 2026-12-12)
    const btnRow = (v.armed && (am.state === 'none' || am.hung) && !am.looking && !am.comfort) || (v.armed && am.blind && !am.comfort && !(v.bmw && (v.bmw.on || v.bmw.open)));
    cabinPreview(cv, L + 26, T + 70, lw - 52, UI.hh() - (btnRow ? 210 : 152), s, shown, colourOf,
        (v.bmw && v.bmw.on) || (s.own && !Object.keys(rc).length), am.blind);
    if (!(v.bmw && v.bmw.on)) {
        const dOn = ((st && st.settings && st.settings.doorRed) || 'on') === 'on', dy = T + UI.hh() - 46 - (btnRow ? 62 : 0);
        const dw = Math.ceil(cv.textWidth('Open door red', 16, { font: 'bold' }));
        cv.text('Open door red', L + 20, dy + 6, 16, C.text, { font: 'bold', literal: true });
        UI.toggle(cv, L + 20 + dw + 74, dy, dOn, (on) => act.set('doorRed', on ? 'on' : 'off'), 'ldoorred');
    }
    const x = L + lw + 14, w = R - x;
    if (v.bmw && v.bmw.open) { pageBmw(cv, v, x, w, act, g30Menu); return; }
    if (v.modesOpen) { pageModes(cv, v, x, w, act); return; }
    if (v.schemesOpen) { pageG30(cv, v, x, w, act); return; }
    if (v.looks && v.looks.open) { pageLooks(cv, v, x, w, act); return; }
    UI.card(cv, x, T, w, UI.hh(), 'Colour', { info: INFO.ambient });
    // the regions, as chips: a colour goes to the one picked, every region on its own (owner, 2026-12-01 18:58);
    // the car's own list once it gave one, until then BMW's set, so the regions are there from the start
    const listed = !!(v.ambient && v.ambient.lights && v.ambient.lights.length), rc2 = v.regionColours || {};
    const regs = regionsOf(shown), reg = v.region || 'all';
    const fadeCs = s.kind === 'fade' && !s.own && reg === 'all' && Array.isArray(s.colours) && s.colours.length >= 2 ? s.colours : null;
    // Reserve room for the bottom actions before laying out the region chips.
    // On a short display put the zone selector in the header instead.
    const bottom = T + UI.hh();
    const compact = UI.hh() < (fadeCs ? 460 : regs.length > 10 ? 414 : 380);
    if (v.customOpen && compact) {
        palette(cv, x + 20, T + 62, w - 40, UI.hh() - 86, fadeCs ? fadeCs[v.fadeSel || 0] : (chipOwn(reg, rc2, shown) || up).rgb, act);
        return;
    }
    let cx0 = x + 20, cy0 = T + 46;
    if (compact) {
        const i = Math.max(0, regs.findIndex(r => r[0] === reg));
        const pick = d => act.region(regs[(i + d + regs.length) % regs.length][0]);
        UI.stepper(cv, x + w - 76, T + 28, i, { key: 'lzone', w: 292, text: regs[i][1],
            onMinus: () => pick(-1), onPlus: () => pick(1) });
    } else regs.forEach((r) => {
        const own = chipOwn(r[0], rc2, shown), ww = Math.ceil(cv.textWidth(r[1], 14, { font: 'bold' })) + 26 + (own ? 16 : 0), on = r[0] === reg;
        if (cx0 + ww > x + w - 20) { cx0 = x + 20; cy0 += 38; }
        ctlFace(cv, cx0, cy0, ww, 30, on ? 'primary' : 'ctl');
        if (own) cv.circle(cx0 + 15, cy0 + 15, 5, own.rgb.concat([255]));
        cv.text(r[1], cx0 + ww / 2 + (own ? 8 : 0), cy0 + 20, 14, on ? C.onAccent : C.soft, { font: 'bold', align: 'center', literal: true });
        if (cv.target) cv.target(cx0, cy0, ww, 30, () => act.region(r[0]), 'lreg|' + r[0], 8);
        cx0 += ww + 8;
    });
    const gy = compact ? T + 62 : cy0 + 46;
    if (!listed && !compact) cv.text('BMW\'s set of regions until the car lists its own', x + w - 20, gy + 4, 12, C.dim, { align: 'right', literal: true });
    // the room down to Effect: the colours as round lenses in one row (as the car's own colour choice), or the palette
    // with Fade on the whole cabin two rows more (its colours and the speed): the colours above get smaller, with no names
    const EXTRA = fadeCs ? 92 : 0;
    const AH = compact ? bottom - 178 - gy : Math.max(fadeCs ? 52 : 82, bottom - 196 - gy - EXTRA);
    const fsel = fadeCs ? Math.max(0, Math.min(fadeCs.length - 1, v.fadeSel || 0)) : 0;
    // what the chip picked shows: its own colour (a group's when its regions share one), All the scene's
    const regOwn = reg === 'all' ? null : chipOwn(reg, rc2, shown);
    const cur = fadeCs ? fadeCs[fsel] : ((regOwn || (reg === 'all' ? up : null)) || {}).rgb;
    if (v.customOpen) palette(cv, x + 20, gy, w - 40, AH, cur, act);
    else {
        const tiles = COLOURS.concat([['Custom', v.custom || CUSTOM_START, true]]), n = tiles.length, cw = (w - 40) / n;
        // (with Fade, under the line about BMW's set of regions while the car has not listed its own: a little lower and smaller)
        const r = fadeCs ? Math.max(16, Math.min(listed ? 24 : 20, cw / 2 - 10, AH / 2 - (compact ? 8 : 4))) : Math.max(compact ? 14 : 18, Math.min(30, cw / 2 - 10, (AH - 34) / 2));
        const cy = fadeCs ? gy + AH / 2 + (listed || compact ? 0 : 10) : gy + Math.max(r + 6, (AH - 30) / 2);
        const widths = tiles.map(c => fadeCs ? cw : Math.max(2*r+7, cv.textWidth(c[0],14,{font:'bold',literal:true})));
        const gapX = (w-40-widths.reduce((sum,z)=>sum+z,0))/n;
        let edge=x+20;
        tiles.forEach((c, i) => {
            const cell = widths[i]+gapX;
            const cx = edge + cell/2;
            edge += cell;
            const sel = !s.own && !!cur && (c[2] ? !COLOURS.some((q) => same(q[1], cur)) : same(cur, c[1]));
            colourBall(cv, cx, cy, r, c[0], c[1], sel, !!c[2], !!fadeCs);
            if (cv.target) UI.controlTarget(cv, cx - cell / 2, compact ? gy : cy - r - 8, cell, compact ? AH : 2 * r + (fadeCs ? 16 : 40), c[2] ? act.customOpen : () => act.colour(c[1]), 'lcol|' + i, 12, UI.disc(cx, cy, r));
        });
    }
    const ry = compact ? bottom - 146 : gy + AH + (fadeCs ? 26 : 34);
    cv.text('Effect', x + 20, ry + 6, 16, C.dim, lit);
    UI.optionField(cv, x + w - 20 - UI.fieldWidth(cv, EFFECTS), ry, EFFECTS, s.kind || 'solid', act.effect,
        { h: compact ? 40 : 48, rawKey: 'p96seg|leffect' });
    if (fadeCs) fadeRows(cv, x, w, ry + (compact ? 53 : 46), fadeCs, fsel, s.speed || 2, act, compact);
    const topBright = compact && fadeCs;
    const brightY = topBright ? T + 28 : ry + EXTRA + (compact ? 52 : 48);
    cv.text('Brightness', x + (topBright ? 98 : 20), brightY + 6, 16, C.dim, lit);
    UI.stepper(cv, topBright ? x + w - 384 : x + w - 20, brightY, (regOwn || up).bright, { unit: '%', decimals: 0, key: 'lbright', onMinus: () => act.bright(-10), onPlus: () => act.bright(10) });
    // the bottom row: as many buttons as there are, the gaps narrower when they would pass the card's edge
    const row = [['The car\'s own colour', act.carOwn, 'lown', !!s.own], ['By drive mode', () => act.modesOpen(true), 'lmodes', !!(v.modes && v.modes.on)]];
    if (act.bmwOpen) row.push(['BMW colours', () => act.bmwOpen(true), 'lbmw', false]);
    if (act.schemesOpen) row.push(['Схемы', () => act.schemesOpen(true), 'lg30', !!s.g30 && !s.own]);
    if (act.looksOpen) row.push(['Saved looks', () => act.looksOpen(true), 'llooks', false]);
    const need = row.reduce((a, b) => a + Math.ceil(cv.textWidth(b[0], 17, { font: 'label' })) + 48, 0);
    const gap = Math.max(4, Math.min(12, Math.floor((w - 40 - need) / Math.max(1, row.length - 1))));
    let rx = x + 20;
    row.forEach((b) => { rx += UI.button(cv, rx, T + UI.hh() - 64, b[0], b[1], { key: b[2], filled: b[3] }) + gap; });
    // a region's own colour back to All's: on the Brightness row, left of its stepper (the bottom row is full)
    if (reg !== 'all' && membersOf(reg, shown).some((k) => rc2[k])) UI.button(cv, x + w - 20 - 160 - 16 - Math.ceil(cv.textWidth('Same as All', 17, { font: 'label' })) - 48, brightY - 22, 'Same as All', () => act.regionReset(reg), { key: 'lregreset' });
}

/**
 * Fade's two rows (y: the first one's centre): its colours, 2 to 5 places, the one picked ringed (a colour above fills
 * it; a second tap takes it out while more than two are left) and + for one more; then the speed.
 */
function fadeRows(cv, x, w, y, cs, sel, speed, act, compact) {
    if (!compact) cv.text('Fade through', x + 20, y + 6, 16, C.dim, lit);
    const r = 17, step = 2 * r + 20, n = Math.min(LK.FADE_MAX, cs.length + 1);
    const x0 = compact ? x + 20 + step / 2 : x + w - 20 - r - (n - 1) * step;
    for (let i = 0; i < n; i++) {
        const cx = x0 + i * step;
        if (i < cs.length) {
            cv.circle(cx, y, r, cs[i].concat([255]));
            if (i === sel) cv.arc(cx, y, r + 3.5, r + 6, 0, 360, UI.withAlpha(C.strong, 0.92));
        } else {
            cv.arc(cx, y, r - 1.5, r, 0, 360, C.soft);
            cv.fillRect(cx - 7, y - 1, 14, 2, C.soft); cv.fillRect(cx - 1, y - 7, 2, 14, C.soft);
        }
        if (cv.target) UI.controlTarget(cv, cx - step / 2, y - r - 6, step, 2 * r + 12, () => act.fadeSlot(i), 'lfade|' + i, r, UI.disc(cx, y, r));
    }
    if (compact) {
        UI.optionField(cv, x + w - 20 - UI.fieldWidth(cv, SPEEDS), y, SPEEDS, speed, act.speed, { h: 34, rawKey: 'p96seg|lspeed' });
        return;
    }
    cv.text('Speed', x + 20, y + 52, 16, C.dim, lit);
    UI.segmented(cv, x + w - 20, y + 46, SPEEDS, speed, act.speed, 'lspeed');
}

/**
 * Saved looks (looks.js), in the Colour card's place: eight places, each with its name, the colours it shows and its
 * effect; a tap puts a look on and picks its place. Save the cabin (over the place picked, else into the first empty
 * one), Rename and Delete act on the place picked.
 */
// Factory schemes are read-only and never consume a saved look slot.
function pageG30(cv, v, x, w, act) {
    const am = v.ambient || {}, s = am.scene || {}, hh = UI.hh();
    const ready = v.schemesReady && !am.blind && G30.matches(am.lights);
    UI.card(cv, x, T, w, hh, 'Схемы G30');
    const start = v.start || {}, mirrored = !!v.schemesMirror;
    const tabWidth = Math.min(148, Math.floor((w - 350) / 2)), tabsX = x + w - 30 - 2 * tabWidth;
    if (ready) UI.fitText(cv, 'Общий старт · Авто', tabsX - 20, T + 33, 17, C.text,
        { align: 'right', font: 'label' }, tabsX - x - 170);
    ['Основные', 'Зеркальные'].forEach((label, k) => {
        const tx = tabsX + k * (tabWidth + 10), active = mirrored === !!k;
        ctlFace(cv, tx, T + 4, tabWidth, 46, active ? 'primary' : 'ctl');
        UI.fitText(cv, label, tx + tabWidth / 2, T + 33, 17, active ? C.onAccent : C.text,
            { font: 'label', verbatim: true, align: 'center' }, tabWidth - 16);
        if (cv.target) cv.target(tx, T + 4, tabWidth, 46, () => act.schemesMirror(!!k), 'lg30tab|' + k, 8);
    });
    const selected = start.pending ? -1 : G30.pairIndex(s, v.regionColours), offset = mirrored ? G30.pageSize : 0;
    const gap = 12, ch = Math.floor((hh - 164) / 2), firstRow = Math.ceil(G30.pageSize / 2);
    G30.pairs.slice(offset, offset + G30.pageSize).forEach((p, pos) => {
        const i = offset + pos, top = pos < firstRow, cols = top ? firstRow : G30.pageSize - firstRow;
        const cw = Math.floor((w - 40 - (cols - 1) * gap) / cols);
        const cx = x + 20 + (top ? pos : pos - firstRow) * (cw + gap), cy = T + 62 + (top ? 0 : ch + gap);
        const on = i === selected;
        ctlFace(cv, cx, cy, cw, ch, on ? 'primary' : 'ctl');
        const mid = cx + cw / 2, col = on ? C.onAccent : C.text;
        const labels = p[0].split(' – '), compact = ch < 94;
        const strip = compact ? 6 : 11, band = strip * 2 + 6;
        const sy = cy + ch - band - (compact ? 5 : 8), baseline = (cy + sy) / 2 + (compact ? 5 : 6);
        labels.forEach((label, k) => UI.fitText(cv, label, mid, baseline + (k - (labels.length - 1) / 2) * (compact ? 18 : 24),
            compact ? 16 : 17, col, { font: 'label', verbatim: true, align: 'center' }, cw - 16));
        // Swatches follow the physical order of the upper and lower strips.
        cv.roundRect(cx + 10, sy, cw - 20, band, 5, [12, 16, 24, 255]);
        cv.roundRect(cx + 12, sy + 2, cw - 24, strip, 3, p[1].concat(255));
        cv.roundRect(cx + 12, sy + strip + 4, cw - 24, strip, 3, p[2].concat(255));
        if ((ready || v.schemesQueue) && cv.target) cv.target(cx, cy, cw, ch, () => act.schemePick(i), 'lg30|' + i, 8);
    });
    const note = ready ? 'Первый цвет — контуры ' + G30.accents.join(', ') + '. Второй — остальные.'
        : v.schemesQueue ? 'Выберите схему. Она включится после проверки 19 зон.' :
        !v.armed ? 'В деморежиме доступен только просмотр.' : !G30.matches(am.lights) || am.blind ?
            'Для этих схем нужно распознать 19 модулей подсветки G30.' : 'Управление подсветкой сейчас недоступно.';
    const bw = UI.button(cv, x + 20, T + hh - 64, 'Done', () => act.schemesOpen(false), { key: 'lg30done' });
    const hint = start.note || (ready ?
        'После короткой паузы все 19 зон загораются вместе.' : note);
    UI.fitText(cv, hint, x + 36 + bw, T + hh - 46, 15, ready ? C.text : C.amber, { font: 'label' }, w - bw - 56);
}

function pageLooks(cv, v, x, w, act) {
    const L8 = v.looks || {}, list = L8.list || [], sel = L8.sel, hh = UI.hh(), y0 = T + 46;
    UI.card(cv, x, T, w, hh, 'Saved looks', { info: INFO.looks });
    UI.wrap(cv, 'A look is the whole cabin: every region\'s colour, the effect, how bright and the drive mode colours. Tap one to put it on.', 15, w - 40)
        .slice(0, 2).forEach((ln, i) => cv.text(ln, x + 20, y0 + 12 + i * 20, 15, C.dim, lit));
    const cols = 4, gw = (w - 40) / cols, gy = y0 + 50, gh = Math.max(70, Math.min(112, (hh - (gy - T) - 64 - 60) / 2 - 8));
    for (let i = 0; i < 8; i++) {
        const lk = list[i], cx = x + 20 + gw * (i % cols) + 4, cy = gy + Math.floor(i / cols) * (gh + 12), cw = gw - 8;
        const on = !!(L8.on && L8.on[i]), picked = sel === i;
        ctlFace(cv, cx, cy, cw, gh, on ? 'primary' : 'ctl');
        // the place picked (Save over it, Rename and Delete act on it): a line along its foot
        if (picked) cv.fillRect(cx + 12, cy + gh - 4, cw - 24, 3, on ? C.onAccent : C.accent);
        const fg = on ? C.onAccent : C.text;
        if (!lk) cv.text('Empty', cx + cw / 2, cy + gh / 2 + 7, 18, on ? C.onAccent : C.dim, { align: 'center', literal: true });
        else {
            UI.fitText(cv, LK.displayName(lk, i), cx + 14, cy + 30, 18, fg, { font: 'bold', literal: true, verbatim: true }, cw - 28);
            LK.colours(lk).forEach((c, k) => cv.circle(cx + 22 + k * 26, cy + gh - 26, 9, c.concat([255])));
            const eff = lk.scene.own ? 'Car\'s own' : (EFFECTS.filter((e) => e[0] === lk.scene.kind)[0] || [null, lk.scene.kind === 'fade' ? 'Fade' : ''])[1];
            if (eff && (lk.scene.own || lk.scene.kind !== 'solid')) cv.text(eff, cx + cw - 12, cy + gh - 20, 15, on ? C.onAccent : C.soft, { align: 'right', literal: true });
        }
        if (cv.target) cv.target(cx, cy, cw, gh, () => act.looksPick(i), 'llook|' + i, 8);
    }
    const ly = gy + 2 * (gh + 12) + 14, onNow = (L8.on || []).indexOf(true);
    const line = L8.note ? [L8.note, C.amber] : onNow >= 0 ? ['Сейчас — ' + LK.displayName(list[onNow], onNow) + '.', C.green]
        : ['Up to 8 looks. Save the cabin puts what it shows now into the place picked, else the first empty one.', C.dim];
    UI.fitText(cv, line[0], x + 20, ly, 15, line[1], lit, w - 40);
    const by = T + hh - 64, filled = sel != null && !!list[sel];
    let bx = x + 20;
    bx += UI.button(cv, bx, by, 'Done', () => act.looksOpen(false), { key: 'llooksdone' }) + 12;
    bx += UI.button(cv, bx, by, filled ? 'Save over it' : 'Save the cabin', act.looksSave, { key: 'llookssave', filled: true }) + 12;
    UI.button(cv, bx, by, 'Rename', act.looksRename, { key: 'llooksname', disabled: !filled });
    const dw = Math.ceil(cv.textWidth('Delete', 17, { font: 'label' })) + 48;
    UI.button(cv, x + w - 20 - dw, by, 'Delete', act.looksDelete, { key: 'llooksdel', disabled: !filled });
}

/** One key of the name keyboard: a control face with its word, drawn once into a layer (as lib/ui.js dialogButton). */
function nameKey(c, x, y, w, h, word, size, col) {
    c.blit(UI.layer('lkkey|' + word + '|' + w + '|' + h + '|' + size + '|' + col + '|' + C.text, w, h, (k) => {
        ctlFace(k, 0, 0, w, h, 'ctl');
        k.text(word, w / 2, h / 2 + Math.round(size * 0.36), size, col, { font: 'label', align: 'center', literal: true });
    }, c.textScale), x, y);
}
/** The dialog to name a look: the field with its count, the keys, Cancel and Save. e = { text }. */
function nameDialog(e, act) {
    return {
        label: 'Name of the look', title: '', w: 940, h: 440,
        body: (c, x, y, w) => {
            const fy = y - 30, o = { font: 'label', literal: true, verbatim: true };
            ctlFace(c, x, fy, w, 52, 'field');
            const tw = c.textWidth(e.text, 24, o);
            if (e.text) c.text(e.text, x + 18, fy + 35, 24, C.text, o);
            else c.text('Night drive, Track, Calm ...', x + 22, fy + 34, 20, C.dim, o);
            c.fillRect(x + (e.text ? 20 + tw : 18), fy + 12, 2, 28, C.accent);
            c.text(e.text.length + ' / ' + LK.NAME_MAX, x + w - 16, fy + 33, 16, C.dim, { font: 'label', align: 'right', literal: true });
            const kw = Math.floor((w - 9 * 6) / 10), kh = 44, key = (kx, ky, kwid, word, k, size, col) => {
                nameKey(c, kx, ky, kwid, kh, word, size, col);
                if (c.target && act.looksKey) c.target(kx, ky, kwid, kh, () => act.looksKey(k), 'lkkey|' + k, 8);
            };
            LK.KEYS.forEach((row, r) => {
                const ky = fy + 66 + r * (kh + 6), rx = x + (w - (row.length * (kw + 6) - 6)) / 2, last = r === LK.KEYS.length - 1;
                if (last) key(x, ky, rx - x - 12, 'space', 'space', 18, C.soft);
                row.split('').forEach((ch, k) => key(rx + k * (kw + 6), ky, kw, ch, ch, 20, C.text));
                if (last) { const dx = rx + row.length * (kw + 6) + 6; key(dx, ky, x + w - dx, 'delete', 'delete', 18, C.soft); }
            });
        },
        buttons: [{ label: 'Cancel', run: act.looksNameCancel }, { label: 'Save', kind: 'primary', run: act.looksNameSave }],
    };
}
/** The dialogs of Saved looks over the page: the name keyboard, or Delete asked once more. */
function looksDialog(v, act) {
    const L8 = v.looks || {}, lk = (L8.list || [])[L8.sel];
    if (L8.name) return nameDialog(L8.name, act);
    if (L8.ask && lk) return { label: 'Saved looks', labelColor: 'bad', title: 'Удалить «' + LK.displayName(lk, L8.sel) + '»?', text: 'The place becomes empty. The cabin keeps the colours it shows now.',
        w: 640, h: 300, buttons: [{ label: 'Cancel', run: act.looksDeleteNo }, { label: 'Delete', kind: 'bad', run: act.looksDeleteYes }] };
    return null;
}

/** A colour for each drive mode, in the Colour card's place: the switch, a row of colours a mode, the mode driven now marked. */
function pageModes(cv, v, x, w, act) {
    const m = v.modes || MODE_COLOURS, y0 = T + 64, ph = Math.min(112, (UI.hh() - 64 - 60 - 80) / 3);
    UI.card(cv, x, T, w, UI.hh(), 'Colour by drive mode', { info: INFO.modes });
    cv.text('Change the colour with the drive mode', x + 20, y0 + 22, 18, C.text, lit);
    UI.toggle(cv, x + w - 20, y0 + 16, !!m.on, act.modes, 'lmodeson');
    // what the car says, so a car that names its modes otherwise can be told from one that says nothing
    if (!v.mode) cv.text(v.modeRaw == null ? 'The car has not said its drive mode yet' : 'A drive mode Lights does not know: ' + String(v.modeRaw).slice(0, 30), x + 20, y0 + 46, 15, C.amber, lit);
    else if (v.modeLast) {
        // what the last change of mode did, and what the lights answered (a write refused says so)
        const ml = v.modeLast, err = (v.ambient && v.ambient.error) || v.modeLink;
        const name = (MODE_ROWS.filter((r) => r[0] === ml.m)[0] || [ml.m, ml.m])[1];
        // (two lines at most, the first a little higher, clear of the Comfort row: one long line ran into it, 2026-12-12)
        UI.fitText(cv, 'Last change, ' + name + ': ' + ml.what + (err ? '. The lights: ' + plainErr(err) : ''), x + 20, y0 + 46, 15, err ? C.amber : C.dim, Object.assign({ up: 9 }, lit), w - 40);
    }
    MODE_ROWS.forEach((r, i) => {
        const y = y0 + 60 + i * ph, cw = (w - 40) / COLOURS.length, rr = Math.min(22, ph / 2 - 20, cw / 2 - 6), now = v.mode === r[0];
        cv.text(r[1], x + 20, y + 16, 18, now ? C.accent : C.text, { font: 'bold', literal: true });
        if (now) cv.text('now', x + w - 20, y + 16, 16, C.accent, { align: 'right', literal: true });
        COLOURS.forEach((c, j) => {
            const cx = x + 20 + cw * (j + 0.5), cy = y + 30 + rr, on = same(m[r[0]], c[1]);
            cv.circle(cx, cy, rr, c[1].concat([m.on ? 255 : 120]));
            if (on) cv.arc(cx, cy, rr + 3.5, rr + 6, 0, 360, C.text);
            if (cv.target) UI.controlTarget(cv, cx - cw / 2, cy - rr - 9, cw, 2 * rr + 18, () => act.modeColour(r[0], c[1]), 'lmode|' + r[0] + '|' + j, 12, UI.disc(cx, cy, rr));
        });
    });
    const dw = UI.button(cv, x + 20, T + UI.hh() - 64, 'Done', () => act.modesOpen(false), { key: 'lmodesdone' });
    // the crossing: beside Done, its switch on the right
    if (act.modesCross) {
        cv.text('Fade into the new colour (1.5 s)', x + 20 + dw + 40, T + UI.hh() - 32, 18, C.text, lit);
        UI.toggle(cv, x + w - 20, T + UI.hh() - 38, m.cross !== false, act.modesCross, 'lmodescross');
    }
}

function pageBmw(cv, v, x, w, act, g30) {
    const b = v.bmw || {}, hh = UI.hh(), compact = hh < 398, y0 = T + (compact ? 42 : 64);
    UI.card(cv, x, T, w, hh, 'BMW colours', { info: INFO.bmw });
    cv.text('BMW colours only', x + 20, y0 + 22, 18, C.text, lit);
    UI.toggle(cv, x + w - 20, y0 + 16, !!b.on, act.bmwOnly, 'lbmwon');
    const binding = g30 && !!b.binding;
    if (!compact) UI.wrap(cv, binding ? 'Кнопки обменяются назначениями. Белый цвет остаётся на месте.' :
        'Светом управляет автомобиль. Выключите этот режим для схем Lights RU и красного сигнала двери.', 15, w - 40)
        .slice(0, 2).forEach((ln, i) => cv.text(ln, x + 20, y0 + 50 + i * 20, 15, C.dim, lit));
    const total = g30 ? G30.stock.length : 12, selected = g30 ? G30.stockNumber(b.slot, b.order) : b.slot;
    const gy = compact ? T + 92 : y0 + 96;
    const gh = compact ? Math.min(50, Math.floor((hh - 228) / 2)) : Math.max(44, Math.min(64, (hh - 314) / 2));
    for (let i = 0; i < total; i++) {
        const n = g30 ? G30.stockSlot(i, b.slot, b.order) : i + 1;
        const gw = (w - 40) / (i < 6 ? 6 : total - 6);
        const cx = x + 20 + gw * (i % 6), cy = gy + Math.floor(i / 6) * (gh + 12), on = selected === i + 1;
        ctlFace(cv, cx + 4, cy, gw - 8, gh, on ? 'primary' : 'ctl');
        cv.text(String(i + 1), cx + gw / 2, cy + gh / 2 + (g30 ? 2 : 8), g30 && compact ? 17 : 22,
            on ? C.onAccent : C.text, { font: 'bold', align: 'center', literal: true });
        if (g30) {
            const c = G30.stock[i], sy = cy + gh - (compact ? 9 : 15);
            cv.roundRect(cx + 14, sy, gw - 28, compact ? 5 : 9, 2, c.rgb.concat(255));
            if (c.white) cv.roundRect(cx + 14, sy, gw - 28, compact ? 2 : 3, 1, [255, 255, 255, 255]);
        }
        if (binding) {
            if (cv.target && i !== 4) cv.target(cx + 4, cy, gw - 8, gh, () => act.bmwAssign(i + 1), 'lassign|' + (i + 1), 8);
        } else if (cv.target) cv.target(cx + 4, cy, gw - 8, gh, () => act.bmwSlot(n), 'lslot|' + n, 8);
    }
    const ly = gy + 2 * gh + (compact ? 34 : 42);
    const line = binding ? ['Выберите номер фактического цвета. Свет не изменится.', C.text]
        : b.note ? [b.note, C.amber] : b.error ? ['Автомобиль не подтвердил смену цвета.', C.amber] : b.busy ? ['Отправка команды…', C.dim]
        : selected ? ['Выбрана схема ' + selected + ' из ' + total + (g30 ? ' · ' + G30.stock[selected - 1].name : ''), C.green] : ['The car has not said its colour yet', C.dim];
    UI.fitText(cv, line[0], x + 20, ly, 16, line[1], lit, w - 40);
    if (!g30) UI.fitText(cv, 'Цвета зависят от комплектации автомобиля.', x + 20, ly + 22, 14, C.dim, lit, w - 40);
    if (!b.on) UI.button(cv, x + 20, T + hh - 64, 'Done', () => act.bmwOpen(false), { key: 'lbmwdone' });
    if (binding || (g30 && b.on && v.armed && selected && selected !== 5 && !b.busy && !b.error)) {
        UI.button(cv, x + 20, T + hh - 64, binding ? 'Отмена' : 'Уточнить цвет', act.bmwBind, { key: 'lbmwbind' });
    }
    if (!binding && b.before && b.before !== b.slot) {
        const t = 'Back to colour', bw = Math.ceil(cv.textWidth(t, 17, { font: 'label' })) + 48;
        UI.button(cv, x + w - 20 - bw, T + hh - 64, t, act.bmwBack, { key: 'lbmwback' });
    }
}

/* ---------- Party ---------- */

function pageParty(cv, v, st, t, act) {
    const list = v.presets || PF.READY, p = list[v.preset || 0] || list[0] || PF.READY[0];
    if (v.edit && p && !p.ready) return partyEditor(cv, v, p, act);
    const lw = UI.pw(640);
    UI.card(cv, L, T, lw, UI.hh(), p.name, { info: p.kind === 'flash' ? INFO.flash : INFO.party });
    // this moment of the show: flashing, each beat's lamps full on; smooth, each beat fading into the next
    const smooth = v.smoothOf ? v.smoothOf(p) : false, now = PF.at(p, v.beatF != null ? v.beatF : v.beat || 0, smooth), on = {};
    Object.keys(now.lamps).forEach((fn) => { on[fn] = (LAMP_COL[fn] || [255, 255, 240]).concat([now.lamps[fn]]); });
    const amb = now.amb, ambB = Math.round(100 * now.ambLevel);
    // Keep the entire control row (read coding, stop) clear of the lamps.
    lampPreview(cv, L + 24, T + 118, lw - 48, UI.hh() - 216, on);
    if (p.kind === 'flow') {
        const phase = PF.flowW(v.beatF != null ? v.beatF : v.beat || 0);
        const scene = v.ambient && v.ambient.scene, rgb = scene && scene.upper ? scene.upper.rgb : [120, 200, 255];
        const step = (lw - 38) / 12;
        for (let k = 0; k < 12; k++) band(cv, L + 24 + k * step, T + UI.hh() - 76, step - 10, rgb, CVW.flowAt(k / 11, phase));
    } else band(cv, L + 24, T + UI.hh() - 76, lw - 48, amb, ambB / 100);
    // Current beat.
    const bw = (lw - 40) / PF.BEATS;
    for (let i = 0; i < PF.BEATS; i++) cv.roundRect(L + 20 + i * bw + 2, T + UI.hh() - 46, bw - 4, 8, 4, i === (v.beat || 0) ? C.accent : p.beats[i].length || PF.ambAt(p, i) ? UI.withAlpha(C.accent, 0.38) : C.row);   // in the page's blues, no grey (owner 2026-12-01 23:38)
    const g = gateLine(v, 'sequence');
    if (g) UI.fitText(cv, g[0], L + 20, T + UI.hh() - 16, 14, g[1], lit, lw - 40);
    const sw = stopAll(cv, v, L + lw - 20, T + 52, act);
    // the same Read coding as on Outside (owner 2026-12-04 03:31: both pages need what the car's units say), to the
    // same reading page
    if (act.coding) {
        const rw = Math.ceil(cv.textWidth('Read coding', 17, { font: 'bold' })) + 44;
        UI.button(cv, L + lw - 20 - (sw ? sw + 12 : 0) - rw, T + 52, 'Read coding', act.coding, { key: 'lcoding2' });
    }
    // right: the shows, ready made or yours, in two columns; a ready one is copied into Yours to be edited
    const x = L + lw + 14, w = R - x, mine = v.group === 'Yours';
    UI.card(cv, x, T, w, UI.hh(), 'Light shows', { info: INFO.party });
    UI.segmented(cv, x + w - 20, T + 70, PF.GROUPS.concat([['Yours', 'Yours (' + (v.mineCount || 0) + ')']]), v.group || 'Party', act.group, 'lgroup');
    if (mine && !list.length) cv.text('None yet: pick a ready made show and tap Copy and edit', x + 20, T + 130, 16, C.dim, lit);
    const per = Math.ceil(list.length / 2), cw = (w - 30) / 2, rh = Math.min(48, (UI.hh() - 180) / Math.max(1, per));
    list.forEach((q, i) => {
        const cx = x + 10 + Math.floor(i / per) * (cw + 10), yy = T + 100 + (i % per) * rh, sel = i === (v.preset || 0);
        if (sel) UI.listBand(cv, cx + 8, yy, cw - 8, rh - 4);
        cv.text(q.name, cx + 16, yy + rh / 2 + 4, 17, sel ? C.text : C.dim, { font: 'bold', literal: true });
        cv.text((v.msOf ? v.msOf(q) : q.beatMs) + ' ms', cx + cw - 16, yy + rh / 2 + 3, 13, C.dim, { align: 'right', literal: true });
        if (cv.target) cv.target(cx, yy, cw, rh - 4, () => act.pick(i), 'lpre|' + (q.id || i), 16);
    });
    // Play, Pause (keeps the beat, Play goes on from it) and Stop; editing while nothing plays
    const running = v.lamps && (v.lamps.running === 'sequence' || v.lamps.running === 'strobe'), paused = v.paused != null, by = T + UI.hh() - 64;
    let bx = x + 20;
    bx += UI.button(cv, bx, by, running || (v.playing && !v.armed) ? 'Pause' : paused ? 'Go on' : 'Play', running || (v.playing && !v.armed) ? act.pause : act.play, { key: 'lplay', filled: true }) + 12;
    if (running || paused || v.playing) bx += UI.button(cv, bx, by, 'Stop', act.stop, { key: 'lstop' }) + 12;
    else if (act.edit) UI.button(cv, bx, by, p.ready ? 'Copy and edit' : 'Edit', act.edit, { key: 'ledit' });
    // how fast it goes: every show, a ready made one too (kept apart, the show stays as it came)
    UI.stepper(cv, x + w - 20, by + 22, v.msOf ? v.msOf(p) : p.beatMs, { unit: 'ms', decimals: 0, key: 'lspd', onMinus: () => act.speed(-1), onPlus: () => act.speed(1) });
    // from beat to beat: a flash, or a fade in and out (the Flow always fades)
    if (p.kind !== 'flow' && p.kind !== 'flash') {
        const choices = [['flash', 'Flash'], ['smooth', 'Smooth']];
        const opts = { rawKey: 'p96seg|lsmooth', size: 15, minW: 72, pad: 8, gap: 8 };
        UI.optionField(cv, x + w - 200 - UI.fieldWidth(cv, choices, opts), by + 22, choices,
            smooth ? 'smooth' : 'flash', (k) => act.smooth(k === 'smooth'), opts);
    }
}

/** A show of yours, beat by beat: a row per light and one for the cabin's colour, tap a beat to switch it. */
function partyEditor(cv, v, p, act) {
    const w = R - L, hh = UI.hh();
    UI.card(cv, L, T, w, hh, 'Edit: ' + p.name, { info: INFO.edit });
    // its speed, and the way out
    const cy = T + 30;
    cv.text('Beat', L + w - 640, cy + 6, 15, C.dim, lit);
    UI.stepper(cv, L + w - 430, cy, p.beatMs, { unit: 'ms', decimals: 0, key: 'lspeed', onMinus: () => act.speed(-1), onPlus: () => act.speed(1) });
    let bx = L + w - 410;
    bx += UI.button(cv, bx, cy - 20, 'Delete', act.remove, { key: 'ldel' }) + 10;
    UI.button(cv, bx, cy - 20, 'Done', act.done, { key: 'ldone', filled: true });
    const rows = PR.LIGHTS.concat([['amb', 'Cabin colour']]);
    const top = T + 64, lab = 170, rh = Math.floor((hh - 76) / rows.length), cw = (w - 40 - lab) / PF.BEATS;
    for (let b = 0; b < PF.BEATS; b++) if (b % 4 === 0) cv.fillRect(Math.round(L + 20 + lab + b * cw), top - 2, 1, rh * rows.length, UI.ink(30));
    rows.forEach((r, i) => {
        const y = top + i * rh, amb = r[0] === 'amb';
        cv.text(r[1], L + 24, y + rh / 2 + 5, 14, C.dim, { literal: true });
        for (let b = 0; b < PF.BEATS; b++) {
            const cx = L + 20 + lab + b * cw, on = amb ? PF.ambAt(p, b) : p.beats[b].indexOf(r[0]) >= 0;
            const fill = amb ? (on ? [on[0], on[1], on[2], 230] : C.row) : on ? LAMP_COL[r[0]] || C.accent : C.row;
            cv.roundRect(cx + 2, y + 2, cw - 4, rh - 4, 6, fill);
            if (b === (v.beat || 0) && v.playing) cv.strokeRoundRect(cx + 1, y + 1, cw - 2, rh - 2, 7, 2, C.text);
            if (cv.target) cv.target(cx, y, cw, rh, () => act.cell(b, r[0]), 'lcell|' + r[0] + '|' + b, 6);
        }
    });
}

/* ---------- Outside: the coding settings ---------- */

const OUTSIDE = [
    { key: 'rearFog', label: 'Rear fog lights', hint: 'One side is the European rule; both is a coding change', options: [['one', 'Left only'], ['both', 'Both']] },
    { key: 'tipBlink', label: 'Indicator on a tap', hint: 'Flashes when the stalk is tapped, not held', options: [['3', '3'], ['5', '5'], ['7', '7'], ['10', '10']] },
    { key: 'lightsOff', label: 'Lights fully off', hint: 'The light switch may switch everything off', options: [['no', 'Not allowed'], ['yes', 'Allowed']] },
    { key: 'drlRear', label: 'Rear lights with the DRL', hint: 'The tail lights on with the daytime lights', options: [['off', 'Off'], ['on', 'On']] },
    { key: 'drlBright', label: 'Daytime light brightness', hint: 'How bright the DRL ring burns, in %', options: [['low', 'Lower'], ['std', 'Standard'], ['high', 'Higher']] },
];

function pageOutside(cv, v, st, t, act) {
    const o = v.outside || {}, want = v.outsideWant || {};
    const pick = (k, d) => (want[k] != null ? want[k] : o[k] != null ? o[k] : d);
    const drl = pick('drlBright', 'std') === 'low' ? 0.6 : pick('drlBright', 'std') === 'high' ? 1 : 0.8;
    const lamps = { parkL: [235, 242, 255, drl], parkR: [235, 242, 255, drl] };
    if (pick('drlRear', 'off') === 'on') { lamps.brake = [255, 40, 40, 0.55]; }
    lamps.rearFog = [255, 40, 30, 0.9];
    lamps.rearFogR = pick('rearFog', 'one') === 'both' ? lamps.rearFog : null;
    // the tap indicator: N flashes, then a pause (a tap on the stalk)
    const n = Number(pick('tipBlink', '3')) || 3, ph = (t * 1.5) % (n + 2);
    if (ph < n && ph % 1 < 0.5) lamps.indL = [255, 170, 30, 1];
    UI.card(cv, L, T, UI.pw(820), UI.hh(), 'Предпросмотр');
    lampPreview(cv, L + 24, T + 48, UI.pw(820) - 48, UI.hh() - 100, lamps);
    const g = gateLine(v, 'outside');
    if (g) cv.text(g[0], L + 20, T + UI.hh() - 20, 14, g[1], lit);
    // right: the settings as the car's popup rows (title, what the car has now in mint, the choice), then the buttons
    const x = L + UI.pw(820) + 14, w = R - x;
    UI.textTabs(cv, x, T, w, ['Settings', 'Lamps now'], v.outTab || 0, act.outTab, 'louttab');
    if (!v.outTab) {
        const compact = UI.hh() < 400;
        const rh = Math.min(72, (UI.hh() - (compact ? 120 : 150)) / OUTSIDE.length);
        OUTSIDE.forEach((r, i) => {
            const y = T + 56 + i * rh, cur = o[r.key], mid = y + rh / 2;
            if (i) cv.fillRect(x, Math.round(y), w, 1, C.hair);
            const left = x + w - UI.fieldWidth(cv, r.options);
            const hint = cur == null ? (compact ? null : r.hint) : 'In the car now: ' + cur;
            UI.fitText(cv, r.label, x + 4, mid + (hint ? -4 : 6), 18, C.text, { font: 'label', literal: true }, left - x - 12);
            if (hint) UI.fitText(cv, hint, x + 4, mid + 17, 14, C.sub, lit, left - x - 12);
            UI.optionField(cv, left, mid, r.options, want[r.key] || null, (val) => act.outside(r.key, val),
                { h: Math.min(48, rh - 12), rawKey: 'p96seg|lout|' + r.key });
        });
        if (compact) {
            cv.text('Выбор сохранён в приложении.', x, T + UI.hh() - 56 + 16, 14, C.amber, lit);
            cv.text('Настройки автомобиля не изменены.', x, T + UI.hh() - 56 + 38, 14, C.amber, lit);
        } else UI.wrap(cv, 'Kept, not sent yet: writing needs this car\'s coding read first, then each change gets a backup, a read back and an undo.', 14, w)
            .forEach((ln, i) => cv.text(ln, x, T + UI.hh() - 82 + i * 18, 14, C.amber, lit));
    } else {
        const live = v.live || {}, rows = (live.rows || []).slice(0, 8);
        if (!rows.length) cv.text(live.note || 'Reading...', x + 4, T + 90, 16, C.sub, lit);
        rows.forEach((r, i) => {
            const y = T + 80 + i * 34;
            if (i) cv.fillRect(x, y - 24, w, 1, C.hair);
            cv.text(r[0], x + 4, y, 16, C.text, lit);
            cv.text(r[1], x + w - 4, y, 17, r[2] ? C.green : C.sub, { font: 'bold', align: 'right', literal: true });
        });
    }
    const by = T + UI.hh() - 50;
    const cw = Math.ceil(cv.textWidth('Read coding', 17, { font: 'bold' })) + 44;
    UI.button(cv, x + w - cw, by, 'Read coding', act.coding, { key: 'lcoding' });
}

/* ---------- Reading the coding (coding.js): reads only, every read kept ---------- */

function qrLib() { try { return require('./garage_qr'); } catch (e) { return require('../../lib/qr'); } }
const QR_ROOM = 700;           // bytes a code carries: version 20 or so, big enough modules for a photo of the car's screen (1200 was too dense to read back)

function pageCoding(cv, v, st, t, act) {
    const c = v.coding || {}, s = c.state, lw = UI.pw(900), x = L + lw + 14, w = R - x, hh = UI.hh();
    if (c.codes) {
        // a code as big as the page allows, dark on white with its quiet zone, then how to send them
        const code = c.codes[c.page], q = qrLib().encode(code, { ecl: 'L', maxVersion: 30 });
        const n = q.size + 8, px = Math.max(2, Math.floor(hh / n)), side = n * px, qx = L + Math.round((lw - side) / 2), qy = T + Math.round((hh - side) / 2);
        cv.roundRect(qx, qy, side, side, Math.min(18, 3 * px), '#ffffff');
        qrLib().draw(cv, q, qx, qy, px, { light: null });
        UI.card(cv, x, T, w, hh, 'Code ' + (c.page + 1) + ' of ' + c.codes.length);
        UI.wrap(cv, 'Take a photo of each code, in any order, and send the photos. Together they hold the whole read; nothing leaves the car any other way.', 17, w - 40)
            .forEach((ln, i) => cv.text(ln, x + 20, T + 70 + i * 24, 17, C.text, lit));
        const by = T + hh - 64;
        UI.button(cv, x + 20, by, 'Previous', () => act.codingPage(-1), { key: 'lcprev' });
        UI.button(cv, x + 160, by, 'Next', () => act.codingPage(1), { key: 'lcnext', filled: true });
        const dw = Math.ceil(cv.textWidth('Done', 17, { font: 'bold' })) + 44;
        UI.button(cv, x + w - 20 - dw, by, 'Done', act.codingClose, { key: 'lcdone' });
        return;

    }
    const run = s && s.running;
    if (c.ask && !run) {
        // the full search has its own screen: what it does, then Start
        UI.card(cv, L, T, R - L, hh, 'Full search');
        UI.wrap(cv, 'Searches everything from the beginning: every place in the body controller, both headlight units and the engine unit, also the ones that were searched before.', 20, R - L - 60)
            .forEach((ln, i) => cv.text(ln, L + 20, T + 84 + i * 28, 20, C.text, lit));
        UI.wrap(cv, 'It is the slow one. Use it when something seems to be missing, or after the car was coded or updated. Read now is enough otherwise: it reads what is known already and goes on where the search stopped.', 17, R - L - 60)
            .forEach((ln, i) => cv.text(ln, L + 20, T + 164 + i * 24, 17, C.dim, lit));
        UI.wrap(cv, 'Nothing in the car changes, and nothing found before is lost. You can stop it at any time and go on later.', 17, R - L - 60)
            .forEach((ln, i) => cv.text(ln, L + 20, T + 234 + i * 24, 17, C.dim, lit));
        UI.button(cv, L + 20, T + hh - 64, 'Start the full search', act.codingFull, { key: 'lcfullgo', filled: true });
        const kw = Math.ceil(cv.textWidth('Back', 17, { font: 'bold' })) + 44;
        UI.button(cv, R - 20 - kw, T + hh - 64, 'Back', () => act.codingAsk(false), { key: 'lcaskback' });
        return;
    }
    UI.card(cv, L, T, lw, hh, run && s.full ? 'Full search: everything from the beginning' : 'Read the coding');
    const pr = run ? require('./coding').progress(s) : null;
    if (pr) {
        // while it reads (owner 2026-12-11 23:12): what it reads now, each unit's turn, how far, how long is left
        UI.fitText(cv, 'Reads only, nothing in the car changes. Stay parked with the ignition on.', L + 20, T + 70, 16, C.dim, lit, lw - 40);
        UI.fitText(cv, pr.now, L + 20, T + 104, 17, C.text, lit, lw - 40);
        const bw = lw - 40;
        cv.roundRect(L + 20, T + 118, bw, 8, 4, C.track);
        cv.roundRect(L + 20, T + 118, Math.max(8, bw * pr.all), 8, 4, C.accent);
        const lw2 = require('./coding').leftWords(pr.left);
        UI.fitText(cv, 'All four units: ' + Math.round(pr.all * 100) + ' %, ' + s.found + ' records found, ' + (lw2 ? lw2 + ' left at most' : 'working out how long it takes'), L + 20, T + 150, 16, C.text, lit, bw);
        pr.units.forEach((u, i) => {
            const y = T + 180 + i * 24;
            cv.text(u.name, L + 20, y, 16, u.on ? C.accent : C.dim, u.on ? { font: 'bold', literal: true } : lit);
            UI.fitText(cv, u.says, L + 20 + Math.min(220, bw * 0.4), y, 16, u.on ? C.text : C.dim, lit, bw - Math.min(220, bw * 0.4));
        });
    } else {
        UI.wrap(cv, 'Reads the coding of the body controller, both headlight units and the engine unit, reads only: nothing in the car changes. Stay parked with the ignition on. What was found once is remembered: the next read skips the search and goes on where it stopped.', 17, lw - 40)
            .forEach((ln, i) => cv.text(ln, L + 20, T + 70 + i * 24, 17, C.text, lit));
        UI.wrap(cv, 'Every read is kept in the app as a backup: a change to the coding, when it comes, starts from it and can always go back to it.', 16, lw - 40)
            .forEach((ln, i) => cv.text(ln, L + 20, T + 166 + i * 22, 16, C.dim, lit));
    }
    if (run) { /* drawn above */ } else if (s && s.dump) {
        cv.text((s.dump.complete === false ? 'So far: ' : 'Done: ') + s.found + ' records read' + (c.saved ? ', kept in the app' : ''), L + 20, T + 240, 17, s.found ? C.green : C.amber, lit);
        // how each unit answered, so a read that found little says why
        require('./coding').unitLines(s.dump).slice(0, 4).forEach((ln, i) => UI.fitText(cv, ln, L + 20, T + 266 + i * 20, 15, C.dim, lit, lw - 40));
    }
    const note = c.note || (s && s.note);
    if (note) UI.fitText(cv, note, L + 20, T + (s && s.dump && !s.running ? 214 : run ? 284 : 260), 16, C.amber, lit, lw - 40);
    const by = T + hh - 64;
    if ((s && s.running) || c.waiting) UI.button(cv, L + 20, by, c.waiting ? 'Cancel' : 'Stop', act.codingStop, { key: 'lcstop' });
    else {
        UI.button(cv, L + 20, by, 'Read now', act.codingRead, { key: 'lcread', filled: true });
        if (act.codingAsk) UI.button(cv, L + 36 + Math.ceil(cv.textWidth('Read now', 17, { font: 'bold' })) + 44, by, 'Full search', () => act.codingAsk(true), { key: 'lcfull' });
    }
    const cw = Math.ceil(cv.textWidth('Back', 17, { font: 'bold' })) + 44;
    UI.button(cv, L + lw - 20 - cw, by, 'Back', act.codingClose, { key: 'lcback' });
    // right: the reads kept, newest first, and the codes to send the newest
    UI.card(cv, x, T, w, hh, 'Kept in the app');
    // what changed since the read before: how a setting's place is found (read, change it with a coding app, read again)
    const ch = c.changes, nList = ch ? 3 : 7;
    const list = (c.list || []).slice(0, nList);
    if (ch && !(s && s.running)) {
        const cy = T + 80 + nList * 34 + 6;
        cv.fillRect(x + 20, cy - 22, w - 40, 1, C.hair);
        cv.text(ch.length ? 'Changed since the read before' : 'Nothing changed since the read before', x + 20, cy, 16, ch.length ? C.green : C.dim, { font: 'bold', literal: true });
        ch.slice(0, 4).forEach((cc, i) => UI.fitText(cv, require('./coding').changeLine(cc), x + 20, cy + 28 + i * 26, 15, C.text, lit, w - 40));
        if (ch.length > 4) cv.text('and ' + (ch.length - 4) + ' more, in the app\'s log', x + 20, cy + 28 + 4 * 26, 14, C.dim, lit);
    }
    if (!list.length) cv.text('No read yet', x + 20, T + 96, 17, C.dim, lit);
    list.forEach((d, i) => {
        const y = T + 80 + i * 34;
        cv.text(String(d.at || '').replace('T', ' ').slice(0, 16), x + 20, y, 16, C.text, lit);
        cv.text(d.found == null ? '' : d.found + ' records', x + w - 20, y, 16, C.dim, { align: 'right', literal: true });
    });
    if (list.length && !(s && s.running)) UI.button(cv, x + 20, by, 'Show as QR codes', act.codingShow, { key: 'lcshow' });
}

/* ---------- helpers ---------- */

const CUSTOM_START = [255, 70, 160];
/** The OS X look of a colour (D30, the car's own colour choice): a round lens lit from the top left, its glow, a ring
 * round the one chosen, the name under it; Custom has the colour wheel as its ring. */
function colourBall(cv, cx, cy, r, name, rgb, sel, custom, bare) {
    // OS X's colour discs (the owner's photo 20:45): a flat disc of the colour, lit softly from above (no glossy
    // spot), a faint halo of its own light; the chosen one inside a thin white ring with a gap; Custom a ring of
    // every hue round the colour picked
    for (let k = 6; k >= 1; k--) cv.circle(cx, cy, r + k * 2.2, rgb.concat([sel ? 14 : 8]));
    if (custom) for (let a = 0; a < 360; a += 5) cv.arc(cx, cy, r + 2.5, r + 5.5, a, a + 5.5, hsv(a).concat([255]));
    else if (sel) cv.arc(cx, cy, r + 4, r + 6, 0, 360, UI.withAlpha(C.strong, 0.92));
    const lift = (c, f) => c.map((v) => Math.round(v + (255 - v) * f));
    cv.circle(cx, cy, r, mixRgb(rgb, [0, 0, 0], 0.12).concat([255]));
    for (let k = 1; k <= 8; k++) cv.circle(cx, cy - k * r * 0.035, r * (1 - k * 0.07), lift(rgb, k * 0.018).concat([255]));
    // bare (the rows are tight while Fade shows its own): no name and no glow line under it
    if (bare) return;
    cv.text(name, cx, cy + r + 22, 14, sel ? C.text : C.dim, { font: sel ? 'bold' : 'label', align: 'center', literal: true });
    if (sel) UI.glowLine(cv, cx, cy + r + 29, Math.min(46, r * 1.6));
}
function mixRgb(a, b, f) { return a.map((v, i) => Math.round(v + (b[i] - v) * f)); }
/** The palette behind Custom: 12 hues from light to deep, a row of whites and greys, and Done. */
function palette(cv, x, y, w, h, cur, act) {
    const rows = [[0.35, 1], [0.7, 1], [1, 1], [1, 0.62]], n = 12, gap = 6, dw = 92;
    const cw = (w - dw - gap * n) / n, ch = (h - gap * rows.length) / (rows.length + 1);
    const tone = (hue, sat, val) => hsv(hue).map((c) => Math.round((255 - (255 - c) * sat) * val));
    rows.forEach((rw, j) => {
        for (let i = 0; i < n; i++) {
            const rgb = tone(i * 30, rw[0], rw[1]), cx = x + i * (cw + gap), cy = y + j * (ch + gap), sel = same(cur, rgb);
            cv.roundRect(cx, cy, cw, ch, 6, rgb.concat([255]));
            if (sel) cv.strokeRoundRect(cx - 2, cy - 2, cw + 4, ch + 4, 7, 2, C.text);
            if (cv.target) UI.controlTarget(cv, cx, cy, cw + gap, ch + gap, () => act.customPick(rgb), 'lpal|' + j + '|' + i, 6, {x: cx, y: cy, w: cw, h: ch, r: 6});
        }
    });
    const greys = [[255, 245, 230], [255, 255, 255], [200, 210, 225], [150, 160, 175], [120, 200, 255], [255, 170, 30]];
    const gw = (w - dw - gap * greys.length) / greys.length, gy = y + rows.length * (ch + gap);
    greys.forEach((rgb, i) => {
        const cx = x + i * (gw + gap), sel = same(cur, rgb);
        cv.roundRect(cx, gy, gw, ch, 6, rgb.concat([255]));
        if (sel) cv.strokeRoundRect(cx - 2, gy - 2, gw + 4, ch + 4, 7, 2, C.text);
        if (cv.target) UI.controlTarget(cv, cx, gy, gw + gap, ch + gap, () => act.customPick(rgb), 'lpal|g|' + i, 6, {x: cx, y: gy, w: gw, h: ch, r: 6});
    });
    // Done, and the colour picked now as a lens above it
    const bx = x + w - dw + 8, bw = dw - 8;
    if (cur) { cv.circle(bx + bw / 2, y + h / 2 - 30, 18, cur.concat([255])); cv.circle(bx + bw / 2 - 6, y + h / 2 - 36, 6, [255, 255, 255, 90]); }
    ctlFace(cv, bx, y + h - 44, bw, 44, 'primary');
    cv.text('Done', bx + bw / 2, y + h - 16, 16, C.onAccent, { font: 'bold', align: 'center', literal: true });
    if (cv.target) cv.target(bx, y + h - 44, bw, 44, act.customOpen, 'lpaldone', 8);
}
function same(a, b) { return !!a && !!b && a.every((x, i) => Math.abs(x - b[i]) < 4); }
function hsv(h) {
    const f = (n) => { const kk = (n + h / 60) % 6; return Math.round(255 * (1 - Math.max(0, Math.min(kk, 4 - kk, 1)))); };
    return [f(5), f(3), f(1)];
}

/* ---------- How to use ---------- */

// How to use the stalk.
const STALK_PULLS = 5, PULL_S = 1, SHOW_S = 2.6, HOLD_S = 2, ROUND_S = 10;
function stalkHowTo(cv, x, y, w, h, t) {
    const p = t % ROUND_S, showAt = STALK_PULLS * PULL_S, holdAt = showAt + SHOW_S, endAt = holdAt + HOLD_S;
    let pulled = 0, count = 0, high = 0, held = 0, say;
    if (p < showAt) {
        const q = p % PULL_S, i = Math.floor(p / PULL_S);
        // in for 0.3 s: the flasher lights the high beam while the stalk is pulled
        pulled = q < 0.15 ? q / 0.15 : q < 0.45 ? 1 : q < 0.6 ? 1 - (q - 0.45) / 0.15 : 0;
        high = q >= 0.15 && q < 0.45 ? 1 : 0;
        count = i + (q >= 0.45 ? 1 : 0);
        say = 'pull ' + Math.min(STALK_PULLS, i + 1) + ' of ' + STALK_PULLS + ', quickly';
    } else if (p < endAt) {
        count = STALK_PULLS;
        // the Flash show: both high beams every other beat of 300 ms
        high = Math.floor((p - showAt) / 0.3) % 2 === 0 ? 1 : 0;
        if (p >= holdAt) {
            const q = p - holdAt;
            pulled = Math.min(1, q / 0.15);
            held = Math.min(1, q / HOLD_S);
        }
        say = p < holdAt ? 'the Flash show runs' : 'hold the stalk 2 s to stop';
    } else {
        say = 'stopped, the car has its lights back';
    }
    const carH = Math.round((h - 50) * 0.64);
    band(cv, x + 24, y + carH / 2, w - 48, LAMP_COL.high, high ? 1 : 0);
    // under it the stalk: the column's hub, the stalk out to the right, pulled towards the driver (down on the picture)
    const gap = 26, len = Math.max(80, Math.min(150, w * 0.32)), span = 30 + len + 56 + (STALK_PULLS - 1) * gap + 8, px = x + (w - span) / 2 + 30, py = y + carH + (h - 50 - carH) * 0.42;
    const a = (12 - 26 * pulled) * Math.PI / 180, ex = px + len * Math.cos(a), ey = py - len * Math.sin(a);
    cv.arc(px, py, 22, 30, 0, 360, UI.withAlpha(C.soft, 0.5));
    cv.line(px, py, ex, ey, 11, UI.withAlpha(C.text, 0.85));
    cv.circle(ex, ey, 10, C.text);
    if (pulled > 0.05 && !held) {
        // an arrow along the pull
        const ax = px + len + 24, ay0 = py - 22, ay1 = py + 20;
        cv.line(ax, ay0, ax, ay1, 3, C.accent);
        cv.stroke([[ax - 8, ay1 - 10], [ax, ay1], [ax + 8, ay1 - 10]], 3, C.accent);
    }
    // the pulls counted, then the hold filling up, right of the stalk
    const d0 = px + len + 56, dy = py;
    for (let k = 0; k < STALK_PULLS; k++) {
        cv.arc(d0 + k * gap, dy, 6, 8, 0, 360, UI.withAlpha(C.soft, 0.7));
        if (k < count) cv.circle(d0 + k * gap, dy, 8, C.accent);
    }
    if (held > 0) {
        const bw = (STALK_PULLS - 1) * gap + 16, bx = d0 - 8, by = dy + 20;
        cv.roundRect(bx, by, bw, 8, 4, UI.withAlpha(C.soft, 0.35));
        cv.roundRect(bx, by, Math.max(8, bw * held), 8, 4, C.accent);
    }
    cv.text(say, x + w / 2, y + h - 18, 17, C.soft, { font: 'label', align: 'center', literal: true });
}

const TOPICS = [
    { title: 'Ambient light', draw: (cv, x, y, w, h, t) => {
        band(cv, x + 24, y + (h - 40) / 2, w - 48, hsv((t * 40) % 360));
        cv.text('every region in one colour, or each its own', x + w / 2, y + h - 18, 17, C.soft, { font: 'label', align: 'center', literal: true });
    },
        text: 'Ambient: pick a colour, an effect and how bright, for every light at once (All) or one region (Dash, Front doors, ...). It stays on when you leave the app and comes back at the next start. The car\'s own colour gives the lights back to the car.\n\nTurn the cabin with a finger to see each region. The colour goes out over the body controller, about five writes a second, so a moving effect is gentle rather than fast.' },
    { title: 'Saved looks', draw: (cv, x, y, w, h, t) => {
        // four looks, each put on in turn: its tile lit, its colours on a strip of cabin light under them
        const demo = [['Night drive', [[30, 80, 255], [150, 40, 255]]], ['Track', [[255, 30, 20], [255, 110, 0]]], ['Calm', [[120, 200, 255], [255, 245, 230]]], ['Winter', [[120, 200, 255]]]];
        const n = Math.floor(t / 1.5) % demo.length, tw = Math.min(170, (w - 60) / 4), x0 = x + (w - 4 * tw - 30) / 2, ty = y + h / 2 - 70;
        demo.forEach((d, i) => {
            const tx = x0 + i * (tw + 10), on = i === n;
            ctlFace(cv, tx, ty, tw, 84, on ? 'primary' : 'ctl');
            let size = 17;
            while (size > 11 && cv.textWidth(d[0], size, { font: 'bold' }) > tw - 14) size--;
            cv.text(d[0], tx + tw / 2, ty + 30, size, on ? C.onAccent : C.text, { font: 'bold', align: 'center', literal: true });
            d[1].forEach((c, k) => cv.circle(tx + 20 + k * 24, ty + 60, 8, c.concat([255])));
        });
        const cols = demo[n][1];
        for (let k = 0; k < 40; k++) cv.roundRect(x0 + k * (4 * tw + 30) / 40, ty + 112, (4 * tw + 30) / 40 - 3, 10, 4, cols[k % cols.length].concat([230]));
        cv.text('a tap puts the whole cabin on', x + w / 2, y + h - 18, 17, C.soft, { font: 'label', align: 'center', literal: true });
    },
        text: 'On the Ambient page, Saved looks keeps up to 8 looks: every region\'s colour, the effect, how bright and the drive mode colours. Set the cabin as you like it, then Save the cabin. A tap on a look puts it all on again.\n\nPick a look to save over it, rename it or delete it. Looks stay on this head unit.' },
    { title: 'Light shows', draw: (cv, x, y, w, h, t) => {
        const p = PF.READY[0], now = PF.at(p, (t * 4) % PF.BEATS, false), on = {};
        Object.keys(now.lamps).forEach((fn) => { on[fn] = (LAMP_COL[fn] || [255, 255, 240]).concat([now.lamps[fn]]); });
        lampPreview(cv, x + 20, y, w - 40, h - 46, on);
        cv.text(p.name + ', beat ' + (Math.floor(t * 4) % PF.BEATS + 1) + ' of ' + PF.BEATS, x + w / 2, y + h - 18, 17, C.soft, { font: 'label', align: 'center', literal: true });
    },
        text: 'Shows: ready made light shows over the car\'s own lamps (Flash, Party, Rear, Strobe) and your own (Yours): copy one, then switch each lamp and the cabin\'s colour on each of 16 beats. - and + set the speed.\n\nThe car on the page plays the show as it runs; turn it with a finger. Only while the car stands still.' },
    { title: 'A show from the stalk', draw: (cv, x, y, w, h, t) => stalkHowTo(cv, x, y, w, h, t),
        text: 'No screen needed: parked, pull the high beam stalk towards you a few times quickly and the Flash show you played last starts (the first one if you have not played one). Hold the stalk pulled for 2 s and the show stops.\n\nSettings, Flashes from the stalk: Off, or 2 to 5 pulls. Light control must be Armed. A pull counts only when it is short and the next comes soon after; a long pull is the high beam itself. Only while the car stands still: it stops as soon as the car moves.' },
    { title: 'Outside lights', draw: (cv, x, y, w, h, t) => {
        lampPreview(cv, x + 20, y, w - 40, h - 46, { parkL: LAMP_COL.parkL, parkR: LAMP_COL.parkR });
        cv.text('the car\'s own light settings', x + w / 2, y + h - 18, 17, C.soft, { font: 'label', align: 'center', literal: true });
    },
        text: 'Outside: the car\'s own light settings, as a coding tool sets them: rear fog lights, indicator flashes on a tap, lights fully off, rear lights with the DRL, the DRL\'s brightness.\n\nWriting needs the car\'s coding read first; each change then gets a backup and an undo.\n\nTo find where a setting lives (start-stop in the engine unit, for one): Read coding, change it with a coding app, Read coding again. The places that changed show beside the reads.' },
    { title: 'It works at once', draw: (cv, x, y, w, h, t) => {
        // a colour is tapped and the cabin has it; the last one gives the lights back to the car
        const cols = [[255, 60, 40], [40, 200, 255], [150, 70, 255], null], p = t % 10, i = Math.min(3, Math.floor(p / 2.5)), own = [255, 190, 120];
        const q = p - i * 2.5, on = (cols[q > 0.7 ? i : (i + 3) % 4] || own), n = cols.length, gap = Math.min(76, (w - 60) / n), x0 = x + w / 2 - (n - 1) * gap / 2, cy = y + 34;
        band(cv, x + 24, y + (h + 26) / 2, w - 48, on);
        cols.forEach((c, k) => {
            cv.circle(x0 + k * gap, cy, 19, (c || [90, 100, 116]).concat([255]));
            if (!c) cv.line(x0 + k * gap - 10, cy + 10, x0 + k * gap + 10, cy - 10, 3, C.text);
            if (k === i && q > 0.7) cv.arc(x0 + k * gap, cy, 22, 25, 0, 360, C.text);
        });
        if (q < 1.1) cv.circle(x0 + i * gap + 4, cy + 8, 13, UI.withAlpha(C.text, q > 0.5 ? 0.75 : 0.4));
        cv.text(cols[i] ? 'tapped, and the cabin has it' : 'the car\'s own colour again', x + w / 2, y + h - 18, 17, C.soft, { font: 'label', align: 'center', literal: true });
    },
        text: 'A colour, an effect or a show goes to the car as soon as you choose it, the way a workshop tester switches the lights, and the car gets its own lights back when the app stops (The car\'s own colour, or leaving a show). Light shows and flashes only while the car stands still.' },
    UI.DEMO_TOPIC,
];
const HELP_TOPICS = TOPICS.concat([UI.REPORT_TOPIC, UI.DATA_TOPIC]);
// Keep all help text and notes on the short surface without squeezing in a decorative preview.
const SHORT_HELP = HELP_TOPICS.map(topic => Object.assign({}, topic, { draw: null }));
const PAGES = [pageAmbient, pageParty, pageOutside];

function head(cv, st, act) {
    UI.background(cv);
    // reading the coding is a level below Outside: the menu steps aside and the < closes it
    if (st.page === 'coding' && UI.setUp) UI.setUp(act.codingClose, 'Coding');
    UI.tabs(cv, TABS, st.tab, { onSelect: act.tab });
    UI.title(cv, TITLE, null, null, { clock: false });
    UI.header(cv, { status: st.status, statusColor: st.statusColor, demo: !!st.demo, onDemo: act.demoOff, onHelp: act.help, onSettings: act.settings });
    if (UI.railOn && UI.railOn(cv)) UI.setRailShown(1);
}

function draw(cv, v, st, t, act) {
    if (st.page === 'help') {
        UI.readRoom(cv);
        UI.howToUse(cv, UI.hh() < 400 ? SHORT_HELP : HELP_TOPICS, st.topic || 0, t, { title: TITLE, onSelect: act.topic, onBack: act.back, onSettings: act.settings });
    } else if (st.page === 'settings' && st.report && st.report.active()) {
        UI.reportPage(cv, st.report, t, { title: TITLE, onHelp: () => { st.report.close(); act.help(); } });
    } else if (st.page === 'coding') {
        head(cv, st, act);
        pageCoding(cv, v, st, t, act);
    } else if (st.page === 'settings') {
        UI.settingsPage(cv, APP_ROWS, st.settings, act.set, { car: false, appIcon: 'tune', title: TITLE, appLabel: 'Lights', onBack: act.back, onHelp: act.help,
            onReport: st.report ? () => st.report.open() : null, onLog: st.report ? () => st.report.openLog() : null });
    } else {
        head(cv, st, act);
        PAGES[st.tab || 0](cv, v, st, t, act);
    }
    // Saved looks' name keyboard or its Delete question over the Ambient page; null once closed, so it fades out
    UI.dialogHold(cv, 'lklooks', st.page === 'main' && (st.tab || 0) === 0 && v && v.looks && v.looks.open ? looksDialog(v, act) : null, t);
    UI.overlay(cv, t);
}

const DEFAULTS = {};
UI.DISPLAY_SETTINGS.concat(APP_ROWS).forEach((r) => { DEFAULTS[r.key] = r.default; });

module.exports = { GROUPS, membersOf, inRegion, ownOf, MODE_COLOURS, QR_ROOM, regionOf, regionsOf, REGIONS, draw, TABS, TOPICS, APP_ROWS, PAGES, DEFAULTS, COLOURS, TITLE, INFO, OUTSIDE };
