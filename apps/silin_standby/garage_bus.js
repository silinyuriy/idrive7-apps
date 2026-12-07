'use strict';
/*
 * bus.js - Paget96 Garage: the values the car pushes to the head unit by itself (SOME/IP notifications), read with no
 * request to any control unit. They arrive as fast as the car sends them and cost almost nothing, so every Garage app
 * takes a value from here first and asks a control unit only for what the car does not push (F109).
 *
 *   const bus = Bus.start(ctx, log, ['pedal', 'boost', 'gLat']);   // subscribes only the interfaces those need
 *   bus.get('pedal')      -> the value in its unit, or null (not sent, a "no value" code, or older than FRESH_MS)
 *   bus.age('pedal')      -> ms since the car last sent it, or null
 *   bus.onChange(fn)      -> fn(id, value) on every new value, for gauges that redraw at once instead of polling
 *
 * Each signal: iface, field, member, a decoder from the raw number (null = no value). Boost and tyre pressures come in
 * the car's own pressure unit (Vehicle.statusNewCurrentUnitsStatusExt), turned into bar here.
 */
const FRESH_MS = 2000;
const G0 = 9.80665;
const IF = {
    cds: 'de.bmw.infotainment.vehicle.CDS', cds2: 'de.bmw.infotainment.vehicle.CDS2',
    fes: 'de.bmw.infotainment.drivingexcitement.FES', pedal: 'de.bmw.powertrain.AcceleratorPedal',
    steer: 'de.bmw.chassis.SteeringAngle', env: 'de.bmw.infrastructure.EnvironmentalInformation',
    vehicle: 'de.bmw.infotainment.vehicle.Vehicle',
};
const PRESS = { 1: 'BAR', 2: 'KPA', 3: 'PSI', BAR: 'BAR', KPA: 'KPA', PSI: 'PSI' };
const unit = { press: null };
const num = (x) => (typeof x === 'string' && /^\d+$/.test(x) ? Number(x) : x);
const within = (v, lo, hi) => (v >= lo && v <= hi ? v : null);

const SIGNALS = {
    rpm: [IF.cds, 'statusEngineSpeed2', 'actualValueRPMEngineCrankshaft', (r) => (r === 65535 ? null : r * 0.25)],
    torque: [IF.fes, 'statusActualValueTorque2', 'actualValueTorqueCrankshaft', (r) => (r >= 4095 ? null : r * 0.5 - 1023.5)],
    boost: [IF.fes, 'statusSwitchDriveDynamicSport2', 'displayBoostPressure',
        (r) => (r === 255 ? null : within(unit.press === 'PSI' ? r * 0.1 / 14.5038 : r * 0.01, -1, 4))],
    pedal: [IF.pedal, 'AngleAcceleratorPedal', 'actualValueAngleAcceleratorPedal', (r) => within(r * 0.025, -2, 102)],
    gLong: [IF.cds2, 'statusLongitudinalAccelerationMassCenter', 'longitudinalAccelerationCentreOfGravity', (r) => (r === 65535 ? null : (r * 0.002 - 65) / G0)],
    gLat: [IF.cds2, 'statusLateralAccelerationMassCenter', 'lateralAccelerationCentreOfGravity', (r) => (r === 65535 ? null : (r * 0.002 - 65) / G0)],
    steer: [IF.steer, 'ActualSteeringAngleDriver', 'actualValueSteeringAngleDriver', (r) => within((r >= 32768 ? r - 65536 : r) * 0.04395, -900, 900)],
    outside: [IF.env, 'ExteriorTemperature', 'temperatureExterior', (r) => (r === 255 ? null : r * 0.5 - 40)],
};

function start(ctx, log, ids) {
    const val = {}, at = {}, listeners = [];
    const want = (ids || Object.keys(SIGNALS)).filter((id) => SIGNALS[id]);
    const byIface = {};
    want.forEach((id) => {
        const s = SIGNALS[id], h = byIface[s[0]] || (byIface[s[0]] = {});
        const prev = h[s[1]];
        h[s[1]] = (v) => {
            if (prev) prev(v);
            const r = v && typeof v === 'object' ? num(v[s[2]]) : undefined;
            const x = typeof r === 'number' ? s[3](r) : null;
            const t = Date.now();
            val[id] = typeof x === 'number' && isFinite(x) ? x : null; at[id] = t;
            if (val[id] !== null) listeners.forEach((fn) => { try { fn(id, val[id]); } catch (e) { /* a listener's own trouble */ } });
        };
    });
    const watch = ctx && ctx.signals && ctx.signals.watch;
    if (watch) {
        if (want.indexOf('boost') >= 0) {
            byIface[IF.vehicle] = { statusNewCurrentUnitsStatusExt: (v) => { unit.press = PRESS[v && v.unitOfMeasurementAirPressure] || null; } };
        }
        Object.keys(byIface).forEach((i) => {
            Promise.resolve(ctx.signals.watch(i, '1', byIface[i], log))
                .then((s) => { if (log && s && s.error) log.warn('bus ' + i.split('.').pop() + ': ' + s.error); })
                .catch((e) => { if (log) log.warn('bus ' + i.split('.').pop() + ': ' + e); });
        });
    }
    const fresh = (id) => (at[id] && Date.now() - at[id] <= FRESH_MS ? val[id] : null);
    return {
        get: (id) => { const v = fresh(id); return v === undefined ? null : v; },
        age: (id) => (at[id] ? Date.now() - at[id] : null),
        onChange: (fn) => { listeners.push(fn); },
    };
}

module.exports = { start, SIGNALS, FRESH_MS, unit };
