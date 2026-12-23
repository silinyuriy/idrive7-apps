"""Run the pinned upstream Lights smoke test against the unpacked RU application on a fake head unit."""
from pathlib import Path
import subprocess
from build import once, original


def run(node, root, source):
    src = source / 'tests/p96_lights.smoke.js'
    original.require(original.digest(src) == '75fd81026f1edefa7c2d28074dfa76551dbb8a262880b2c63abc48c2ceccc14f',
                     'unexpected Lights test revision')
    js = src.read_text()
    # Test the installed modules, including the bundled Garage library and runtime.
    js = once(js, "path.join(__dirname, '..')", "path.join(__dirname, 'p96_lights')")
    js = once(js, "path.join(ROOT, 'kit', 'runtime')", "path.join(ROOT, 'kit')")
    js = once(js, "path.join(ROOT, 'apps', 'p96_lights')", "ROOT")
    js = once(js, next(line for line in js.splitlines() if line.startswith("fs.readdirSync(path.join(ROOT, 'lib'))")), '')
    js = once(js, "path.join(APP, 'app.json')", "path.join(RT, 'app-spec.json')")
    js = once(js, "path.join(dir, 'main.js')", "path.join(dir, 'garage_app.js')")
    # Isolate the simulated controllers. Otherwise two runs both use the same file in /tmp.
    js = once(js, "const path = require('path');", """const path = require('path');
// Each mock head unit has its own diagnostic queue. Real apps on
// the same head unit still share claims within the same process group.
process.env.MGU_LINK_CLAIMS = path.join(__dirname, 'claims-' + process.pid);
const join = path.join;
path.join = (...parts) => {
    if (parts[0] === '/tmp' && /^p96-ambient/.test(parts[1])) parts[0] = __dirname;
    return join(...parts);
};""")
    # Inspect displayed words, not the English keys passed to Recorder.text().
    js = once(js, "drawn.push(String(s))",
              "drawn.push(arguments[5] && arguments[5].verbatim ? String(s) : require(path.join(RT, 'i18n')).t(s))")
    for en, ru in [
        (r'rest \d+ s more', r'До остывания ламп ещё \d+ с'),
        ('Left headlight, channel 3', 'Левая фара, канал 3'),
        ('Right headlight, channel 3', 'Правая фара, канал 3'),
        ('Body controller outputs on', 'Активные выходы BDC'),
        ('has not said its drive mode', 'Нет данных о режиме езды'),
        ('Last change, Sport: its colour sent to the lights', 'Режим Sport. Цвет передан модулям')
    ]:
        js = once(js, '/' + en + '/', '/' + ru + '/')
    script = Path(root) / 'smoke.js'
    # The upstream test taps individual zone chips on the full-height Garage screen.
    # Exercise the 520 px selector independently on the recorded G30 below.
    script.write_text(once(js, 'return new Recorder(w, h);',
                           'const cv = new Recorder(w, h + 150); cv.extra = 150; return cv;'))
    # Run a second cabin-only session on the G30 layout recorded in our fixture.
    import json
    locs = json.loads((Path(__file__).resolve().parents[2] /
                       'kit/tools/fixtures/ambient_sync_trace_20261208.json').read_text())['requests'][0][7]
    g30 = js[:js.index('    // Ambient\n')]
    # Mirror the kit's setting notifications so the door switch works even with a door already open.
    g30 = once(g30, 'const store = {};', "const store = {doorRed: 'off',g30DoorV2:true,g30DoorV3:true}, listeners = [];")
    g30 = once(g30, 'store[k] = v; }, onChange() {}',
               'store[k] = v; listeners.forEach(fn => fn(k, v)); }, onChange(fn) { listeners.push(fn); }')
    # Open a door before the diagnostic link is ready. All fourteen schemes must still reach both footwells.
    g30 = once(g30, '    proxyOk = true;', """
    const door = state => watchers['de.bmw.body.DoorsWindowsRoofMirrors'].CentralLockingSystemAndPanelStatus(state);
    door({statusDoorSwitchPSD: 'TUER_OFFEN'});
    proxyOk = true;""")
    g30 = once(g30, 'locs: LAMPS', 'locs: ' + json.dumps(locs))
    g30 = once(g30, 'locs: [0x15, 0x17, 0x13, 0x01]', 'locs: []')
    g30 = once(g30, 'store.lightsKnown.length === 10', 'store.lightsKnown.length === 19')
    # Respond from the in-memory LED state. FF is a simulation of
    # supported hardware, not evidence from the owner's BDC.
    g30 = once(g30, 'const fnSeen = [], cabinSeen = [];', 'const fnSeen = [], cabinSeen = []; let footFlags = 0, entryWhite = 0, cleanAfterWhite = 0;')
    g30 = once(g30, "for (let i = 0; i < 26; i++) out.push.apply(out, i < b.locs.length ? [b.locs[i], carRgb[2], carRgb[1], carRgb[0], 50, 0, 0, 0, 0, 0] : [0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]);", """
            for (let i = 0; i < 26; i++) {
                const c = cabin[BUS.indexOf(b) + '/' + (i+1)] || {rgb:carRgb,bright:50};
                out.push(i < b.locs.length ? b.locs[i] : 255, c.rgb[2], c.rgb[1], c.rgb[0], c.bright, 0,0,0,0,0);
            }
            if (process.argv[2]==='entry-stage' && cabinSeen.length===8) entryWhite=1;
            // Simulate each possible response to taking over RGB. On
            // entry-wake white stays on independently until BMW clears it.
            if (process.argv[2]==='entry-bg' && cabinSeen.length) entryWhite=0;
            if (b === BUS[0] && entryWhite > 0) {
                out[entryWhite*10-5]=35;
                cleanAfterWhite=0;
            } else if (b === BUS[0]) cleanAfterWhite++;
            if (b === BUS[0] && footFlags > 0) {
                --footFlags;
                out[186] = out[188] = 7; // simulated NAD 19 warning in the two LIN fields
            }""")
    g30 = once(g30, "rgb: d.slice(5, 8), bright: d[4]", "rgb: d[5] === 255 ? cabin[k].rgb : d.slice(5, 8), bright: d[4]")
    # Launch from saved settings without opening the Lights GUI. This
    # covers a new search and a warm boot with a cached layout separately.
    boot = g30[:g30.index('    await global.__p96app.start(ctx);')] + """
    const G = require(path.join(dir, 'g30')), lin = require(path.join(dir, 'lin'));
    const mode = process.argv[2];
    proxyOk = mode !== 'late';
    const grouped = process.argv[2] !== 'unverified';
    if (grouped) store.g30Start = require(path.join(dir, 'g30_start')).PROOF;
    store.g30DoorV2 = true;
    // Old car-timed preference, old app preference, and a manual
    // opt-out after the migration, including an open door at boot.
    if (!grouped) store.g30DoorV4 = true;
    if (process.argv[2] === 'cold') store.doorRed = 'on';
    store.ambientKept = {scene:G.make(2,70), regions:{},sent:true};
    if (['warm','late','wake','provider','cached-empty','slow-paired','busy-id'].includes(mode)) {
        store.g30KeepLit = true; // obsolete v166 preference must have no effect
        store.lightsKnown = BUS[0].locs.map((loc,n)=>Object.assign(lin.place(loc),{bus:0,nad:n+1}));
    }
    const impl = global.__p96app;
    let stop;
    const bg = {settings, signals, log:ctx.log, dataDir:ctx.dataDir, spec:ctx.spec,
        app:{startReason:'CONFIG_STATE'}, onPanic:f=>{stop=f;}};
    await impl.background(bg);
    assert.deepStrictEqual(Object.keys(watchers), [], 'never start for installation');
    bg.app.startReason = 'AUTOSTART';
    if (mode === 'headless' || mode === 'watch-retry' || mode === 'parkbg' || mode === 'entry-bg') {
        store.bmwOnly=true;
        await impl.background(bg);
        delete store.bmwOnly;
        store.demo='on';
        await impl.background(bg);
        delete store.demo;
        assert.deepStrictEqual(Object.keys(watchers), [], 'BMW and demo');
        await impl.background(bg);
        assert.strictEqual(renderFn,null);
        renderFn = async () => {};
        stop(true);
    } else {
        bg.app.rhmiApplication = {};
        await impl.background(bg);
        assert.deepStrictEqual(Object.keys(watchers), [], 'no duplicate for normal start');
        await impl.start(ctx);
    }
    if (mode==='watch-retry') {
        await sleep(950);
        assert.strictEqual(signals.failed.size,3,'initial setup of all three subscriptions failed');
        assert.strictEqual(signals.retried,3,'no duplicate subscriptions');
        assert.strictEqual(sent.length,0,'no work before fresh data');
    }
    await sleep(200);
    assert.strictEqual(cabinSeen.length,0,'wait for fresh signals');
    const state = n => watchers['de.bmw.infrastructure.VehicleCondition'].VehicleCondition({statusConditionVehicle:n});
    if (mode==='parkearly') {
        // Vehicle already asleep before the UI's six-second paint lookup.
        state(5);
        const panel = watchers['de.bmw.body.DoorsWindowsRoofMirrors'].CentralLockingSystemAndPanelStatus;
        panel({statusCentralLockingSystem:1});
        state(3);
        panel({statusCentralLockingSystem:2});
        state(1);
        const last=sent.length;
        await sleep(6900);
        assert.strictEqual(sent.length,last,'no late requests after early lock, including paint reads');
        ok('G30 early lock before delayed UI reads');
        process.exit(0);
    }
    if (mode==='late') proxyOk = true; // the proxy failed before anyone opened the app
    if (mode==='wake') {
        state(2);
        await sleep(1100);
        assert.strictEqual(cabinSeen.length,0);
    }
    const awakened = Date.now();
    if (mode.startsWith('entry-')) {
        const panel = watchers['de.bmw.body.DoorsWindowsRoofMirrors'].CentralLockingSystemAndPanelStatus;
        const closed={statusDoorSwitchDRD:0,statusDoorSwitchPSD:0,statusDoorSwitchDRDR:0,statusDoorSwitchPSDR:0};
        const before = JSON.stringify(store.ambientKept);
        const snapshot = () => {
            assert.strictEqual(JSON.stringify(store.ambientKept),before);
            assert.deepStrictEqual(refused,[]);
        };
        if (mode!=='entry-bg' && mode!=='entry-unknown') {
            state(2);
            panel({statusCentralLockingSystem:2});
        }
        if (mode!=='entry-unknown') panel({statusCentralLockingSystem:1});
        state(5); speed(mode==='entry-moving' ? 8 : 0);
        if (mode==='entry-bg') stop(false);
        const lateWhite = mode==='entry-stage';
        entryWhite = lateWhite ? 0 : mode==='entry-lock' ? 1 : 19;
        panel(closed);
        const early = mode==='entry-bg';
        const released = lateWhite || mode==='entry-wake';
        if (released) {
            await until('return control after a white reading during staging',()=>cabinSeen.length>=9,5500);
            await sleep(1100);
            assert.strictEqual(cabinSeen.length,9);
            assert(cabinSeen.slice(0,8).every(x=>x.on && !x.bright));
            assert(!cabinSeen[8].on && !cabinSeen[8].nad);
        } else if (early) {
            await until('zero stage takes over footwell white',()=>cabinSeen.length>0,3500);
            assert.strictEqual(cabinSeen[0].nad,0);
            assert.strictEqual(cabinSeen[0].bright,0);
        } else {
            await until('white entry lights',()=>lightReads>0,3500);
            await sleep(5200);
            assert.strictEqual(cabinSeen.length,0,'no writes while white is on');
            if (mode==='entry-unknown') assert.strictEqual(zone9Reads,2,'NAD 9 with footwell white');
        }
        const reads = early ? 0 : lightReads;
        if (mode==='entry-lock') {
            panel({statusCentralLockingSystem:2});
            state(2);
            entryWhite=0;
            const count=sent.length;
            await sleep(4200);
            assert.strictEqual(sent.length,count,'retry after locking');
            snapshot();
            ok('G30 lock cancelled pending white-light retry');
            process.exit(0);
        }
        if (mode!=='entry-bg') { state(7); state(8); state(10); }
        if (!early) entryWhite=0;
        await until('automatic recovery after white',()=>cabinSeen.length>=(released?18:9),5500);
        assert(lightReads>=reads+2 && cleanAfterWhite>=2,'two clean readings before resuming');
        await sleep(600);
        const check = offset => {
            const w=cabinSeen.slice(offset);
            assert.deepStrictEqual(w.map(x=>x.nad),[0,3,6,9,12,15,16,18,0]);
            assert(w.slice(0,8).every(x=>x.on && !x.bright));
            assert(w[8].rgb==='255,255,255' && w[8].bright===70);
            for (let n=1;n<=19;n++) {
                const c=cabin['0/'+n];
                assert(c && c.bright===70 && is(c,G.pairs[2][G.accents.includes(n)?1:2]));
            }
            snapshot();
        };
        check(released ? 9 : 0);
        if (mode==='entry-bg') {
            state(7);
            await sleep(900);
            state(8); state(10);
            await sleep(450);
            for (const k of Object.keys(cabin)) cabin[k]={rgb:carRgb,bright:35,secs:0};
            await until('late displacement after engine start',()=>cabinSeen.length>=18,6000);
            await sleep(400);
            check(9);
        }
        ok('G30 '+mode+' grouped start without manual selection');
        process.exit(0);
    }
    state(mode==='engine' ? 5 : 7);
    if (!grouped) {
        watchers['de.bmw.body.DoorsWindowsRoofMirrors'].CentralLockingSystemAndPanelStatus({statusDoorSwitchPSD:1});
        await sleep(3400);
        assert.strictEqual(cabinSeen.length,0,'no boot sweep after 3s with a door open');
        speed(0);
        await sleep(350);
        assert.strictEqual(cabinSeen.length,0,'speed alone is insufficient');
    }
    speed(0);
    watchers['de.bmw.body.DoorsWindowsRoofMirrors'].CentralLockingSystemAndPanelStatus({
        statusDoorSwitchDRD:0,statusDoorSwitchPSD:0,statusDoorSwitchDRDR:0,statusDoorSwitchPSDR:0});
    if (mode==='headless' || mode==='watch-retry' || mode==='parkbg') {
        await sleep(1200);
        assert.strictEqual(sent.length,0,'global stop respected at startup');
        stop(false);
    }
    await until('automatic start at boot',()=>cabinSeen.some(w=>w.bright>0),mode==='slow-paired'?15500:mode==='provider'?12000:7000);
    if (mode==='provider') assert(Date.now()-awakened>=7500);
    if (mode==='empty') assert(lightReads>=4);
    if (mode==='cached-empty') assert(lightReads>=5 && Date.now()-awakened>=3500);
    if (mode==='wake') assert.strictEqual(zone9Reads,2,'re-read the isolated NAD 9 status');
    if (mode==='busy-id') assert.strictEqual(idReads,5,'four busy replies, one accepted ID');
    if (mode==='late') assert(Date.now()-awakened>=1500);
    console.log('G30 ' + mode + ' mock, ms until common reveal: ' + (Date.now()-awakened));
    assert.strictEqual(store.g30DoorV4,true);
    assert.strictEqual(store.doorRed,grouped ? 'on' : 'off');
    assert.deepStrictEqual(cabinSeen.map(w=>w.nad),[0,3,6,9,12,15,16,18,0]);
    assert(cabinSeen.slice(0,8).every(w=>!w.bright));
    assert.strictEqual(cabinSeen[8].rgb,'255,255,255');
    for(let n=1;n<=19;n++) {
        const c = cabin['0/'+n];
        assert(c && c.bright===70 && is(c,G.pairs[2][[3,6,9,12,15,16,18].includes(n)?1:2]));
    }
    if (mode==='slow-paired') {
        assert(cabinSeen[8].at-cabinSeen[0].at<9500);
        await until('two fault memory replies',()=>memoryReads===2,6000);
        assert.deepStrictEqual(refused,[]);
        assert(lightReads>=6);
    }
    await sleep(950);
    assert.strictEqual(cabinSeen.length,9, 'no second wave on refresh');
    assert(store.g30Start,'automatic readback without Check start');
    if (mode==='watch-retry') {
        assert.deepStrictEqual(refused,[]);
        ok('G30 restored after a failed subscription setup without UI');
        process.exit(0);
    }
    if (mode==='busy-id') {
        assert.deepStrictEqual(refused,[]);
        ok('G30 automatic recovery after four F150 busy replies');
        process.exit(0);
    }
    if (mode==='slow-paired') {
        assert.strictEqual(memoryReads,2);
        ok('G30 12/19, 1104 ms per map, one shared reveal at boot');
        process.exit(0);
    }
    if (mode==='cached-empty') assert(lightReads>=6,'live readback after the common start');
    if (mode==='park' || mode==='parkbg') {
        const panel = watchers['de.bmw.body.DoorsWindowsRoofMirrors'].CentralLockingSystemAndPanelStatus;
        const closed = {statusDoorSwitchDRD:0,statusDoorSwitchPSD:0,statusDoorSwitchDRDR:0,statusDoorSwitchPSDR:0};
        const lock = s => panel({statusCentralLockingSystem:s});
        const displace = () => {
            for (const k of Object.keys(cabin)) cabin[k] = {rgb:carRgb,bright:35,secs:0};
        };
        const before = JSON.stringify(store.ambientKept);
        const intact = () => {
            assert.strictEqual(JSON.stringify(store.ambientKept),before);
            for (let n=1;n<=19;n++) {
                const c=cabin['0/'+n];
                assert(c && c.bright===70 && is(c,G.pairs[2][G.accents.includes(n)?1:2]), 'wrong zone '+n);
            }
        };
        const revealed = async from => {
            await until('common start at shutdown',()=>cabinSeen.length>=from+9,7100);
            await sleep(450);
            const w=cabinSeen.slice(from);
            assert.deepStrictEqual(w.map(x=>x.nad),[0,3,6,9,12,15,16,18,0]);
            assert(w.slice(0,8).every(x=>x.on && !x.bright));
            assert.strictEqual(w[8].rgb,'255,255,255');
            intact();
        };
        state(10);
        lock(1);
        lock(2); // driving auto-lock
        const reads=lightReads;
        if (mode==='park') {
            state(12); state(5); state(5);
            lock(2); // same state, not a new parking lock
            await until('read while stopped',()=>lightReads>reads,2500);
            await sleep(300);
            intact();
            assert.strictEqual(cabinSeen.length,9,'no blackout of an intact cabin');
            lock('ZV_ENTRIEGELT');
            await until('second read during factory fade',()=>lightReads>reads+1,4300);
            await sleep(350);
            assert.strictEqual(cabinSeen.length,9,'no redundant writes on a good readback');
            displace(); // delayed factory reset after both initial reads
            await revealed(9);
            state(10);
            state(7);
            displace();
            await revealed(18);
            state(5);
            lock('ZV_VERRIEGELT'); // no accompanying door changes
            const last=sent.length;
            state(5); state(3); state(2);
            await sleep(3400);
            assert.strictEqual(sent.length,last,'lock cancelled the deferred recheck');
        } else {
            lock(1);
            displace();
            state(5);
            await revealed(9);
            panel(Object.assign({},closed,{statusDoorSwitchPSD:1}));
            state(3); // driver out, still explicitly unlocked
            await until('original door warning during exit',()=>cabinSeen.length>18,1800);
            displace();
            // Preserve the original warning on the open door and restore
            // the rest from the active scheme without a new selection.
            const base=cabinSeen.length;
            await until('repair while open',()=>vals().every((c,i)=>i===2 || (c && c.bright===70)),4500);
            await until('two more door phases after repair',()=>cabinSeen.slice(base).filter(w=>w.nad===3).length>=2,1800);
            const open=cabinSeen.slice(base);
            assert(open.every(w=>w.nad!==0 && (w.nad===3 ? w.rgb==='254,0,0' : w.bright===70)));
            assert(open.some(w=>w.nad===3 && !w.bright) && open.some(w=>w.nad===3 && w.bright===100));
            displace();
            panel(closed);
            await until('restore all on closing while unlocked',()=>vals().every(c=>c && c.bright===70),3000);
            intact();
            lock(2);
            const last=sent.length;
            state(3); panel(closed);
            await sleep(3400);
            assert.strictEqual(sent.length,last,'no late door writes or checks while locked');
            lock(1);
            await sleep(400);
            assert.strictEqual(sent.length,last,'no wake on unlock alone while parked');
            // This mock still has all 19 saved colours after the short
            // lock. Reread twice, check fault memory, renew brightness
            // once and never send a zero frame to a lit cabin.
            const kept=cabinSeen.length, seen=lightReads;
            state(5); speed(0);
            await until('renew retained scene after wake',()=>cabinSeen.length>kept,3500);
            await sleep(500);
            assert(lightReads>=seen+2);
            assert.strictEqual(memoryReads,1);
            assert.deepStrictEqual(cabinSeen.slice(kept).map(w=>[w.nad,w.on,w.bright,w.rgb]),
                [[0,1,70,'255,255,255']]);
            intact();
            // The same transition after a real factory reset must still
            // prepare every colour at zero and reveal the group exactly once.
            state(3); lock(2); state(2);
            await sleep(400);
            displace();
            lock(1); state(5); speed(0);
            await revealed(cabinSeen.length);
        }
        assert.deepStrictEqual(refused,[]);
        ok('G30 '+mode+', drive end, lock and original door signal');
        process.exit(0);
    }
    if (mode==='engine' || mode==='headless') {
        assert(sent.every(x=>/^40 (22 (DA 5F|F1 50)|2E DA 5E)/.test(x)),JSON.stringify(sent));
        // Ignition without reset: keep brightness and do not refresh TTL.
        if (mode==='engine') {
            const reads=lightReads;
            state(7);
            await until('ignition readback',()=>lightReads>reads,3500);
            await sleep(450);
            state(8); state(10);
            assert.strictEqual(lightReads,reads+1);
            assert.strictEqual(cabinSeen.length,9);
            state(5);
        } else {
            state(2);
            await sleep(400);
            assert.strictEqual(cabinSeen.length,9);
        }
        // Replace the previous valid scene as the body module might on
        // engine start or unlock. No user action and no cache expiry.
        for (const k of Object.keys(cabin)) cabin[k] = {rgb:carRgb,bright:35,secs:0};
        state(7);
        speed(0);
        await until('new reveal after displacement',()=>cabinSeen.length>=18,5000);
        await sleep(500);
        const extra=cabinSeen.slice(9);
        assert.deepStrictEqual(extra.map(w=>w.nad),[0,3,6,9,12,15,16,18,0]);
        assert(extra.slice(0,8).every(w=>!w.bright));
        for (let n=1;n<=19;n++) {
            const c=cabin['0/'+n];
            assert(c && c.bright===70 && is(c,G.pairs[2][G.accents.includes(n)?1:2]));
        }
        ok('G30 '+mode+', one restore per genuine reset');
        process.exit(0);
    }
    // Reproduce an entry cycle with the app in the background. Even with
    // verified startup enabled a door close must not stage a dark frame.
    const door = watchers['de.bmw.body.DoorsWindowsRoofMirrors'].CentralLockingSystemAndPanelStatus;
    const cabinBefore = JSON.stringify(store.ambientKept);
    door({statusDoorSwitchPSD:1});
    if (grouped) await until('app signals the open door',()=>cabinSeen.length>9,3000);
    await sleep(1100);
    const pulses = cabinSeen.slice(9);
    if (grouped) {
        assert(pulses.length >= 2 && pulses.every((w,i)=>w.on && w.nad===3 && w.rgb==='254,0,0' && w.bright===(i%2?0:100)));
    } else assert.deepStrictEqual(pulses,[]);
    // sent records dispatch, cabinSeen is filled on reply 20 ms later.
    // A red write already in flight is allowed to finish, but no new one
    // may start after the switch reports closed.
    const closeAt = sent.filter(cmd=>cmd.startsWith('40 2E DA 5E ')).length;
    const pending = closeAt - cabinSeen.length;
    assert(pending===0 || (grouped && pending===1));
    for (const k of Object.keys(cabin)) cabin[k] = {rgb:carRgb,bright:35,secs:0};
    door({statusDoorSwitchDRD:0,statusDoorSwitchPSD:0,statusDoorSwitchDRDR:0,statusDoorSwitchPSDR:0});
    await until('background door recovery',()=>cabinSeen.length>=closeAt+19,5000);
    if (pending) {
        const last = cabinSeen[closeAt-1];
        assert(last.nad===3 && last.on && last.rgb==='254,0,0' && last.bright===(pulses.length%2?0:100));
    }
    assert.deepStrictEqual(cabinSeen.slice(closeAt,closeAt+3).map(w=>w.nad),[3,2,1]);
    assert(cabinSeen.slice(closeAt).every(w=>w.on && w.bright===70));
    for(let n=1;n<=19;n++) {
        const c = cabin['0/'+n];
        assert(c && c.bright===70 && is(c,G.pairs[2][G.accents.includes(n)?1:2]));
    }
    assert.strictEqual(JSON.stringify(store.ambientKept),cabinBefore);
    assert.deepStrictEqual(refused,[]);
    ok('G30 start without opening Lights RU, ' + process.argv[2]);
    process.exit(0);
})().catch(e=>{console.error(e);process.exit(1);});
"""
    # Keep both app and sleep listener, like separate subscriptions on MGU.
    boot = once(boot, "watchers[iface] = Object.assign(watchers[iface] || {}, handlers);", """
        if (process.argv[2]==='watch-retry' && !sent.length) {
            if (!signals.failed) { signals.failed=new Set(); signals.retried=0; }
            if (!signals.failed.has(iface)) {
                signals.failed.add(iface);
                if (handlers.statusCarSpeed2) return Promise.reject(Error('not ready'));
                return Promise.resolve({error:'not ready', available:false, proxy:null});
            }
            signals.retried++;
        }
        const all = watchers[iface] || (watchers[iface] = {});
        for (const k of Object.keys(handlers)) {
            const old = all[k];
            all[k] = !old ? handlers[k] : v => { old(v); handlers[k](v); };
        }""")
    boot = once(boot, 'lightReads++;', """lightReads++;
            if (process.argv[2]==='empty' && lightReads===1) return echo.concat([255]);
            if (process.argv[2]==='cached-empty' && lightReads<=3) {
                assert.strictEqual(cabinSeen.length,0,'no visible fallback on an incomplete boot map');
                if (lightReads===1) return echo.concat([255]);
                const data = Array(260).fill(0);
                for (let n=0;n<26;n++) data[10*n]=n<((lightReads-2)*12) ? b.locs[n] : 255;
                return echo.concat(data);
            }""")
    boot = once(boot, 'onAvailable(p, fn) { fn(true);', """onAvailable(p, fn) {
        if (process.argv[2]==='provider') {
            fn(false);
            setTimeout(()=>{this.up=true;fn(true);},8000);
        } else fn(true);""")
    boot = once(boot, 'call(p, method, req) {', """call(p, method, req) {
        if (process.argv[2]==='provider' && !this.up) return Promise.resolve('APP_REQUEST_TEMPORARILY_NOT_ACCEPTED');""")
    # Full application and actual kit queue. Model the photo with all 12
    # lower addresses, the recorded map latency, and independent DTC replies.
    boot = once(boot, "    if (sid === 0x10)", """    if (process.argv[2]==='parkbg' && target===0x40 && sid===0x19) {
        assert.strictEqual(d.join(), '2,13');
        memoryReads++;
        return [89,2,255];
    }
    if (process.argv[2]==='slow-paired' && target===0x40 && sid===0x19) {
        assert.strictEqual(d.join(), '2,13');
        assert.strictEqual(cabinSeen.length, memoryReads ? 9 : 8);
        memoryReads++;
        return [89,2,255];
    }
    if (sid === 0x10)""")
    # Reproduce an isolated 07/00/07/00 on the driver's door line at
    # wake, both alone and while the passenger footwell is still white.
    # Start injecting only after identification, not during discovery.
    boot = once(boot, 'let footFlags = 0,', 'let memoryReads = 0, idReads = 0, zone9Reads = 0, footFlags = 0,')
    boot = once(boot, "if (did === 'F150') return echo.concat([0x0F, 0x26, 0x80]);", """if (did === 'F150') {
            idReads++;
            if (process.argv[2]==='busy-id' && idReads<=4) return [0x7f,0x22,0x21];
            return echo.concat([0x0F,0x26,0x80]);
        }""")
    boot = once(boot, 'if (bus < 0)', """if (!cabinSeen.length) {
            if (process.argv[2]==='busy-id') assert.strictEqual(idReads,5,'identify BDC before writing');
            if (process.argv[2]==='wake' || process.argv[2]==='entry-unknown')
                assert(zone9Reads===2 && cleanAfterWhite>=2,'two clean maps before any write');
        }
        if (bus < 0)""")
    boot = once(boot, 'if (b === BUS[0] && footFlags > 0) {', """if (process.argv[2]==='slow-paired' && b === BUS[0]) {
                for (const n of [1,2,4,5,7,8,10,11,13,14,17,19]) out[6+10*(n-1)]=out[8+10*(n-1)]=7;
            }
            if (b === BUS[0] && idReads && zone9Reads<2 &&
                (process.argv[2]==='wake' || process.argv[2]==='entry-unknown')) {
                if (process.argv[2]==='entry-unknown') assert.strictEqual(out[185],35);
                out[86]=out[88]=7;
                zone9Reads++;
                cleanAfterWhite=0;
            }
            if (b === BUS[0] && footFlags > 0) {""")
    boot = once(boot, 'const REQ_MS = 20;', 'const DEFAULT_MS = 20;')
    boot = once(boot, 'if (Date.now() < busyUntil)', """const REQ_MS = process.argv[2]!=='slow-paired' ? DEFAULT_MS :
            what==='40 22 DA 5F' ? 1104 : req.serviceID===25 ? 500 : 200;
        if (Date.now() < busyUntil)""")
    (Path(root) / 'boot-g30.js').write_text(boot)
    for mode in ('cold', 'warm', 'unverified', 'late', 'empty', 'cached-empty', 'wake', 'busy-id', 'watch-retry', 'provider', 'headless', 'engine', 'park', 'parkbg', 'parkearly', 'entry-wake', 'entry-bg', 'entry-lock', 'entry-stage', 'entry-moving', 'entry-unknown', 'slow-paired'):
        subprocess.run([node, Path(root) / 'boot-g30.js', mode], check=True, timeout=25)
    g30 = once(g30, 'return Promise.resolve({ iface: iface, available: true });',
               'return Promise.resolve({ iface: iface, available: true, proxy:{iface} });')
    # Press the real buttons while the provider is still offline. Check
    # built-in and saved pairs, cancellation and last-choice precedence.
    queue = g30[:g30.index('    await global.__p96app.start(ctx);')] + """
    const G = require(path.join(dir, 'g30')), LK = require(path.join(dir, 'looks'));
    const mode = process.argv[2], builtin = mode === 'builtin';
    store.g30DoorV4 = true;
    store.looks = [LK.of('Янтарный-синий', G.make(1,70), {}, {}), LK.of('Мятный', G.make(0,70), {}, {})];
    const before = JSON.stringify(store.looks);
    const entry = mode.startsWith('entry-');
    proxyOk = entry;
    if (entry) {
        const lin = require(path.join(dir, 'lin'));
        store.lightsKnown = BUS[0].locs.map((loc,n)=>Object.assign(lin.place(loc),{bus:0,nad:n+1}));
        entryWhite=1;
    }
    await global.__p96app.start(ctx);
    visible('MAIN', true);
    watchers['de.bmw.infrastructure.VehicleCondition'].VehicleCondition({statusConditionVehicle:7});
    watchers['de.bmw.body.DoorsWindowsRoofMirrors'].CentralLockingSystemAndPanelStatus({
        statusDoorSwitchDRD:0,statusDoorSwitchPSD:0,statusDoorSwitchDRDR:0,statusDoorSwitchPSDR:0});
    speed(0);
    await sleep(350);
    await tap(builtin ? 'p96button|lg30' : 'p96button|llooks');
    await tap(builtin ? 'lg30|1' : 'llook|0');
    if (entry) {
        await until('waiting for white', () => drawn.join(' ').includes('Ждём выключения белого света'), 4000);
        assert.strictEqual(cabinSeen.length,0);
        if (mode==='entry-stop') await tap('lstopall');
        else await tap('llook|1');
        entryWhite=0;
    } else await until('pending connection', () => drawn.join(' ').includes('Подключаемся к блоку'), 3000);
    if (mode === 'replace') await tap('llook|1');
    if (mode === 'stop') await tap('lstopall');
    assert.strictEqual(cabinSeen.length, 0);
    assert(!drawn.some(line=>line.includes('Сейчас — ')));
    proxyOk = true;
    if (mode === 'stop' || mode === 'entry-stop') {
        await sleep(3200);
        assert.strictEqual(cabinSeen.length, 0);
        assert(!store.ambientKept);
    } else {
        const pair = G.pairs[mode.endsWith('replace') ? 0 : 1];
        await until('apply choice after link becomes available', () =>
            vals().every(c=>c && c.bright>0), 9000);
        for (let n=1;n<=19;n++) assert(is(cabin['0/'+n], pair[G.accents.includes(n) ? 1 : 2]));
        assert.deepStrictEqual(cabinSeen.map(w=>w.nad),[0,3,6,9,12,15,16,18,0]);
        assert(cabinSeen.slice(0,8).every(w=>!w.bright));
    }
    assert.strictEqual(JSON.stringify(store.looks), before);
    ok('G30 offline favourite, ' + mode);
    process.exit(0);
})().catch(e=>{console.error(e);process.exit(1);});
"""
    (Path(root) / 'queue-g30.js').write_text(queue)
    for mode in ('builtin', 'saved', 'replace', 'stop', 'entry-stop', 'entry-replace'):
        subprocess.run([node, Path(root) / 'queue-g30.js', mode], check=True, timeout=20)
    g30 += """
    const G = require(path.join(dir, 'g30'));
    await tap('p96step|lzone|+');
    await frame();
    assert(drawn.includes('Контуры'), drawn.join(' / '));
    await tap('p96step|lzone|-');
    await frame();
    assert(drawn.includes('Все зоны'), drawn.join(' / '));
    const matches = (i) => Object.keys(cabin).length === 19 && Object.keys(cabin).every(k =>
        is(cabin[k], G.pairs[i][[3,6,9,12,15,16,18].includes(+k.split('/')[1]) ? 1 : 2]));
    const closed={statusDoorSwitchDRD:0,statusDoorSwitchPSD:0,statusDoorSwitchDRDR:0,statusDoorSwitchPSDR:0};
    door(closed); speed(0);
    await tap('p96button|llooks'); await tap('p96button|llookssave');
    await tap('p96button|llooksdone');
    assert(store.looks && store.looks[0]);
    const old = JSON.stringify([store.looks, store.modeColours]);
    await tap('p96button|lg30');
    store.g30KeepLit=true;
    assert(!store.g30Start);
    async function switchSchemes(page) {
        const before = cabinSeen.length;
        await tap('lg30tab|' + page);
        const keys = (await frame()).targets.map(t=>t.key);
        for (let i=0; i<G.pairs.length; i++) {
            assert.strictEqual(keys.includes('lg30|' + i), Math.floor(i/G.pageSize) === page);
        }
        assert.strictEqual(cabinSeen.length, before, 'browsing schemes must not send a colour');
    }
    for (let i = 0; i < G.pairs.length; i++) {
        speed(0);
        if (i===G.pageSize) await switchSchemes(1);
        const firstWrite = cabinSeen.length;
        await tap('lg30|' + i);
        await until('scheme ' + i + ': all 19 modules', () => matches(i) &&
            vals().every(c=>c && c.bright>0) && drawn.join(' ').includes('Цвета и яркость проверены'), 8000);
        assert.deepStrictEqual(cabinSeen.slice(firstWrite).map(w=>w.nad),[0,3,6,9,12,15,16,18,0]);
        assert.strictEqual(JSON.stringify([store.looks, store.modeColours]),old);
    }
    await tap('p96button|lg30done');
    await tap('p96button|lg30');
    assert((await frame()).targets.some(t=>t.key==='lg30|13'), 'reopen on the active mirror');
    await switchSchemes(0);
    door({});
    await tap('lg30|0');
    await sleep(450);
    assert(matches(G.pairs.length - 1), 'hold prior scheme until all door switches are known');
    speed(0);
    assert(!(await frame()).targets.some(t=>t.key==='p96button|lg30start'));
    assert(store.g30Start);
    door(closed);
    await until('pending mint and pink', () => matches(0) && vals().every(c=>c && c.bright>0) &&
        drawn.join(' ').includes('Цвета и яркость проверены'), 8000);
    // No manual check: a confirmed automatic start must renew all modules.
    await until('automatic renewal', () => vals().every(c => c && c.secs === 60), 5000);
    speed(0);
    const at = cabinSeen.length;
    door(closed);
    await tap('lg30|1');
    await until('single reveal', () => matches(1) && vals().every(c => c.bright > 0), 7000);
    const stages = cabinSeen.slice(at);
    assert.deepStrictEqual(stages.map(w => w.nad),[0,3,6,9,12,15,16,18,0]);
    assert(stages.slice(0,8).every(w=>!w.bright));
    assert.strictEqual(stages[8].rgb,'255,255,255');
    await until('group readback', () => drawn.join(' ').includes('Цвета и яркость проверены'), 4000);
    const proof = JSON.stringify(store.g30Start);
    speed(0);
    const next = cabinSeen.length;
    await tap('lg30|3');
    await until('second automatic reveal', () => matches(3) && vals().every(c=>c && c.bright>0), 7000);
    assert.deepStrictEqual(cabinSeen.slice(next).map(w=>w.nad),[0,3,6,9,12,15,16,18,0]);
    assert.strictEqual(JSON.stringify(store.g30Start),proof);
    speed(0);
    await tap('lg30|0');
    await until('return to mint', () => matches(0) && vals().every(c=>c && c.bright>0), 8000);
    ok('G30 automatic grouped scene changes without a manual button');
    await until('mint confirmed', () => drawn.join(' ').includes('Цвета и яркость проверены'), 4000);
    const drivingFrom = cabinSeen.length;
    speed(65535 * 0.015625);
    await tap('lg30|2');
    await sleep(450);
    assert.strictEqual(cabinSeen.length,drivingFrom,'invalid speed never selects a colour mode');
    const shared = async (index,from) => {
        await until('G30 shared pair '+index,()=>matches(index) && vals().every(c=>c && c.bright>0) &&
            drawn.join(' ').includes('Цвета и яркость проверены'),8000);
        const ws = cabinSeen.slice(from);
        assert.deepStrictEqual(ws.map(w=>w.nad),[0,3,6,9,12,15,16,18,0]);
        assert(ws.slice(0,8).every(w=>!w.bright));
        assert(ws[8].bright>0 && ws[8].rgb==='255,255,255');
        assert(drawn.includes('Общий старт · Авто'));
    };
    speed(30);
    let sample=0;
    // Keep changing speed between individual preparation requests.
    const readings = setInterval(()=>speed(++sample%2 ? 0.015625 : 30),40);
    try {
        await shared(2, drivingFrom);
        for (let i=0;i<G.pairs.length;i++) {
            if (i===2) continue;
            if (i===G.pageSize) await switchSchemes(1);
            const first=cabinSeen.length;
            await tap('lg30|'+i);
            await shared(i, first);
        }
    } finally { clearInterval(readings); }
    speed(0);
    await switchSchemes(0);
    const parked = cabinSeen.length;
    await tap('lg30|0');
    await shared(0, parked);
    ok('G30 all 14 pairs: one shared start at rest and in motion, no visible sweep');
    await tap('p96button|lg30done');
    assert.strictEqual(store.g30DoorV4,true);
    assert.strictEqual(store.doorRed, 'on');
    assert(drawn.includes('Сигнал открытой двери') && !drawn.includes('Штатный ритм'));
    await tap('p96tog|ldoorred');
    assert.strictEqual(store.doorRed, 'off');
    await tap('p96tog|ldoorred');
    assert.strictEqual(store.doorRed, 'on');
    const saved = JSON.stringify(store.ambientKept);
    const start = cabinSeen.length;
    const footwells = () => [13, 19].every(n => is(cabin['0/' + n], G.pairs[0][2]));
    const red = n => {const c=cabin['0/'+n];return c && c.rgb[0]===254 && !c.rgb[1] && !c.rgb[2] && (c.bright===0 || c.bright===100);};
    door({statusDoorSwitchDRD: 1});
    await until('four original door blink cycles', () => cabinSeen.length>=start+8, 5000);
    const wave=cabinSeen.slice(start,start+8);
    // Real timers on the mock. Allow scheduling jitter on a loaded CI host.
    for(let i=1;i<wave.length;i++) {
        const dt=wave[i].at-wave[i-1].at;
        assert(dt>=410 && dt<800, 'unexpected door interval '+dt);
    }
    assert(wave.every((w,i)=>w.nad===9 && w.on && w.rgb==='254,0,0' && w.bright===(i%2?0:100)));
    assert(footwells(), 'door open: both footwells must keep the active colour');
    // A partial event must leave the driver warning in effect.
    door({statusDoorSwitchPSDR: 'TUER_OFFEN'});
    await until('both open doors signal', () => red(9) && red(6), 5000);
    assert(footwells());
    door({statusDoorSwitchDRD: 'TUER_GESCHLOSSEN', statusDoorSwitchPSDR: 1});
    await until('driver door back to mint', () => is(cabin['0/9'], G.pairs[0][1]) && red(6), 5000);
    await tap('p96tog|ldoorred');
    assert.strictEqual(store.doorRed, 'off');
    await until('switch off restores mint without releasing the door', () => matches(0), 5000);
    assert(footwells() && is(cabin['0/9'],G.pairs[0][1]));
    door(closed);
    await until('last door closed', () => matches(0), 3500);
    // The BDC can replace both colours throughout the cabin, including
    // switches where the app's own red warning is turned off.
    const displaced = () => { for (const k of Object.keys(cabin)) cabin[k] = {rgb:carRgb, bright:35, secs:0}; };
    await sleep(3200);
    door({statusDoorSwitchDRD: 1});
    await sleep(100);
    displaced();
    const atClose = cabinSeen.length;
    door(Object.assign({},closed,{statusDoorSwitchDRD:'TUER_ZU'}));
    await until('all 19 zones restored without app blink', () => matches(0), 3000);
    const first = cabinSeen.slice(atClose);
    assert.deepStrictEqual(first.slice(0,3).map(w=>w.nad),[9,8,7]);
    assert.strictEqual(first.length,19);
    for(const w of first) assert.strictEqual(w.rgb,
        G.pairs[0][G.accents.includes(w.nad) ? 1 : 2].map(n=>Math.min(254,n)).join());
    assert(first.every(w=>w.bright>0));
    displaced();
    door(closed); // repeated notification must not restart the group
    await until('full factory fade after first reply', () => matches(0), 4800);
    assert.deepStrictEqual(cabinSeen.slice(atClose+19).map(w=>w.nad).sort((a,b)=>a-b),
        Array.from({length:19},(_,i)=>i+1));
    assert.deepStrictEqual(cabinSeen.slice(start).filter(w=>!w.on).map(w=>w.nad),[]);
    assert.strictEqual(JSON.stringify(store.ambientKept), saved);
    assert.strictEqual(JSON.stringify([store.looks, store.modeColours]),old);
    ok('G30 doors, saved scheme, all 19 modules after a late factory fade');
    await tap('lcol|0');
    const ordinary = () => vals().every(c => is(c, P.COLOURS[0][1]));
    await until('ordinary colour after scheme', ordinary);
    door({statusDoorSwitchDRDR: 1});
    await sleep(200);
    assert(ordinary(), 'signal off must also keep an ordinary colour');
    door(closed);
    await tap('p96button|lown');
    await until('manual handover still works', () => vals().every(c => c === null), 5000);
    assert.deepStrictEqual(refused, []);
    ok('fourteen G30 schemes by touch; saved looks and drive modes kept');
    const iface='de.bmw.infotainment.misc.ComfortFunctionIuK', changes=[];
    const hear=n=>watchers[iface].statusAmbientLightInteriorColour({statusMenuAmbientePanoramicRoofInteriorLighting:'FARBAUSWAHL_'+n});
    signals.set=async(proxy,name,args)=>{
        assert.strictEqual(proxy.iface,iface);
        assert.strictEqual(name,'ambientLightInteriorColour');
        const n=Number(args.controlMenuAmbientePanoramicRoofInteriorLighting.split('_')[1]);
        changes.push(n); hear(n);
    };
    speed(0); hear(3);
    await tap('p96button|lbmw');
    await tap('lslot|8');
    await until('pure blue',()=>changes.length===1 && store.bmwOnly && store.bmwSlotBefore===3,3000);
    assert.deepStrictEqual(changes,[8]);
    await tap('p96button|lbmwbind');
    await tap('lassign|7');
    assert.strictEqual(G.stockSlot(6,3,store.g30BmwOrder),8);
    assert.strictEqual(G.stockSlot(5,3,store.g30BmwOrder),7);
    const keep=JSON.stringify(store.g30BmwOrder);
    await tap('p96button|lbmwbind');
    hear(11); // BMW menu changed while local reassignment was open
    await tap('lassign|8');
    assert.strictEqual(JSON.stringify(store.g30BmwOrder),keep);
    assert.deepStrictEqual(changes,[8]);
    assert.strictEqual(store.bmwSlotBefore,3);
    await tap('p96button|lbmwback');
    await until('restore original slot',()=>changes.length===2 && !store.bmwSlotBefore,5000);
    assert.deepStrictEqual(changes,[8,3]);
    ok('G30 local assignment, no writes, stale choice ignored, exact original selector restored');
    process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
"""
    (Path(root) / 'smoke-g30.js').write_text(g30)
    subprocess.run([node, Path(root) / 'smoke-g30.js'], check=True, timeout=125)
    subprocess.run([node, script], check=True, timeout=220)
