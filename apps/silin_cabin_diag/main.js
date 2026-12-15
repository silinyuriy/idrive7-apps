'use strict';
/* The recorder lives in the autostart background, not the visible RHMI page.
 * If the worker misses a colour request, the requesting instance can take over. */
const mgu=require('./kit/mgu'),qr=require('./kit/qr');
const {reportPages,readCatalog}=require('./catalog'),{drawPage,MODES,preferredEvent}=require('./page'),{Recorder,report}=require('./recorder');
const {collect}=require('./archive'),{publish}=require('./export_client');
const {exteriorObservations}=require('./ambient_probe');
const VER=15,ECL='M',W=1600,H=520;
mgu.run({
    background(bg){return new Recorder(bg).start();},
    async start(ctx){
        const {ui}=ctx,rec=ctx.background;
        let mode='set',page=0,pages=[],code=null,key='',dirty=true,sending=false;
        let exporting=false,exported=null,exportError=null,outcome=null;
        let history=null,supported=false,writeError=false;
        if(rec){const active=rec.view(mode).active;if(active)mode=active.mode;}
        async function render(){
            if(sending)return;
            if(mode==='strobe'){
                if(history&&history.length&&Date.now()-history[history.length-1].at>86400000){history=null;dirty=true;}
                if(!dirty)return;
                sending=true;dirty=false;
                try{
                    if(!history){
                        const data=exteriorObservations();
                        history=data.history.reverse();supported=data.supported;page=preferredEvent(history);
                    }
                    const cv=ctx.canvas(W,H).clear(ctx.theme().bg);
                    drawPage(cv,ctx.theme(),{mode,history,supported,page});
                    await ui.image('MAIN_GFX',cv);
                }catch(e){dirty=true;throw e;}finally{sending=false;}
                return;
            }
            if(mode==='export'){
                if(exported&&Date.now()>=exported.expiresAt){exported=null;dirty=true;}
                if(outcome&&Date.now()-outcome.at>3600000){outcome=null;dirty=true;}
                if(!dirty)return;sending=true;dirty=false;
                try{const cv=ctx.canvas(W,H).clear(ctx.theme().bg);const q=exported?qr.encode(Buffer.from(exported.url,'ascii'),{version:VER,ecl:ECL}):null;
                    // Refresh on entering the page. A reading requires neither a new test nor a Wi-Fi connection.
                    const saved=!exported&&!exporting?exteriorObservations():null;
                    if(saved)outcome=saved.latest;
                    drawPage(cv,ctx.theme(),{mode:'export',phase:exporting?'pending':exported?'download':exportError?'export-error':'idle',code:q,exported,error:exportError,outcome,strobeCount:saved&&saved.history.length});
                    await ui.image('MAIN_GFX',cv);
                }catch(e){dirty=true;throw e;}finally{sending=false;}return;
            }
            const v=rec?rec.view(mode):{active:null,report:null,pending:false,now:Date.now()};
            const a=v.active, pending=v.pending, finished=v.report;
            const phase=!rec?'error':writeError?'write-error':v.missed?'missed':
                pending?(v.commandOp==='stop'?'stopping':'pending'):a?a.phase:finished?'ready':'idle';
            const token=phase+'|'+mode+'|'+(finished?finished.id+'|'+finished.end:'')+'|'+(a?a.events.length+'|'+Math.ceil((a.deadline-v.now)/1000)+'|'+JSON.stringify(a.sources):'');
            if(token!==key){
                const previous=key;key=token;
                if(mode==='order'||mode==='fsc'){pages=[];page=0;code=null;}
                else if(phase==='ready'&&(!pages.length||previous.split('|').slice(0,4).join('|')!==token.split('|').slice(0,4).join('|'))){
                    pages=reportPages(report(finished),mode+'-live',qr.capacity(VER,ECL));page=0;code=null;
                }else if(phase!=='ready'){pages=[];page=0;code=null;}
                dirty=true;
            }
            if(!dirty)return;sending=true;dirty=false;
            try{
                const cv=ctx.canvas(W,H).clear(ctx.theme().bg);
                if(pages.length&&!code)code=qr.encode(pages[page],{version:VER,ecl:ECL});
                drawPage(cv,ctx.theme(),{mode,page,total:pages.length,code,phase,active:a,
                    events:a?a.events.length:finished?finished.events.length:0,
                    remaining:a?Math.max(0,Math.ceil((a.deadline-v.now)/1000)):0,
                    report:finished?{ok:finished.end==='user-stop'||finished.end==='time-limit',option1CR:finished.option1CR||finished.end,
                        sources:finished.sources,fsc017C:finished.fsc017C,end:finished.end,endedAt:finished.endedAt,events:finished.events}:null});
                await ui.image('MAIN_GFX',cv);
            }catch(e){dirty=true;throw e;}finally{sending=false;}
        }
        function move(d){
            const count=mode==='strobe'?(history||[]).length:pages.length;
            if(!count)return;
            const next=Math.max(0,Math.min(count-1,page+d));if(next===page)return;
            page=next;code=null;dirty=true;return render();
        }
        ui.onClick('BTN_QR_PREV',()=>move(-1));ui.onClick('BTN_NEXT',()=>move(1));
        ui.onClick('BTN_MODE',()=>{
            if(exporting)return;
            if(rec){const v=rec.view(mode);if(v.active||v.pending)return;}
            mode=MODES[(MODES.indexOf(mode)+1)%MODES.length];writeError=false;key='';pages=[];page=0;code=null;history=null;dirty=true;
            if(mode==='export'){exported=null;exportError=null;}
            const label=mode==='export'?'Создать архив':mode==='strobe'?'Обновить':'Запись / Стоп';
            if(ui.text)try{Promise.resolve(ui.text('BTN_REFRESH',label)).catch(()=>{});}catch(e){}
            return render();
        });
        ui.onClick('BTN_REFRESH',()=>{
            if(mode==='strobe'){history=null;dirty=true;return render();}
            if(mode==='export'){
                if(exporting)return;exported=null;exportError=null;exporting=true;dirty=true;
                render().catch(()=>{});
                setImmediate(()=>{Promise.resolve().then(()=>{if(!rec)throw Error('service-unavailable');const state=rec.snapshot();
                    const built=collect(rec.dir,state,readCatalog(undefined,true));
                    return publish(built.packed).then(v=>Object.assign(v,{count:built.manifest.recordings.length,exterior:!!built.exterior||!!built.history.length,strobeCount:built.history.length,
                        outcome:built.exterior,bytes:built.packed.length}));
                }).then(v=>{exported=v;},e=>{exportError=String(e.message||'export-failed');}).then(()=>{exporting=false;dirty=true;render().catch(()=>{});});});return;
            }
            writeError=false;
            try{if(rec)rec.request(mode);}catch(e){writeError=true;if(ctx.log)ctx.log.warn('bmw capture command failed');}
            dirty=true;return render();});
        if(ctx.onLayout)ctx.onLayout(()=>{dirty=true;});
        if(ui.onVisible)ui.onVisible((name,on)=>{if(name==='MAIN'&&on){history=null;dirty=true;}});
        ctx.loop('MAIN',2,render);await render();
    }
});
