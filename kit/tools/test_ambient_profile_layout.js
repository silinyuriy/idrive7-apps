'use strict';
/**
 * Exercise the shipped Russian ambient UI, its real background startup, Control,
 * Lights and scene renderer. Only the diagnostic transport, incoming signals,
 * competing service and clock are fixtures. No car, socket or diagnostic device
 * is contacted. The synthetic ACK below is NOT evidence of a physical colour.
 *
 * python3 kit/tools/build.py ambient_config --language ru --preview-only
 * node kit/tools/test_ambient_profile_layout.js [dist/ambient_config] [PNG directory]
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const EventEmitter = require('events');

const ROOT = path.resolve(__dirname, '../..');
const APP = path.join(ROOT, 'apps/ambient_config');
const STAGE = path.resolve(process.argv[2] || path.join(ROOT, 'dist/ambient_config'));
const JS = path.join(STAGE, 'source/javascript');
const KIT = path.join(JS, 'kit');
const OUTPUT = process.argv[3] && path.resolve(process.argv[3]);
const SPEC = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
const stagedSpec = JSON.parse(fs.readFileSync(path.join(KIT, 'app-spec.json'), 'utf8'));
const locale = JSON.parse(fs.readFileSync(path.join(KIT, 'locale.json'), 'utf8'));
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const copy = (value) => value == null ? value : JSON.parse(JSON.stringify(value));
const RENDER = ['record.js', 'canvas.js', 'gauges.js', 'i18n.js', 'fonts.js', 'themes.js', 'text-layout.js', 'display.js'];
const evidence = {app: 'ambient_config', version: SPEC.version, profiles: ['tiffany-pink-v2', 'champagne-indigo-v1', 'scarlet-petrol-v1', 'amber-plum-v1'], synthetic: true,
    carVerified: false, renderer: 'staged ambient_config + kit Recorder/Canvas',
    note: 'Реальный интерфейс приложения на демонстрационной карте BDC_G11. Ответы диагностики имитируются; физическая подсветка автомобиля не проверялась.',
    sourceSHA256: {}, stagedSHA256: {}, assertions: 0, checks: [], frames: [], screens: [], errors: []};

function mkdir(dir) { if (!fs.existsSync(dir)) { mkdir(path.dirname(dir)); fs.mkdirSync(dir); } }
function equal(actual, expected, message) { evidence.assertions++; assert.deepStrictEqual(actual, expected, message); }
function check(value, message) { evidence.assertions++; assert(value, message); }
function remember(name) { evidence.checks.push(name); }
function source(relative, stagedRelative) {
    const bytes = fs.readFileSync(path.join(ROOT, relative));
    evidence.sourceSHA256[relative] = sha(bytes);
    if (stagedRelative) {
        const staged = fs.readFileSync(path.join(JS, stagedRelative));
        if (stagedRelative === 'app.js') {
            // build.py adds only the translation credit before the untouched entry.
            const prefix = staged.slice(0, staged.length - bytes.length).toString('utf8');
            check(staged.slice(staged.length - bytes.length).equals(bytes) && /^(?:\/\/[^\n]*\n)*$/.test(prefix),
                'staged app.js is the current main.js with only translation comments');
        } else equal(sha(staged), sha(bytes), 'staged source is current: ' + relative);
        evidence.stagedSHA256[stagedRelative] = sha(staged);
    }
}
function identifySources() {
    equal(stagedSpec.version, SPEC.version, 'staged version is current');
    equal(locale.language, 'ru', 'Russian package required');
    equal(locale.strings, JSON.parse(fs.readFileSync(path.join(ROOT, 'kit/runtime/locales/ru.json'), 'utf8')),
        'staged Russian dictionary is current');
    fs.readdirSync(APP).filter((name) => /\.js$/.test(name)).sort().forEach((name) =>
        source('apps/ambient_config/' + name, name === 'main.js' ? 'app.js' : name));
    source('apps/ambient_config/app.json');
    source('kit/runtime/locales/ru.json');
    source('kit/tools/test_ambient_profile_layout.js');
    RENDER.forEach((name) => source('kit/runtime/' + name, 'kit/' + name));
    fs.readdirSync(path.join(KIT, 'fonts')).filter((name) => /\.json$/.test(name)).sort().forEach((name) =>
        source(name === 'cyrillic.json' ? 'kit/localization/fonts/cyrillic-ru.json' : 'kit/runtime/fonts/' + name,
            'kit/fonts/' + name));
    ['kit/locale.json', 'kit/app-spec.json'].forEach((name) => {
        evidence.stagedSHA256[name] = sha(fs.readFileSync(path.join(JS, name)));
    });
}

if (OUTPUT) {
    mkdir(OUTPUT);
    // A previous successful run must not masquerade as this run if an assertion fails.
    const old = path.join(OUTPUT, 'evidence.json');
    if (fs.existsSync(old)) fs.unlinkSync(old);
}
identifySources();
const inspect = require('./ru-layout-audit').install(KIT);
const {Recorder, play} = require(path.join(KIT, 'record'));
const {Canvas} = require(path.join(KIT, 'canvas'));
const {theme} = require(path.join(KIT, 'themes'));
const {t, format} = require(path.join(KIT, 'i18n'));
const LIN = require(path.join(JS, 'lin'));
const Profiles = require(path.join(JS, 'profiles'));
const realCarView = require(path.join(JS, 'carview'));
const {Display} = require(path.join(KIT, 'display'));
const Gauges = require(path.join(KIT, 'gauges'));
const PRESET_BUTTONS = {
    'tiffany-pink': 'Tiffany/Pink',
    'champagne-indigo': 'Champagne/Indigo',
    'scarlet-petrol': 'Scarlet/Petrol',
    'amber-plum': 'Amber/Plum',
};
const TIFFANY = {upper: [22, 255, 225], lower: [255, 45, 170], lowerName: 'Розовый'};
const CHAMPAGNE = {upper: [255, 224, 122], lower: [53, 68, 255], lowerName: 'Индиго'};
const SCARLET = {upper: [255, 8, 8], lower: [0, 213, 232], lowerName: 'Сине-зелёный'};
const AMBER = {upper: [255, 182, 0], lower: [181, 42, 255], lowerName: 'Сливовый'};

// Explicit location replies, not the G20 sample() picture and not data read from a vehicle.
function demoG11() {
    return [[0x05, 0x06, 0x07, 0x13, 0x14, 0x01, 0x35, 0x7e, 0x09, 0x0a, 0x02, 0x15, 0x16],
        [0x0c, 0x0d, 0x0e, 0x17, 0x18, 0x03, 0x3c, 0x1b, 0x10, 0x11, 0x04]].reduce((out, locations, bus) => {
        const bytes = [0x62].concat(LIN.BUSES[bus].read);
        locations.forEach((loc) => bytes.push(loc, 60, 90, 150, 70, 0, 0, 0, 0, 0));
        return out.concat(LIN.parseStatus(bus, bytes, LIN.BDC_G11));
    }, []);
}
const FIXTURE = demoG11();
// Expected groups for this fixture are independent of the production profiles.js mapping.
const EXPECTED = {
    0x05: 'upper', 0x09: 'upper', 0x0c: 'upper', 0x10: 'upper',             // four door tops
    0x13: 'upper', 0x15: 'upper', 0x17: 'upper',                           // driver contour; centre and passenger locations of the long contour
    0x06: 'lower', 0x07: 'lower', 0x0a: 'lower', 0x0d: 'lower', 0x0e: 'lower', 0x11: 'lower',
    0x14: 'lower', 0x16: 'lower', 0x18: 'lower',
    0x01: 'lower', 0x02: 'lower', 0x03: 'lower', 0x04: 'lower',           // footwells
    0x1b: 'lower', 0x35: 'lower', 0x3c: 'lower',                           // seat back and sunroof RGB
};
equal(FIXTURE.length, 24, 'fixture contains twenty-four explicit module addresses');
equal(FIXTURE.find((l) => l.loc === 6).name, 'Driver front door middle', 'G11 middle strip is represented');
equal(FIXTURE.find((l) => l.loc === 6).part, 'upper', 'fixture catches the G11 middle-strip legacy grouping');

const realClock = {now: Date.now, timeout: global.setTimeout, interval: global.setInterval,
    clearTimeout: global.clearTimeout, clearInterval: global.clearInterval};
const timers = new Set();
let timerID = 0;
function fakeClock() {
    Date.now = () => Date.UTC(2026, 11, 7, 9, 0, 0);
    const schedule = (fn, ms) => { const timer = {id: ++timerID, fn, ms, unref() {}}; timers.add(timer); return timer; };
    global.setTimeout = schedule; global.setInterval = schedule;
    global.clearTimeout = global.clearInterval = (timer) => timers.delete(timer);
}
function restoreClock() {
    Date.now = realClock.now; global.setTimeout = realClock.timeout; global.setInterval = realClock.interval;
    global.clearTimeout = realClock.clearTimeout; global.clearInterval = realClock.clearInterval; timers.clear();
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function open(seed, options) {
    options = options || {};
    const values = {theme: 'm_tricolour'};
    (SPEC.settings || []).forEach((row) => { if ('default' in row) values[row.key] = copy(row.default); });
    Object.assign(values, copy(seed || {}));
    const changed = [], settingsListeners = [], transport = [], logs = [], signalWatches = [], pendingReleases = [];
    const settings = {get: (key) => values[key], set: (key, value) => {
        values[key] = copy(value); changed.push(key); settingsListeners.forEach((fn) => fn(key, value));
    }, onChange: (fn) => settingsListeners.push(fn)};
    class FixtureDiag {
        async init() { return this; }
        async physical(address, sid, data) {
            // No reader is scheduled by this frozen clock. Unexpected operations fail this test.
            equal(sid, 0x2e, 'only synthetic colour/release writes reach the fixture transport');
            transport.push({address, sid, data: data.slice()});
            if (data[2] === 0 && data[3] === 0 && options.failRelease) return [0x7f, 0x2e, 0x31];
            if (data[2] === 0 && data[3] === 0 && options.deferRelease) {
                return new Promise((resolve) => pendingReleases.push(() => resolve([0x6e, data[0], data[1]])));
            }
            return [0x6e, data[0], data[1]];
        }
        async functional() { throw new Error('Unexpected synthetic functional diagnostic request'); }
    }
    class FixtureOthers extends EventEmitter {
        constructor() { super(); this.comfort = !!options.comfort; this.running = this.comfort; }
        start() { return this; }
        stop() {}
    }
    const signals = {
        async watch(service, instance, handlers) {
            signalWatches.push(service);
            if (handlers.statusAmbientLightInteriorColour) handlers.statusAmbientLightInteriorColour({statusMenuAmbientePanoramicRoofInteriorLighting: 1});
            if (handlers.statusFESVehicleDynamicSwitchHMI) handlers.statusFESVehicleDynamicSwitchHMI({actualValueModeDrivingExperience: 4});
            return {proxy: {synthetic: true}};
        },
        async set(proxy, name, value) {
            if (!options.palette) throw new Error('Unexpected synthetic BMW palette write');
            options.palette.push({name, value});
        },
    };
    let definition, last = null, frameColours = [], onTab, tick, frames = 0;
    const realLoad = Module._load;
    Module._load = function(request, parent) {
        if (parent && parent.filename === path.join(JS, 'app.js')) {
            if (request === './kit/mgu') return {run: (app) => { definition = app; }};
            if (request === './kit/diag') return {Diag: FixtureDiag};
            if (request === './others') return {Others: FixtureOthers};
            if (request === './kit/gauges') return Object.assign({}, Gauges, {
                button(cv, th, x, y, w, h, label, run, opts) {
                    if (opts && Object.prototype.hasOwnProperty.call(PRESET_BUTTONS, opts.key)) {
                        cv.presetButtons.push({key: opts.key, primary: !!opts.primary});
                    }
                    return Gauges.button.apply(Gauges, arguments);
                },
            });
            if (request === './carview') return Object.assign({}, realCarView, {
                drawCarView(cv, th, box, lights, colourOf, opts) {
                    const painted = [];
                    frameColours.push(painted);
                    return realCarView.drawCarView(cv, th, box, lights, (lamp) => {
                        const colour = colourOf(lamp);
                        painted.push({bus: lamp.bus, nad: lamp.nad, loc: lamp.loc, colour: copy(colour)});
                        return colour;
                    }, opts);
                },
            });
        }
        return realLoad.apply(this, arguments);
    };
    try { delete require.cache[require.resolve(path.join(JS, 'app.js'))]; require(path.join(JS, 'app.js')); }
    finally { Module._load = realLoad; }
    check(definition && definition.background && definition.start, 'the real ambient app registers background and UI');
    const log = {debug() {}, info() {}, warn: (message) => logs.push(String(message)), error: (message) => logs.push('ERROR ' + message)};
    const ctx = {
        settings, signals, log, dataDir: null, spec: stagedSpec,
        ui: {image: async (name, cv) => { last = cv; last.fixtureColours = copy(frameColours); frames++; }},
        canvas: (w, h) => {
            frameColours = [];
            const r = new Recorder(w, h); r.own = true; r.minText = options.minText || 0; r.ambientTexts = []; r.presetButtons = [];
            const text = r.text.bind(r);
            r.text = (source, x, y, size, colour, opts) => {
                r.ambientTexts.push(opts && opts.literal ? String(source) : t(source));
                const width = text(source, x, y, size, colour, opts);
                if (source === 'Colouring') {
                    const align = opts && opts.align;
                    const left = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x;
                    r.zonePickerHeading = {x: left, y: y - size, w: width, h: size * 1.25};
                }
                return width;
            };
            return r;
        },
        theme: () => theme(values.theme), onTab: (fn) => { onTab = fn; }, onTap() {},
        loop: (name, rate, fn) => { tick = fn; return {stop() {}, kick() {}}; },
    };
    ctx.background = await definition.background(ctx);
    await definition.start(ctx); await settle(); await tick(); await settle();
    const app = {
        values, changed, transport, logs, signalWatches, background: ctx.background,
        frame: () => last,
        async allowRelease() {
            options.failRelease = false; options.deferRelease = false;
            pendingReleases.splice(0).forEach((resolve) => resolve()); await settle(); await tick(); await settle();
        },
        colours: () => [].concat.apply([], last.fixtureColours),
        colourWrites: (from) => transport.slice(from || 0).filter((row) => row.data[3] === 1),
        async tap(key) {
            const target = last && last.targets && last.targets.find((item) => item.key === key);
            check(target, 'real UI target exists: ' + key);
            await target.run(); await settle(); await tick(); await settle();
        },
        async selectWithController(key) {
            // Use the shipped focus ring and rotary handler with the real page targets. Only the
            // surrounding header/bar and the host repaint are fixtures.
            const display = Object.create(Display.prototype);
            Object.assign(display, {pageTargets: last.targets, log,
                _tabList: () => ({tabs: ['Colour', 'Animation'], sel: 0, settings: -1}),
                buttons: () => [], _repaint() {}, _press() {}});
            const send = (knob, push) => display._ccu({frontRotaryEncoderOperation: knob,
                frontRotaryEncoderPushButton: push, frontRotaryEncoderDeflection: 0}, 'fixture');
            let knob = 0;
            send(knob, 0);
            while (display.focusKey !== 'tgt:' + key && knob <= display._ring().length) send(++knob, 0);
            equal(display.focusKey, 'tgt:' + key, 'the rotary controller can focus ' + key);
            send(knob, 1); await settle(); await tick(); await settle();
        },
        async tab(index) { await onTab(index); await settle(); },
        async redraw() { await tick(); await settle(); },
        layout(name, published) {
            check(last && frames, 'real UI rendered ' + name);
            const result = inspect(last, name);
            equal(result.problems, [], 'glyph layout: ' + name + '\n' + result.problems.join('\n'));
            evidence.frames.push({name, minText: options.minText || 0, textRuns: result.textRuns, problems: result.problems});
            if (published) {
                const image = new Canvas(last.w, last.h); play(last.words(), image);
                const bytes = image.png(), filename = name + '.png';
                if (OUTPUT) fs.writeFileSync(path.join(OUTPUT, filename), bytes);
                evidence.screens.push({name, file: filename, title: published, synthetic: true,
                    width: last.w, height: last.h, textRuns: result.textRuns, problems: result.problems,
                    sha256: sha(bytes)});
            }
        },
        close() {
            ctx.background.control.stop(); ctx.background.lights.stop(); ctx.background.ambient.stop(); ctx.background.others.stop();
        },
    };
    return app;
}

function presetButtons(app, activeKey) {
    const frame = app.frame();
    equal(frame.presetButtons.filter((button) => button.primary).map((button) => button.key),
        activeKey ? [activeKey] : [], 'only the selected preset is highlighted');
    const buttons = Object.keys(PRESET_BUTTONS).map((key) => {
        const matches = frame.targets.filter((target) => target.key === key);
        equal(matches.length, 1, 'one visible, enabled target for ' + key);
        check(frame.ambientTexts.indexOf(PRESET_BUTTONS[key]) >= 0, 'complete preset name fits on the screen: ' + key);
        return matches[0];
    });
    const heading = frame.zonePickerHeading;
    check(heading && heading.w > 0, 'rendered zone picker heading has measured bounds');
    buttons.forEach((button) => {
        check(button.x + button.w <= heading.x || heading.x + heading.w <= button.x ||
            button.y + button.h <= heading.y || heading.y + heading.h <= button.y,
            'preset button keeps clear of the zone picker heading: ' + button.key);
        check(button.w > 0 && button.h > 0 && button.x >= 0 && button.x + button.w <= frame.w &&
            button.y >= 0 && button.y + button.h <= frame.h, 'reachable preset: ' + button.key);
        check(frame.targets.every((other) => other === button || button.x + button.w <= other.x ||
            other.x + other.w <= button.x || button.y + button.h <= other.y || other.y + other.h <= button.y),
            'no overlapping touch target for ' + button.key);
    });
}
function modelMatches(app, palette) {
    const painted = app.colours(); check(painted.length > 0, 'known G11 modules use the actual car renderer');
    const labels = app.frame().ambientTexts;
    ['Остальные зоны', 'Остальные зоны: ' + palette.lowerName + ', 100%', 'Остальная цветная подсветка салона'].forEach((label) =>
        check(labels.indexOf(label) >= 0, 'the Russian picker and legend describe every other mapped zone: ' + label));
    check(labels.indexOf(format('Controlled light modules: {0}', 23)) >= 0,
        'the translated status counts all 23 known fixture modules and excludes the unknown one');
    check(!app.frame().ambientTexts.some((text) => /^On in the car:/.test(text)), 'the former English status is absent');
    FIXTURE.forEach((lamp) => {
        const found = painted.filter((row) => row.bus === lamp.bus && row.nad === lamp.nad);
        check(found.length > 0, 'car renderer includes location ' + lamp.loc);
        const group = EXPECTED[lamp.loc];
        found.forEach((row) => equal(row.colour, group ? {rgb: palette[group],
            bright: 100} : null, 'G11 rendered group at location ' + lamp.loc));
    });
}
function writesMatch(app, from, palette, alreadyRestored) {
    const frames = app.colourWrites(from), wanted = FIXTURE.filter((lamp) => EXPECTED[lamp.loc]);
    const received = [];
    frames.forEach((row) => {
        const bus = LIN.BUSES.findIndex((entry) => entry.write[0] === row.data[0] && entry.write[1] === row.data[1]);
        const lamp = FIXTURE.find((item) => item.bus === bus && item.nad === row.data[2]);
        check(lamp && EXPECTED[lamp.loc], 'each colour write targets a known addressed fixture module');
        received.push(lamp.loc);
        const upper = EXPECTED[lamp.loc] === 'upper';
        equal(row.data.slice(3), [1, 100].concat(palette[EXPECTED[lamp.loc]].map((value) => Math.min(value, 254)), [60]),
            'exact G11 RGB/brightness on the synthetic transport at ' + lamp.loc);
    });
    equal(received.sort((a, b) => a - b), wanted.map((lamp) => lamp.loc).sort((a, b) => a - b),
        'each mapped fixture module receives its colour exactly once');
    const changes = app.transport.slice(from || 0).filter((row) => row.sid === 0x2e);
    if (alreadyRestored) {
        check(changes.length && changes.every((row) => row.data[2] > 0 && row.data[3] === 1),
            'switching between confirmed scoped profiles never resets either bus');
        check(app.background.lights.profileReady(), 'the previously confirmed global barrier is still open');
    } else {
        const firstColour = changes.findIndex((row) => row.data[3] === 1);
        check(firstColour >= 0, 'there is a colour write after restore');
        [0, 1].forEach((bus) => {
            check(changes.slice(0, firstColour).some((row) => row.data[0] === LIN.BUSES[bus].write[0]
                && row.data[2] === 0 && row.data[3] === 0),
                'both buses release the old general colour before the first individual colour write');
        });
    }
}
function waiting(app, name, image) {
    equal(app.colourWrites().length, 0, name + ': no colour writes without a usable map');
    if (/animations$/.test(name)) check(app.colours().every((row) => row.colour === null), name + ': animation preview has no invented colours');
    else equal(app.frame().fixtureColours.length, 0, name + ': no invented coloured car picture');
    check(app.frame().ambientTexts.indexOf(t('Waiting for the light module map')) >= 0, name + ': waiting explanation is visible');
    check(!app.frame().ambientTexts.some((text) => /On in the car|В автомобиле включено|Включено в автомобиле/.test(text)),
        name + ': no applied-light claim');
    app.layout(name, image);
}

async function run() {
    fakeClock();
    const old = {kind: 'solid', upper: {rgb: [0, 70, 255], bright: 55}, lower: {rgb: [0, 230, 60], bright: 35}, speed: 2};
    const mode = {kind: 'solid', upper: {rgb: [255, 100, 0], bright: 67}, lower: {rgb: [255, 100, 0], bright: 43}, speed: 2};
    const fresh = await open({lightsKnown: FIXTURE});
    try {
        check(!Profiles.scoped(fresh.background.control.look()), 'installation never selects the new profile');
        equal(fresh.colourWrites().length, 0, 'installation never turns the new colours on');
        presetButtons(fresh, null);
        fresh.layout('fresh-install'); remember('explicit-selection-only');
    } finally { fresh.close(); }
    const palette = [], stock = await open({lightsKnown: FIXTURE, follow: true, look: old, favs: [old]}, {palette});
    try {
        await stock.tap('bmw-palette');
        stock.layout('bmw-release');
        equal(palette.length, 0, 'opening BMW colours sends nothing');
        await stock.tap('bmw-release');
        stock.layout('bmw-palette');
        equal(stock.values.favs, [old], 'BMW selection retains RGB favourites');
        equal(stock.values.look, old, 'BMW selection retains the RGB profile');
        equal(stock.values.follow, false, 'manual return to BMW disables mode changes');
        await stock.selectWithController('bmw-slot-3');
        equal(palette.length, 1, 'one native command even with both RGB buses available');
        equal(palette[0].name, 'ambientLightInteriorColour', 'uses the OEM palette only');
        equal(palette[0].value.controlMenuAmbientePanoramicRoofInteriorLighting, 'FARBAUSWAHL_3', 'selects slot three');
        equal(stock.colourWrites().length, 0, 'native selection sends no addressed RGB');
        equal(stock.background.ambient.slot(), 1, 'do not assume success before a car status update');
        await stock.tap('bmw-palette');
        stock.layout('bmw-closed');
    } finally { stock.close(); }
    let saved, champagneSaved, scarletSaved, amberSaved;
    const selected = await open({lightsKnown: FIXTURE, look: old, on: true, keep: false, follow: true,
        mode_comfort: mode, mode_sport: 'original', favs: [old]});
    try {
        check(selected.frame().ambientTexts.indexOf('Tiffany/Pink') >= 0,
            'the Russian selection screen displays the exact preset name');
        const from = selected.transport.length;
        await selected.tap('tiffany-pink');
        const stored = selected.values.look;
        equal(stored.profile, 'tiffany-pink-v2', 'actual button persists the named profile');
        equal([stored.upper.bright, stored.lower.bright], [100, 100], 'explicit selection sets full brightness for both groups');
        equal([selected.values.on, selected.values.keep, selected.values.follow], [true, true, false], 'explicit selection is restored and not replaced by a mode');
        equal(selected.values.mode_comfort, mode, 'saved Comfort scene is preserved');
        equal(selected.values.mode_sport, 'original', 'other saved driving-mode assignment is preserved');
        equal(selected.values.favs, [old], 'saved favourites are preserved');
        presetButtons(selected, 'tiffany-pink');
        modelMatches(selected, TIFFANY); writesMatch(selected, from, TIFFANY);
        selected.layout('tiffany-pink-selected', 'Tiffany/Pink · выбор готовой схемы');
        const writes = selected.transport.length;
        await selected.tap('part-lower');
        equal(selected.frame().ambientTexts.filter((text) => text === 'Остальные зоны').length, 2,
            'both the selected colour ring and the zone button display the Russian group name');
        selected.layout('selected-lower-zone');
        equal(selected.transport.length, writes, 'selecting the lower editor does not recolour any module');
        await selected.tap('part-upper');
        saved = copy(selected.values);
        const next = selected.transport.length;
        await selected.selectWithController('champagne-indigo');
        presetButtons(selected, 'champagne-indigo');
        equal(selected.values.look.profile, 'champagne-indigo-v1', 'controller activates Champagne/Indigo');
        equal(selected.values.favs, saved.favs, 'selecting Champagne/Indigo retains favourites');
        modelMatches(selected, CHAMPAGNE); writesMatch(selected, next, CHAMPAGNE, true);
        selected.layout('champagne-indigo-selected', 'Champagne/Indigo · выбор готовой схемы');
        champagneSaved = copy(selected.values);
        const beforeScarlet = selected.transport.length;
        await selected.selectWithController('scarlet-petrol');
        presetButtons(selected, 'scarlet-petrol');
        equal(selected.values.look.profile, 'scarlet-petrol-v1', 'controller activates Scarlet/Petrol');
        equal(selected.values.favs, saved.favs, 'selecting Scarlet/Petrol retains favourites');
        check(selected.frame().ambientTexts.indexOf('Алый') >= 0, 'the colour picker names the selected scarlet');
        modelMatches(selected, SCARLET); writesMatch(selected, beforeScarlet, SCARLET, true);
        selected.layout('scarlet-petrol-selected', 'Scarlet/Petrol · выбор готовой схемы');
        scarletSaved = copy(selected.values);
        const beforeAmber = selected.transport.length;
        await selected.selectWithController('amber-plum');
        presetButtons(selected, 'amber-plum');
        equal(selected.values.look.profile, 'amber-plum-v1', 'controller activates Amber/Plum');
        equal(selected.values.favs, saved.favs, 'selecting Amber/Plum retains favourites');
        modelMatches(selected, AMBER); writesMatch(selected, beforeAmber, AMBER, true);
        selected.layout('amber-plum-selected', 'Amber/Plum · выбор готовой схемы');
        amberSaved = copy(selected.values);
        const back = selected.transport.length;
        await selected.selectWithController('tiffany-pink');
        presetButtons(selected, 'tiffany-pink');
        equal(selected.values.look, saved.look, 'returning to Tiffany/Pink restores its original colours and brightness');
        modelMatches(selected, TIFFANY); writesMatch(selected, back, TIFFANY, true);
        remember('separate-preset-targets-and-rotary-switching');
        remember('real-button-selection-and-g11-zones'); remember('full-brightness-modes-and-favourites-preserved');
    } finally { selected.close(); }
    const restored = await open(saved);
    try {
        equal(restored.values.look, saved.look, 'serialized scene survives a fresh background startup');
        modelMatches(restored, TIFFANY); writesMatch(restored, 0, TIFFANY);
        restored.layout('tiffany-pink-restored', 'Tiffany/Pink · восстановление после запуска');
        remember('restart-restores-explicit-choice');
    } finally { restored.close(); }
    for (const entry of [{key: 'champagne-indigo', saved: champagneSaved, palette: CHAMPAGNE},
        {key: 'scarlet-petrol', saved: scarletSaved, palette: SCARLET},
        {key: 'amber-plum', saved: amberSaved, palette: AMBER}]) {
        const afterRestart = await open(entry.saved);
        try {
            equal(afterRestart.values.look, entry.saved.look, 'restart restores ' + entry.key);
            presetButtons(afterRestart, entry.key);
            modelMatches(afterRestart, entry.palette); writesMatch(afterRestart, 0, entry.palette);
            afterRestart.layout(entry.key + '-restored');
            remember(entry.key + '-persistence-and-g11-zones');
        } finally { afterRestart.close(); }
    }
    const pending = await open(saved, {deferRelease: true});
    try {
        equal(pending.background.lights.profileStatus(), 'pending', 'profile waits for the synthetic release acknowledgement');
        equal(pending.colourWrites().length, 0, 'pending release cannot send a profile colour');
        check(pending.colours().every((row) => row.colour === null), 'pending model never depicts the saved colour as applied');
        check(pending.frame().ambientTexts.indexOf(t('Applying the colour profile...')) >= 0, 'pending status is visible');
        pending.layout('profile-apply-pending');
        await pending.allowRelease();
        equal(pending.background.lights.profileStatus(), 'ready', 'transport release gate opens after its synthetic ACK');
    } finally { pending.close(); }
    const failed = await open(Object.assign({}, saved, {lightsKnown: FIXTURE.filter((lamp) => lamp.bus === 0)}), {failRelease: true});
    try {
        equal(failed.background.lights.profileStatus(), 'failed', 'refused release is exposed to the UI');
        equal(failed.colourWrites().length, 0, 'refused release never allows a profile colour');
        check(failed.colours().every((row) => row.colour === null), 'failed model remains uncoloured');
        check(failed.frame().ambientTexts.indexOf(t('Could not apply the colour profile')) >= 0, 'failure status is visible');
        check(failed.frame().ambientTexts.indexOf(t('Select the profile again to retry.')) >= 0, 'explicit retry is explained');
        failed.layout('profile-apply-failed');
        await failed.allowRelease(); await failed.tap('tiffany-pink');
        equal(failed.background.lights.profileStatus(), 'ready', 'the real profile button retries a refused release');
        check(failed.colourWrites().length > 0, 'successful explicit retry sends only then the profile colours');
        remember('pending-and-refused-release-ui-and-explicit-retry');
    } finally { failed.close(); }
    const conflict = await open(saved, {comfort: true});
    try {
        equal(conflict.transport.length, 0, 'Iterio hold is established before restoring cached module addresses');
        check(conflict.background.lights.held, 'real Lights is held by the competing writer');
        await conflict.tap('tiffany-pink');
        equal(conflict.transport.length, 0, 'selecting the profile while held sends no diagnostic writes');
        check(conflict.colours().every((row) => row.colour === null), 'conflict model never depicts the saved colour as applied');
        check(conflict.frame().ambientTexts.some((text) => /Ambient Light/.test(text)), 'the conflicting application is named on screen');
        conflict.layout('tiffany-pink-conflict', 'Tiffany/Pink · другое приложение управляет подсветкой');
        await conflict.tab(1); conflict.layout('conflict-animations');
        check(conflict.colours().every((row) => row.colour === null), 'animation tab also leaves conflict colours unknown');
        conflict.background.others.comfort = false; conflict.background.others.emit('change'); await settle();
        check(conflict.colourWrites().length > 0, 'saved profile resumes only after the competing writer is cleared');
        remember('startup-and-active-iterio-hold');
    } finally { conflict.close(); }
    const missing = await open(Object.assign({}, saved, {lightsKnown: []}));
    try {
        waiting(missing, 'tiffany-pink-waiting-map');
        await missing.tab(1); waiting(missing, 'missing-map-animations');
        remember('missing-map-has-no-colours-or-applied-claim');
    } finally { missing.close(); }
    const blindLights = [0, 1].map((bus) => ({bus, nad: 0, loc: 5, name: 'Synthetic blind bus', blind: true, part: 'upper', x: 0.5, y: 0.5}));
    for (const fixture of [{name: 'blind-map', lamps: blindLights},
        {name: 'only-unmapped-modules', lamps: FIXTURE.filter((lamp) => !EXPECTED[lamp.loc])}]) {
        const app = await open(Object.assign({}, saved, {lightsKnown: fixture.lamps}));
        try {
            waiting(app, fixture.name); await app.tab(1); waiting(app, fixture.name + '-animations');
        } finally { app.close(); }
    }
    remember('blind-and-unmapped-modules-fail-closed');
    // New labels and the conflict paragraph must also fit the smallest text policy used by the 8.8-inch display.
    for (const fixture of [{name: 'small-text-policy-selected', seed: saved},
        {name: 'small-text-policy-champagne', seed: champagneSaved, active: 'champagne-indigo'},
        {name: 'small-text-policy-scarlet', seed: scarletSaved, active: 'scarlet-petrol'},
        {name: 'small-text-policy-amber', seed: amberSaved, active: 'amber-plum'},
        {name: 'small-text-policy-conflict', seed: saved, comfort: true},
        {name: 'small-text-policy-waiting', seed: Object.assign({}, saved, {lightsKnown: []})}]) {
        const app = await open(fixture.seed, {minText: 21, comfort: !!fixture.comfort});
        try {
            if (fixture.active) presetButtons(app, fixture.active);
            app.layout(fixture.name);
        } finally { app.close(); }
    }
    remember('new-labels-fit-small-display-text-policy');
    equal(evidence.screens.length, 6, 'six explicitly synthetic examples');
    restoreClock();
    if (OUTPUT) fs.writeFileSync(path.join(OUTPUT, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
    console.log('ambient profile: ' + evidence.assertions + ' assertions, ' + evidence.frames.length + ' rendered frames, ' + evidence.screens.length + ' example PNGs; synthetic data, no vehicle verification');
}

run().catch((error) => {
    restoreClock(); evidence.errors.push(error.stack || String(error));
    if (OUTPUT) fs.writeFileSync(path.join(OUTPUT, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
    console.error(error.stack || error); process.exitCode = 1;
});
