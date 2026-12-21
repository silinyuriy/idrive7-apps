// SPDX-License-Identifier: GPL-3.0-only
// Run against the actual unpacked no-SDK Cockpit+ package and the native source tree.
// No connection to a head unit. Uses renderer's documented offline layer path.
'use strict';
const fs=require('fs'), path=require('path'), assert=require('assert'), vm=require('vm');
const root=path.resolve(process.argv[2]), native=path.resolve(process.argv[3]), out=process.argv[4];
const here=path.join(root,'javascript'), patch=path.join(native,'native/waze-on-cluster/patch');
const area=require(path.join(patch,'safe_area.js'));
const patchd=fs.readFileSync(path.join(patch,'patchd.js'),'utf8');
const env={fs:{existsSync:()=>true,readFileSync:()=> 'tex_size = 1632x720\n'}};
vm.runInNewContext(patchd.slice(patchd.indexOf('function cockpitFullviewResArgs('),patchd.indexOf('/* COCKPIT_FULLVIEW_RES */')),env);
const base=['--panel','high','--res','1632x720'];
const migrate=x=>Array.from(env.cockpitMigrateKeepArgs(x));
assert.deepStrictEqual(Array.from(env.cockpitFullviewResArgs()),base.slice(2));
for(const old of ['504x368+400+72','560x500+536+110','840x570+396+40','690x490+380+110','504x368+286+72','8x368+534+72','12x552+801+108']){
 const a=['--panel','high','--safe',old,'--res','1088x480','--capture','test'];
 const check=migrate(a);
 assert.deepStrictEqual(check,base.concat(['--capture','test']));
 assert.deepStrictEqual(migrate(check),check);
 assert.strictEqual(a[3],old);
}
for (const a of [['--panel','mid'],['--res','stock'],['--res','800x360'],['--safe','full'],['--res','1088x480','--safe','600x350+22+40']]) assert.deepStrictEqual(migrate(a),a);
assert.deepStrictEqual(migrate(['--panel','high']),base);
env.fs.readFileSync=()=>'tex_size = 1088x480';
assert.deepStrictEqual(migrate(['--panel','high']),['--panel','high']);
const g=area.defaultSafe(1632,720,true);
const pin=g.safex+Math.max(0,(g.safew-452)/2);
assert.strictEqual(pin,816);
assert.strictEqual(area.defaultSafeKey('1632x720',false),'560x500+536+110');
assert.strictEqual(area.defaultSafeKey('1088x480',true),'8x368+534+72');
assert.strictEqual(area.defaultSafeKey('1088x480',false),'504x368+286+72');
assert(Math.abs(g.safex+g.safew/2-816)<=4);
function crop(zoom){
 const w=Math.min(1632,Math.max(1088,Math.floor((163200+zoom/2)/zoom)&~3));
 const h=Math.min(720,Math.max(480,Math.floor((w*480+544)/1088)&~1));
 const x=((1632-w)/2)&~1, y=((720-h)/2)&~1;
 assert.strictEqual(416+(pin-x)*1088/w,960);
 return {x,y,w,h};
}
for(let z=100;z<=150;z++)crop(z);
const locale=require(path.join(here,'kit/i18n'));
assert.strictEqual(locale.setSystemLanguage('RUSSISCH'),'ru');
assert.strictEqual(locale.setLanguage('auto'),'ru');
assert.strictEqual(locale.t('Centered arrow'),'Стрелка по центру');
const strings=require(path.join(root,'rhmiData/variantGroups/Common/texts/ru_RU.json'));
assert.strictEqual(strings.SID_APP_LANG_DETECT,'ru');
const spec=require(path.join(here,'kit/app-spec.json'));
const settings={};
for(const entry of spec.settings)settings[entry.key]=entry.default;
assert.strictEqual(settings.turnCardAlign,'route_center');
assert.strictEqual(settings.displayTarget,'cluster');
assert.strictEqual(settings.mapHostMode,'fullview_dials');
assert.strictEqual(String(settings.turnCardTriggerM),'350');
const {OverlayRenderer}=require(path.join(here,'overlay_renderer'));
const {NavTracker}=require(path.join(here,'nav_tracker'));
const {resolveUnits}=require(path.join(here,'units'));
const font=require(path.join(here,'kit/fonts'));
const name='ул. Садовая';
const f=font.get('bold',21,name);
for (const ch of name) assert(f.glyphs[ch.charCodeAt(0)],'Cyrillic '+ch);
const tmp=fs.mkdtempSync('/tmp/cockpit-panel-');
const state=path.join(tmp,'waze.json'), cr=path.join(tmp,'cr.txt');
fs.writeFileSync(state,JSON.stringify({state:'showing',target:'map'}));fs.writeFileSync(cr,'');
const nt=new NavTracker({crStatusPath:cr,wazeStatusPath:state});
const r=new OverlayRenderer({allowPanel:true,layoutPath:path.join(tmp,'layout.json'),confDir:tmp,crStatusPath:cr,wazeStatusPath:state});
r.crHostMask=true;
r.targets='map:1088x480,panel:1920x720,hud:800x480';
r.nativeZoomPath=path.join(tmp,'zoom');
const units=resolveUnits({unitSystem:'metric'},{});
const model={units,profile:{vehicleType:'ice',engineOn:true,mode:'gas_warm',isEv:false,isCold:false,coldCeilingRpm:null,alert:null},
 efficiency:{evKmPerKwh:null,fuelLPer100km:7.4,isDfco:false},
 telemetry:{speedKmh:72,rpm:1850,stage:'D',program:'D',gear:6,media:{active:true,title:'Midnight City',artist:'M83',cover:null,playing:true,page:'media',bcStep:0}}};
let time=1000;
const wall=Date.UTC(2026,10,25,11,26,0);
function step(s) {
 time+=100; model.telemetry.hudNav=nt.snapshot(wall+time,time,480);
 r.render(model,s,time);
}
const live=key=>Boolean(r.layers[key]&&r.layers[key].visible);
const center=key=>r.layers[key].rect.x+r.layers[key].rect.w/2;
function route(dist){
 nt.feedField('carplay','projectedGuidanceActive',true,time);
 nt.feedField('phone','waypoints',[{estimatedArrivalTime:{time:{hour:14,minute:38}},travelTime:720,formattedDistance:{rawDistance:4200}}],time);
 const fresh = nt.feedEvents({GuidanceEventListError:'NO_ERROR',viewContent:[{eventsInView:[{intersection:{direction:'RIGHT',formattedDistance:{distance:dist,unit:'METER'},description:{elements:[{text:name}]}}}]}]},time+10,time);assert(fresh.ok, 'current route only');
 nt.feedField('guidance','nextIntersection',{distance:{distance:dist,unit:'METER'}},time);
}
function cancel() {
 time+=3000;
 nt.feedField('carplay','projectedGuidanceActive',false,time);
 nt.feedField('guidance','guidanceState','INACTIVE',time);
 step(settings);
 assert(!live('guidance_turn_card')&&!live('eta_pill')&&!live('map_turn_card')&&!live('map_eta_pill'));
}
step(settings);
assert(!live('guidance_turn_card')&&!live('eta_pill'));
route('600'); step(settings);
assert(!live('guidance_turn_card')&&live('eta_pill'));
nt.feedField('guidance','nextIntersection',{distance:{distance:'220',unit:'METER'}},time);
step(settings);
assert(live('guidance_turn_card')&&live('eta_pill'));
assert.strictEqual(model.telemetry.hudNav.show.road,name);
const result={pin,host:r._fullviewHostRect(),crop:crop(140),modes:{}};
assert.strictEqual(result.host.x+result.host.w/2,960);
for (const mode of ['fullview_dials','center_panel','native','center_panel','fullview_dials']){
 const s=Object.assign({},settings,{mapHostMode:mode});step(s);
 const pure=mode==='native', turn=pure?'map_turn_card':'guidance_turn_card',eta=pure?'map_eta_pill':'eta_pill';
 assert(live(turn)&&live(eta),mode+' nav layers');
 assert.strictEqual(live('map_turn_card'),pure);
 assert.strictEqual(live('guidance_turn_card'),!pure);
 assert.strictEqual(center(turn),pure?544:960);
 assert.strictEqual(center(eta),pure?544:960);
 assert.strictEqual(r.hostModeActive,mode==='fullview_dials'?mode:'native');
 assert(!live('hud_nav')&&!live('hud_main')&&!live('hud_road'));
 const layers=[];
 for (const key of Object.keys(r.layers)){
  const l=r.layers[key];
  if(!l.visible)continue;
  const item={key,target:l.target,rect:l.rect};
  assert(l.cv.d.length===l.rect.w*l.rect.h*4);
  if(out)fs.writeFileSync(path.join(out,mode+'-'+key+'.rgba'),Buffer.from(l.cv.d));
  layers.push(item);
 }
 result.modes[mode]=layers;
}
for(const align of ['auto_fit','center','left','route_center']){
 for(const size of ['compact','standard','large','xlarge']){
  step(Object.assign({},settings,{turnCardAlign:align,turnCardScale:size}));
  assert(live('guidance_turn_card'));
  assert(Math.abs(center('guidance_turn_card')-960)<=1);
 }
}
// The cluster coordinates of the *visible* arrow must not drift with direction,
// street, exit or alignment in the default centered mode. Transparent plate
// ensures pixels outside the arrow can be excluded by its reserved slot.
const {Canvas}=require(path.join(here,'kit/canvas'));
let icons=0;
for(const sc of [.85,1,1.15,1.30]) for(const dims of [[400,96],[380,90]]){
 const cv=new Canvas(Math.round(dims[0]*sc),Math.round(dims[1]*sc));
 const examples=['RIGHT','LEFT','HARD_RIGHT','HARD_LEFT','STRAIGHT_ON','SLIGHT_RIGHT','SLIGHT_LEFT','UTURN_RIGHT','UTURN_LEFT'].map(dir=>({kind:'turn',dir}));
 examples.push({kind:'roundabout',exitAngle:90,exit:2},{kind:'roundabout',exitAngle:270,exit:3},{kind:'destination'},{kind:'keep',dir:'RIGHT'},{kind:'lanechange',dir:'LEFT'});
 for(const item of examples){
  const guide=Object.assign({dist:'220',unit:'m',road:'улица Маршала Бирюзова',exitBadge:'A12'},item);
  r._paintClusterTurnCard(cv,guide,units,'none',sc,'route_center',30);
  const mid=cv.w/2,hw=Math.floor(48*sc);
  let min=cv.w,max=-1,top=cv.h,bottom=-1;
  for(let y=0;y<cv.h;y++)for(let x=Math.ceil(mid-hw);x<mid+hw;x++){
   if(cv.d[(y*cv.w+x)*4+3]<16)continue;
   min=Math.min(min,x);max=Math.max(max,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  assert(max>min&&bottom>top,'empty arrow');
  assert(Math.abs((min+max+1)/2-mid)<=0.5,'off axis '+JSON.stringify([item,sc,dims,min,max]));
  assert(top>0&&bottom<cv.h-1,'vertical clip');
  icons++;
 }
}
console.log('PASS centered symbol pixels',icons);
cancel();route('150');step(settings);assert(live('guidance_turn_card')&&live('eta_pill'));cancel();
r.close();
if(out)fs.writeFileSync(path.join(out,'layers.json'),JSON.stringify(result,null,2));
console.log('PASS geometry, migration, Russian RHMI, 51 zoom factors, 3 modes, first route, threshold, cancel & restart');
