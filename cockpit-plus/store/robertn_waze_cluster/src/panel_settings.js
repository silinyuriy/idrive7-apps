// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const fields = require('./panel_fields.js');
const { wideNav, wideTextEnd, scaleFactorOf, turnPadding } = require('./panel_layout_config.js');
const wideOffsets = ['wideTurnX','wideTurnY','wideEtaX','wideEtaY'];
const state = 'ST_OnlineApps_WazeClusterPanel';
const targets = {
    turn_card: ['turnCardNudgeX','turnCardNudgeY'],
    turn_card_text: ['turnCardTextOffsetX','turnCardNudgeY'],
    eta_pill: ['etaPillNudgeX','etaPillNudgeY'],
    gear_d: ['gearNudgeX','gearNudgeY'],
    cluster_all: ['clusterNudgeX','clusterNudgeY']
};
// Panel offsets fit inside the G30's clear centre. In the native view
// the two cards use local coordinates in the 1088x480 map.
const bounds = {
    turnCardNudgeX:[-96,96], turnCardNudgeY:[112,158], turnCardTextOffsetX:[-80,80],
    nativeTurnCardNudgeY:[-12,96],
    etaPillNudgeX:[-52,52], etaPillNudgeY:[-12,12], gearNudgeX:[-52,52], gearNudgeY:[-12,12],
    clusterNudgeX:[-12,12], clusterNudgeY:[-12,12]
};
function origin(k) { return k === 'turnCardNudgeY' ? 118 : 0; }
function extras(v) { return v.instruments && v.mapHostMode !== 'native'; }
function positionAvailable(v) {
    if (v.posTarget === 'gear_d') return extras(v) && v.gearDisplay !== 'off' && v.vehicle !== 'bev';
    if (v.posTarget === 'eta_pill') return v.clusterEtaPill;
    if (v.posTarget === 'cluster_all') return extras(v) || v.clusterTurnCard || v.clusterEtaPill;
    return v.clusterTurnCard;
}
function limits(v,k) {
    if (k === 'turnCardTextOffsetX') {
        const wide = v.mapHostMode === 'fullview_dials';
        if ((wide ? v.wideAlign : v.turnCardAlign) !== 'right') return bounds[k];
        const w = wide ? wideNav(v,true).rect.w : 0;
        const room = wide ? w-wideTextEnd(w) : turnPadding(scaleFactorOf(v.turnCardScale));
        return [bounds[k][0],Math.min(bounds[k][1],room-6)];
    }
    if (wideOffsets.includes(k)) return wideNav(v,k.startsWith('wideTurn'))[k.slice(-1)];
    if (v.mapHostMode === 'fullview_dials' && (k === 'clusterNudgeX' || k === 'clusterNudgeY')) {
        // Group travel ends when either visible card reaches an obstacle.
        // Leave the two individual positions intact on group reset.
        const axis=k.slice(-1), range=bounds[k].slice();
        for (const turn of [true,false]) {
            if (!(turn ? v.clusterTurnCard : v.clusterEtaPill)) continue;
            const nav=wideNav(Object.assign({},v,{clusterEtaPill:false}),turn), from=v[k]-nav['offset'+axis];
            range[0]=Math.max(range[0],nav[axis][0]+from);
            range[1]=Math.min(range[1],nav[axis][1]+from);
        }
        return range;
    }
    // BMW owns the area immediately to the left of D.
    return k === 'gearNudgeX' && v.gearDisplay === 'next_to_d' ? [0,52] : bounds[k];
}
// Fixed RHMI row count. Label and apply the same three positive stops,
// even when the remaining space is smaller than the usual 80 pixels.
function choices(k,v) {
    const f=fields[k];
    if (!f.fine) return f;
    const max=limits(v,k)[1];
    if (max===80) return f;
    const options=f.options.map(x=>x>0 ? Math.round(x*max/80) : x);
    return {options,labels:options.map(x=>signed(x)+' пикс.')};
}
function available(k,v,enabled) {
    const f = fields[k], extra = extras(v), tall = v.mapHostMode === 'fullview_dials' || v.mapHostMode === 'tall_panel';
    if (k === 'enablePanel') return !enabled;
    if (!enabled) return k === 'mapHostMode' || k === 'section';
    if (k === 'instruments') return v.mapHostMode !== 'native';
    if (k === 'nativeMapZoom') return !tall;
    if (k === 'mapBezelFeather') return tall;
    if (k === 'mapBezelFeatherCustomPx') return tall && v.mapBezelFeather === 'custom';
    if (k === 'posNote') return !positionAvailable(v);
    if (k.indexOf('assist') === 0) return !extra;
    if (k.indexOf('turnCard') === 0) return v.clusterTurnCard;
    if (k.indexOf('etaPill') === 0) return v.clusterEtaPill;
    if (k === 'belowSpeedPlate') return v.belowSpeedLine1 !== 'off' || v.belowSpeedLine2 !== 'off';
    if (k === 'iceChargeBar') return v.brakeIndicator !== 'off' && v.vehicle !== 'ice' && v.vehicle !== 'bev';
    if (k === 'gearDisplay') return v.vehicle !== 'bev';
    if (k === 'hvSocGauge' || k === 'evEffUnit') return v.vehicle !== 'ice';
    if (k === 'fuelEffUnit') return v.vehicle !== 'bev';
    if (f.group === 5 && k !== 'posTarget' && k !== 'resetAll') {
        if (!positionAvailable(v)) return false;
        if (['up','down','left','right'].includes(k)) {
            const axis = axes(v)[k === 'up' || k === 'down' ? 1 : 0];
            const range = limits(v,axis);
            return k === 'left' || k === 'up' ? v[axis] > range[0] : v[axis] < range[1];
        }
        return true;
    }
    return true;
}
// The 1088x480 stock map starts below the camera housing. Keep its Y
// adjustment separate so the panel's G30 offset does not move it down twice.
function axes(v) {
    if (v.mapHostMode === 'fullview_dials') {
        if (v.posTarget === 'turn_card') return ['wideTurnX','wideTurnY'];
        if (v.posTarget === 'turn_card_text') return ['turnCardTextOffsetX','wideTurnY'];
        if (v.posTarget === 'eta_pill') return ['wideEtaX','wideEtaY'];
    }
    const [x,y] = targets[v.posTarget];
    return [x, v.mapHostMode === 'native' && y === 'turnCardNudgeY' ? 'nativeTurnCardNudgeY' : y];
}
function signed(x) { return x > 0 ? '+' + x : String(x); }
function position(v, key) {
    const [x,y] = axes(v);
    if (key === 'limits') {
        const span = k => limits(v,k).map(signed).join('…');
        return 'Пределы   X ' + span(x) + '     Y ' + span(y);
    }
    return 'Смещение   X ' + signed(v[x]) + '     Y ' + signed(v[y]) + ' пикс.';
}
function validate(input) {
    const v = input || {}, out = {enabled:true, displayTarget:'cluster', demo:'off',
        // No right-hand carousel, including profiles saved before 1017.
        widgetTrip:false, widgetMedia:false, widgetTpms:false, smartAlerts:false};
    Object.keys(fields).forEach(k => {
        const f = fields[k];
        if (f.button || f.readOnly || k === 'section') return;
        out[k] = (f.options ? f.options.includes(v[k]) : typeof v[k] === 'boolean') ? v[k] : f.value;
    });
    // Separate the G30 alignment from the centre and native views.
    out.wideAlign = fields.turnCardAlign.options.includes(v.wideAlign) ? v.wideAlign : 'right';
    Object.keys(bounds).forEach(k => {
        const range = k.startsWith('clusterNudge') ? bounds[k] : limits(out,k);
        out[k] = Number.isInteger(v[k]) ? Math.max(range[0], Math.min(range[1], v[k])) :
            origin(k);
    });
    // Retain the selected step category across upgrades. The old
    // narrow-mode offsets stay local to those modes.
    if (v.posStep === '2') out.posStep = '1';
    if (v.posStep === '30') out.posStep = '80';
    for (const k of wideOffsets) out[k] = Number.isInteger(v[k]) ? v[k] : 0;
    if (out.mapHostMode === 'fullview_dials') {
        for (const turn of [true,false]) {
            const name = turn ? 'wideTurn' : 'wideEta';
            const nav = wideNav(out,turn);
            out[name+'X'] = nav.offsetX;
            out[name+'Y'] = nav.offsetY;
        }
    }
    return out;
}
function feather(v) {
    // Mode 4 reserves 1 for the solid wide bezel. Custom 84 is still a fade.
    if (v.mapHostMode === 'fullview_dials' && v.mapBezelFeather === 'wide') return 1;
    return {standard:52, wide:84, tight:36, custom:v.mapBezelFeatherCustomPx}[v.mapBezelFeather];
}
function move(v, key) {
    const delta = {}, on = axes(v);
    if (key === 'originalTurn' || key === 'g30Turn') {
        const g30 = key === 'g30Turn';
        return { clusterTurnCard:true, turnCardScale:'standard', turnCardTriggerM:g30 ? 'always' : '350',
            wideAlign:g30 ? 'right' : 'auto_fit', turnCardAlign:g30 ? 'route_center' : 'auto_fit', turnCardPlate:g30 ? 'glass' : 'glass_light',
            wideTurnX:0, wideTurnY:0, turnCardTextOffsetX:0, turnCardNudgeX:0, nativeTurnCardNudgeY:0, turnCardNudgeY:118 };
    }
    if (key === 'reset' || key === 'resetAll') {
        (key === 'reset' ? on : Object.keys(bounds).concat(wideOffsets)).forEach(k => { delta[k] = origin(k); });
    } else if (['up','down','left','right'].includes(key)) {
        const axis = on[key === 'left' || key === 'right' ? 0 : 1];
        const [min,max] = limits(v,axis);
        const dir = key === 'up' || key === 'left' ? -1 : 1;
        delta[axis] = Math.max(min, Math.min(max, v[axis] + dir * Number(v.posStep)));
    }
    return delta;
}

class PanelMenu {
    constructor(app, rhmi) {
        this.app = app;
        this.panel = app._panel;
        this.section = 0;
        this.page = rhmi.getByName(state);
        this.page.on('visible', e => {
            const on = !!e && [1, '1', true, 'true'].includes(e.visible);
            app._pageVisible('panel', on);
            if (on) this.render();
        });
        app._bind('wocPanelSettings', () => {
            this.render();
            Promise.resolve(rhmi.openState(state)).catch(() => this.panel._state('unavailable'));
        });
        Object.keys(fields).forEach(k => {
            const f = fields[k], n = 'panel_' + k;
            const c = app._components[n] = rhmi.getByName(n);
            if (f.readOnly) return;
            if (f.options) {
                c.on('action', e => {
                    const row = e && (typeof e.row === 'number' || typeof e.row === 'string' && /^\d+$/.test(e.row)) ? Number(e.row) : -1;
                    delete app._written['cell:' + n + ':SelectedItem'];
                    if ((f.group !== -1 && f.group !== this.section) || !available(k,this.panel.values,this.panel.enabled())) return;
                    if (f.fine && row === f.options.length) {
                        this.section = 5;
                        this.panel.configure({posTarget:'turn_card_text'});
                        return this.render();
                    }
                    if (!Number.isInteger(row) || row < 0 || row >= f.options.length) return this.render();
                    if (k === 'section') this.section = row;
                    else {
                        const wide = k === 'turnCardAlign' && this.panel.values.mapHostMode === 'fullview_dials';
                        const delta = { [wide ? 'wideAlign' : k]:choices(k,this.panel.values).options[row] };
                        // Re-selecting the right edge is also a way to undo
                        // independent horizontal offsets without losing Y.
                        if (wide && delta.wideAlign === 'right')
                            Object.assign(delta,{wideTurnX:0,wideEtaX:0,clusterNudgeX:0,turnCardTextOffsetX:0});
                        if (k === 'mapBezelFeatherCustomPx') delta.mapBezelFeather = 'custom';
                        if (k === 'mapHostMode') {
                            this.panel.configure(delta, true);
                            app._reportVisibilityStatus(app._visible);
                        } else this.panel.configure(delta);
                    }
                    this.render();
                });
            } else app._bind(n, () => {
                delete app._written['selected:' + n];
                if ((k !== 'enablePanel' && f.group !== this.section) || !available(k,this.panel.values,this.panel.enabled())) return;
                if (k === 'enablePanel') {
                    this.panel.setEnabled(true);
                    app._reportVisibilityStatus(app._visible);
                    return this.render();
                }
                if (k.indexOf('assist') === 0) {
                    if (this.panel.values.mapHostMode === 'native') this.section = 1;
                    else this.panel.configure({instruments:true});
                    return this.render();
                }
                if (k === 'posNote' && this.panel.values.posTarget === 'gear_d')
                    this.section = extras(this.panel.values) && this.panel.values.vehicle !== 'bev' ? 2 : 1;
                else if (f.jump !== undefined) this.section = f.jump;
                else this.panel.configure(f.button ? move(this.panel.values, k) : { [k]:!this.panel.values[k] });
                this.render();
            });
        });
    }
    render() {
        const app = this.app, v = this.panel.values;
        Object.keys(fields).forEach(k => {
            const f = fields[k], n = 'panel_' + k;
            const shown = (f.group === -1 || f.group === this.section || k === 'enablePanel') && available(k,v,this.panel.enabled());
            app._setVisibleComp(n, shown);
            if (!shown) return;
            if (f.options) {
                app._writeCell(n, 'HeaderText', f.label, 'Text');
                const list = choices(k,v);
                list.labels.forEach((s,i) => app._writeCell(n,'ItemText',s,'Text',i));
                const value = k === 'turnCardAlign' && v.mapHostMode === 'fullview_dials' ? v.wideAlign : v[k];
                let index = k === 'section' ? this.section : list.options.indexOf(value);
                if (f.fine) {
                    const caption = index < 0 ? signed(v[k]) + ' пикс. · изменить…' : 'Точная настройка…';
                    app._writeCell(n, 'ItemText', caption, 'Text', f.options.length);
                    if (index < 0) index = f.options.length;
                }
                app._writeCell(n,'SelectedItem', index,'UInt');
            } else if (f.status) {
                app._write(n, position(v,k));
            } else if (f.readOnly) {
                app._write(n,f.label);
                app._setEnabled(n,false);
                app._setSelected(n,!!this.panel.charging);
            } else {
                const text = k.indexOf('assist') === 0 && v.mapHostMode === 'native' ?
                    'Выбрать вид карты с показаниями' : k === 'posNote' && v.posTarget === 'gear_d' ?
                    (extras(v) && v.vehicle !== 'bev' ? 'Выбрать показ передачи' : 'Перейти к настройкам карты') : f.label;
                app._write(n,text);
                if (!f.button) app._setSelected(n,v[k]);
            }
        });
    }
}
module.exports = { fields, available, validate, feather, move, PanelMenu };
