'use strict';
/* Foreground, no vehicle writes. Only local schema metadata; QR never sends
 * anything over the network. The user chooses which photos to share. */
const mgu = require('./kit/mgu');
const qr = require('./kit/qr');
const {readCatalog,reportPages} = require('./catalog');
const {capture} = require('./voice_capture');
const {drawPage}=require('./page');
const VER=15, ECL='M', W=1600, H=520;
const MODES=['voice','ambient','cluster'];

mgu.run({
    async start(ctx){
        const {ui}=ctx;
        let mode='voice', page=0, report=null, pages=[], code=null, dirty=true, busy=false, live=null, phase='idle', generation=0, sending=false, deadline=0;
        function rebuild(){
            page=0;code=null;pages=report ? reportPages(report[mode],mode,qr.capacity(VER,ECL)) : [];dirty=true;
        }
        async function render(){
            if(sending||(!dirty&&phase!=='recording'))return;
            sending=true;dirty=false;
            try{
                const cv=ctx.canvas(W,H).clear(ctx.theme().bg);
                if(pages.length&&!code)code=qr.encode(pages[page],{version:VER,ecl:ECL});
                drawPage(cv,ctx.theme(),{mode,page,total:pages.length,code,report,phase,
                    remaining:Math.max(0,Math.ceil((deadline-Date.now())/1000))});
                await ui.image('MAIN_GFX',cv);
            }catch(e){dirty=true;throw e;}finally{sending=false;}
        }
        async function refresh(){
            if(busy)return;
            const mine=++generation;
            busy=true;phase='reading';report=null;rebuild();
            try{
                await render();
                await new Promise(resolve=>setImmediate(resolve));
                const result=readCatalog();
                if(mine!==generation)return;
                if(mode==='voice'&&result.ok&&result.ptt){
                    phase='connecting';dirty=true;
                    live=capture(ctx.signals,result.ptt,(p)=>{if(mine===generation){phase=p;if(p==='recording')deadline=Date.now()+25000;dirty=true;}});
                    const collected=await live.done;
                    if(mine!==generation)return;
                    result.voice+=collected;
                }
                report=result;
            }catch(e){
                report={ok:false,reason:'TEST_ERROR',voice:'TEST_ERROR\n',ambient:'TEST_ERROR\n',cluster:'TEST_ERROR\n'};
            }finally{
                if(mine===generation){live=null;busy=false;phase='idle';rebuild();await render();}
            }
        }
        function move(d){if(!pages.length)return;const next=Math.max(0,Math.min(pages.length-1,page+d));if(next!==page){page=next;code=null;dirty=true;}return render();}
        ui.onClick('BTN_PREV',()=>move(-1));
        ui.onClick('BTN_NEXT',()=>move(1));
        ui.onClick('BTN_MODE',()=>{if(busy)return;mode=MODES[(MODES.indexOf(mode)+1)%MODES.length];report=null;rebuild();return render();});
        ui.onClick('BTN_REFRESH',()=>{refresh().catch(e=>{if(ctx.log)ctx.log.warn('cabin diag: '+e.message);});return null;});
        if(ctx.onLayout)ctx.onLayout(()=>{dirty=true;});
        ctx.loop('MAIN',1,render);
        await render();
    }
});
