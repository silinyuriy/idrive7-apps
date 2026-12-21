// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const fields = require('./panel_fields.js');
const state = 'ST_OnlineApps_WazeClusterPanel';
const targets = {
    turn_card: ['turnCardNudgeX','turnCardNudgeY'],
    turn_card_text: ['turnCardTextOffsetX','turnCardNudgeY'],
    eta_pill: ['etaPillNudgeX','etaPillNudgeY'],
    speed_overlay: ['speedOverlayNudgeX','speedOverlayNudgeY'],
    gear_d: ['gearNudgeX','gearNudgeY'],
    cluster_all: ['clusterNudgeX','clusterNudgeY']
};
// Original layout editor ranges. The renderer additionally clips to the
// available surface (e.g. the trip row below the G30 divider).
const bounds = {
    turnCardNudgeX:[-520,520], turnCardNudgeY:[-18,500], turnCardTextOffsetX:[-80,80],
    nativeTurnCardNudgeY:[-18,500],
    etaPillNudgeX:[-520,520], etaPillNudgeY:[-560,60], speedOverlayNudgeX:[-300,960],
    speedOverlayNudgeY:[-300,220], gearNudgeX:[-300,960], gearNudgeY:[-360,220],
    clusterNudgeX:[-12,12], clusterNudgeY:[-12,12]
};
// The 1088x480 stock map starts below the camera housing. Keep its Y
// adjustment separate so the panel's G30 offset does not move it down twice.
function axes(v) {
    const [x,y] = targets[v.posTarget];
    return [x, v.mapHostMode === 'native' && y === 'turnCardNudgeY' ? 'nativeTurnCardNudgeY' : y];
}
function signed(x) { return x > 0 ? '+' + x : String(x); }
function position(v, key) {
    const [x,y] = axes(v);
    if (key === 'limits') {
        const span = k => bounds[k].map(signed).join('…');
        return 'Пределы   X ' + span(x) + '     Y ' + span(y);
    }
    return 'Смещение   X ' + signed(v[x]) + '     Y ' + signed(v[y]) + ' пикс.';
}
function validate(input) {
    const v = input || {}, out = {enabled:true, displayTarget:'cluster', demo:'off'};
    Object.keys(fields).forEach(k => {
        const f = fields[k];
        if (f.button || f.readOnly || k === 'section') return;
        out[k] = (f.options ? f.options.includes(v[k]) : typeof v[k] === 'boolean') ? v[k] : f.value;
    });
    Object.keys(bounds).forEach(k => {
        out[k] = Number.isInteger(v[k]) ? Math.max(bounds[k][0], Math.min(bounds[k][1], v[k])) :
            k === 'turnCardNudgeY' ? 118 : 0;
    });
    return out;
}
function feather(v) {
    return {standard:52, wide:84, tight:36, custom:v.mapBezelFeatherCustomPx}[v.mapBezelFeather];
}
function move(v, key) {
    const delta = {}, on = axes(v);
    if (key === 'originalTurn' || key === 'g30Turn') {
        const g30 = key === 'g30Turn';
        return { clusterTurnCard:true, turnCardScale:'standard', turnCardTriggerM:g30 ? 'always' : '350',
            turnCardAlign:g30 ? 'route_center' : 'auto_fit', turnCardPlate:g30 ? 'glass' : 'glass_light',
            turnCardTextOffsetX:0, turnCardNudgeX:0, nativeTurnCardNudgeY:0, turnCardNudgeY:g30 ? 118 : 0 };
    }
    if (key === 'reset' || key === 'resetAll') {
        (key === 'reset' ? on : Object.keys(bounds)).forEach(k => { delta[k] = 0; });
    } else if (['up','down','left','right'].includes(key)) {
        const axis = on[key === 'left' || key === 'right' ? 0 : 1];
        if (axis) delta[axis] = v[axis] + (key === 'up' || key === 'left' ? -1 : 1) * Number(v.posStep);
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
                    if (f.group !== -1 && f.group !== this.section) return;
                    if (f.fine && row === f.options.length) {
                        this.section = 6;
                        this.panel.configure({posTarget:'turn_card_text'});
                        return this.render();
                    }
                    if (!Number.isInteger(row) || row < 0 || row >= f.options.length) return this.render();
                    if (k === 'section') this.section = row;
                    else {
                        const delta = { [k]:f.options[row] };
                        if (k === 'mapBezelFeatherCustomPx') delta.mapBezelFeather = 'custom';
                        if (k === 'mapHostMode' && row === 0 && this.panel.values.clusterSpeedOverlay === 'off') delta.clusterSpeedOverlay = 'auto';
                        if (k === 'clusterSpeedOverlay' && delta[k] === 'off' && this.panel.values.mapHostMode === 'fullview_dials') delta.mapHostMode = 'center_panel';
                        if (k === 'mapHostMode') {
                            this.panel.configure(delta, true);
                            app._reportVisibilityStatus(app._visible);
                        } else this.panel.configure(delta);
                    }
                    this.render();
                });
            } else app._bind(n, () => {
                delete app._written['selected:' + n];
                if (f.group !== this.section) return;
                if (f.jump !== undefined) this.section = f.jump;
                else this.panel.configure(f.button ? move(this.panel.values, k) : { [k]:!this.panel.values[k] });
                this.render();
            });
        });
    }
    render() {
        const app = this.app, v = this.panel.values;
        Object.keys(fields).forEach(k => {
            const f = fields[k], n = 'panel_' + k;
            const shown = f.group === -1 || f.group === this.section;
            app._setVisibleComp(n, shown);
            if (!shown) return;
            if (f.options) {
                app._writeCell(n, 'HeaderText', f.label, 'Text');
                f.labels.forEach((s,i) => app._writeCell(n,'ItemText',s,'Text',i));
                let index = k === 'section' ? this.section : f.options.indexOf(v[k]);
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
                app._write(n,f.label);
                if (!f.button) app._setSelected(n,v[k]);
            }
        });
    }
}
module.exports = { fields, validate, feather, move, PanelMenu };
