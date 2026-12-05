'use strict';
// A separate host process per app, using the same staged i18n and renderer.
const fs=require('fs'), path=require('path'), os=require('os');
const stage=path.resolve(process.argv[2]);
const report=path.resolve(process.argv[3]);
process.env.MGU_RU_AUDIT=report;
const kit=path.join(stage,'source','javascript','kit');
const spec=JSON.parse(fs.readFileSync(path.join(kit,'app-spec.json'),'utf8'));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ru-preview-'));
process.env.MGU_RENDERD_FILE=path.join(temp,'render.bin');
const errors=[];
const profile = JSON.parse(process.argv[4] || '{}');
const screenshots = report + '.screens';
fs.mkdirSync(screenshots, {recursive: true});
const { Canvas } = require(path.join(kit, 'canvas'));
const { play } = require(path.join(kit, 'record'));
let presented = null, captured = 0;
const plottedTabs = new WeakMap();
const selectedLabels = new WeakMap();
function capture(name, frame) {
    if (!frame) return false;
    let canvas = frame;
    if (frame instanceof recorder) {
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
    const png = Buffer.isBuffer(canvas) ? canvas : canvas.png();
    fs.writeFileSync(path.join(screenshots, name + '.png'), png);
    captured++;
    return true;
}
let seenTabs=[],frames=0,draws=0,hmiTexts=0,gameImages=0;
const gameMenu = new Set();
const G=require(path.join(kit,'gauges'));
const frame=G.frame;
G.frame=function(cv,t,tabs,sel,badges){frames++;if(cv && Array.isArray(tabs)) { plottedTabs.set(cv,sel); selectedLabels.set(cv,tabs[sel]); }if(Array.isArray(tabs)&&tabs.length>seenTabs.length)seenTabs=tabs.slice();return frame.apply(this,arguments);};
// Count real Doom pixel-image drawing commands, not a synthetic placeholder.
const recorder=require(path.join(kit,'record')).Recorder;
const baseTransforms = new WeakMap();
const originalXf = recorder.prototype.xf, originalReset = recorder.prototype.reset;
recorder.prototype.reset = function() {
    baseTransforms.delete(this);
    return originalReset.apply(this, arguments);
};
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
    if(spec.id==='doom' && (id===1 || id===2))gameImages++;
    return drawImage.apply(this,arguments);
};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const {headUnit}=require('./hu-stub');
const {t,auditDisplay}=require(path.join(kit,'i18n'));
// Validate raw identifiers against the data used on the matching diagnostic screen.
const sessionIds = new Set(), signalFields = [];
const codeFragments = [];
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
        observe(String(str),opts&&opts.literal?String(str):t(str));
        return draw.apply(this,arguments);
    };
}
function review(s){auditDisplay(String(s),t(s));}
const hu=headUnit(stage,{dataDir:temp,fresh:true,sets:Object.assign({demo:'on'}, profile),image:async()=>{},
    log:{info(){},debug(){},warn(){},error(...args){errors.push(args.map(String).join(' '));}}});
const present = hu.display.present.bind(hu.display);
hu.display.present = function(name, frame, softImage) {
    presented = frame;
    return present(name, frame, softImage);
};
// The non-live head-unit stub logs native HMI text instead of rendering it.
const nativeText=hu.ui.text;
hu.ui.text=function(name,value){
    if(typeof value==='string'){review(value);hmiTexts++;if(spec.id==='doom')gameMenu.add(name);}
    return nativeText.apply(this,arguments);
};
(async()=>{
    let pages=0, settings=0, widgets=0;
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
    if(spec.id==='doom'){
        if(!hu.handlers.BTN_PLAY || !hu.loops.GAME) throw new Error('Doom play or game screen missing');
        await hu.handlers.BTN_PLAY({row:0});
        await delay(800);
        await hu.loopFn();
        await delay(350);
        await hu.loopFn();
        pages++;
        capture('game', presented);
        if(!gameMenu.has('BTN_PLAY') || !gameMenu.has('MENU_INFO'))errors.push('Doom native menu text not observed');
        if(!gameImages)errors.push('Doom game image not observed');
    }
    if (hu.widgetFn) for (const instance of hu.WIDGETS) {
        capture(instance.big ? 'widget-big' : 'widget-small', await hu.widgetFn(instance));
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
    fs.writeFileSync(report+'.coverage.json',JSON.stringify({id:spec.id,pages,captured,frames,draws,hmiTexts,gameImages,settings,widgets,tabs:seenTabs,errors},null,2));
    fs.rmSync(temp, {recursive: true, force: true});
    process.exit(errors.length?2:0);
})().catch(e=>{fs.writeFileSync(report+'.coverage.json',JSON.stringify({id:spec.id,error:String(e),errors},null,2));process.exit(1);});
