'use strict';
// Built-in two-colour profiles: real scene/controller/planner code, in-memory BDC replies only.
// node kit/tools/test_ambient_profiles.js (Node 8 compatible; never opens a car connection)
const assert = require('assert');
const EventEmitter = require('events');
const P = require('../../apps/ambient_config/profiles');
const S = require('../../apps/ambient_config/scenes');
const Lin = require('../../apps/ambient_config/lin');
const { Control } = require('../../apps/ambient_config/control');
const { Lights } = require('../../apps/ambient_config/lights');

let checks = 0;
const ok = (value, message) => { checks++; assert.ok(value, message); };
const eq = (a, b, message) => { checks++; assert.deepStrictEqual(a, b, message); };
const clone = (x) => JSON.parse(JSON.stringify(x));
const quiet = { info() {}, warn() {}, error() {} };
const next = () => new Promise((resolve) => setImmediate(resolve));
const running = [], controls = [];
const lamp = (loc, nad, bus) => Object.assign(Lin.place(loc, Lin.BDC_G11), { bus: bus || 0, nad, rgb: [0, 0, 0], bright: 80 });
const legacy = () => ({ kind: 'solid', upper: { rgb: [20, 180, 90], bright: 73 }, lower: { rgb: [20, 180, 90], bright: 41 }, speed: 2 });
const fixture = () => [lamp(0x05, 1, 0), lamp(0x06, 2, 0), lamp(0x01, 3, 0), lamp(0x35, 4, 0), lamp(0x7e, 5, 0),
    lamp(0x15, 1, 1), lamp(0x16, 2, 1), lamp(0x2b, 3, 1), lamp(0x7f, 4, 1)];

function rig(known, opts) {
    opts = opts || {};
    const r = { calls: [], pending: [], shown: [{}, {}], discovered: clone(known), now: 100000, failOff: opts.failOff || null, log: [] };
    known.forEach((l) => { if (l.nad > 0) r.shown[l.bus][l.nad] = [9, 8, 7]; });
    // Two physical lamps absent from a partial discovery: a legacy broadcast reaches these too.
    r.shown[0][26] = [9, 8, 7]; r.shown[1][26] = [9, 8, 7];
    const reply = (bus) => {
        const out = [0x62].concat(Lin.BUSES[bus].read);
        for (let nad = 1; nad <= 26; nad++) {
            const l = r.discovered.find((x) => x.bus === bus && x.nad === nad);
            out.push.apply(out, l ? [l.loc, 0, 0, 0, 80, 0, 0, 0, 0, 0] : [255, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        }
        return out;
    };
    const diag = { physical: (target, sid, bytes) => {
        r.now++;
        const data = bytes.slice(), bus = data[0] === 0xda ? 0 : 1;
        const w = { sid, data, bus, nad: data[2], on: sid === 0x2e && data[3] === 1 };
        r.calls.push(w);
        if (opts.onCall) opts.onCall(w, r);
        if (sid === 0x22) return Promise.resolve(data[0] === 0xf1 ? [0x62, 0xf1, 0x50, 0x0f, 0x20, 0x50] : reply(bus));
        const apply = () => {
            const colour = w.on ? data.slice(5, 8) : null;
            if (w.nad === 0) Object.keys(r.shown[bus]).forEach((nad) => { r.shown[bus][nad] = colour; });
            else r.shown[bus][w.nad] = colour;
        };
        if (opts.defer && opts.defer(w, r)) return new Promise((resolve) => {
            r.pending.push({ w, finish: () => { apply(); resolve([0x6e, data[0], data[1]]); } });
        });
        if (!w.on && r.failOff && r.failOff(bus, w)) return Promise.resolve([0x7f, 0x2e, 0x22]);
        apply();
        return Promise.resolve([0x6e, data[0], data[1]]);
    } };
    r.lights = new Lights({ diag, known, log: {info(s){r.log.push(s);},warn(){},error(){}}, now: () => r.now, sleep: () => Promise.resolve() });
    running.push(r.lights);
    r.idle = async () => {
        for (let i = 0; i < 1000 && r.lights._running; i++) await next();
        ok(!r.lights._running, 'fake transport drains without a real-time sleep');
    };
    r.on = () => r.calls.filter((w) => w.on);
    r.writes = () => r.calls.filter((w) => w.sid === 0x2e);
    return r;
}

function controller(values, lights, mode) {
    const settings = { get: (k) => values[k], set: (k, v) => { values[k] = clone(v); } };
    const ambient = new EventEmitter(); ambient.mode = () => mode || null;
    const fake = lights || { scene: null, show(s) { this.scene = clone(s); }, carColour() { this.scene = null; } };
    const c = new Control({ settings, lights: fake, ambient, log: quiet });
    controls.push(c);
    return { c, values, lights: fake };
}

async function main() {
    const old = legacy(), before = clone(old), scene = P.create(old);
    eq(old, before, 'creating a built-in sample never mutates the current look');
    eq(scene.upper, { rgb: [22, 255, 225], bright: 100 }, 'Tiffany selects full upper brightness');
    eq(scene.lower, { rgb: [255, 45, 170], bright: 100 }, 'pink selects full lower brightness');
    ok(scene.kind === 'solid' && scene.profile === 'tiffany-pink-v2' && P.isTiffanyPink(scene), 'explicit selection creates the current profile');
    const v1 = { profile: 'tiffany-pink-v1', kind: 'solid', upper: { rgb: [129, 216, 208], bright: 73 }, lower: { rgb: [255, 105, 180], bright: 41 }, speed: 2 };
    ok(P.scoped(v1) && !P.isTiffanyPink(v1), 'a saved 2.8.18 scene keeps its own grouping without highlighting the new button');
    eq(P.create({ upper: { bright: 0 }, lower: { bright: 100 } }).upper.bright, 100, 'explicit preset choice resets even zero brightness to 100');
    ok(P.scoped({ profile: 'future-v2' }) && P.partOf({ profile: 'future-v2' }, lamp(0x05, 1)) === null, 'unknown version fails closed');
    ok(P.scoped({ profile: null }) && P.partOf({ profile: null }, lamp(0x05, 1)) === null, 'malformed marker fails closed');
    const champagne = P.createChampagneIndigo(scene);
    const scarlet = P.createScarletPetrol(champagne);
    const amber = P.createAmberPlum(scarlet);
    eq(champagne.profile, 'champagne-indigo-v1', 'Champagne/Indigo has its own saved profile identity');
    eq(scarlet.profile, 'scarlet-petrol-v1', 'Scarlet/Petrol has its own saved profile identity');
    const palettes = [
        { look: scene, upper: [22, 255, 225], lower: [255, 45, 170], matches: P.isTiffanyPink },
        { look: champagne, upper: [255, 224, 122], lower: [53, 68, 255], matches: P.isChampagneIndigo },
        { look: scarlet, upper: [255, 8, 8], lower: [0, 213, 232], matches: P.isScarletPetrol },
        { look: amber, upper: [255, 182, 0], lower: [181, 42, 255], matches: P.isAmberPlum },
    ];
    for (const palette of palettes) {
        eq(palettes.filter((p) => p.matches(palette.look)), [palette], 'only the selected palette matches ' + palette.look.profile);
    }
    ok(palettes.every((p) => P.usesAllOtherZones(p.look)) && !P.usesAllOtherZones(v1),
        'current buttons share the full map and older favourites retain their map');
    // Expected locations from the reviewed cabin map, independent of the production lookup tables.
    const top = [0x05, 0x09, 0x0c, 0x10, 0x13, 0x15, 0x17];
    for (let loc = 0; loc <= 0xff; loc++) {
        const known = (loc >= 0x01 && loc <= 0x22) || (loc >= 0x2b && loc <= 0x4c) || (loc >= 0x62 && loc <= 0x65);
        const lampAtLocation = lamp(loc, 1);
        const upper = top.indexOf(loc) >= 0;
        for (const palette of palettes) {
            const rgb = upper ? palette.upper : palette.lower;
            const colour = S.lightAt(palette.look, lampAtLocation, 0);
            eq(colour && colour.rgb, known ? rgb : null, palette.look.profile + ' RGB for location ' + loc);
        }
        const newToProfile = (loc >= 0x19 && loc <= 0x1c) || (loc >= 0x33 && loc <= 0x3e) || (loc >= 0x62 && loc <= 0x65);
        const oldColour = S.lightAt(v1, lampAtLocation, 0);
        const oldRgb = upper ? [129, 216, 208] : [255, 105, 180];
        eq(oldColour && oldColour.rgb, known && !newToProfile ? oldRgb : null, 'saved v1 RGB for location ' + loc);
    }
    [0, -1, 1.5, 27, NaN].forEach((nad) => eq(P.partOf(scene, lamp(0x05, nad)), null, 'invalid/broadcast NAD is never coloured'));
    eq(P.partOf(scene, Object.assign(lamp(0x05, 1), { blind: true })), null, 'blind module is not a map');
    eq(P.partOf(scene, lamp(0x35, 1, 2)), null, 'unsupported bus is never coloured');
    eq(P.partOf(scene, { loc: 0x05, part: 'upper' }), null, 'picture alone is not an addressable lamp');
    [false, true].forEach((lowerDecor) => {
        S.setDecor(lowerDecor ? 'lower' : 'upper');
        eq(S.partOf(lamp(0x06, 1)), 'upper', 'legacy G11 middle remains upper');
        eq(S.partOf(lamp(0x06, 1), scene), 'lower', 'profile middle is lower regardless of decorWith');
        const decor = Object.assign(Lin.place(0x14), { bus: 0, nad: 1 });
        eq(S.partOf(decor), lowerDecor ? 'lower' : 'upper', 'legacy decor setting remains unchanged');
        eq(S.partOf(decor, scene), 'lower', 'profile dash decor is explicitly pink');
    });
    S.setDecor('upper');
    ['solid', 'rainbow', 'breathing', 'fade', 'wave', 'welcome', 'pulse'].forEach((kind) => {
        eq(S.lightAt(Object.assign({}, scene, { kind }), lamp(0x7e, 4), 500), null, 'animations cannot escape the profile zone filter');
    });

    const initial = { look: legacy(), on: false, keep: true, follow: true, favs: [legacy()], mode_sport: legacy() };
    const noChoice = controller(clone(initial)); noChoice.c.start(); noChoice.c.stop();
    eq(noChoice.values, initial, 'an update/start does not select or persist the new profile');
    const active = legacy(); active.upper.bright = 62; active.lower.bright = 24;
    const values = { look: legacy(), on: false, keep: false, follow: true, mode_sport: active,
        mode_comfort: 'original', favs: [legacy(), legacy(), legacy(), legacy(), legacy(), legacy()], decorWith: 'lower' };
    const keepFavs = clone(values.favs), keepMode = clone(values.mode_sport);
    const h = controller(values, null, 'sport'); h.c.start();
    const selected = h.c.useTiffanyPink();
    ok(values.on && values.keep && values.follow === false, 'explicit selection enables persistence and disables mode-following');
    eq([selected.upper.bright, selected.lower.bright], [100, 100], 'explicit preset selection sets both groups to full brightness');
    eq(values.favs, keepFavs, 'all six existing favourites survive selection');
    eq(values.mode_sport, keepMode, 'existing Sport assignment survives');
    eq(values.mode_comfort, 'original', 'other mode assignments survive');
    eq(values.decorWith, 'lower', 'global decor setting is untouched');
    h.c.stop();
    const restarted = controller(clone(values), null, 'sport'); restarted.c.start();
    ok(P.isTiffanyPink(restarted.lights.scene), 'saved profile returns after a restart without mode replacement');
    restarted.c.stop();
    const fav = controller({ look: legacy(), on: true, keep: true, follow: false, favs: [legacy()] });
    fav.c.useTiffanyPink(); const at = fav.c.saveFav();
    ok(P.isTiffanyPink(fav.values.favs[at]), 'favourite stores the profile marker with both colours');
    fav.c.useFav(0);
    ok(!P.scoped(fav.c.look()), 'a legacy favourite replaces rather than inherits the marker');
    fav.c.useFav(at);
    ok(P.isTiffanyPink(fav.c.look()), 'profile favourite restores its marker and colours');
    fav.c.setLook({ upper: { rgb: [0, 40, 100], bright: 50 } });
    ok(P.scoped(fav.c.look()) && !P.isTiffanyPink(fav.c.look()), 'manual RGB edit keeps safe grouping but no longer claims the named colours');

    const r = rig(fixture());
    r.lights.show(scene); await r.idle();
    eq(r.lights.profileStatus(), 'ready', 'positive restore replies make the profile ready');
    ok(r.on().length > 0 && r.on().every((w) => w.nad > 0), 'profile never broadcasts ON');
    r.on().forEach((w) => ok(r.writes().slice(0, r.writes().indexOf(w)).some((x) => x.bus === w.bus && x.nad === 0 && !x.on), 'bus OFF precedes every profile bus first ON'));
    eq(r.shown[0][1], [22, 254, 225], 'physical top request is Tiffany');
    eq(r.shown[0][2], [254, 45, 170], 'physical middle request is pink with protocol FE limit');
    eq(r.shown[0][3], [254, 45, 170], 'physical footwell request is pink');
    eq(r.shown[0][4], [254, 45, 170], 'a discovered RGB sunroof strip gets pink');
    [r.shown[0][5], r.shown[0][26], r.shown[1][4], r.shown[1][26]].forEach((v) => eq(v, null, 'unknown and undiscovered former broadcast recipients return to BMW'));
    r.lights._flash = { rgb: [255, 0, 0], until: r.now + 1000 };
    r.lights._overs = new Map([['test', { test: () => true, at: () => ({ rgb: [10, 20, 30], bright: 100 }), t0: r.now }]]);
    eq(r.lights.at(r.lights.lights[4]), null, 'unknown excluded before a flash/overlay');
    ok(r.lights._plan(0).every((p) => p.nad > 0), 'flash/overlay plan cannot re-enable a broadcast');
    r.lights._flash = null; r.lights._overs.clear();
    r.lights.carOwn('footwell', (l) => l.loc === 1); await r.idle();
    eq(r.shown[0][3], null, 'car-owned entry light is released within a restricted profile');
    r.lights.carOwn('footwell', null); await r.idle();
    eq(r.shown[0][3], [254, 45, 170], 'closing the door restores only that profile colour');

    const upgrade = rig(fixture());
    const prior = { look: clone(v1), on: true, keep: true, follow: false, favs: [clone(v1)] };
    const switching = controller(prior, upgrade.lights);
    switching.c.start(); await upgrade.idle();
    eq(upgrade.shown[0][4], null, 'after updating, the restored v1 scene still gives the roof to BMW');
    switching.c.useTiffanyPink(); await upgrade.idle();
    eq(upgrade.shown[0][4], [254, 45, 170], 'selecting the new button adds the discovered roof strip');
    eq(prior.favs[0], v1, 'selecting the revised preset preserves the saved v1 favourite');
    switching.c.useFav(0); await upgrade.idle();
    eq(upgrade.shown[0][4], null, 'recalling a v1 favourite releases the additional v2 zone to BMW');
    eq(upgrade.shown[0][1], [129, 216, 208], 'the primary door line retains Tiffany across profile changes');
    ok(upgrade.on().every((w) => w.nad > 0), 'switching versions only colours individual discovered modules');

    // One addressed module per visible dashboard contour on this fixture, no 0x15 centre record.
    const twoContours = rig([lamp(0x13, 1), lamp(0x17, 2), lamp(0x16, 3), lamp(0x05, 1, 1),
        lamp(0x01, 2, 1), lamp(0x35, 3, 1), lamp(0x7e, 4, 1)]);
    const dual = controller({ look: clone(scene), on: true, keep: true, follow: false,
        favs: [clone(v1), clone(scene)], mode_sport: clone(old) }, twoContours.lights);
    const chosen = dual.c.useChampagneIndigo(); await twoContours.idle();
    eq([chosen.upper.bright, chosen.lower.bright], [100, 100], 'Champagne/Indigo uses full brightness in both groups');
    eq(dual.values.favs, [v1, scene], 'switching schemes leaves both existing favourite versions available');
    eq(dual.values.mode_sport, old, 'Champagne/Indigo leaves the existing driving mode assignment available');
    eq([twoContours.shown[0][1], twoContours.shown[0][2]], [[254, 224, 122], [254, 224, 122]],
        'both installed upper dashboard contours receive Champagne without requiring a middle location');
    eq(twoContours.shown[1][1], [254, 224, 122], 'upper door and dash share the Champagne colour on the bus');
    eq([twoContours.shown[0][3], twoContours.shown[1][2], twoContours.shown[1][3]],
        [[53, 68, 254], [53, 68, 254], [53, 68, 254]], 'lower dash, footwell and known roof RGB module all receive Indigo');
    ok(twoContours.on().length === 6 && twoContours.on().every((w) => w.nad > 0)
        && twoContours.shown[1][4] === null, 'only the six discovered and supported modules receive colour');
    const champagneFav = dual.c.saveFav();
    const savedChampagne = clone(dual.values);
    const previousWrites = twoContours.on().length;
    const chosenScarlet = dual.c.useScarletPetrol(); await twoContours.idle();
    eq(chosenScarlet, scarlet, 'switching to Scarlet/Petrol selects full brightness and exact RGB');
    const scarletWrites = twoContours.on().slice(previousWrites);
    eq(scarletWrites.length, 6, 'only the six mapped modules receive new colours');
    ok(scarletWrites.every((w) => w.nad > 0), 'Scarlet/Petrol uses individual module addresses');
    eq([twoContours.shown[0][1], twoContours.shown[0][2], twoContours.shown[1][1]],
        [[254, 8, 8], [254, 8, 8], [254, 8, 8]], 'both dash contours and the upper door line receive Scarlet');
    eq([twoContours.shown[0][3], twoContours.shown[1][2], twoContours.shown[1][3], twoContours.shown[1][4]],
        [[0, 213, 232], [0, 213, 232], [0, 213, 232], null], 'other known modules receive Petrol and the unknown module stays with BMW');
    eq(dual.values.favs, savedChampagne.favs, 'choosing Scarlet/Petrol preserves earlier favourites');
    const scarletFav = dual.c.saveFav();
    const afterRestart = controller(clone(dual.values)); afterRestart.c.start();
    ok(P.isScarletPetrol(afterRestart.lights.scene), 'restart restores Scarlet/Petrol');
    dual.c.useTiffanyPink(); await twoContours.idle();
    eq(twoContours.shown[0][1], [22, 254, 225], 'selecting Tiffany/Pink switches the upper colour back');
    eq(twoContours.shown[1][3], [254, 45, 170], 'recalling Tiffany/Pink replaces Indigo on other RGB modules');
    dual.c.useFav(champagneFav); await twoContours.idle();
    ok(P.isChampagneIndigo(dual.c.look()), 'recalling the Champagne/Indigo favourite restores its identity');
    eq(twoContours.shown[1][3], [53, 68, 254], 'recalling Champagne/Indigo re-applies the second colour');
    dual.c.setLook({ lower: { rgb: [8, 21, 52], bright: 41 } }); await twoContours.idle();
    ok(P.usesAllOtherZones(dual.c.look()) && !P.isChampagneIndigo(dual.c.look()), 'a manual edit retains the map but clears the named selection');
    eq(dual.values.favs[champagneFav], chosen, 'editing the current colours leaves the saved favourite intact');
    dual.c.useFav(scarletFav); await twoContours.idle();
    ok(P.isScarletPetrol(dual.c.look()), 'recalling Scarlet/Petrol restores its own pair');
    const champagneRestart = controller(savedChampagne); champagneRestart.c.start();
    ok(P.isChampagneIndigo(champagneRestart.lights.scene), 'a fresh startup applies the previously selected Champagne/Indigo scene');

    const corrupt = rig([lamp(0x05, 0), lamp(0x06, 27), Object.assign(lamp(0x15, 1, 1), { blind: true })]);
    corrupt.lights.show(scene); await corrupt.idle();
    eq(corrupt.on().length, 0, 'corrupt NAD zero / invalid / blind cache never produces ON');
    eq(corrupt.lights.profileStatus(), 'mapping', 'broadcast-only discovery is not a usable map');
    const unknownVersion = rig(fixture());
    unknownVersion.lights.show(Object.assign({}, scene, { profile: 'future-v2' })); await unknownVersion.idle();
    eq(unknownVersion.on().length, 0, 'unknown saved profile version cannot colour any lamp');
    const empty = rig([]); empty.lights.show(scene); await empty.idle();
    eq(empty.calls.length, 0, 'without discovered modules the profile sends nothing');
    eq(empty.lights.profileStatus(), 'mapping', 'no modules is a pending map, not an applied profile');

    let delayedBroadcast = false;
    const late = rig(fixture(), { defer: (w) => w.on && w.nad === 0 && !delayedBroadcast && (delayedBroadcast = true) });
    // A broadcast now requires identical brightness as well as identical RGB.
    const split = rig(fixture());
    split.lights.show(legacy()); await split.idle();
    ok(split.on().length > 0 && split.on().every(w => w.nad > 0), 'mixed levels never broadcast the wrong brightness');
    const uniform = legacy();
    uniform.lower.bright = uniform.upper.bright;
    late.lights.show(uniform);
    ok(late.pending.length === 1, 'legacy broadcast is in flight');
    late.lights.show(scene);
    eq(late.lights.at(late.lights.lights[0]), null, 'pending restore has no applied profile colour');
    late.pending.shift().finish(); await late.idle();
    ok(late.on().slice(1).every((w) => w.nad > 0), 'no further broadcast after a late legacy ACK');
    eq(late.shown[0][26], null, 'late broadcast cannot leave an undiscovered lamp coloured');
    eq(late.shown[1][26], null, 'other bus is also restored');

    let delayedOff = false;
    const repeat = rig([lamp(0x05, 1, 0), lamp(0x15, 1, 1)], { defer: (w) => !w.on && w.nad === 0 && w.bus === 0 && !delayedOff && (delayedOff = true) });
    repeat.lights.show(scene);
    const brighter = clone(scene); brighter.upper.bright = 81;
    repeat.lights.show(brighter);
    repeat.pending.shift().finish(); await repeat.idle();
    eq(repeat.writes().filter((w) => !w.on && w.nad === 0).map((w) => w.bus), [0, 1], 'second show preserves the queued restore of bus 1');
    eq(repeat.shown[1][26], null, 'second show cannot strand an undiscovered lamp on the other bus');

    const fast = rig(fixture());
    const fastControl = controller({look: clone(scene), on: true, keep: true, follow: false}, fast.lights);
    fastControl.c.start(); await fast.idle();
    const beforeFast = fast.writes().length;
    fastControl.c.useScarletPetrol(); await fast.idle();
    const switched = fast.writes().slice(beforeFast);
    ok(switched.length > 0 && switched.every((w) => w.on && w.nad > 0), 'confirmed scoped switch sends new individual RGB without bus reset');
    eq(fast.shown[0][26], null, 'fast scoped switch never colours an unknown module');
    eq(fast.shown[1][26], null, 'other bus unknown module remains BMW-owned');
    // A positive ACK on bus 0 is not a permission to start while bus 1 is still pending.
    let waitingSecond = false;
    const barrier = rig(fixture(), { defer: (w) => !w.on && w.nad === 0 && w.bus === 1 && !waitingSecond && (waitingSecond = true) });
    barrier.lights.show(scene); await next();
    eq(barrier.pending.length, 1, 'second bus release is pending');
    eq(barrier.lights.profileStatus(), 'pending', 'global barrier remains closed');
    eq(barrier.on().length, 0, 'no colour write before both bus acknowledgements');
    ok(barrier.lights.lights.every((l) => barrier.lights.at(l) === null), 'neither bus is painted as ready');
    ok(!barrier.lights.profileReady(barrier.lights.lights[0]), 'a ready first bus cannot pass the global gate');
    barrier.pending.shift().finish(); await barrier.idle();
    eq(barrier.lights.profileStatus(), 'ready', 'both acknowledgements open the global gate');
    ok(barrier.on().length > 0, 'existing serial writes may now start');
    const refused = rig(fixture(), { failOff: (bus) => bus === 1 });
    refused.lights.show(scene); await refused.idle();
    eq(refused.lights.profileStatus(), 'failed', 'exhausted restore is visible as a failure');
    eq(refused.writes().filter((w) => !w.on && w.nad === 0 && w.bus === 1).length, 3, 'restore retries are bounded');
    eq(refused.on().length, 0, 'no profile ON on either bus if one restore fails');
    ok(refused.lights.lights.every((l) => refused.lights.at(l) === null), 'no partial applied profile is painted');
    // Simulate a stale cached colour plan after a gate failure: it must never escape.
    refused.lights._frame = { todo: [{ stale: true }], wrote: false };
    eq(refused.lights._next(), null, 'a stale colour plan cannot pass the closed gate');
    eq(refused.lights._frame, null, 'stale plan was discarded');
    refused.lights.redraw(); await refused.idle();
    eq(refused.writes().filter((w) => !w.on && w.nad === 0 && w.bus === 1).length, 3, 'normal refresh does not retry forever');
    refused.failOff = null;
    const retry = controller({ look: clone(scene), on: true, keep: true, follow: false }, refused.lights);
    retry.c._shown = JSON.stringify(scene); retry.c.useTiffanyPink(); await refused.idle();
    eq(refused.lights.profileStatus(), 'ready', 'same explicit profile selection retries and succeeds');
    eq(refused.shown[1][26], null, 'retry restores previously unconfirmed hidden recipients');

    const rescan = rig(fixture(), { failOff: () => true });
    rescan.lights.show(scene); await rescan.idle();
    // Four consecutive refusals use the existing 10 s transport backoff before the remaining bounded attempts.
    rescan.now = rescan.lights._pauseTill + 1; rescan.lights._kick(); await rescan.idle();
    eq(rescan.lights.profileStatus(), 'failed', 'both buses may fail safely');
    rescan.failOff = null; rescan.lights._pauseTill = 0;
    await rescan.lights.find({ force: true }); await rescan.idle();
    eq(rescan.lights.profileStatus(), 'ready', 'Look again can retry an exhausted restore');

    const held = rig(fixture());
    await held.lights.hold('comfort', true);
    held.lights.show(scene); await held.lights.find({ force: true }); await held.lights._tryBlind('test');
    eq(held.calls.length, 0, 'Comfort hold blocks the profile, discovery and direct blind writes');
    held.lights.hold('comfort', false); await held.idle();
    ok(held.on().length > 0 && held.on().every((w) => w.nad > 0), 'normal profile applies after Comfort releases ownership');
    let blockAfterFirst = false;
    const blindRace = rig([], { onCall: (w, rr) => { if (w.sid === 0x2e && !blockAfterFirst) { blockAfterFirst = true; rr.lights.hold('comfort', true); } } });
    await blindRace.lights._tryBlind('test');
    eq(blindRace.writes().length, 1, 'hold acquired during first blind write prevents any second direct write');
    ok(blindRace.writes().every((w) => !w.on), 'blind probe can only give BMW control back');

    // The wake trace instruments exactly the previous serial command plan.
    const plain = rig(fixture()), measured = rig(fixture());
    plain.lights.show(scene); await plain.idle();
    const wake = controller({look:clone(scene),on:true,keep:true,follow:false},measured.lights);
    wake.c.start(); await measured.idle();
    eq(measured.writes(), plain.writes(), 'startup measurement does not add or change a diagnostic write');
    ok(measured.log.some(s=>s.includes('wake trace startup')&&s.includes('gate=ready')), 'startup trace is in normal app log');
    ok(measured.log.some(s=>s.includes('wake trace ACK ms:')&&s.includes('modules=7/7')&&s.includes('transport only')), 'trace labels acknowledgements not optics');
    wake.c.away(true); await measured.idle();
    wake.c.away(false); await measured.idle();
    ok(measured.log.some(s=>s.includes('wake trace wake')), 'return from sleep is separately traced');
    ok(measured.on().every(w=>w.nad>0), 'trace never introduces a broadcast colour');
    eq(wake.values.look, scene, 'trace never modifies the saved look');
    const blocked = rig(fixture(),{failOff:(b)=>b===1});
    blocked.lights.show(scene,'wake'); await blocked.idle();
    ok(blocked.log.some(s=>s.includes('gate=failed')), 'failed restore is reported');
    ok(blocked.log.some(s=>s.includes('modules=0/7')), 'failure not advertised as applied');
    eq(blocked.on().length,0,'telemetry preserves global readiness gate');

    const generic = rig(fixture()), gm = rig(fixture());
    generic.lights.show(uniform); await generic.idle();
    gm.lights.show(uniform, 'startup'); await gm.idle();
    eq(gm.writes(),generic.writes(),'legacy wake measurement never changes command plan');
    ok(gm.log.some(s=>s.includes('wake trace startup none kind=solid')), 'ordinary saved RGB is measured');
    ok(gm.log.some(s=>s.includes('broadcasts=2')&&s.includes('transport only')), 'broadcast ACK separate from individual confirmations');
    const captureLogs=[];
    const off=controller({look:clone(scene),on:false,keep:true,follow:false});
    off.c.log={info(s){captureLogs.push(s);},warn(){}};
    off.c.start();off.c.stop();
    ok(captureLogs.some(s=>s.includes('wake selection startup: target=car')&&s.includes('on=0')), 'BMW-owned selection has explicit explanation');
    const heldWake=rig(fixture());await heldWake.lights.hold('comfort',true);
    heldWake.lights.show(scene,'wake');
    ok(heldWake.log.some(s=>s.includes('wake trace start wake')&&s.includes('holds=comfort')), 'waiting for other app visible before first command');
    eq(heldWake.calls.length,0,'telemetry does not bypass hold');
    heldWake.lights.hold('comfort',false);await heldWake.idle();

    console.log('ambient profiles: ' + checks + ' checks, 0 failed');
}

main().catch((e) => { console.error(e && e.stack || e); process.exitCode = 1; }).then(() => {
    controls.forEach((c) => c.stop()); running.forEach((l) => l.stop()); S.setDecor('upper');
});
