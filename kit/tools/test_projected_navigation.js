'use strict';
const assert=require('assert');
const {NavigationData,observedFields,FIELDS}=require(require('path').resolve(process.argv[2] || 'apps/redline', 'projected-navigation'));
const all=FIELDS.reduce((out,k) => {out[k]=true; return out;}, {});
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
assert(!n.events(input('Old metadata'),4012,4011));
n.field('carplay','projectedGuidanceMetadataAvailable',true,4013);
assert(n.events(input('New'),4015,4014));
n.field('androidauto','projectedGuidanceActive',true,4016);
empty(n.view(4017,all,false));
const x=active();
assert(x.events(input('Unreliable','RIGHT',true),21,20));
empty(x.view(22,all,false));
x.field('carplay','projectedGuidanceMetadataAvailable',false,23);
assert(!x.events(input('Test'),25,24));
empty(x.view(26,all,false));
assert.deepStrictEqual(observedFields({foo:{latitude:123,text:'secret',remainingTime:2}}),['remainingTime']);
const y=active(), lane={rows:[{lanes:[{directionToFollow:'LEFT'}],recommendedCarPositionLaneIndex:null}]};
assert(y.events(input('A'),32,30));
assert(!y.events(input('Older reply'),34,29));
assert(!y.events(input('Duplicate reply'),34,30));
assert.strictEqual(y.view(34,all,false).street,'A');
for (const t of [NaN, Infinity, -Infinity, undefined]) {
    assert(!y.events(input('Bad clock'),t,31));
    empty(y.view(t,all,false));
}
y.field('guidance','currentLaneGuiding',lane,35);
assert.strictEqual(y.view(35,all,false).lanes,null);
y.field('phone','currentLaneGuiding',lane,36);
assert.strictEqual(y.view(36,all,false).lanes.lanes[0].follow,'LEFT');
assert.strictEqual(y.view(36,all,false).lanes.rec,null);
assert(y.events(input('B'),38,37));
assert.strictEqual(y.view(38,all,false).lanes,null);
y.field('phone','currentLaneGuiding',lane,39);
assert(y.events(input('B'),2901,2900));
assert.strictEqual(y.view(3040,all,false).lanes,null);
assert(!y.events(input('Late'),7001,3999));
empty(y.view(7001,all,false));
const z=active();
const single=e=>({viewContent:[{eventsInView:[e]}]});
for(const event of [{roundabout:{exitAngle:20}}, {destinationManeuver:{}}, {vehicleTransportation:{}},
                     {roundabout:{driveDirection:'LEFT',exitAngle:null}}]){
    const a=active();
    assert(a.events(single(event),20,19));
    assert.strictEqual(a.view(21,all,false).maneuver,null);
}
assert(z.events(single({roundabout:{driveDirection:'RIGHT',exitAngle:0,exitNumber:2}}),22,20));
assert.deepStrictEqual(z.view(23,all,false).maneuver,{kind:'roundabout',exit:2,exitAngle:0,side:'right'});
const turns=input('First');
const second=input('Second','RIGHT').viewContent[0].eventsInView[0];
second.intersection.uid=13;
second.intersection.distanceToDestination=42900;
turns.viewContent[0].eventsInView.push(second);
assert(z.events(turns,25,24));
assert.strictEqual(z.view(26,all,false).next.dir,'RIGHT');
assert(!z.events({GuidanceEventListError:1},28,27)); empty(z.view(29,all,false));
assert(!z.events(input('Prior query'),30,26));
z.field('guidance','guidingProvider','BMW',31);
z.field('guidance','guidingProvider','CAR_PLAY',32);
assert(!z.events(input('Previous session'),34,33));
z.field('carplay','projectedGuidanceMetadataAvailable',true,35);
assert(z.events(input('New route'),37,36));
z.field('carplay','available',false,38); empty(z.view(39,all,false));
console.log('PASS projected navigation: opt-ins, epochs, warning priority, real enums, event order and lane source');
