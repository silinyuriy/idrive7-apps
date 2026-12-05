'use strict';
const assert=require('assert');
const {NavigationData,observedFields,FIELDS}=require('./nav_hud_data');
const all=Object.fromEntries(FIELDS.map(k=>[k,true]));
const empty=v=>assert(FIELDS.every(k=>v[k]===null));
const input=(road,dir='LEFT',unreliable=false)=>({viewContent:[{eventsInView:[{intersection:{
    uid:12,direction:dir,formattedDistance:{distance:'200',unit:'METER'},
    description:{elements:[{text:road}]},distanceToDestination:43000,timeToDestination:2700,unreliable
}}]}]});
const active=()=>{
    const n=NavigationData();
    n.field('guidance','guidingProvider','CAR_PLAY',10);
    n.field('carplay','projectedGuidanceActive',true,11);
    n.field('carplay','projectedGuidanceMetadataAvailable',true,12);
    return n;
};
const n=active();
empty(n.view(20,all,false));
assert(!n.events(input('Old'),20,11));
assert(n.events(input('Test street'),21,20));
const v=n.view(22,all,false);
assert.strictEqual(v.maneuver.dir,'LEFT');
assert.deepStrictEqual(v.distance,{value:'200',unit:'m'});
assert.strictEqual(v.street,'Test street');
assert.strictEqual(v.eta,null);
assert.strictEqual(v.remainingTime,null);
assert.strictEqual(v.remainingDistance,null);
assert.deepStrictEqual(n.observedFields(),['distanceToDestination','timeToDestination']);
empty(n.view(22,all,true)); // stock warning has priority
empty(n.view(22,all)); // unknown warning state fails closed
empty(n.view(22,{},false)); // explicit opt-in
assert.strictEqual(n.view(22,{distance:true},false).street,null);
assert.strictEqual(n.view(22,{distance:true},false).distance.value,'200');
empty(n.view(4000,all,false)); // stale
n.field('carplay','projectedGuidanceActive',false,4001);
empty(n.view(4002,all,false));
assert(!n.events(input('Old'),4003,4000));
n.field('carplay','projectedGuidanceActive',true,4010);
assert(!n.events(input('Old'),4011,4000));
assert(n.events(input('New'),4012,4011));
n.field('androidauto','projectedGuidanceActive',true,4013);
empty(n.view(4014,all,false));
const x=active();
assert(x.events(input('Unreliable','RIGHT',true),21,20));
empty(x.view(22,all,false));
x.field('carplay','projectedGuidanceMetadataAvailable',false,23);
assert(!x.events(input('Test'),25,24));
empty(x.view(26,all,false));
assert.deepStrictEqual(observedFields({foo:{latitude:123,text:'secret',remainingTime:2}}),['remainingTime']);
console.log('PASS X400 navigation data: real decoder, freshness, provider, warning priority, individual settings and unknown metrics hidden');
