'use strict';
// A separate host process per app, using the same staged i18n and renderer.
const fs=require('fs'), path=require('path'), os=require('os');
const stage=path.resolve(process.argv[2]);
const report=path.resolve(process.argv[3]);
process.env.MGU_RU_AUDIT=report;
const kit=path.join(stage,'source','javascript','kit');
const spec=JSON.parse(fs.readFileSync(path.join(kit,'app-spec.json'),'utf8'));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ru-preview-'));
const errors=[];
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const {headUnit}=require('./hu-stub');
const {t}=require(path.join(kit,'i18n'));
const hu=headUnit(stage,{dataDir:temp,fresh:true,sets:{demo:'on'},image:async()=>{},
    log:{info(){},debug(){},warn(){},error(...args){errors.push(args.map(String).join(' '));}}});
(async()=>{
    let pages=0, settings=0, widgets=0;
    hu.start();
    await delay(800);
    await hu.loopFn();
    const tabs=hu.display._tabList();
    if (hu.display.onTab) for(let i=0;i<tabs.tabs.length;i++){
        if(i===tabs.settings)continue;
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
    if(hu.widgetFn) for(const instance of hu.WIDGETS){await hu.widgetFn(instance);widgets++;}
    for(const s of spec.settings||[]){
        for(const label of [s.group,s.label,...(s.options||[]).map(o=>o[1]),...Object.values(s.labels||{})])
            if(typeof label==='string'){t(label);settings++;}
    }
    for(const row of hu.settingsRows||[]){
        if(typeof row.label==='string'){t(row.label);settings++;}
        try { const v=typeof row.value==='function'?row.value():row.value;if(typeof v==='string')t(v); }
        catch(e){errors.push('settings value: '+String(e));}
    }
    fs.writeFileSync(report+'.coverage.json',JSON.stringify({id:spec.id,pages,settings,widgets,errors},null,2));
    process.exit(errors.length?2:0);
})().catch(e=>{fs.writeFileSync(report+'.coverage.json',JSON.stringify({id:spec.id,error:String(e),errors},null,2));process.exit(1);});
