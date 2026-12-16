'use strict';
const assert=require('assert'),{drawPage,routeProgress}=require('../../apps/silin_cabin_diag/page');
const events=rows=>rows.map((v,i)=>[i,'carplay.projectedGuidanceActive',String(v)]);
assert.deepStrictEqual(routeProgress(events([false,true,false]).concat([[3,'capture','worker restarted; possible gap']],events([true]))),
    {active:true,starts:0,ended:0});
assert.deepStrictEqual(routeProgress(events([true,true,false])),{active:false,starts:0,ended:0});
assert.deepStrictEqual(routeProgress(events([false,false,true,true,false,false,true,false])),{active:false,starts:2,ended:2});
const t={text:'white',dim:'grey',ok:'green',warn:'red'};
let count=0;
for(const scale of [0.65,1,1.5])for(const mode of ['set','cluster','palette','order','fsc'])for(const phase of ['idle','connecting','recording','ready','error','pending','missed','stopping','write-error']){
    const rows=[],cv={textScale:scale,textWidth:(s,z)=>s.length*z*0.68,text(s,x,y,z){rows.push({s,x,y,z,w:this.textWidth(s,z)});},fillRect(){}};
    const code=mode!=='order'&&mode!=='fsc'&&['ready','error'].includes(phase)?{size:77,get:()=>false}:null;
    drawPage(cv,t,{mode,phase,code,page:0,total:3,remaining:25,events:12,active:{sources:[{status:'available'}]},report:{ok:phase!=='error'}});
    rows.forEach((r,i)=>{assert(r.x+r.w<=1491);assert(r.y<=480);if(i)assert(r.y-rows[i-1].y>=Math.max(r.z,rows[i-1].z));if(code)assert(r.x>=550);});
    count++;
}
console.log('Cabin UI: '+count+' layout fixtures');
for (const option1CR of ['present','not-listed','refused','unknown-format']) {
    const rows=[],cv={textWidth:(s,z)=>s.length*z*0.68,text(s,x,y,z){rows.push(s);assert(x+this.textWidth(s,z)<=1491);}};
    drawPage(cv,t,{mode:'order',phase:'ready',report:{option1CR}});
    const page=rows.join(' ');
    assert(page.includes('Автозапуск · FSC 017C'));
    if(option1CR==='not-listed')assert(page.includes('не указан'));
    if(option1CR==='present')assert(page.includes('есть в комплектации'));
}

for(const phase of ['idle','pending','export-error','download']){
 const rows=[],cv={textScale:1,textWidth:(s,z)=>s.length*z*0.68,text(s,x,y,z){rows.push({s,x,y,z,w:this.textWidth(s,z)});},fillRect(){}};
 drawPage(cv,t,{mode:'export',phase,code:phase==='download'?{size:77,get:()=>false}:null,exported:{count:3,bytes:1024},error:'hotspot-off'});
 rows.forEach((v,i)=>{assert(v.x+v.w<=1491);assert(v.y<=480);if(i)assert(v.y-rows[i-1].y>=Math.max(v.z,rows[i-1].z));});
}
for (const count of [0,2]) {
    const rows=[],cv={textScale:1,textWidth:(s,z)=>s.length*z*0.68,text(s,x,y,z){rows.push(s);assert(x+this.textWidth(s,z)<=1491);},fillRect(){}};
    drawPage(cv,t,{mode:'export',phase:'download',code:{size:77,get:()=>false},exported:{count,exterior:true,bytes:1024}});
    assert(rows.join(' ').includes(count?'Журналы и наружный свет':'Только наружный свет'));
}

const {clusterSummary,exteriorSummary}=require('../../apps/silin_cabin_diag/page');
const config=[0,'kombi.statusConfigurationKombi5','{"statusNavigationDisplayType":"ANZEIGE_RADIOBUTTON_FAHRZEUGUMGEBUNG_AKTIV"}'];
const mask=[1,'renderer.status','slot 0x105 status 2: 0x1000314 class 1024 map 3, 0x1000310 class 0 map 3, 0x10004f1 class 0 map 1'];
const arrow=[2,'renderer.status','slot 0x105 status 2: 0x1000310 class 0 map 1, 0x10004f1 class 0 map 3'];
const belt=[3,'renderer.status','slot 0x105 status 2: 0x1000314 class 1024 map 1, 0x10004f1 class 0 map 3'];
const clear=[4,'renderer.status','slot 0x105 status 1: 0x1000310 class 0 map 0, 0x10004f1 class 0 map 0'];
const blank=clusterSummary([config,mask]);
assert(blank.includes('Окружение автомобиля')&&blank.includes('Пустое окно'));
assert(clusterSummary([mask,arrow]).includes('Подсказка BMW'));
assert(clusterSummary([mask,belt]).includes('ремне'));
assert(clusterSummary([mask,clear]).includes('Оба окна скрыты'));
assert.strictEqual(clusterSummary([mask,[5,'renderer.log','read limit; gap']]),'');
assert.strictEqual(clusterSummary([config,mask,[5,'capture','worker restarted; possible gap']]),'');
assert.strictEqual(clusterSummary([[0,config[1],'invalid'],[1,'kombi.statusHUDSelection','M_ANSICHT']]),'');
assert.strictEqual(clusterSummary([[0,config[1],'{"statusNavigationDisplayType":"constructor"}']]),'');
assert.strictEqual(clusterSummary([[0,'renderer.status','slot 0x105 status 2: 0x1000310 class 0 map 3']]),'');
for(const reason of ['negative-reply','stationary-check','set-unavailable','time-limit','temperature','cooldown','no-data','unknown']){
    const outcome={mode:'strobe',reason,speedSample:'nonzero',nrc:reason==='negative-reply'?'22':undefined};
    const msg=exteriorSummary(outcome);
    assert.strictEqual(msg.includes('NRC 22'),reason==='negative-reply');
    assert(!msg.includes('скорост'));
    for(const mode of ['export','cluster']){
        for(const ready of [true,false]){
            const rows=[],cv={textWidth:(s,z)=>s.length*(z*0.68+1),text(s,x,y,z){rows.push({s,x,y,z,w:this.textWidth(s,z)});},fillRect(){}};
            drawPage(cv,t,{mode,phase:ready?'ready':mode==='cluster'?'recording':'idle',outcome,
                code:ready?{size:77,get:()=>false}:null,exported:{count:1,bytes:1024,exterior:true,outcome},
                active:{events:[config,mask]},report:{ok:true,events:[config,mask]},events:2,page:0,total:1,remaining:50});
            assert(rows.some(v=>v.s===(mode==='cluster'?blank:msg)));
            rows.forEach((v,i)=>{
                assert(v.x+v.w<=1491&&v.y<=480&&v.z>=16,JSON.stringify(v));
                if(i)assert(v.y-rows[i-1].y>=Math.max(v.z,rows[i-1].z));
                if(ready)assert(v.x>=550);
            });
        }
    }
}
assert(!exteriorSummary({reason:'negative-reply',nrc:'??'}).includes('NRC'));
assert(!exteriorSummary({reason:'negative-reply',nrc:'31'}).includes('условия'));
assert(exteriorSummary({reason:'negative-reply',nrc:'22',stage:'session',unit:'bdc'}).includes('BDC'));
assert(exteriorSummary({reason:'negative-reply',nrc:'22',stage:'session',unit:'headlights'}).includes('Фары'));
console.log('Cluster and last exterior observations: captions, boundaries, gaps and QR space passed');

for(const [reading,expected] of [[{identityNrc:'22'},'индекса · NRC 22'],[{index:'0F2680',setNrc:'31'},'SET · NRC 31'],
    [{index:'123456'},'не поддерживается'],[{detail:'no BDC reply'},'Нет ответа BDC']]){
    for(const phase of ['recording','ready']){
        const sources=[Object.assign({tag:'bdc-set',status:'unavailable'},reading)],rows=[];
        const cv={textWidth:(s,z)=>s.length*z*0.68,text(s,x,y,z){rows.push(s);assert(x+this.textWidth(s,z)<=1491);},fillRect(){}};
        const code=phase==='ready'?{size:77,get:()=>false}:null;
        drawPage(cv,t,{mode:'set',phase,code,events:0,remaining:10,page:0,total:1,active:{sources},report:{ok:true,sources}});
        const page=rows.join(' ');
        assert(page.includes(expected)&&!page.includes('FSC'),page);
    }
}

for (const gotColour of [false,true]) {
    const rows=[],cv={textWidth:(s,z)=>s.length*z*0.68,text(s){rows.push(s);}};
    const data=[[0,'ambient.statusAmbientLightInteriorUserSetting','brightness']];
    for(const v of ['SIGNAL_UNGUELTIG','{}','FARBAUSWAHL_13','null'])
        data.push([0,'ambient.statusAmbientLightInteriorColour',v]);
    if(gotColour)data.push([1,'ambient.statusAmbientLightInteriorColour','FARBAUSWAHL_6']);
    drawPage(cv,t,{mode:'palette',phase:'recording',remaining:172,events:data.length,active:{events:data}});
    assert(rows.includes(gotColour?'Показаний BMW — 1':'Показаний цвета BMW пока нет.'));
}

{
    const rows=[],cv={textWidth:(s,z)=>s.length*z*0.68,text(s){rows.push(s);}};
    const events=[8,8,7,3,7].map((n,i)=>[i,'ambient.statusAmbientLightInteriorColour',
        JSON.stringify({statusMenuAmbientePanoramicRoofInteriorLighting:'FARBAUSWAHL_'+n})]);
    drawPage(cv,t,{mode:'palette',phase:'recording',remaining:172,events:events.length,active:{events}});
    assert(rows.includes('Коды BMW по порядку — 8, 7, 3, 7'));
    assert(rows.includes('Показаний BMW — 5'));
}

// Both screens use the same compact history. Use the comma supported by
// the head unit's label font. A long history must still fit beside the QR.
for(const ready of [false,true]){
    const rows=[],cv={textWidth:(s,z)=>s.length*z*0.68,text(s,x,y,z){
        assert(x+this.textWidth(s,z)<=1491,s);rows.push(s);
    },fillRect(){}};
    const values=[3,8,7,10,11,12,10,10,11,12,10,11,12,10,11,12];
    const events=values.map((n,i)=>[i,'ambient.statusAmbientLightInteriorColour','FARBAUSWAHL_'+n]);
    drawPage(cv,t,{mode:'palette',phase:ready?'ready':'recording',remaining:42,
        code:ready?{size:77,get:()=>false}:null,page:0,total:1,events:events.length,
        active:ready?null:{events},report:ready?{events,ok:true}:null});
    assert(rows.includes('Коды BMW по порядку — ... 10, 11, 12, 10, 11, 12, 10, 11, 12, 10, 11, 12'),rows);
}

for(const ready of [false,true]){
    const rows=[],cv={textWidth:(s,z)=>s.length*(z*0.68+1),text(s,x,y,z){
        assert(x+this.textWidth(s,z)<=1491&&z>=16,s);rows.push(s);
    },fillRect(){}};
    const values=[3,8,7,10,12,8,3];
    const events=values.map((n,i)=>[i,'ambient.statusAmbientLightInteriorColour',
        JSON.stringify({statusMenuAmbientePanoramicRoofInteriorLighting:'FARBAUSWAHL_'+n})]);
    function draw(){
        rows.length=0;
        drawPage(cv,t,{mode:'palette',phase:ready?'ready':'recording',remaining:42,
            code:ready?{size:77,get:()=>false}:null,page:0,total:2,events:events.length,
            active:{events},report:{events,ok:true}});
    }
    draw();
    assert(rows.includes('Переключений — 6 · разных кодов — 5'));
    assert(rows.includes('Коды BMW по порядку — 3, 8, 7, 10, 12, 8, 3'));
    if(ready)assert(rows.some(s=>s.includes('QR 1 из 2')));
    events.push([7,'capture','worker restarted; possible gap'],[8,'ambient.statusAmbientLightInteriorColour',12]);
    draw();
    assert(rows.some(s=>s.includes('перерыв')));
    if(ready)assert(rows.includes('Переключений — 6 · разных кодов — 5'));
    events.splice(0,events.length,[0,'ambient.statusAmbientLightInteriorColour',8],
        [1,'ambient.statusAmbientLightInteriorColour',{statusMenuAmbientePanoramicRoofInteriorLighting:8}]);
    draw();
    if(ready)assert(rows.includes('Переключений — 0 · разных кодов — 1'));
    else assert(rows.some(s=>s.includes('смените цвет')));
}
