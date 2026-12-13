'use strict';
const assert=require('assert'),{drawPage,routeProgress}=require('../../apps/silin_cabin_diag/page');
const events=rows=>rows.map((v,i)=>[i,'carplay.projectedGuidanceActive',String(v)]);
assert.deepStrictEqual(routeProgress(events([false,true,false]).concat([[3,'capture','worker restarted; possible gap']],events([true]))),
    {active:true,starts:0,ended:0});
assert.deepStrictEqual(routeProgress(events([true,true,false])),{active:false,starts:0,ended:0});
assert.deepStrictEqual(routeProgress(events([false,false,true,true,false,false,true,false])),{active:false,starts:2,ended:2});
const t={text:'white',dim:'grey',ok:'green',warn:'red'};
let count=0;
for(const scale of [0.65,1,1.5])for(const mode of ['set','cluster','palette','order'])for(const phase of ['idle','connecting','recording','ready','error','pending']){
    const rows=[],cv={textScale:scale,textWidth:(s,z)=>s.length*z*0.68,text(s,x,y,z){rows.push({s,x,y,z,w:this.textWidth(s,z)});},fillRect(){}};
    const code=mode!=='order'&&['ready','error'].includes(phase)?{size:77,get:()=>false}:null;
    drawPage(cv,t,{mode,phase,code,page:0,total:3,remaining:25,events:12,active:{sources:[{status:'available'}]},report:{ok:phase!=='error'}});
    rows.forEach((r,i)=>{assert(r.x+r.w<=1491);assert(r.y<=480);if(i)assert(r.y-rows[i-1].y>=Math.max(r.z,rows[i-1].z));if(code)assert(r.x>=550);});
    count++;
}
console.log('Cabin UI: '+count+' layout fixtures');
for (const option1CR of ['present','not-listed','refused','unknown-format']) {
    const rows=[],cv={textWidth:(s,z)=>s.length*z*0.68,text(s,x,y,z){rows.push(s);assert(x+this.textWidth(s,z)<=1491);}};
    drawPage(cv,t,{mode:'order',phase:'ready',report:{option1CR}});
    const page=rows.join(' ');
    assert(page.includes(option1CR==='present'?'статус активации':option1CR==='not-listed'?'ConnectedDrive Store':'Наличие опции неизвестно'));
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
