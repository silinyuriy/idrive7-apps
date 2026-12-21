// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const fields = require('./panel_fields.js');
const state = 'ST_OnlineApps_WazeClusterPanel';
const targets = {
    turn_card: ['turnCardNudgeX','turnCardNudgeY'],
    turn_card_text: ['turnCardTextOffsetX'],
    eta_pill: ['etaPillNudgeX','etaPillNudgeY'],
    speed_overlay: ['speedOverlayNudgeX','speedOverlayNudgeY'],
    gear_d: ['gearNudgeX','gearNudgeY'],
    cluster_all: ['clusterNudgeX','clusterNudgeY']
};
// Never move trip information back onto the map, speed over the central
// guidance, or bottom trip data over the BMW gear and distance readouts.
const bounds = {
    turnCardNudgeX: [-140,140], turnCardNudgeY:[-18,204], turnCardTextOffsetX:[-80,80],
    etaPillNudgeX:[-80,80], etaPillNudgeY:[-2,24], speedOverlayNudgeX:[-58,48],
    speedOverlayNudgeY:[-76,30], gearNudgeX:[-120,120], gearNudgeY:[-40,60],
    clusterNudgeX:[-12,12], clusterNudgeY:[-12,12]
};
function validate(input) {
    const v = input || {}, out = {enabled:true, displayTarget:'cluster', demo:'off'};
    Object.keys(fields).forEach(k => {
        const f = fields[k];
        if (f.button || k === 'section') return;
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
    const delta = {}, on = targets[v.posTarget];
    if (key === 'reset') on.forEach(k => { delta[k] = validate()[k]; });
    else {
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
            if (f.options) {
                c.on('action', e => {
                    const row = e && (typeof e.row === 'number' || typeof e.row === 'string' && /^\d+$/.test(e.row)) ? Number(e.row) : -1;
                    if (!Number.isInteger(row) || row < 0 || row >= f.options.length) return;
                    delete app._written['cell:' + n + ':SelectedItem'];
                    if (k === 'section') this.section = row;
                    else {
                        const delta = { [k]:f.options[row] };
                        if (k === 'mapBezelFeatherCustomPx') delta.mapBezelFeather = 'custom';
                        if (k === 'mapHostMode' && row === 0 && this.panel.values.clusterSpeedOverlay === 'off') delta.clusterSpeedOverlay = 'auto';
                        if (k === 'clusterSpeedOverlay' && delta[k] === 'off') delta.mapHostMode = 'center_panel';
                        if (k === 'mapHostMode') {
                            // The top-level switch is the shortcut for stock vs last custom
                            // mode. Keep the last custom layout when returning control to BMW.
                            if (delta[k] === 'native') this.panel.setEnabled(false);
                            else this.panel.configure(delta, true);
                            app._reportVisibilityStatus(app._visible);
                        } else this.panel.configure(delta);
                    }
                    this.render();
                });
            } else app._bind(n, () => {
                delete app._written['selected:' + n];
                this.panel.configure(f.button ? move(this.panel.values, k) : { [k]:!this.panel.values[k] });
                this.render();
            });
        });
    }
    render() {
        const app = this.app, v = this.panel.values;
        Object.keys(fields).forEach(k => {
            const f = fields[k], n = 'panel_' + k;
            const shown = (f.group === -1 || f.group === this.section) &&
                !(v.posTarget === 'turn_card_text' && (k === 'up' || k === 'down'));
            app._setVisibleComp(n, shown);
            if (!shown) return;
            if (f.options) {
                app._writeCell(n, 'HeaderText', f.label, 'Text');
                f.labels.forEach((s,i) => app._writeCell(n,'ItemText',s,'Text',i));
                const value = k === 'mapHostMode' && !this.panel.enabled() ? 'native' : v[k];
                app._writeCell(n,'SelectedItem', k === 'section' ? this.section : f.options.indexOf(value),'UInt');
            } else {
                app._write(n,f.label);
                if (!f.button) app._setSelected(n,v[k]);
            }
        });
    }
}
module.exports = { fields, validate, feather, move, PanelMenu };
