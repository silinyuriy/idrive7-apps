// Standby RU: offline JS rendering smoke with a recording canvas, not a pixel or MGU test.
// Run: node test/test_standby_ru.js
'use strict';
function check(src) {
    const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)), isNum=x=>typeof x==='number'&&isFinite(x);
    const rgba=c=>Array.isArray(c)?(c.length===3?c.concat(255):c):[parseInt(String(c).slice(1,3),16)||0,parseInt(String(c).slice(3,5),16)||0,parseInt(String(c).slice(5,7),16)||0,255];
    const mix=(a,b,t)=>rgba(a).map((v,i)=>Math.round(v+(rgba(b)[i]-v)*t)),withAlpha=(c,a)=>rgba(c).slice(0,3).concat(Math.round(255*a));
    function canvas(w,h,extra) {
        const c={w:w,h:h,extra:extra||0,targets:[],texts:[],textScale:1,place:{full:true}};
        c.textWidth=(s,size)=>Array.from(String(s)).reduce((acc,ch)=>acc+(ch===' '?0.32:/[ilI1.,:!]/.test(ch)?0.35:0.60)*size,0);
        c.text=(s,x,y,sz,col,o)=>{c.texts.push({s:String(s),x:x,y:y,sz:sz,align:o&&o.align||'left'});return c.textWidth(s,sz)};
        c.target=(x,y,w,h,run,key)=>c.targets.push({x:x,y:y,w:w,h:h,run:run,key:key});
        c.blit=(layer,x,y)=>{if(layer&&layer.texts)layer.texts.forEach(l=>c.texts.push(Object.assign({},l,{x:l.x+x,y:l.y+y})))};
        ['image','fillRect','gradientRect','card','roundRect','strokeRoundRect','rampRect','circle','arc','line','polyline','stroke','fill','clip','noclip','alpha','fillUnder','xf','resetClip','setClip'].forEach(n=>c[n]=()=>{});
        return c;
    }
    const G={clamp:clamp,isNum:isNum,fmt:(v,n)=>Number(v).toFixed(n||0),smooth:(k,v)=>v,layer:(k,w,h,draw)=>{let c=canvas(w,h);draw(c);return c}};
    function utf8(s) {
        let out=[]; for (const ch of String(s)) { const cp=ch.codePointAt(0); if(cp<128)out.push(cp);else if(cp<2048)out.push(192|(cp>>6),128|(cp&63));else if(cp<65536)out.push(224|(cp>>12),128|((cp>>6)&63),128|(cp&63));else out.push(240|(cp>>18),128|((cp>>12)&63),128|((cp>>6)&63),128|(cp&63));} return Uint8Array.from(out);
    }
    const Buf={from:utf8};
    const cache={}, processMock={env:{GARAGE_ZOOM:'1',GARAGE_STYLE:'old',GARAGE_MENU:'off'}};
    const stub={'./kit/gauges':G,'./kit/canvas':{rgba:rgba,mix:mix,withAlpha:withAlpha},'./kit/record':{setImage(){}},'./kit/i18n':{t:s=>s},'./garage_render':{PARTIAL_DRAW_DEFAULT:'off'},'./kit/display':{}};
    function load(n){
        if(cache[n])return cache[n].exports;if(!src[n])throw Error('Missing '+n);
        const m=cache[n]={exports:{}};
        new Function('require','module','exports','process','Buffer',src[n])(p=>{
            if(p in stub)return stub[p];if(p.startsWith('./')&&src[p.slice(2)])return load(p.slice(2));throw Error('Unhandled require '+p+' from '+n);
        },m,m.exports,processMock,Buf);
        return m.exports;
    }
    function assert(ok,msg){if(!ok)throw Error(msg)}
    const UI=load('garage_ui'),P=load('pages'),M=load('model'),E=load('garage_engine'),QR=load('garage_qr');
    UI.look.still=true;
    const now=new Date(2026,11,7,21,47).getTime();
    const v=M.Demo.values(now,E.demoCar('b48'));
    v.has=k=>v[k]!==null&&v[k]!==undefined;v.drives=M.Demo.drives(now);v.outsideHist=[-2,-1,0,1];v.voltsHist=[12.1,12.3,12.5];v.histSeq=4;
    const act={tab(){},help(){},settings(){},back(){},topic(){},set(){},wake(){},demoOff(){}};
    const base={page:'main',tab:0,topic:0,settings:Object.assign({},P.DEFAULTS,{clock:'24',units:'metric',night:'auto',demo:'off'}),now:now,menuA:1,nightP:0,status:'LIVE',statusColor:'ok',demo:false};
    const results=[];
    function frame(label,patch,values) {
        const c=canvas(UI.W,UI.H,150), st=Object.assign({},base,patch);UI.readRoom(c);
        if(UI.railOn(c))UI.menu(P.TABS,st.tab,st.page);
        P.draw(c,values||v,st,0,act);
        assert(c.texts.length>0,'No text: '+label);
        assert(c.texts.every(t=>Number.isFinite(t.x)&&Number.isFinite(t.y)&&Number.isFinite(t.sz)),'Bad coordinates: '+label);
        results.push({label:label,texts:c.texts.length,targets:c.targets.length});
        return c;
    }
    const has=(c,t)=>c.texts.some(x=>x.s===t);
    assert(has(frame('clock',{}),'Понедельник, 7 декабря'),'Date');
    assert(has(frame('night',{nightP:1,menuA:0}),'Коснитесь для меню'),'Menu');
    assert(has(frame('glance',{tab:1}),'За бортом'),'Glance');
    const drive=frame('drive',{tab:2});assert(has(drive,'Время')&&!has(drive,'Time'),'Time translation');
    assert(has(frame('empty glance',{tab:1,status:'WAIT'},{has:()=>false}),'Ожидание данных автомобиля'),'Empty state');
    frame('empty drive',{tab:2,status:'WAIT'},{has:()=>false});
    frame('clock 12h',{settings:Object.assign({},base.settings,{clock:'12'})});
    frame('demo',{tab:1,demo:true});
    const open=Object.assign({},v,{doors:['driver','rear right'],hood:true,trunk:true,windows:{open:2,of:4},locked:false});
    assert(has(frame('open doors',{tab:1},open),'Открыто: 5'),'Door display');
    for(let i=0;i<P.TOPICS.length+1;i++)frame('help '+i,{page:'help',topic:i});
    for(const n of ['Standby RU','Экран','Демо','Время','Статистика','О приложении']){UI.settingsShow(n);frame('settings '+n,{page:'settings',demo:true});}
    for(const [name,info] of Object.entries(P.INFO)){const c=canvas(UI.W,UI.H,150);UI.infoPopup(c,info,0,{a:1});assert(c.texts.length>0,'Info: '+name);results.push({label:'info '+name,texts:c.texts.length,targets:c.targets.length});}
    for(const step of ['explain','qr','log']){
        const flow={step:step,active:()=>true,close(){},back(){},makeQr(){},clearLog(){},toggleVin(){},facts:{},log:{entries:[],only:'all',page:0},built:{title:'Тест',lines:['Стендовые данные'],qr:QR.encode('https://github.com/silinyuriy/idrive7-apps/issues/new'),ecl:'M'}};
        frame('report '+step,{page:'settings',report:flow});
    }
    UI.useRail(true);for(let i=0;i<3;i++)frame('rail '+i,{tab:i});frame('rail help',{page:'help',topic:7});UI.settingsShow('Экран');frame('rail settings',{page:'settings'});UI.useRail(false);
    // Standby falls back to native buttons when the renderer is not the owner.
    UI.useRail(true);
    for(const place of [null,{full:true},{full:false}]) {
        const c=canvas(UI.W,UI.H,0);c.place=place;c.own=false;
        assert(UI.standard(c),'non-owning canvas must use native layout');
        assert(!UI.railOn(c),'no full-screen rail over native buttons');
        P.draw(c,v,Object.assign({},base,{tab:1}),0,act);
        assert(c.texts.every(t=>t.y<=UI.H),'fallback text remains inside canvas');
    }
    const c=canvas(UI.W,UI.H,0);c.own=true;assert(!UI.standard(c)&&UI.railOn(c),'full-screen owner still gets rail');
    UI.useRail(false);
    assert(M.iceRisk(-1).level==='likely'&&M.iceRisk(2).level==='possible'&&M.iceRisk(8).level==='none','Ice thresholds');
    assert(JSON.stringify(M.doorsOf({statusDoorSwitchDRD:1,statusDoorSwitchPSD:0}))==='["driver"]','Door IDs');
    assert(P.glanceCards(v).length===6,'B48 demo cards');
    return results;
}
if(typeof module!=='undefined')module.exports=check;
if(typeof require!=='undefined'&&typeof module!=='undefined'&&require.main===module){
    const fs=require('fs'),path=require('path'),base=path.join(__dirname,'../apps/silin_standby'),src={};
    ['garage_ui','garage_time','garage_paints','garage_engine','garage_units','model','pages','art','garage_qr'].forEach(n=>src[n]=fs.readFileSync(path.join(base,n+'.js'),'utf8'));
    const res=check(src);console.log(JSON.stringify({scenarios:res.length,results:res},null,2));
}
