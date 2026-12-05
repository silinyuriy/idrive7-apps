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
let seenTabs=[],frames=0,draws=0,hmiTexts=0,gameImages=0;
const gameMenu = new Set();
const G=require(path.join(kit,'gauges'));
const frame=G.frame;
G.frame=function(cv,t,tabs,sel,badges){frames++;if(Array.isArray(tabs)&&tabs.length>seenTabs.length)seenTabs=tabs.slice();return frame.apply(this,arguments);};
// Count real Doom pixel-image drawing commands, not a synthetic placeholder.
const recorder=require(path.join(kit,'record')).Recorder;
const drawImage=recorder.prototype.image;
recorder.prototype.image=function(id){
    if(spec.id==='doom' && (id===1 || id===2))gameImages++;
    return drawImage.apply(this,arguments);
};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const {headUnit}=require('./hu-stub');
const {t,auditDisplay}=require(path.join(kit,'i18n'));
// Audit only text actually drawn, not the temporary prefixes measured while wrapping.
for(const C of [require(path.join(kit,'canvas')).Canvas, require(path.join(kit,'record')).Recorder]){
    const draw=C.prototype.text;
    C.prototype.text=function(str,x,y,size,color,opts){
        draws++;
        auditDisplay(String(str),opts&&opts.literal?String(str):t(str));
        return draw.apply(this,arguments);
    };
}
function review(s){auditDisplay(String(s),t(s));}
const hu=headUnit(stage,{dataDir:temp,fresh:true,sets:{demo:'on'},image:async()=>{},
    log:{info(){},debug(){},warn(){},error(...args){errors.push(args.map(String).join(' '));}}});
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
    const tabs=hu.display._tabList();
    const count=Math.max(seenTabs.length,tabs.tabs.length-(tabs.settings>=0?1:0));
    if (hu.display.onTab) for(let i=0;i<count;i++){
        await hu.display.onTab(i);
        await delay(70);
        await hu.loopFn();
        pages++;
    }
    else {
        pages=1;
        const next=Object.keys(hu.handlers).find(k=>/^(BTN_PAGE|BTN_NEXT_PAGE)$/.test(k));
        if(next) for(let i=0;i<8;i++){await hu.handlers[next]({row:0});await hu.loopFn();pages++;}
    }
    if(spec.id==='doom'){
        if(!hu.handlers.BTN_PLAY || !hu.loops.GAME) throw new Error('Doom play or game screen missing');
        await hu.handlers.BTN_PLAY({row:0});
        await delay(800);
        await hu.loopFn();
        await delay(350);
        await hu.loopFn();
        pages++;
        if(!gameMenu.has('BTN_PLAY') || !gameMenu.has('MENU_INFO'))errors.push('Doom native menu text not observed');
        if(!gameImages)errors.push('Doom game image not observed');
    }
    if(hu.widgetFn) for(const instance of hu.WIDGETS){await hu.widgetFn(instance);widgets++;}
    for(const s of spec.settings||[]){
        for(const label of [s.group,s.label,...(s.options||[]).map(o=>o[1]),...Object.values(s.labels||{})])
            if(typeof label==='string'){review(label);settings++;}
    }
    for(const row of hu.settingsRows||[]){
        if(typeof row.label==='string'){review(row.label);settings++;}
        try { const v=typeof row.value==='function'?row.value():row.value;if(typeof v==='string')review(v); }
        catch(e){errors.push('settings value: '+String(e));}
    }
    fs.writeFileSync(report+'.coverage.json',JSON.stringify({id:spec.id,pages,frames,draws,hmiTexts,gameImages,settings,widgets,tabs:seenTabs,errors},null,2));
    process.exit(errors.length?2:0);
})().catch(e=>{fs.writeFileSync(report+'.coverage.json',JSON.stringify({id:spec.id,error:String(e),errors},null,2));process.exit(1);});
