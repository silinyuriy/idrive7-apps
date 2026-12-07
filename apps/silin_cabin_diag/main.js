'use strict';
/* Foreground, no vehicle writes. Only local schema metadata; QR never sends
 * anything over the network. The user chooses which photos to share. */
const mgu = require('./kit/mgu');
const qr = require('./kit/qr');
const {readCatalog,reportPages} = require('./catalog');
const {capture} = require('./voice_capture');
const VER=15, ECL='M', W=1600, H=520;
const MODES=['voice','ambient','cluster'];
const TITLES={voice:'Кнопка голосового управления',ambient:'Контурная подсветка',cluster:'Приборная панель'};
mgu.run({
    async start(ctx){
        const {ui}=ctx;
        let mode='voice', page=0, report=null, pages=[], code=null, dirty=true, busy=false, live=null, phase='idle', generation=0;
        function rebuild(){
            page=0;code=null;pages=report ? reportPages(report[mode],mode,qr.capacity(VER,ECL)) : [];dirty=true;
        }
        async function render(){
            if(!dirty)return;
            dirty=false;
            const t=ctx.theme(),cv=ctx.canvas(W,H).clear(t.bg);
            const tx=555;
            cv.text(TITLES[mode],tx,88,31,t.text,{font:'bold',literal:true});
            if(pages.length){
                if(!code) code=qr.encode(pages[page],{version:VER,ecl:ECL});
                const n=code.size+8, sc=cv.textScale||1, dev=Math.max(1,Math.floor(414*sc/n)), step=dev/sc;
                const box=step*n,x=Math.round((64+(414-box)/2)*sc)/sc,y=Math.round((76+(414-box)/2)*sc)/sc;
                cv.fillRect(x,y,box,box,'#ffffff');
                for(let r=0;r<code.size;r++){
                    for(let c=0;c<code.size;){
                        if(!code.get(c,r)){c++;continue;}
                        let end=c+1;while(end<code.size&&code.get(end,r))end++;
                        cv.fillRect(x+(c+4)*step,y+(r+4)*step,(end-c)*step,step,'#000000');c=end;
                    }
                }
                cv.text('Страница '+(page+1)+' из '+pages.length,tx,140,28,t.text,{literal:true});
                if(report.ok){
                    cv.text('Сфотографируйте QR-код на каждой странице.',tx,191,24,t.text,{literal:true});
                    cv.text('Передайте фотографии в чат.',tx,231,24,t.dim,{literal:true});
                    cv.text('Кнопка «Раздел» переключает тип отчёта.',tx,271,24,t.dim,{literal:true});
                    cv.text('Отчёт готов. Только чтение.',tx,341,24,t.ok||t.text,{literal:true});
                }else{
                    cv.text('Каталог недоступен: '+report.reason,tx,197,24,t.warn||t.text,{literal:true});
                    cv.text('Отправьте фото этой страницы.',tx,237,24,t.dim,{literal:true});
                    cv.text('Права доступа и настройки не изменены.',tx,277,24,t.dim,{literal:true});
                }
            }else{
                if(phase==='recording'){
                    cv.text('Тест кнопки: запись 25 секунд.',tx,145,29,t.text,{literal:true});
                    cv.text('Нажмите голосовую кнопку коротко, затем отпустите.',tx,190,22,t.text,{literal:true});
                    cv.text('Закройте помощник, затем удержите кнопку 1–2 с.',tx,228,22,t.dim,{literal:true});
                    cv.text('Вернитесь в приложение за готовым QR.',tx,267,22,t.dim,{literal:true});
                    cv.text('Стробоскоп не включайте.',tx,325,24,t.warn||t.text,{literal:true});
                }else{
                    cv.text(phase==='connecting'?'Подключение к сигналу кнопки...':busy?'Чтение каталога...':'Нажмите «Обновить», чтобы прочитать каталог.',tx,145,24,t.text,{literal:true});
                    cv.text('Только на стоящем автомобиле.',tx,190,24,t.dim,{literal:true});
                }
            }
            cv.text('Не включает световые эффекты. Не меняет автомобиль.',tx,440,20,t.dim,{literal:true});
            try{await ui.image('MAIN_GFX',cv);}catch(e){dirty=true;throw e;}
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
                    live=capture(ctx.signals,result.ptt,(p)=>{if(mine===generation){phase=p;dirty=true;}});
                    const collected=await live.done;
                    if(mine!==generation)return;
                    result.voice+=collected;
                }
                report=result;
            }finally{
                if(mine===generation){live=null;busy=false;phase='idle';rebuild();await render();}
            }
        }
        function move(d){if(!pages.length)return;const next=Math.max(0,Math.min(pages.length-1,page+d));if(next!==page){page=next;code=null;dirty=true;}return render();}
        ui.onClick('BTN_PREV',()=>move(-1));
        ui.onClick('BTN_NEXT',()=>move(1));
        ui.onClick('BTN_MODE',()=>{if(busy)return;mode=MODES[(MODES.indexOf(mode)+1)%MODES.length];rebuild();return render();});
        ui.onClick('BTN_REFRESH',()=>{refresh().catch(e=>{if(ctx.log)ctx.log.warn('cabin diag: '+e.message);});return null;});
        if(ctx.onLayout)ctx.onLayout(()=>{dirty=true;});
        ctx.loop('MAIN',1,render);
        await render();
    }
});
