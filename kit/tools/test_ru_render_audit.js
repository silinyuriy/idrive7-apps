'use strict';
// A separate host process per app, using the same staged i18n and renderer.
const fs=require('fs'), path=require('path'), os=require('os');
const stage=path.resolve(process.argv[2]);
const report=path.resolve(process.argv[3]);
const headersOnly = process.argv[4] === '--headers-only';
if (!headersOnly) process.env.MGU_RU_AUDIT = report;
const kit=path.join(stage,'source','javascript','kit');
const spec=JSON.parse(fs.readFileSync(path.join(kit,'app-spec.json'),'utf8'));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ru-preview-'));
process.env.MGU_RENDERD_FILE=path.join(temp,'render.bin');
const errors=[];
const profile = JSON.parse(headersOnly ? '{}' : process.argv[4] || '{}');
// System Monitor normally reads the host's /proc on Linux. Route this audit
// through its own fictional SampleSampler before main.js imports Sampler.
// The installed application and its production defaults are not changed.
if (spec.id === 'sys_monitor') {
    const procs = require(path.join(stage, 'source/javascript/procs'));
    procs.Sampler = class { available() { return false; } };
}
// Host-only state selection: exercise the application's own demo curve after
// warm-up without changing installed defaults, timekeeping or vehicle reads.
if (Object.prototype.hasOwnProperty.call(profile, '_demoSeconds')) {
    const seconds = profile._demoSeconds;
    delete profile._demoSeconds;
    if (spec.id !== 'adam_vitals' || typeof seconds !== 'number' || !isFinite(seconds) || seconds < 0 || seconds > 3600) {
        throw new Error('Unsupported demo age');
    }
    const Demo = require(path.join(stage, 'source/javascript/demo'));
    const sample = Demo.prototype.sample;
    Demo.prototype.sample = function () {
        const started = this.t0;
        this.t0 -= seconds * 1000;
        try { return sample.call(this); } finally { this.t0 = started; }
    };
}
const screenshots = report + '.screens';
fs.mkdirSync(screenshots, {recursive: true});
const inspectLayout = headersOnly ? null : require('./ru-layout-audit').install(kit);
const layout = {frames: 0, textRuns: 0};
const { Canvas } = require(path.join(kit, 'canvas'));
const { play, imageById } = require(path.join(kit, 'record'));
let presented = null, captured = 0;
const doomSurfaces = new WeakMap();
let doomPixelEvidence = null;
function pixelEvidence(data, w, h, fraction = 1, centerOnly = false) {
    let samples = 0, visible = 0;
    const colors = new Set();
    const left = centerOnly ? Math.floor(w * 0.4) : 0, right = centerOnly ? Math.ceil(w * 0.6) : w;
    for (let y = 0; y < Math.floor(h * fraction); y += 4) for (let x = left; x < right; x += 4) {
        const i = (y * w + x) * 4;
        samples++;
        if (data[i + 3] > 200 && Math.max(data[i], data[i + 1], data[i + 2]) > 12) {
            visible++;
            colors.add((data[i] >> 4) * 256 + (data[i + 1] >> 4) * 16 + (data[i + 2] >> 4));
        }
    }
    return {samples, visible, colors: colors.size, nonempty: visible > samples * 0.02 && colors.size >= 8};
}
function doomCanvas(w, h) {
    const cv = new Canvas(w, h);
    // The general software Canvas copies opaque images. Doom's GPU path also
    // blends its transparent 320x200 overlay over the 3D view. Preserve that
    // alpha in this capture-only surface, just as the real renderer does.
    cv.drawImage = function(src, sw, sh, x, y, dw, dh) {
        const x0 = Math.max(this.left, Math.round(x)), x1 = Math.min(this.right, Math.round(x + dw));
        const y0 = Math.max(this.top, Math.round(y)), y1 = Math.min(this.bottom, Math.round(y + dh));
        for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) {
            const sx = Math.min(sw - 1, Math.floor((px - x + 0.5) * sw / dw));
            const sy = Math.min(sh - 1, Math.floor((py - y + 0.5) * sh / dh));
            const i = (sy * sw + sx) * 4;
            if (src[i + 3]) this._blend(px, py, [src[i], src[i + 1], src[i + 2], src[i + 3]], 1);
        }
        return this;
    };
    return cv;
}
const plottedTabs = new WeakMap();
const selectedLabels = new WeakMap();
const checkPage = require('./ru-page-regressions');
const checkLiveDefaults = !headersOnly && spec.id === 'live_data' && !Object.keys(profile).length;
const checkRedline = !headersOnly && spec.id === 'redline';
const inspectPage = checkLiveDefaults || checkRedline || (!headersOnly && spec.id === 'dtc_scanner');
const pageText = new WeakMap();
let widgetFrame, checkedTotals = false, checkedAxes = false;
function capture(name, frame) {
    if (!frame) return false;
    if (headersOnly) return true;
    const label = selectedLabels.get(frame);
    if (checkLiveDefaults && label === 'Trips' && name.endsWith('-page-1')) {
        checkPage.tripTotals(pageText.get(frame) || []);
        checkedTotals = true;
    }
    if (checkRedline && label === 'Learned') {
        checkPage.learnedAxes(pageText.get(frame) || [], hu.settings.get('hudTorqueUnit'));
        checkedAxes = true;
    }
    const geometry = inspectLayout(frame, name);
    layout.frames++;
    layout.textRuns += geometry.textRuns;
    errors.push(...geometry.problems);
    let canvas = frame;
    const doomSurface = spec.id === 'doom' && name === 'game' && doomSurfaces.get(frame);
    if (doomSurface) {
        // Doom supplies the real whole-screen game recording under xf(1, 0, 0).
        // Generic play() skips transformed sections as GPU chrome; replay this
        // actual game surface at its own dimensions instead of dropping it.
        canvas = doomCanvas(doomSurface.w, doomSurface.h);
        play(doomSurface.words, canvas);
    } else if (frame instanceof recorder) {
        // display.canvas() exposes the additional visible area below the logical page.
        // Query extra only after the app has chosen the extended layout.
        const extra = frame.extraUsed ? Math.max(0, frame.extra) : 0;
        canvas = new Canvas(frame.w, Math.ceil(frame.h + extra));
        const words = frame.words().slice();
        // play() intentionally skips GPU chrome. A scroll section exactly at the
        // main app placement is in app coordinates and belongs in the screenshot.
        for (const index of baseTransforms.get(frame) || []) words[index] = 0;
        play(words, canvas);
    }
    if (spec.id === 'doom' && name === 'game') {
        const view = imageById.get(2);
        const source = view && pixelEvidence(view.data, view.w, view.h);
        // Ignore the bottom status bar: it must be a nonempty 3D scene, not only
        // a credit, loading caption or image command referencing an empty frame.
        const output = canvas.d && pixelEvidence(canvas.d, canvas.w, canvas.h, 168 / 200);
        const center = canvas.d && pixelEvidence(canvas.d, canvas.w, canvas.h, 168 / 200, true);
        doomPixelEvidence = {width: canvas.w, height: canvas.h, source, output, center};
        if (!source || !source.nonempty || !output || !output.nonempty || !center || !center.nonempty) {
            errors.push('Doom 3D scene is empty in the source pixels or captured frame');
            return false;
        }
    }
    const png = Buffer.isBuffer(canvas) ? canvas : canvas.png();
    fs.writeFileSync(path.join(screenshots, name + '.png'), png);
    captured++;
    return true;
}
let seenTabs=[],frames=0,draws=0,hmiTexts=0,gameImages=0;
const nativeWrites = [];
const nativeMenu = {};
const nativeStrings = {};
const nativeHmi = spec.id === 'doom' ? new (require(path.join(kit, 'hmi-text')).HmiText)() : null;
const G=require(path.join(kit,'gauges'));
const diagnostics = spec.id === 'silin_cabin_diag';
const headerAudit = spec.id === 'doom' || diagnostics ? null : require('./ru-header-audit').auditHeaders(kit, spec.id, report);
const frame=G.frame;
G.frame = function(cv, theme, tabs, selected, badges) {
    frames++;
    if (cv && Array.isArray(tabs)) {
        plottedTabs.set(cv, selected);
        selectedLabels.set(cv, tabs[selected]);
        if (tabs.length > seenTabs.length) seenTabs = tabs.slice();
        if (headerAudit && cv.chrome && tabs.length) headerAudit.embedded(tabs, theme, selected, badges);
    }
    return frame.apply(this, arguments);
};
// Count real Doom pixel-image drawing commands, not a synthetic placeholder.
const recorder=require(path.join(kit,'record')).Recorder;
const baseTransforms = new WeakMap();
const originalXf = recorder.prototype.xf, originalReset = recorder.prototype.reset;
recorder.prototype.reset = function() {
    baseTransforms.delete(this);
    doomSurfaces.delete(this);
    pageText.delete(this);
    return originalReset.apply(this, arguments);
};
if (spec.id === 'doom') {
    const append = recorder.prototype.append;
    recorder.prototype.append = function(surface) {
        if (this.place && this.place.full && surface.w === this.place.w && surface.h === this.place.h) {
            doomSurfaces.set(this, {w: surface.w, h: surface.h, words: new Uint32Array(surface.words())});
        }
        return append.apply(this, arguments);
    };
}
recorder.prototype.xf = function(scale, x, y) {
    const place = this.place;
    if (place && scale === place.scale && x === place.ox && y === place.oy) {
        if (!baseTransforms.has(this)) baseTransforms.set(this, []);
        baseTransforms.get(this).push(this.n + 1);
    }
    return originalXf.apply(this, arguments);
};
const drawImage=recorder.prototype.image;
recorder.prototype.image=function(id){
    const before = this.n;
    const result = drawImage.apply(this,arguments);
    if(spec.id==='doom' && (id===1 || id===2) && this.n > before)gameImages++;
    return result;
};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const {headUnit}=require('./hu-stub');
const {t,auditDisplay}=require(path.join(kit,'i18n'));
// Validate raw identifiers against the data used on the matching diagnostic screen.
const sessionIds = new Set(), signalFields = [];
const codeFragments = [];
let scanButtonLabel;
const scanCode = '102A5A';
const scannerDir = path.join(stage, 'source/javascript');
const hexBytes = data => data.map(byte => byte.toString(16).toUpperCase().padStart(2, '0')).join(' ');
const scanTerms = new Map();
const scanIdentifiers = new Set();
if (spec.id === 'dtc_scanner' && !headersOnly) {
    const demo = require(path.join(scannerDir, 'demo'));
    const database = require(path.join(kit, 'pack')).open(path.join(scannerDir, 'dtc_db'));
    const { diagnosticText } = require(path.join(scannerDir, 'diagnostic-text'));
    for (const unit of demo.ecus) for (const dtc of unit.dtcs) {
        sessionIds.add(dtc.code);
        // Only an acronym present in this unit's source description can be disregarded in its translation.
        const address = unit.addr.toString(16).toUpperCase().padStart(2, '0');
        const source = database.get('tables/addr/' + address + '.json', dtc.code);
        if (source) scanTerms.set(diagnosticText(source, true), new Set(source.match(/\b[A-Z][A-Z0-9]+(?:[-/][A-Z0-9]+)*\b/g) || []));
    }
    const context = require(path.join(scannerDir, 'context')).demoContext(scanCode);
    for (const snapshot of context.snapshots) {
        sessionIds.add(hexBytes(snapshot.data));
        scanIdentifiers.add('ID ' + snapshot.did.toString(16).toUpperCase().padStart(4, '0'));
    }
    sessionIds.add(hexBytes(context.extended.data));
}
if (spec.id === 'edrive') {
    const battery = spec.config.battery;
    for (const group of [battery, battery.fast, battery.slow]) {
        for (const [key, entries] of Object.entries(group || {})) {
            if (!Array.isArray(entries)) continue;
            sessionIds.add(key);
            sessionIds.add(key.toUpperCase());
            for (const entry of entries) if (entry.did) sessionIds.add(entry.did);
        }
    }
    codeFragments.push('UDS 22 ReadDataByIdentifier', 'apps/edrive/app.json', 'config.battery', 'config.scaling', 'app.json', 'powerSign');
}
if (spec.id === 'live_data') {
    const signals = require(path.join(stage, 'source/javascript/signals'));
    for (const item of Object.values(signals.ITEMS)) if (item.i && item.f) signalFields.push(signals.short(item.i) + '.' + item.f);
    // The catalog's meta files carry the DID order used on the engine page.
    const pack = require(path.join(kit, 'pack')).open(path.join(stage, 'source/javascript/builtin'));
    const builtins = path.resolve(__dirname, '../../apps/live_data/builtin');
    for (const file of fs.readdirSync(builtins).filter(name => name.endsWith('.meta.json') && pack.has(name))) {
        for (const id of pack.json(file).order || []) sessionIds.add(id);
    }
}
if (spec.id === 'service') codeFragments.push('KombiInterface_2:', 'cbsDataSBA:', 'cbsDataServiceList:');
function observe(source, output) {
    let prose = output;
    if (sessionIds.has(output.replace(/ \*$/, ''))) prose = '';
    if (scanTerms.has(output)) prose = prose.replace(/\b[A-Z][A-Z0-9]+(?:[-/][A-Z0-9]+)*\b/g, word => scanTerms.get(output).has(word) ? '' : word);
    for (const id of scanIdentifiers) if (prose === id || prose.startsWith(id + ':')) prose = prose.slice(id.length);
    for (const token of codeFragments) prose = prose.split(token).join('');
    if (signalFields.length) {
        const name = prose.split(/\s+·/)[0], cropped = name.endsWith('...') && name.slice(0, -3);
        if (signalFields.some(s => s === name || (cropped && s.startsWith(cropped)))) prose = prose.slice(name.length);
    }
    auditDisplay(source, output, prose);
}
// Audit only text actually drawn, not the temporary prefixes measured while wrapping.
for(const C of [require(path.join(kit,'canvas')).Canvas, require(path.join(kit,'record')).Recorder]){
    const draw=C.prototype.text;
    C.prototype.text=function(str,x,y,size,color,opts){
        draws++;
        const text = opts && opts.literal ? String(str) : t(str);
        if (!headersOnly) observe(String(str), text);
        const width = draw.apply(this, arguments);
        if (inspectPage && this instanceof recorder) {
            const left = opts && opts.align === 'right' ? x - width : opts && opts.align === 'center' ? x - width / 2 : x;
            if (!pageText.has(this)) pageText.set(this, []);
            pageText.get(this).push({text, left, right: left + width, y, size});
            const sw = spec.startWidget;
            if (sw && sw.size && this.w === sw.size[0] && this.h === sw.size[1]) widgetFrame = this;
        }
        return width;
    };
}
function review(s){if (!headersOnly) auditDisplay(String(s),t(s));}
const hu=headUnit(stage,{dataDir:temp,fresh:true,sets:Object.assign({demo:'on'}, profile),image:async()=>{},
    log:{info(){},debug(){},warn(){},error(...args){errors.push(args.map(String).join(' '));}}});
const smallWidgetCells = new Map();
if (checkLiveDefaults && hu.ctx.widget) {
    const setCell = hu.ctx.widget.set;
    hu.ctx.widget.set = function(spawn, cell, value, type) {
        if (hu.WIDGETS.some(w => !w.big && w.spawnId === spawn)) smallWidgetCells.set(cell, value);
        return setCell.apply(this, arguments);
    };
}
const present = hu.display.present.bind(hu.display);
hu.display.present = function(name, frame, softImage) {
    presented = frame;
    return present(name, frame, softImage);
};
// The non-live head-unit stub logs native HMI text instead of rendering it.
const nativeText=hu.ui.text;
hu.ui.text=function(name,value){
    if (typeof value === 'string') {
        review(value);
        hmiTexts++;
        if (spec.id === 'dtc_scanner' && name === 'BTN_SCAN') scanButtonLabel = value;
        if (nativeHmi) {
            const component = {
                getStringBundle: () => ({setStrings: async values => Object.assign(nativeStrings, values)}),
                setValue: async (row, field, resource, type) => {
                    nativeMenu[name] = type === 'StringId' ? nativeStrings[resource] : resource;
                }
            };
            nativeWrites.push(nativeHmi.set(component, name, 0, 'Text', value));
        }
    }
    return nativeText.apply(this,arguments);
};
(async()=>{
    let pages=0, settings=0, widgets=0, checkedMMode=false;
    hu.start();
    await delay(800);
    await hu.loopFn();
    capture('home', presented);
    const tabs=hu.display._tabList();

    const count=Math.max(seenTabs.length,tabs.tabs.length-(tabs.settings>=0?1:0));
    if (hu.display.onTab) for(let i=0;i<count;i++){
        // Change-only pages may retain their current frame when the first tab is reselected.
        if (i !== 0 || !presented || plottedTabs.get(presented) !== i) presented = null;
        await hu.display.onTab(i);
        await delay(70);
        await hu.loopFn();
        if (!capture('tab-' + i, presented)) errors.push('No frame on tab ' + i);
        pages++;
        // Re-selecting a numbered tab advances its inner page through the same UI callback.
        const label = String(selectedLabels.get(presented) || '');
        if (checkRedline && profile.hudMEnabled && label === 'HUD looks') {
            const click = async key => {
                const item = presented.targets.find(t => t.key === key);
                if (!item) throw Error('Missing Redline control ' + key);
                presented = null;
                await item.run();
                await hu.loopFn();
                if (!capture(key, presented)) errors.push('No frame after ' + key);
            };
            await click('studio_profile_sport');
            await click('studio_tab_indicators');
            await click('studio_hudIndMiddle_clocktemp');
            await click('studio_clock_unit');
            await click('studio_clock_colour');
            await click('studio_clock_colour');
            await click('studio_hudIndMiddle_clock');
            await click('studio_hudIndMiddle_frost');
            await click('studio_hudIndMiddle_off');
            await click('studio_hudIndMiddle_hold');
            await click('studio_profile_m');
            for (const name of ['alerts', 'tyres', 'indicators', 'place', 'readouts']) {
                await click('studio_tab_' + name);
                if (name === 'indicators') {
                    await click('studio_hudIndMiddle_clocktemp');
                    await click('studio_step_hudIndShift_b');
                    await click('studio_m_indicators_visible');
                    await click('studio_m_indicators_visible');
                }
            }
            await click('studio_mmode_hide');
            await click('studio_mmode_custom');
            checkedMMode = true;
        }
        const counter = / (\d+)\/(\d+)$/.exec(label);
        const total = counter ? Number(counter[2]) : spec.id === 'live_data' && label === 'Trips' ? 2 : 1;
        const visited = new Set([label]);
        for (let j = 1; j < total; j++) {
            presented = null;
            await hu.display.onTab(i);
            await hu.loopFn();
            const inner = selectedLabels.get(presented);
            if (!presented || plottedTabs.get(presented) !== i || (counter && visited.has(inner))) {
                errors.push('Could not advance ' + label + ' at step ' + j);
                break;
            }
            visited.add(inner);
            capture('tab-' + i + '-page-' + j, presented);
            pages++;
        }
    }
    else {
        pages=1;
        const next=Object.keys(hu.handlers).find(k=>/^(BTN_PAGE|BTN_NEXT_PAGE)$/.test(k));
        if(next) for(let i=0;i<8;i++){await hu.handlers[next]({row:0});await hu.loopFn();capture('page-' + i, presented);pages++;}
    }
    let headerLabels = headerAudit ? headerAudit.summary() : {};
    if (diagnostics) {
        // BMW draws this native title and bottom bar. Check the actual
        // staged RHMI labels and all seven sections without invoking Record.
        const main = spec.screens.find(s => s.name === 'MAIN');
        const buttons = ['BTN_QR_PREV','BTN_NEXT','BTN_MODE','BTN_REFRESH'];
        const labels = ['Назад','Далее','Раздел','Запись / Стоп'];
        if (!main.nativeChrome || main.title !== 'BMW Diagnostics' || main.buttons.length !== 4)
            throw Error('Missing BMW Diagnostics native chrome');
        main.buttons.forEach(([id,text],i) => {
            if (id !== buttons[i] || text !== labels[i] || !hu.handlers[id]) throw Error('Diagnostic button ' + id);
            headerLabels[id] = text;
        });
        const modes = require(path.join(stage,'source/javascript/page')).MODES;
        if (modes.length !== 7 || !presented) throw Error('Missing diagnostic sections');
        for (const mode of modes.slice(1)) {
            presented = null;
            await hu.handlers.BTN_MODE({row:0});
            await hu.loopFn();
            if (!capture('diagnostics-' + mode, presented)) errors.push('Missing section ' + mode);
            pages++;
        }
    }
    if(spec.id==='doom'){
        if(!hu.handlers.BTN_PLAY || !hu.handlers.BTN_NEW || !hu.loops.GAME) throw new Error('Doom play, new game or game screen missing');
        await hu.handlers.BTN_NEW({row:0});
        const deadline = Date.now() + 5000;
        let visibleScene = false;
        do {
            await delay(100);
            await hu.loopFn();
            const view = imageById.get(2);
            visibleScene = !!(view && pixelEvidence(view.data, view.w, view.h).nonempty);
        } while (!visibleScene && Date.now() < deadline);
        if (!visibleScene) throw new Error('Doom produced no nonempty 3D scene within 5 seconds');
        pages++;
        if (!capture('game', presented)) errors.push('Doom game capture failed');
        await Promise.all(nativeWrites);
        if (nativeMenu.BTN_PLAY !== 'Играть' || !nativeMenu.MENU_INFO || !/[А-Яа-яЁё]/.test(nativeMenu.MENU_INFO)) {
            errors.push('Missing Russian text in the Doom native string bundle');
        }
        if(!gameImages)errors.push('Doom game image not observed');
        const menu = spec.screens.find(screen => screen.name === 'MAIN');
        const captions = Object.fromEntries(menu.items.filter(item => item[0] === 'button').map(item => [item[1], item[2]]));
        if (captions.BTN_PLAY !== 'Играть' || captions.BTN_NEW !== 'Новая игра') errors.push('Doom native menu captions');
        headerLabels = Object.assign({}, captions, nativeMenu);
    }
    if (headersOnly) {
        fs.writeFileSync(report, JSON.stringify({id: spec.id, headerLabels, pages, errors}, null, 2));
        fs.rmSync(temp, {recursive: true, force: true});
        process.exit(errors.length ? 2 : 0);
    }
    if (checkLiveDefaults && !checkedTotals) errors.push('Live Data trip totals not checked');
    if (spec.id === 'dtc_scanner') {
        await hu.display.onTab(0);
        scanButtonLabel = null;
        await hu.handlers.BTN_SCAN({row: 0});
        const deadline = Date.now() + 20000;
        while (scanButtonLabel !== 'Scan again' && Date.now() < deadline) await delay(100);
        if (scanButtonLabel !== 'Scan again') throw new Error('The demo scan did not finish');
        await hu.loopFn();
        const firstFault = presented.targets.find(target => target.key === 'fault18' + scanCode + 'fault');
        if (!firstFault || !(pageText.get(presented) || []).some(row => row.text === scanCode)) {
            throw new Error('Missing engine fault ' + scanCode + ' in the completed scan');
        }
        capture('scan-results', presented);
        await firstFault.run();
        await hu.loopFn();
        const source = require(path.join(kit, 'pack')).open(path.join(scannerDir, 'dtc_db')).get('tables/addr/12.json', scanCode);
        const description = require(path.join(scannerDir, 'diagnostic-text')).diagnosticText(source, true);
        const context = require(path.join(scannerDir, 'context')).demoContext(scanCode);
        const expected = [scanCode, description, ...context.snapshots.map(row => hexBytes(row.data)), hexBytes(context.extended.data)];
        const rows = pageText.get(presented) || [];
        const drawn = rows.map(row => row.text).join(' ');
        if (!/[А-Яа-яЁё]/.test(description) || expected.some(text => !drawn.includes(text))) {
            throw new Error('Missing Russian description or original demo context for fault ' + scanCode);
        }
        for (const bit of require(path.join(scannerDir, 'context')).statusBits(context.snapshots[0].status)) {
            const name = rows.find(row => row.text === t(bit.name === 'Pending' ? 'Pending confirmation' : bit.name));
            const explanation = rows.find(row => row.text === t(bit.words));
            if (!name || !explanation || name.left < 24 || Math.max(name.right, explanation.right) > 524 ||
                (Math.abs(name.y - explanation.y) < Math.min(name.size, explanation.size) && name.right + 4 > explanation.left && explanation.right + 4 > name.left)) {
                throw new Error('Missing or overlapping scanner status text: ' + bit.name);
            }
        }
        capture('fault-detail-' + scanCode, presented);
        pages += 2;
    }
    if (checkRedline && profile.hudMEnabled && !checkedMMode) errors.push('No M Mode HUD preview');
    if (checkRedline && !checkedAxes) errors.push('Redline learning chart not checked');
    if (checkLiveDefaults && !hu.widgetFn) errors.push('Live Data widget was not registered');
    if (hu.widgetFn) for (const instance of hu.WIDGETS) {
        widgetFrame = null;
        capture(instance.big ? 'widget-big' : 'widget-small', await hu.widgetFn(instance));
        if (checkLiveDefaults && instance.big) {
            const sw = spec.startWidget;
            const {widgetBox} = require(path.join(stage, 'source/javascript/screens'));
            const box = widgetBox(sw.size[0], sw.size[1], sw.safe, hu.settings.get('widgetFit'));
            checkPage.liveWidget(pageText.get(widgetFrame) || [], box);
        } else if (checkLiveDefaults) {
            checkPage.liveWidgetCells(smallWidgetCells);
        }
        widgets++;
    }
    // Render the actual settings sheet without invoking settings actions or modifying values.
    const options = {extra: () => hu.settingsRows};
    const sheet = require(path.join(kit, 'sheet')).listSheet(hu.settings, 'Settings', options);
    const drawSheet = name => {
        const count = sheet.rows().length;
        const seen = new Set();
        for (let page = 0; page <= count; page++) {
            const frame = new recorder(1600, 546);
            const targets = sheet.draw(frame, hu.ctx.theme());
            targets.forEach(target => { if (Number.isInteger(target.i)) seen.add(target.i); });
            capture(name + (page ? '-' + page : ''), frame);
            if (seen.size === count) break;
            sheet.scroll(300);
        }
        sheet.release();
        if (seen.size !== count) errors.push('Missing settings rows in ' + name);
    };
    drawSheet('settings');
    const groups = Array.from(new Set(spec.settings.map(s => s.group).filter(Boolean)));
    groups.forEach((group, i) => {
        sheet.group = group;
        if (sheet.rows().length) drawSheet('settings-group-' + i);
    });
    for(const s of spec.settings||[]){
        for(const label of [s.group,s.label,...(s.options||[]).map(o=>o[1]),...Object.values(s.labels||{})])
            if(typeof label==='string'){review(label);settings++;}
    }
    for(const row of hu.settingsRows||[]){
        if(typeof row.label==='string'){review(row.label);settings++;}
        try { const v=typeof row.value==='function'?row.value():row.value;if(typeof v==='string')review(v); }
        catch(e){errors.push('settings value: '+String(e));}
    }
    fs.writeFileSync(report+'.coverage.json',JSON.stringify({id:spec.id,pages,captured,frames,draws,hmiTexts,gameImages,doomPixelEvidence,settings,widgets,layout,tabs:seenTabs,headerLabels,errors},null,2));
    fs.rmSync(temp, {recursive: true, force: true});
    process.exit(errors.length?2:0);
})().catch(e=>{console.error(e);fs.rmSync(temp, {recursive: true, force: true});fs.writeFileSync(report+'.coverage.json',JSON.stringify({id:spec.id,error:String(e),errors},null,2));process.exit(1);});
