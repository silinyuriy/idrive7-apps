// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// Discrete time and panel events. The packaged application is run in smoke.py.
const assert = require('assert');
const load = name => require(require('path').resolve(process.argv[2], name));
const { Parking, lockOf } = load('g30_park'), Sleep = load('kit/sleep');
const panel = (p, x) => p.panel({statusCentralLockingSystem:x});
let ms = 100000;
const create = () => new Parking(() => ms, Sleep.GRACE_MS);

for (const x of [1, 'UNLOCKED', 'ZV_ENTRIEGELT', 'UNSECURED']) assert.strictEqual(lockOf(x),false);
for (const x of [2,3,4,5,6,7,8,9,10,11,12,'ZV_VERRIEGELT','GESICHERT','LOCKED','ZV_SECURED'])
    assert.strictEqual(lockOf(x),true);
for (const x of [0,2.1,13,15,255,NaN,null,undefined,'','UNKNOWN','SIGNAL_UNBEFUELLT','NICHT_ENTRIEGELT'])
    assert.strictEqual(lockOf(x),null);

for (const drive of [8,10]) for (const end of [12,7,5]) {
    const p = create();
    assert.strictEqual(p.condition(drive), false);
    panel(p,1); panel(p,2);
    assert(!p.sealed);
    assert(p.condition(end));
    panel(p,2);
    assert(!p.sealed,'duplicate of driving auto-lock');
    assert(!p.condition(end));
    panel(p,1);
    p.panel({statusDoorSwitchPSD:0,statusPushButtonCentralLockingSystem:2,
        statusCentralLockingSystemBootlid:2,controlCentralLockingSystem:2});
    assert(p.condition(3));
    assert(p.finishing());
    ms+=Sleep.GRACE_MS-1;
    assert(!p.condition(3));
    panel(p,1);
    assert(p.finishing());
    ms++;
    assert(!p.finishing());
    panel(p,1);
    assert(!p.finishing(),'unlock never extends the exit window');
}
{
    const p=create();
    p.condition(7); panel(p,1);
    p.panel({statusCentralLockingSystem:2},true);
    assert(!p.sealed,'auto-lock before drive readiness');
    panel(p,2);
    assert(!p.sealed,'repeat at a stop');
    p.condition(3);
    assert(p.sealed,'parking ends the drive');
    p.condition(7);
    p.panel({statusCentralLockingSystem:2},true);
    assert(p.sealed,'motion alone never clears a parking lock');
}
for (const n of [1,2,3,5,12]) {
    const p=create();
    p.condition(n); panel(p,1);
    p.panel({statusCentralLockingSystem:2},true);
    assert(p.sealed,'no auto-lock override outside ignition or drive readiness');
}
for (const end of [3,5,7,12]) {
    const p=create();
    p.condition(10); panel(p,1); p.condition(end);
    panel(p,'VERRIEGELT');
    assert(p.sealed && !p.finishing());
    p.condition(5); p.condition(3); p.condition(2);
    assert(p.sealed && !p.finishing());
    panel(p,'ENTRIEGELT');
    assert(!p.sealed && !p.finishing());
}
for (const n of [1,2,3,5,7,8,10,12]) {
    const p=create();
    panel(p,1);
    assert(!p.condition(n) && !p.finishing(),'no exit work from cold boot');
}
for (const invalid of [p=>p.disconnected(),p=>panel(p,15),p=>p.condition(1),p=>p.condition(2),
    p=>panel(p,2),p=>{ms--;}]) {
    const p=create();
    p.condition(5); panel(p,1); p.condition(3);
    assert(p.finishing());
    invalid(p);
    assert(!p.finishing());
    panel(p,1); p.condition(3);
    assert(!p.finishing());
}
for (const x of [0,15,2,12,undefined]) {
    const p=create();
    p.condition(10); panel(p,x); p.condition(3);
    assert(!p.finishing());
    panel(p,1);
    assert(!p.finishing());
}
console.log('G30 parking, central lock and sleep limits OK');
