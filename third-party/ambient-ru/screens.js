'use strict';
// Offline acceptance test. Never load the BMW SDK or use a vehicle connection.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.resolve(process.argv[2]), shots = process.argv[3];
const noop = () => {}, act = new Proxy({}, {get: (o,k) => o[k] || noop});
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let count = 0, name, labels, byPage = {};
function app(id) {
    const load = mod => require(path.join(root, id, mod));
    const {Recorder,play} = load('kit/record'), {Canvas} = load('kit/canvas');
    const {t,dict} = load('kit/i18n'), fonts = load('kit/fonts');
    const spec = load('kit/app-spec.json'), theme = load('kit/themes').theme;
    assert.strictEqual(spec.title, {ambient_rgb:'Ambient RGB', szs_ambient:'Ambient', p96_lights:'Lights RU'}[id]);
    assert.strictEqual(t('Done'), 'Готово');
    assert.strictEqual(t(spec.title), spec.title);
    assert.strictEqual(t('Version ' + spec.version), 'Версия ' + spec.version);
    assert.strictEqual(t('Back'), 'Назад');
    for (const key of Object.keys(dict)) {
        const word = dict[key];
        assert.strictEqual(t(key), word, key);
        const f = fonts.get('label', 19, word);
        for (const c of word) if (c.trim() && /[А-яЁё]/.test(word)) {
            assert(f.glyphs[c.codePointAt(0)], 'unknown glyph ' + c + ' in ' + key);
        }
    }
    const original = Recorder.prototype.text;
    let regions;
    Recorder.prototype.text = function(s,x,y,size,c,opts) {
        const text = opts && (opts.verbatim || (id !== 'p96_lights' && opts.literal)) ? String(s) : t(s);
        const width = this.textWidth(s,size,opts);
        if (labels) {
            const align = opts && opts.align || 'left';
            labels.push([text, Math.round(x), Math.round(y), size, Math.round(width), align]);
            const left = x - width * ({left:0,center:0.5,right:1})[align];
            assert(left >= -0.5 && left + width <= this.w + 0.5 && y <= this.h && y >= 0,
                name + ' outside ' + this.w + 'x' + this.h + ': ' + text + ' at ' + [left,y,width]);
            // Text in a cached layer uses local coordinates. Compare only within the same surface.
            const rects = regions.get(this) || [];
            for (const r of rects) {
                if (Math.min(y,r.y)-Math.max(y-size*0.75,r.top)>1 &&
                    Math.min(left+width,r.right)-Math.max(left,r.left)>1) {
                    assert.fail(name + ': ' + text + ' overlaps ' + r.text);
                }
            }
            rects.push({text,left,right:left+width,y,top:y-size*0.75});
            regions.set(this,rects);
        }
        assert(Number.isFinite(width) && Number.isFinite(x) && Number.isFinite(y), String(s));
        return original.apply(this, arguments);
    };
    function start(label) { labels = []; regions = new Map(); name = id + '-' + label; }
    function finish(rec, w, h) {
        w = w || 1600; h = h || 520;
        assert(rec.words().length > 24, name);
        const lines = labels.map(l => l[0]).join(' | ');
        assert(/[А-яЁё]/.test(lines), name + ' missing Russian: ' + lines.slice(0,200));
        assert(!/undefined|NaN|\uFFFD|\\n|Footwell/.test(lines), name);
        byPage[name] = labels;
        if (shots) {
            const cv = new Canvas(w,h);
            play(rec.words(),cv);
            fs.writeFileSync(path.join(shots, name + '.png'),cv.png(8));
        }
        count++;
        return lines;
    }
    return {load, Recorder, spec, theme, start, finish, t, layer: () => { regions = new Map(); }};
}
function checkControls(rec) {
    const buttons = rec.targets.filter(b => b.w > 0 && b.h > 0);
    assert(buttons.length, 'missing interactive controls');
    const inside = (a,b) => a.x >= b.x && a.y >= b.y && a.x+a.w <= b.x+b.w && a.y+a.h <= b.y+b.h;
    for (let i=0;i<buttons.length;i++) {
        const a=buttons[i];
        assert(inside(a,{x:0,y:0,w:rec.w,h:rec.h}), 'outside canvas: '+a.key);
        for (const b of buttons.slice(i+1)) {
            // A whole row may have its own embedded action. Sibling controls may not overlap.
            if (inside(a,b) || inside(b,a)) continue;
            const dx=Math.max(a.x,b.x)-Math.min(a.x+a.w,b.x+b.w);
            const dy=Math.max(a.y,b.y)-Math.min(a.y+a.h,b.y+b.h);
            assert(dx>=-1e-8 || dy>=-1e-8, 'touch overlap: '+a.key+' / '+b.key);
        }
    }
}
async function rgb() {
    const {load,Recorder,spec,theme,start,finish} = app('ambient_rgb');
    let def, loop, tab, rec;
    const fake = path.join(root,'ambient_rgb','kit','mgu.js');
    require.cache[fake] = {loaded:true, exports:{run:a => {def = a;}}};
    const settings = {get:k => (spec.settings.find(s=>s.key===k)||{}).default,onChange:noop,set:noop};
    assert.strictEqual(settings.get('backend'),'mock');
    assert.strictEqual(settings.get('arm'),'off');
    const ctx = {spec,theme,log:{info:noop,warn:noop,error:(...args)=>{throw new Error(args.join(' '));}},
        settings,signals:{},dataDir:root,canvas:(w,h) => (rec=Object.assign(new Recorder(w,h),{own:true})),onTap:noop,onTab:f=>{tab=f;},
        ui:{onClick:noop,image:noop},loop:(n,f,fn)=>{loop=fn;}};
    load('app');
    await def.start(ctx);
    const screen = ctx.__ambient;
    assert.strictEqual(screen.ctl().kind,'mock');
    for (let i=0;i<6;i++) {
        tab(i);
        start(i);
        await loop();
        finish(rec);
        checkControls(rec);
    }
    // Saving a custom colour enables a different set of buttons from the empty state.
    const sample={mode:'solid',zone:'all',brightness:100,colour:{r:115,g:60,b:205}};
    assert((await screen.svc.apply(sample)).ok);
    screen.favs.add('#733CCD');
    screen.favs.addPreset('Вечер',sample);
    Object.assign(screen.dirty(),{colours:true,dual:true,modes:true});
    for(let i=0;i<6;i++) {
        labels=null;
        screen.setPage(i);
        await loop();
        checkControls(rec);
        if (i===0) {
            const save=rec.targets.find(b=>b.key==='save');
            const first=rec.targets.find(b=>b.key.indexOf('oem:')===0);
            assert(first.x-(save.x+save.w)>=8,'leave a gap before the factory colours');
        }
    }
    await screen.svc.stop('test complete');
}
function zones() {
    const {load,Recorder,theme,start,finish,spec} = app('szs_ambient');
    const values = {};
    spec.settings.forEach(s => { values[s.key] = s.default; });
    const sh = load('kit/sheet').listSheet({schema:spec.settings,
        get:k => values[k], set:(k,v) => { values[k] = v; }}, null, {version:spec.version});
    const sync = spec.settings.findIndex(s => s.key === 'syncStart');
    assert(sync >= 0);
    for (const enabled of [true,false]) {
        start(enabled ? 'sync-on' : 'sync-off');
        const rec = new Recorder(1600,520);
        const targets = sh.draw(rec, theme());
        const labels = finish(rec);
        assert(labels.includes('Одновременный старт контуров') && labels.includes('Готово') && labels.includes('Версия ' + spec.version), labels);
        assert.strictEqual(sh.rows()[sync].on, enabled);
        if (enabled) targets.find(t => t.i === sync).act();
        else { sh.focus = sync; sh.press(); }
        assert.strictEqual(values.syncStart, !enabled);
    }
    const L = load('looks'), P = load('pages'), set = L.defaultSet(), look = set.base;
    const m = {act,set,look,edit:'base',zone:'all',part:'all',list:'all',page:0,paint:look.color || 'car',
        own:true,now:look,mode:'sport',modes:['sport','comfort','eco'],lights:load('lin').sample(),lightsFrom:'sample',
        profile:{guest:true},perProfile:false,key:'shared',names:[],notice:null,t:1000, badge:{text:'SPORT'}};
    const trace = require('../../kit/tools/fixtures/ambient_sync_trace_20261208.json');
    m.lights = trace.requests[0][7].map((loc, i) => Object.assign(load('lin').place(loc), {bus:0, nad:i+1}));
    m.lightsFrom = 'car';
    const example = {color:{rgb:[255,0,255],bright:90},lights:{}};
    [3,6,9,12,15,16,18].forEach(n => {example.lights['0.'+n] = {rgb:[0,255,160],bright:90};});
    m.look = set.base = L.cleanLook(example);
    m.paint = m.look.color;
    set.presets = [{name:'Схема 1',look:m.look}];
    const schemes = ['Янтарный / Синий', 'Красный / Petrol', 'Янтарный / Сливовый',
        'Полярная ночь', 'Коньяк', 'Золото / Изумруд'];
    for (const v of ['look','presets','power','profile','drive','full']) {
        if (v === 'full') while (set.presets.length < L.MAX_PRESETS) set.presets.push({look:set.modes.sport});
        m.view = v === 'drive' ? 'look' : v === 'full' ? 'presets' : v;
        set.modesOn = v === 'drive';
        start(v);
        const rec = new Recorder(1600,520);
        P.draw(0,rec,theme(),m);
        const lines = finish(rec);
        if (m.view === 'presets') {
            checkControls(rec);
            const cards = rec.targets.filter(t => /^cabin:/.test(t.key)).sort((a,b) => a.x - b.x);
            assert.strictEqual(cards.length, schemes.length);
            cards.forEach((card, i) => {
                assert.strictEqual(card.key, 'cabin:' + i);
                const title = labels.find(l => l[0] === schemes[i]);
                assert(title && title[1] - title[4]/2 >= card.x + 4 &&
                    title[1] + title[4]/2 <= card.x + card.w - 4, 'scheme title: ' + schemes[i]);
            });
            assert.strictEqual(rec.targets.filter(t => /^presetUse:/.test(t.key)).length, set.presets.length);
        }
        if (m.view === 'look' || m.view === 'power') {
            assert.strictEqual(rec.targets.filter(t => /^p?sw:/.test(t.key)).length,35);
            assert(lines.includes('Янтарный') && lines.includes('Сливовый') && lines.includes('Petrol'));
        }
        assert(!/ONE LOOK|WHOLE CABIN|BRIGHTNESS|SAVE THIS LOOK|GUEST/.test(lines), lines);
    }
    // A prior discovery can be incomplete. Personal slots are still usable.
    for (const [page, index] of [['polar', 3], ['gold', 5], ['discovering', 5]]) {
        const ready = page !== 'discovering';
        m.look = load('cabin').make(index, m.lights, m.look);
        if (!ready) m.lights = m.lights.slice(0, 18);
        const rec = new Recorder(1600,520);
        start(page);
        P.draw(0,rec,theme(),m);
        const words = finish(rec);
        checkControls(rec);
        assert.strictEqual(rec.targets.filter(t => /^cabin:/.test(t.key)).length,ready ? schemes.length : 0);
        assert.strictEqual(rec.targets.filter(t => /^presetUse:/.test(t.key)).length,8);
        const active = labels.filter(l => l[0] === 'АКТИВНА');
        assert.strictEqual(active.length, ready ? 1 : 0);
        if (ready) assert.strictEqual(active[0][1], labels.find(l => l[0] === schemes[index])[1]);
        else assert(words.includes('Нужно 19 зон'));
    }
}
async function lights() {
    const {load,Recorder,start,finish,t,layer} = app('p96_lights');
    const UI=load('garage_ui');
    // Count even a drawing attempt swallowed by a renderer's fallback.
    let cars = 0;
    const vehicle = () => { cars++; throw new Error('Unexpected vehicle preview in Lights RU'); };
    UI.carTop = load('carview').drawCarView = load('garage_car3d').drawCar = vehicle;
    const P=load('pages'), PF=load('profiles'), lin=load('lin');
    // Freeze the decorative gradient so renders with and without the
    // optional model pack can be compared pixel for pixel.
    UI.look.still = true;
    // A modal intentionally covers the dimmed page. Check its labels against
    // other labels on the modal, separately from the already checked page.
    const hold=UI.dialogHold;
    UI.dialogHold=function() { if (labels) layer(); return hold.apply(UI,arguments); };
    assert.strictEqual(P.DEFAULTS.stalkFlash,'off');
    assert.strictEqual(t('In the car now: 4   .   12 lights found'),'Схема BMW 4 · Найдено модулей — 12');
    const st = {page:'main',tab:0,topic:0,settings:Object.assign({},P.DEFAULTS,{demo:'on'}),status:'SIMULATED',statusColor:'warm',demo:true,now:Date.now()};
    const v = {armed:false,moving:false,presets:PF.inGroup('Party',{mine:[]}),preset:0,group:'Party',mineCount:0,view:null,beat:13,
        flash:{pattern:'both',rate:'normal'},ambient:{scene:{kind:'solid',upper:{rgb:P.COLOURS[5][1],bright:80},lower:{rgb:P.COLOURS[5][1],bright:80}}},lamps:{running:null}};
    v.ambient.lights=lin.sample().concat(Object.values(lin.PLACES).filter(([n])=>/Sunroof|seat back|Console|B-pillar|blade/.test(n)).map(([n])=>({name:n})));
    v.carAmbient=4; v.ambient.n=v.ambient.lights.length;
    // Compare the actual painted swatches against the label baselines and
    // colour order. Text-only checks miss a strip drawn over a second line.
    let swatches;
    const rect = Recorder.prototype.roundRect;
    Recorder.prototype.roundRect = function(x,y,w,h,r,c) {
        if (swatches && c && c.length === 4) swatches.push({x,y,w,h,rgb:c.slice(0,3).join()});
        return rect.apply(this, arguments);
    };
    function checkSchemes(rec, height) {
        const tiles = rec.targets.filter(t => /^lg30[|]/.test(t.key)).sort((a,b) => a.y - b.y || a.x - b.x);
        assert.strictEqual(tiles.length, 7);
        const offset = v.schemesMirror ? g.pageSize : 0;
        const visible = g.pairs.slice(offset,offset+g.pageSize);
        assert.deepStrictEqual(tiles.map(t => t.key), visible.map((_,i) => 'lg30|' + (i+offset)));
        const tabs = rec.targets.filter(t=>/^lg30tab[|]/.test(t.key));
        assert.deepStrictEqual(tabs.map(t=>t.key), ['lg30tab|0','lg30tab|1']);
        assert(tabs.every(t=>t.y+t.h <= tiles[0].y && t.h>=40));
        if (labels) {
            const text = labels.map(l=>l[0]);
            for (const word of ['Основные','Зеркальные']) assert(text.includes(word),word);
            assert(!text.some(w=>/Petrol|Изумруд|Золото|Коньяк|Вишнёвый пунш|Северное сияние|Полярная ночь/.test(w)), 'retired colour label');
            tiles.forEach((tile, i) => {
                const mid = tile.x + tile.w/2;
                const bars = swatches.filter(b=>Math.abs(b.x+b.w/2-mid)<1 && b.w>tile.w*0.65 &&
                    b.y>=tile.y && b.y+b.h<=tile.y+tile.h && b.h<=14);
                assert.deepStrictEqual(bars.map(b=>b.rgb),visible[i].slice(1).map(c=>c.join()),tile.key+' strip order');
                assert(bars[0].y+bars[0].h < bars[1].y, 'overlapping swatches');
                const lines = labels.filter(l=>Math.abs(l[1]-mid)<1 && l[2]>=tile.y && l[2]<=tile.y+tile.h);
                assert.deepStrictEqual(lines.map(l=>l[0]),visible[i][0].split(' – '));
                for (const [,x,y,size,width] of lines) {
                    assert(y-size*0.75>=tile.y && y+size*0.25<bars[0].y-1 && width < tile.w, tile.key+' text crosses strip');
                }
            });
        }
        const done = rec.targets.find(t => t.key === 'p96button|lg30done');
        assert(done && tiles.every(t => t.y + t.h <= done.y));
        // Touch targets use physical pixels, even on a zoomed canvas.
        const startBtn = rec.targets.find(t => t.key === 'p96button|lg30start');
        assert(!startBtn && !(labels || []).some(l=>l[0]==='Проверка зон'));
        const indicators = rec.targets.filter(t => t.key === 'p96tog|ldoorred');
        const stop = rec.targets.find(t => t.key === 'lstopall');
        assert(!!stop && indicators.length===1, 'missing G30 door switch or stop');
        const change = rec.targets.filter(t => t.key === 'p96tog|lg30keep');
        assert.strictEqual(change.length, 0);
        checkControls({targets: tiles.concat(tabs,done,indicators,stop,change), w: UI.RW, h: height});
    }
    let lastControls;
    async function draw(label) {
        labels = null;
        P.draw(UI.shotRec(Recorder),v,st,0,act);
        await wait(shots || label==='looks-delete' || label==='modes' ? 360 : 5);
        start(label);
        const rec = UI.shotRec(Recorder);
        lastControls = rec.targets;
        swatches = [];
        P.draw(rec,v,st,0,act);
        if (label.startsWith('g30') && v.schemesReady) checkSchemes(rec, UI.RH + UI.SHOT_EXTRA);
        if (label==='tab1' || label==='moving') {
            const targets=rec.targets.filter(q=>/lcoding2|lstopall|ledit|lsmooth|lplay|lspd/.test(q.key));
            const coding=targets.find(q=>q.key==='p96button|lcoding2');
            const preview=labels.find(l=>l[0]==='Стоп-сигналы');
            assert(coding && preview && coding.y+coding.h < preview[2]-preview[3], 'lamp under coding button');
            assert(targets.some(t=>t.key.includes('lsmooth')));
            checkControls({targets,w:UI.RW,h:UI.RH+UI.SHOT_EXTRA});
        }
        return finish(rec,UI.RW,UI.RH+UI.SHOT_EXTRA);
    }
    await draw('cabin');
    const before = v.ambient, g = load('g30');
    v.schemesOpen = true;
    assert((await draw('g30-unavailable')).includes('просмотр'));
    const locations = require('../../kit/tools/fixtures/ambient_sync_trace_20261208.json').requests[0][7];
    v.ambient = {lights:locations.map((loc,i)=>Object.assign(lin.place(loc),{bus:0,nad:i+1})),n:19,scene:g.make(0,80)};
    v.schemesReady = v.armed = v.ambient.ours = true;
    st.settings.doorRed='on';
    const g30 = await draw('g30');
    for (let i=0; i<g.pairs.length; i++) {
        v.schemesMirror = i >= g.pageSize;
        v.ambient.scene = g.make(i,80);
        const lines = (i ? await draw('g30-pair-'+i) : g30).split(' | ');
        assert(lines.some(text=>text.startsWith(g.pairs[i][0]+' · ')), 'active label '+i);
        for (const [k,name] of ['Верхние контуры','Нижние контуры'].entries()) {
            const hex = '#' + Buffer.from(g.pairs[i][k+1]).toString('hex').toUpperCase();
            assert(lines.includes(name) && lines[lines.indexOf(name)+1] === hex, name+' '+hex);
        }
    }
    v.schemesMirror = false;
    assert((await draw('g30-browse')).includes('Петроль – Янтарный · '));
    v.ambient.scene = g.make(0,80);
    assert(g30.includes('Сигнал открытой двери') && !g30.includes('Мигание Lights RU'));
    assert(g30.includes('Общий старт · Авто') && !g30.includes('Штатный ритм') && !g30.includes('Lights RU'));
    assert(!g30.includes('Проверить старт') && !g30.includes('Смена без гашения'));
    for (const state of [{verified:true,note:'Карта зон. Зона 1, код 07/00/07/00. Флаги у 12 из 19. Общий старт отменён.'},
                         {verified:false,note:'Подготовка зон. Зона 19, код 07/01/07/00. Разные флаги у 12 из 19. Общий старт отменён.'},
                         {verified:true,note:'Подготовка зон. Ноги пассажира №19. Флаги 07/00/07/00. Без общего старта.'},
                         {verified:false,note:'Карта зон. Ноги пассажира №19. Флаги 07/00/07/00. Без общего старта.'},
                         {busy:true,note:'№19. Повторно проверяем подсветку ног пассажира…'},
                         {busy:true,note:'Подтверждаем состояние всех зон…'},
                         {busy:true,note:'Сверяем готовность всех 19 зон…'},
                         {busy:true,note:'Ждём выключения белого света у ног…'},
                         {busy:true,note:'Повторная проверка модулей с кодом 07…'},
                         {verified:false,note:'Подготовка. Зона 14. Не совпал цвет (255,0,0). Общий старт отменён.'},
                         {verified:false,note:'При подготовке изменился список зон со статусом 07. Общий старт отменён.'},
                         {verified:false,note:'Подготовка зон. Истекло время проверки. Общий старт отменён.'},
                         {verified:false,note:'После старта изменился список зон со статусом 07. Общий старт не подтверждён.'},
                         {verified:false,note:'Подготовка зон. Белый свет в зоне 19. Статус 07 у 12 зон. Общий старт отменён.'},
                         {busy:true,note:'Проверяем ошибки блока BDC…'},
                         {verified:false,note:'Проверьте свет салона и шину LIN. Код BDC 8044BC. Общий старт отменён.'},
                         {verified:false,note:'Не удалось проверить ошибки блока BDC. Общий старт отменён.'},
                         {verified:true,note:'Общий старт. Цвета и яркость проверены во всех 19 зонах. Статус 07 у 12 зон.'},
                         {busy:true,note:'Подготовка цветов при нулевой яркости…'}]) {
        v.start = state;
        assert((await draw(state.busy ? 'g30-check' : 'g30-error')).split(' | ').join(' ').includes(state.note));
    }
    v.ambient.scene = g.make(2,80);
    v.moving = true;
    v.start = {};
    const driving = (await draw('g30-driving')).split(' | ').join(' ');
    assert(driving.includes('Общий старт · Авто') && driving.includes('все 19 зон загораются вместе'));
    assert(!driving.includes('Без гашения') && !driving.includes('Остановите автомобиль'));
    v.moving = false;
    v.ambient.scene = g.make(1,80);
    v.start = {verified:true,note:'Общий старт. Цвета и яркость проверены во всех 19 зонах.'};
    const sync = (await draw('g30-sync')).split(' | ').join(' ');
    assert(sync.includes('Общий старт · Авто') && sync.includes('проверены во всех 19 зонах'));
    assert(!sync.includes('Смена без гашения') && !sync.includes('Выключить общий старт'));
    st.settings.doorRed='off';
    const off = await draw('g30-live');
    assert(off.includes('Сигнал открытой двери') && !off.includes('Lights RU') && !off.includes('Штатный ритм'));
    st.settings.doorRed='on';
    // Short surface without Garage's extra 150 px. The effect and brightness
    // controls must never take a tap intended for the Schemes button.
    labels = null;
    const fade = {kind:'fade', colours:g.pairs.slice(0,5).map(p=>p[1]), upper:v.ambient.scene.upper};
    for (const view of [{schemesOpen:true}, {}, {region:'dash', regionColours:{dash:fade.upper}},
                        {ambient:Object.assign({},v.ambient,{scene:fade})}, {customOpen:true}]) {
        const raw = new Recorder(UI.RW, UI.RH);
        P.draw(UI.zoom(raw), Object.assign({},v,{schemesOpen:false},view), st, 0, act);
        if (view.schemesOpen) checkSchemes(raw, UI.RH);
        else {
            const targets = raw.targets.filter(t => t.x > UI.RW * 0.43);
            assert(targets.some(t => t.key === (view.customOpen ? 'lpaldone' : 'p96button|lg30')));
            checkControls({targets, w:raw.w, h:raw.h});
        }
    }
    v.start = null;
    v.schemesReady = v.armed = v.schemesOpen = false;
    Recorder.prototype.roundRect = rect;
    // Some BDCs accept a colour but report no individual modules.
    // The fallback is one strip, even if a BMW colour number is available.
    v.armed=true;
    v.ambient={scene:g.make(1,80),n:1,blind:true,ours:true,
        lights:[{nad:0,loc:0,bus:0,part:'upper',blind:true,name:'All lights, bus 1'}]};
    const blind=await draw('single-zone');
    assert(blind.includes('Весь салон') && blind.includes('Нет списка модулей') &&
        !blind.includes('Нижние контуры') && !blind.includes('Верхние контуры'));
    // The white positions are aliases only in the 19-module G30 UI.
    // The original BMW slot and the final slot 12 must survive unchanged.
    v.ambient={lights:locations.map((loc,i)=>Object.assign(lin.place(loc),{bus:0,nad:i+1})),n:19,scene:g.make(1,80)};
    v.carAmbient='hue 0';
    const slots = () => lastControls.filter(q=>q.key.startsWith('lslot|'));
    const drawG30Menu = async name => {
        const screen = await draw(name);
        assert(!/BimmerCode|1 — розовый|4 — красный|Цвета зависят от комплектации/i.test(screen), name);
        return screen;
    };
    assert.deepStrictEqual(g.stock[0].rgb, [255, 0, 153]);
    assert.deepStrictEqual(g.stock[3].rgb, [255, 0, 0]);
    v.armed=true;
    for (const raw of [12,1,2,3,6,7,8,4,5,9,10,11]) {
        const order=[4,3,6,5,raw===2?2:1,8,7,10,9,12,11];
        v.bmw={on:true,open:true,slot:raw,before:3};
        const screen=await drawG30Menu('bmw-g30-'+raw);
        assert(screen.includes('Выбрана схема '+(order.indexOf(raw)+1)+' из 11 · '+g.stock[order.indexOf(raw)].name));
        assert(!screen.includes('Оттенок BMW 0') && !screen.includes('Вернуть схему'));
        assert.strictEqual(t('Back to colour'),'Вернуть исходный цвет');
        assert.strictEqual(lastControls.some(q=>q.key==='p96button|lbmwback'),raw!==3);
        assert.strictEqual(slots().length,11);
        assert.deepStrictEqual(slots().map(q=>q.key),order.map(n=>'lslot|'+n));
        assert(!lastControls.some(q=>q.key==='p96tog|ldoorred'));
        const captured=[];
        act.bmwSlot=n=>captured.push(n);
        slots().forEach(q=>q.run());
        assert.deepStrictEqual(captured,order);
        delete act.bmwSlot;
        assert.strictEqual(lastControls.some(q=>q.key==='p96button|lbmwbind'),raw>2);
        checkControls({targets:slots().concat(lastControls.filter(q=>/^p96button[|]lbmw/.test(q.key))),w:UI.RW,h:UI.RH+UI.SHOT_EXTRA});
    }
    v.ambient={lights:[]};
    v.bmw={on:true,open:true,slot:7,before:4,g30:true,order:g.bindStock(null,7,6)};
    assert((await drawG30Menu('bmw-cached')).includes('Выбрана схема 6 из 11 · Синий'));
    assert.strictEqual(slots().length,11);
    v.bmw.binding=7;
    act.bmwSlot=()=>assert.fail('assignment sent a colour');
    const changed=[];
    act.bmwAssign=i=>changed.push(i);
    assert((await drawG30Menu('bmw-assign')).includes('Свет не изменится'));
    assert(!slots().length && !lastControls.some(q=>q.key==='p96button|lbmwback'));
    lastControls.filter(q=>q.key.startsWith('lassign|')).forEach(q=>q.run());
    assert.deepStrictEqual(changed,[1,2,3,4,6,7,8,9,10,11]);
    delete act.bmwAssign;delete act.bmwSlot;
    start('bmw-help');
    const help=UI.shotRec(Recorder);
    UI.infoPopup(help,P.INFO.bmw,0,{a:0.99});
    const result=finish(help,UI.RW,UI.RH+UI.SHOT_EXTRA);
    assert(result.includes('Вернуть исходный цвет') && !/gives|after|writes|or show|СВЕТ И САЛОН/.test(result),result);
    const dict=load('kit/i18n').dict, norm=x=>x.replace(/\s+/g,' ').trim();
    const paras=Object.keys(dict).filter(k=>k.includes('\n\n'));
    assert(paras.includes(P.INFO.bmw.text));
    for (const key of Object.keys(P.INFO)) {
        const d=P.INFO[key];
        assert(dict[d.text],key+' missing full message');
        assert.strictEqual(UI.popupOver(help,d),0,key+' text clipped');
        for (const line of [d.title,d.label,d.text,d.note].filter(Boolean))
            assert(!/\b(?!Lights\b|BMW\b|BDC\b|RU\b)[a-z]{4,}\b/i.test(t(line)), key+' untranslated: '+t(line));
    }
    for (const key of paras) for (const width of [400,880]) {
        assert.strictEqual(norm(UI.wrap(help,key,17,width).join(' ')),norm(dict[key]));
    }
    v.carAmbient=4;
    v.armed=false;
    v.ambient = before;
    v.bmw={on:true,open:true,slot:4,before:7};
    assert((await draw('bmw')).includes('Цвета задаёт автомобиль'));
    assert.strictEqual(slots().length,12);
    v.bmw=null;
    v.looks={open:true,list:[]};
    await draw('looks');
    const lk=load('looks');
    v.looks.list=lk.clean([lk.of('Look 1',g.make(1,80),{},{}),lk.of('Sport',g.make(4,70),{},{})]);
    v.looks.sel=0; v.looks.on=[true,false];
    const filled=await draw('looks-saved');
    assert(filled.includes('Схема 1') && filled.includes('Sport') && !filled.includes('Look 1'));
    v.looks.ask=true;
    assert((await draw('looks-delete')).includes('Удалить «Схема 1»?'));
    v.looks=null;
    v.modesOpen=true;
    await draw('modes');
    v.modesOpen=false;
    for (st.tab=1;st.tab<P.PAGES.length;st.tab++) await draw('tab'+st.tab);
    st.tab=0; st.page='settings'; await draw('settings');
    st.page='help';
    for(st.topic=0;st.topic<P.TOPICS.length+2;st.topic++) await draw('help'+st.topic);
    st.page='main';
    v.armed=true; v.moving=true; st.tab=1;
    const moving = await draw('moving');
    assert(moving.includes('Только на стоянке'),moving.slice(-250));
    assert.strictEqual(cars,0);
}
(async () => {
    await rgb();
    zones();
    await lights();
    if(shots) fs.writeFileSync(path.join(shots,'labels.json'),JSON.stringify(byPage));
    assert.strictEqual(count, 90);
    console.log('Offline Russian screens:',count, process.version);
    process.exit(0);
})().catch(err=>{console.error(err.stack);process.exit(1);});
