// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * Health's words: fault texts we wrote ourselves, the info popups of every card and the How to use topics.
 * The car keeps no text for its fault codes and BMW's fault text tables are not ours to ship, so a fault we have
 * no text for shows its code and unit: look it up by both.
 */

/**
 * "<code>" -> [short name, the plain words], only codes whose meaning we know (owner 2026-12-09 05:15: every fault in
 * words). The made up faults of the demo have their words apart (DEMO_FAULTS): on a real car the same code means
 * something else, so they are shown only while Demo is on.
 */
const FAULTS = {
    // the gateway in the body controller (BDC): its own memory of every unit's faults is full
    '801C20': ['Fault memory full', 'Gateway: the central fault memory is full. No unit is faulty for this; it goes after a clear'],
    // on a car with the Store: the head unit notes that it is open, and its restarts
    'B7F8E5': ['Head unit open', 'Head unit: debug mode is on (SSH open). Normal with the Store, harmless, comes back after a clear'],
    'B7F8F9': ['Head unit restarted', 'Head unit: it restarted'],
    // seen after a head unit flash or a partial coding restore; a clear does not cure them
    'B7F87B': ['Audio coding mismatch', 'Head unit: its audio system coding does not match the amplifier fitted (for example a Bowers & Wilkins coding on a Harman Kardon car). Comes back after a clear until the coding is put right'],
    'B7F500': ['Microphone not calibrated', 'Head unit: the microphone calibration is lost, usually after a flash or a partial restore. Comes back after a clear until a workshop runs the microphone calibration'],
    'CDBA3B': ['Fuel level message', 'Bus message missing: fuel level and range'],
    'D16DEC': ['Bus message missing', 'Bus message missing: driver assistance or chassis'],
    'D16E01': ['Bus message missing', 'Bus message missing: driver assistance or chassis'],
};
const DEMO_FAULTS = {
    '120408': ['Charge air pressure', 'Charge air pressure: plausibility, too low'],
    '801C20': ['RL window motor', 'Rear left door: window motor, short to ground'],
    '2A8200': ['Oil level sensor', 'Oil level sensor: signal implausible'],
    'CD0487': ['Bus message missing', 'Bus message missing: body to engine'],
    'CD8E40': ['Brake pressure sensor', 'Brake pressure sensor: info entry'],
    'CD8E41': ['Wake-up by a unit', 'Load management: wake-up by a unit'],
    '482FE1': ['Load management', 'Load management: wake-up by a unit'],
    '480A12': ['Start-stop', 'Start-stop: stop not allowed, battery'],
    'CF1402': ['Gear selector', 'Gear selector: message late'],
};
// the words fetched from our pages (online.js), by unit: { "<addr hex>": { "<code>": [short, words] } }
let ONLINE = {};
const setOnline = (t) => { ONLINE = t && typeof t === 'object' ? t : {}; };
const unitKey = (addr) => (addr == null ? null : Number(addr).toString(16).toUpperCase().padStart(2, '0'));
const textOf = (code, demo, addr) => {
    const c = String(code).trim().replace(/^0x/i, '').toUpperCase(), u = ONLINE[unitKey(addr)];   // one way of writing (F236)
    return (demo && DEMO_FAULTS[c]) || (u && u[c]) || FAULTS[c];
};
/** Whether a fault has words (else the button to fetch them is offered). */
const known = (code, addr, demo) => !!textOf(code, demo, addr);
/** The plain words of a fault, or its code and unit. */
function faultText(code, unit, demo, addr) {
    const t = textOf(code, demo, addr);
    return t ? t[1] : 'Fault ' + code + (unit ? ' in ' + unit : '') + ': look it up by code';
}
function faultShort(code, demo, addr) {
    const t = textOf(code, demo, addr);
    return t ? t[0] : 'Fault ' + code;
}

/** Info popup texts, by key (the art is in art.js, under the same key). */
const INFO = {
    driveCheck: { label: 'Drive check', title: 'What must agree, checked while you drive',
        text: 'An engine runs in step: every cylinder fires alike, the mixture, the camshafts, the fuel pressure and the boost follow what the engine unit asks, the battery is charged while the engine runs, the engine warms up and stays below too hot. While you drive with Health open it reads all of that every few seconds and compares it, only like with like (the same revs and load, a warm engine), against what your own car usually does.\n\nOne odd moment is not a finding: it has to come back at least three times. Then it says what, where and how often, and what it points at.',
        note: 'Reads only. An estimate from the car\'s own values, not a workshop diagnosis.' },
    driveFound: { label: 'Found', title: 'What came back again and again',
        text: 'Each finding names what is out of step, in what conditions and how often this drive, with how far it went. It points at the likely part: a plug or coil for a cylinder, the alternator for the charging, the thermostat for a slow warm-up.\n\nThe drives before stay listed, so you see whether something keeps coming back. A cylinder that always runs a little differently becomes your car\'s normal over a long drive and is not flagged again.\n\nAt the top, one line per unit Health reads from: whether it answers in time, and whether its values can be right at all (a mixture no running engine has, boost at idle, oil cold with the coolant hot, a value that stays exactly the same while the revs move). Before them, what the car sends by itself and does not agree with itself: the revs off what the gear gives at that speed, the forward g off the change of speed, a temperature that jumps, a signal that comes late. It says that two values disagree, not which one is wrong.',
        note: '' },
    misfire: { label: 'Misfires per cylinder', title: 'Misfires: a cylinder that did not fire',
        text: 'The engine unit counts every time a cylinder does not burn its fuel: a worn spark plug or coil, a leaking injector, a bad mix. The bars show the count per cylinder since it was last cleared, one bar for each of this engine\'s cylinders (on a V8 bank 1 and bank 2 side by side).\n\nOne cylinder far above the others points at that cylinder\'s plug, coil or injector.',
        note: 'Normal: 0 on every cylinder, a few after a cold start. What the page calls normal for an engine is our estimate.\n\nWithout this counter the standard one is read, for this drive only: up to 49 green, from 100 red (our estimate).' },
    misfireLog: { label: 'Misfires', title: 'Every misfire Health saw, drive after drive',
        text: 'The engine unit only counts misfires. While Health is open and the engine runs, it looks at the counters every few seconds and writes down each new one: the cylinder, the revs, the load, the gear and the coolant at that moment. Misfires counted while Health was closed are listed too, without the moment.\n\nA pattern says more than a number: always the same cylinder, always at high revs or high load, points at its spark plug or coil long before the engine light comes on.',
        note: 'A few after a cold start are normal. An estimate from the car\'s counters, not a workshop diagnosis.' },
    events: { label: 'Events', title: 'What happened to the engine, one after the other',
        text: 'While Health is open and the car drives, it reads the engine every few seconds and keeps every moment that went wrong: a misfire and its cylinder, knock control pulling the timing back, the mixture running lean or rich, the fuel rail falling short, the coolant running hot.\n\nTap one to see every value of that moment, what Health makes of it, and the 20 s before it: the revs, the load and, for knock or the mixture, those too. A misfire right after a knock, or always at full throttle in the same gear, tells more than a count.',
        note: 'Estimates from the car\'s own values, not a workshop diagnosis. The same thing again within a few seconds is one event.' },
    rough: { label: 'Rough running per cylinder', title: 'Rough running: how evenly each cylinder pulls',
        text: 'Every firing speeds the crankshaft up a little. The engine unit measures that kick for each cylinder; a cylinder that pulls less makes the crankshaft wobble. Bars above and below the line are pulling more or less than average.\n\nOn a diesel the engine unit uses the same measurement to even out its injectors.',
        note: 'Normal: all close to the line, within about 2.' },
    ignition: { label: 'Ignition angle per cylinder', title: 'When each cylinder\'s spark comes',
        text: 'Degrees before the piston reaches the top. More is more power; the knock control takes some back on a cylinder that knocks. On a V8 each engine unit reports its own bank.\n\nA diesel has no spark plugs and no ignition angle: this view is not shown on one.',
        note: 'Normal: all cylinders within a few degrees of each other.' },
    knock: { label: 'Knock control', title: 'Knock: fuel that burns too early',
        text: 'A knock sensor hears fuel that ignites by itself. The engine unit then pulls that cylinder\'s spark back a little. This is the average it pulls back now.\n\nPetrol engines only: a diesel ignites by compression and has no knock control.',
        note: 'Normal: 0 to 1 °. More often: poorer fuel or heat.' },
    vanos: { label: 'Camshafts (VANOS)', title: 'VANOS: the camshafts turned while running',
        text: 'BMW\'s VANOS turns the intake and exhaust camshafts against the crankshaft to open the valves earlier or later: more torque low down, more power high up, cleaner at idle.\n\nThe numbers are how far each camshaft is turned now, in degrees.',
        note: 'It moves all the time with revs and load.' },
    lambda: { label: 'Lambda', title: 'Lambda: the air to fuel mix',
        text: 'Lambda 1 is exactly the air needed to burn all the fuel: what the catalyst wants. Under 1 is rich (more fuel: full load, cooling the parts), over 1 is lean.\n\nA diesel always runs lean, well above 1.',
        note: 'Normal on a petrol: 0.98 to 1.02 when cruising.' },
    rail: { label: 'Fuel rail pressure', title: 'How hard the fuel is pushed into the cylinders',
        text: 'The high pressure pump fills the rail that feeds the injectors. A petrol direct injection runs up to about 350 bar, a diesel common rail up to about 2 500 bar: the scale follows this engine.\n\nToo low under load: the pump or its sensor.',
        note: 'It rises with load and revs.' },
    score: { label: 'Health score', title: 'One number for the whole car',
        text: 'The score starts at 100 and every check takes off what it found: an active fault a lot, a stored one a little, a weak battery, low oil, a service that is over, a tyre losing air, a Check Control message.\n\nA check the car does not report yet costs nothing and shows grey.',
        note: '80 or more is good, 60 to 79 look at it soon, under 60 now.' },
    faults: { label: 'Faults', title: 'What the control units stored',
        text: 'Every control unit keeps a fault memory. Health asks all of them at once, like a workshop tester, when the app opens.\n\nStored means it happened and was kept; active means it is failing right now. A stored fault alone is often old news.',
        note: 'Normal: none active. A few stored ones are common.' },
    battery12: { label: '12 V battery', title: 'How full the 12 V battery really is',
        text: 'Right after driving the alternator has pushed the battery above 14 V, so a reading then says little.\n\nLeft alone for a few hours it settles to its resting voltage, the honest measure of its charge: 12.7 V full, 12.4 V half, below 12.0 V flat.\n\nHealth reads it the first time you open the app after the car has slept.',
        note: 'Normal: 12.5 V or more at rest.' },
    oil: { label: 'Engine oil', title: 'The electronic dipstick',
        text: 'The engine measures its oil level itself with a sensor in the sump, while it runs and is warm. Health reads that level from the engine unit.\n\nThe level is shown above the minimum mark: one litre lies between minimum and maximum.',
        note: 'Normal: half way or more. Top up with the oil your car needs.' },
    service: { label: 'Service', title: 'What is due next',
        text: 'The car counts down to each service itself (BMW calls it Condition Based Service) from how you drive.\n\nThe card shows the item that comes first. The Service page has all of them, our stricter intervals and your own list of parts.',
        note: 'A service item over its date or distance costs 10 points.' },
    tyres: { label: 'Tyres', title: 'Four pressures, compared',
        text: 'The tyre pressure sensors send each wheel\'s pressure. Health compares the four with each other and, over the weeks, each with itself.\n\nA wheel lower than the others, or one that keeps dropping while the rest hold, shows here first.',
        note: 'Normal: all four within 0.1 bar of each other.' },
    cc: { label: 'Check Control', title: 'The car\'s own warnings',
        text: 'Check Control messages are the warnings the car shows in the cluster: low washer fluid, a door, a bulb, the engine.\n\nHealth counts the ones that are on now.',
        note: 'Normal: 0 messages.' },
    byUnit: { label: 'By unit', title: 'Which unit holds what',
        text: 'Every unit that answered the scan is listed with what it keeps: faults, permanent emission faults and info entries.\n\nTap a unit to see only its faults. Units with nothing show clear.',
        note: 'A unit that did not answer is not listed: ignition on, engine off.' },
    memories: { label: 'Fault memories', title: 'Four kinds of entries',
        sections: [{ head: 'Fault memory', text: 'Real faults. These are what a workshop reads and clears.' },
            { head: 'Info memory', text: 'Notes the units keep for their makers, not faults. They need no action.' },
            { head: 'Permanent', text: 'Emission faults only the car can clear, after it checked the part again over a few drives. A clear does not remove them.' },
            { head: 'History', text: 'Every scan Health kept: when each fault came and went.' }],
        note: 'Clearing only empties the fault memory.' },
    readiness: { label: 'Readiness', title: 'Has the engine finished its emission self-tests?', art: 'ready',
        text: 'The engine unit tests its emission parts by itself: catalyst, oxygen sensors, fuel vapour system and more. Each test, a monitor, runs when its conditions come, then shows ready.\n\nClearing the engine unit, or disconnecting the 12 V battery, sets them back to not ready. Read only, while this page is shown.',
        note: 'An emissions test can fail until they are ready.' },
    timeline: { label: 'Timeline', title: 'When a fault came and went',
        text: 'Every scan is kept, so a fault that comes and goes still shows when and how often.\n\nRed: first seen. Amber: seen again. Green: gone by itself. Blue: cleared.',
        note: 'A fault that comes back after a clear has a cause that is still there.' },
    rest: { label: 'Resting voltage', title: 'How full the 12 V battery really is', art: 'rest',
        text: 'Right after driving the alternator has pushed the battery above 14 V, so a reading then says little.\n\nLeft alone for a few hours it settles to its resting voltage, the honest measure of its charge: 12.7 V full, 12.4 V half, below 12.0 V flat.\n\nHealth reads it after the car has slept, and warns when it starts to drop over the weeks.',
        note: '' },
    start: { label: 'Lowest at start', title: 'The dip when the engine cranks', art: 'start',
        text: 'The starter motor takes a few hundred amps for a moment, and the voltage dips. A strong battery stays above 10 V; a tired one dips deeper and recovers slower.\n\nHealth measures it when you start the engine with the app open.',
        note: 'Normal: above 9.6 V.' },
    charge: { label: 'Charge (car)', title: 'What the car thinks of its battery',
        text: 'The battery sensor on the minus pole counts what goes in and out and reports a charge in percent. It is the car\'s own estimate, sent all the time.\n\nThe car keeps it between about 70 and 90 % on purpose, to have room for braking energy.',
        note: 'Normal: 70 to 90 %.' },
    verdict: { label: 'Verdict', title: 'Healthy, charge it, or weak',
        text: 'The verdict comes from the resting voltage and how it moves over the nights.\n\nHealthy: above the warning level. Charge it: below it, a long drive or a charger helps. Weak: below 12.0 V, or dropping night after night.',
        note: 'Change the warning level in Settings.' },
    charging: { label: 'Charging', title: 'How the battery is charged', art: 'start',
        text: 'With the engine running the alternator charges the 12 V battery. The car does not keep it at full: it charges hardest while you slow down (braking energy) and lets the alternator rest when the battery is near the charge it keeps, so the voltage moves between about 12.8 and 14.8 V.\n\nCharging: 13.6 V and up. Holding: 12.8 to 13.6 V, normal. Not charging: below 12.8 V for long. Too high: above 15.2 V, the regulator.\n\nRead from the engine unit every 2 s while this page is shown.',
        note: 'Normal while driving: 12.8 to 14.8 V.' },
    chgcurrent: { label: 'Battery current', title: 'What goes in and out of the battery', art: 'start',
        text: 'The battery sensor on the minus pole measures the current: into the battery while it charges, out of it while it supplies the car.\n\nWhich way the sensor counts is learned from the moments the voltage is above 14 V, when the battery can only be charging; until then the current shows without a direction.',
        note: 'Engine off and the car awake: 10 to 30 A out is normal.' },
    chgalt: { label: 'Alternator', title: 'What the alternator gives', art: 'start',
        text: 'The current the alternator puts out, as the engine unit reports it: for the battery and everything that runs (lights, fans, heating, the screens).\n\nIt rises when you lift off and brake, and drops when you accelerate hard.',
        note: '' },
    chgtable: { label: 'Standing and driving', title: 'Your averages per mode', art: 'start',
        text: 'The average voltage and battery current while standing with the engine running and while driving, per driving mode, from every time this page was open.\n\nStanding the alternator turns slower and the car uses more (fans, heating), so it charges less: long idling drains the battery.',
        note: 'Kept per car, the newer drives weigh more.' },
    chgtips: { label: 'What it says', title: 'Tips and problems', art: 'start',
        text: 'The problems come first: a voltage too high (the regulator), not charged for most of a drive (alternator, belt or the battery sensor), little charge at idle, a hot or cold battery. Then what is normal, so a moving voltage does not worry you.',
        note: '' },
    nights: { label: 'Last 14 nights', title: 'One reading a night', art: 'rest',
        text: 'Each point is the resting voltage of one night. A line that steps down over the weeks means the battery holds less: an old battery, or something that keeps the car awake.\n\nThe amber line is your warning level.',
        note: 'Normal: a flat line above the amber one.' },
    cbs: { label: 'The car recommends', title: 'The car\'s own service list', art: 'cbs',
        text: 'The car counts each item down by distance or date from how it is driven. This is what the car itself shows under Service requirements.\n\nAfter a service the workshop resets the item. Health can reset oil, brakes, brake fluid and the vehicle check too, with the engine off.',
        note: 'Reset only after the work was done.' },
    ours: { label: 'Our intervals', title: 'Stricter, for harder driving',
        text: 'The car\'s intervals assume gentle driving. Short trips, track days and hot summers wear oil and filters faster, so we suggest shorter ones.\n\nOil and spark plugs count from what the engine unit reports. The others count the km Health saw since you marked them done: tap a row when the work is done.',
        note: 'Change every interval in Settings.' },
    parts: { label: 'Next service', title: 'Your list for the workshop',
        text: 'Pick what you want changed at the next service. The list shows here and in the report you share, so nothing is forgotten.\n\nTap a part to tick it off or on; Add a part opens the lists.',
        note: '' },
    pressure: { label: 'Pressure now', title: 'Cold pressures tell the truth', art: 'tyre',
        text: 'Air expands as a tyre warms up: after a drive every tyre reads 0.2 to 0.3 bar more. Compare cold pressures, before driving.\n\nThe colours compare each wheel with the other three, not with a target, so they work for any car and tyre size.\n\nUnder each pressure is that tyre\'s temperature, from the same sensor, where the car sends it: a warm tyre reads higher, so a pressure is only fair beside its temperature.',
        note: 'Fill to the value on the driver\'s door pillar.' },
    trend: { label: 'Last 4 weeks', title: 'A slow leak shows in weeks', art: 'tyre',
        text: 'Every tyre loses a little air, about 0.1 bar a month, all four alike. One that drops faster than the others has a slow leak: a nail, a valve, a bent rim.\n\nHealth keeps one cold reading a day and draws the lowest tyre against the others.',
        note: '' },
    levels: { label: 'Levels', title: 'What the car measures, and what it only warns about',
        text: 'The engine oil level is measured by a sensor. Coolant and washer fluid have only a switch: the car warns when they are low and is quiet otherwise.\n\nBrake fluid is changed by time; its due date comes from the service list.',
        note: '' },
    warmup: { label: 'Warm-up', title: 'Oil warms slower than coolant', art: 'warm',
        text: 'The coolant warms first: the thermostat keeps it in the engine. The oil takes two or three times as long, and it is the oil that protects the engine.\n\nDrive gently until the oil is above 80 °C.',
        note: 'Normal: oil 90 to 110 °C once warm.' },
    hist: { label: 'Health score', title: 'The score over the weeks',
        text: 'Health keeps the score once a day and draws the weekly mean. A slow fall shows wear building up; a jump up shows a service or a fix.',
        note: '' },
    changes: { label: 'What changed', title: 'The events behind the line',
        text: 'Every change Health noticed: a fault stored or gone, a tyre starting to lose air, a service done, the battery dropping.',
        note: '' },
    qr: { label: 'Share', title: 'A report any phone reads', art: 'qr',
        text: 'The QR code holds the report as plain text. Any phone camera shows it, no app needed: show it to your mechanic or send it to yourself.\n\nNothing leaves the car by itself.',
        note: '' },
};

/** How to use: topics in order (the art key draws the middle). */
const TOPICS = [
    { title: 'Drive check', art: 'driveCheck',
        text: 'While you drive with Health open it compares what must agree: the cylinders with each other, the mixture, camshafts, fuel pressure and boost with their targets, the charging, the cooling, the gearbox and the tyres.\n\nA finding only after it comes back three times, in plain words, with where and how often.',
        note: 'Reads only. It learns your own car\'s normal.' },
    { title: 'Events', art: 'misfire',
        text: 'Events keeps what happened to the engine while you drove, newest first: misfires, knock, a lean or rich mixture, a low fuel rail, a hot engine.\n\nTap one: every value of that moment, what it means, and the 20 s that led to it. Under the list, what the misfires of the last 90 days have in common.',
        note: 'Reads only, while Health is open.' },
    { title: 'Read the score', art: 'score',
        text: 'The score sums up six checks, 100 is a car with nothing to look at. Green is fine, amber means look at it soon, red now.\n\nTap any card for what it checks and why. A stored fault lowers the score a little, an active one a lot.\n\nHealth reads the car only while this app is open.',
        note: '' },
    { title: 'Faults: stored or active', art: 'faults',
        text: 'Health reads every unit\'s fault memory when you open it. Stored faults happened; active ones are failing now.\n\nSave report first, then Clear faults empties the fault memory of the units you tick, with the engine off. What comes back at once is still there.',
        note: 'Clear only with the engine off and the ignition on.' },
    { title: 'Readiness after a clear', art: 'ready',
        text: 'The engine unit is never ticked for you in Clear faults: clearing it also sets the emission readiness monitors back to not ready and erases its freeze frames, and an emissions test can fail until a drive cycle has finished them.\n\nFaults, Readiness shows each monitor; History notes when they are ready again.',
        note: '' },
    { title: 'The 12 V battery', art: 'rest',
        text: 'Open Health before you start the engine after the car has slept: that reading is the resting voltage, the honest measure of the battery.\n\nOne a night makes the 14 night chart.',
        note: '' },
    { title: 'Own service items', art: 'cbs',
        text: 'Service shows the car\'s list, our stricter intervals and your own parts for the next service.\n\nTap a car item to reset it after the work was done, with the engine off.',
        note: 'Reset only after the work was done.' },
    { title: 'Share with your mechanic', art: 'qr',
        text: 'Share shows a QR code with the whole report as plain text. Any phone camera reads it.',
        note: '' },
    { title: 'The engine, per cylinder', art: 'cylinders',
        text: 'Engine shows one value at a time, chosen at the top: misfires, rough running and, on a petrol, the ignition angle. A bar for each of the car\'s cylinders, as many as its engine unit lists (a V8 bank by bank), the normal band shaded; the odd one is amber or red, and the line above names it. Beside it the knock control, the camshafts, lambda and the fuel rail.\n\nA diesel shows rough running and the rail with its own scale; glow plugs, DPF and AdBlue are in Service and in Exhaust. An electric car has no Engine page.',
        note: 'Read only while the Engine page is shown.' },
    { title: 'What the car must report', art: 'faults',
        text: 'Health reads the fault memories, the battery and the oil level over the head unit\'s diagnostic link, only while its screen is shown. Tyres, charge, temperatures, Check Control and the service list come from the car\'s own broadcasts.\n\nA car that does not send something shows it as --.',
        note: '' },
];

module.exports = { FAULTS, DEMO_FAULTS, setOnline, known, faultText, faultShort, INFO, TOPICS };
