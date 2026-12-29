// SPDX-License-Identifier: GPL-3.0-only
// Hyperionism/idrive7-cockpit-plus 0.9.29, panel adaptation. See NOTICE-Panel.txt.
'use strict';
/**
 * layout_config.js - Adjustable cluster overlay geometry & trigger configuration.
 *
 * Right-wing widget geometry (`right_widget`) is intentionally excluded from manual
 * override to preserve chyiz v0.9.3's calibrated KOMBI4 right-wing homography mask.
 * All other cluster overlays (top-center iOS turn card, ETA pill, frameless speed,
 * below_speed, corner vitals, brake rail, gear badge, cabin temp, HV SoC gauge) support
 * manual coordinates via this file
 * and native iDrive RHMI nudge settings.
 *
 * Strict Node 8.16.2 (ES2017): no optional chaining, no ??, no dependencies.
 */

const LOCKED_WIDGETS = {
    right_widget: true,
    right_media: true,
    right_trip: true,
    right_tpms: true,
    right_charging: true,
};

const LEGACY_ALIASES = {
    metrics_left: 'below_speed',
    corner_oil_coolant: 'corner_left',
};

const DEFAULT_LAYOUT = {
    guidance_turn_card: {
        enabled: true,
        x: 760,
        y: 18,
        w: 400,
        h: 96,
        autoTriggerDistanceMeters: 350,
        dismissDelaySeconds: 2.5,
    },
    eta_pill: {
        enabled: true,
        x: 370,
        y: 453,
        w: 356,
        h: 50,
    },
    speed: {
        enabled: true,
        x: 334,
        y: 318,
        w: 296,
        h: 108,
        fontSize: 84,
        showUnit: true,
    },
    below_speed: {
        enabled: true,
        x: 392,
        y: 445,
        w: 214,
        h: 84,
    },
    corner_left: {
        enabled: true,
        x: 8,
        y: 643,
        w: 116,
        h: 66,
    },
    corner_right: {
        enabled: true,
        x: 1816,
        y: 646,
        w: 98,
        h: 66,
    },
    brake_rail: {
        enabled: true,
        x: 1280,
        y: 609,
        w: 296,
        h: 31,
    },
    gear_d: {
        enabled: true,
        x: 1461,
        y: 650,
        w: 26,
        h: 56,
    },
    gear_badge: {
        enabled: true,
        x: 460,
        y: 472,
        w: 76,
        h: 40,
    },
    cabin_temp: {
        enabled: true,
        x: 1488,
        y: 654,
        w: 51,
        h: 50,
    },
    hv_soc_gauge: {
        enabled: true,
        x: 1796,
        y: 452,
        w: 92,
        h: 56,
    },
};

function clampNum(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
}

function cloneLayoutDefaults() {
    const out = {};
    const keys = Object.keys(DEFAULT_LAYOUT);
    for (let i = 0; i < keys.length; i++) {
        out[keys[i]] = Object.assign({}, DEFAULT_LAYOUT[keys[i]]);
    }
    return out;
}

function mergeExternalLayout(extRaw) {
    const merged = cloneLayoutDefaults();
    if (!extRaw || typeof extRaw !== 'object') return { widgets: merged, customKeys: {} };
    const src = extRaw.widgets && typeof extRaw.widgets === 'object' ? extRaw.widgets : extRaw;
    const customKeys = {};
    const names = Object.keys(src);
    for (let i = 0; i < names.length; i++) {
        const rawKey = names[i];
        if (LOCKED_WIDGETS[rawKey]) continue;
        const canon = LEGACY_ALIASES[rawKey] || rawKey;
        if (LOCKED_WIDGETS[canon] || !merged[canon]) continue;
        const patch = src[rawKey];
        if (!patch || typeof patch !== 'object') continue;
        const target = merged[canon];
        if (typeof patch.enabled === 'boolean') target.enabled = patch.enabled;
        if (typeof patch.x === 'number' && isFinite(patch.x)) {
            target.x = Math.round(patch.x);
            customKeys[canon] = true;
        }
        if (typeof patch.y === 'number' && isFinite(patch.y)) {
            target.y = Math.round(patch.y);
            customKeys[canon] = true;
        }
        if (typeof patch.w === 'number' && isFinite(patch.w) && patch.w >= 24 && patch.w <= 1200) {
            target.w = Math.round(patch.w);
        }
        if (typeof patch.h === 'number' && isFinite(patch.h) && patch.h >= 24 && patch.h <= 480) {
            target.h = Math.round(patch.h);
        }
        if (canon === 'speed') {
            if (typeof patch.fontSize === 'number' && isFinite(patch.fontSize)) {
                target.fontSize = clampNum(Math.round(patch.fontSize), 36, 112);
            }
            if (typeof patch.showUnit === 'boolean') target.showUnit = patch.showUnit;
        }
        if (canon === 'guidance_turn_card') {
            if (typeof patch.autoTriggerDistanceMeters === 'number' && isFinite(patch.autoTriggerDistanceMeters)) {
                target.autoTriggerDistanceMeters = Math.max(0, Math.round(patch.autoTriggerDistanceMeters));
            }
            if (typeof patch.dismissDelaySeconds === 'number' && isFinite(patch.dismissDelaySeconds)) {
                target.dismissDelaySeconds = clampNum(patch.dismissDelaySeconds, 0, 15);
            }
        }
    }
    return { widgets: merged, customKeys };
}

function resolveWidgetRect(layoutState, name, fallbackRect, nudgeX, nudgeY, defaultBounds) {
    if (LOCKED_WIDGETS[name]) {
        return {
            x: clampNum(fallbackRect.x + (nudgeX || 0), defaultBounds.minX, defaultBounds.maxX),
            y: clampNum(fallbackRect.y + (nudgeY || 0), defaultBounds.minY, defaultBounds.maxY),
            w: fallbackRect.w,
            h: fallbackRect.h,
        };
    }
    const isCustom = Boolean(layoutState && layoutState.customKeys && layoutState.customKeys[name]);
    const wSpec = (isCustom && layoutState && layoutState.widgets && layoutState.widgets[name]) || fallbackRect;
    const nx = typeof nudgeX === 'number' && isFinite(nudgeX) ? nudgeX : 0;
    const ny = typeof nudgeY === 'number' && isFinite(nudgeY) ? nudgeY : 0;
    const w = wSpec.w || fallbackRect.w;
    const h = wSpec.h || fallbackRect.h;
    const rawX = (typeof wSpec.x === 'number' ? wSpec.x : fallbackRect.x) + nx;
    const rawY = (typeof wSpec.y === 'number' ? wSpec.y : fallbackRect.y) + ny;
    if (isCustom || !defaultBounds) {
        return {
            x: clampNum(rawX, 0, Math.max(0, 1920 - w)),
            y: clampNum(rawY, 0, Math.max(0, 720 - h)),
            w,
            h,
        };
    }
    return {
        x: clampNum(rawX, defaultBounds.minX, defaultBounds.maxX),
        y: clampNum(rawY, defaultBounds.minY, defaultBounds.maxY),
        w,
        h,
    };
}


function scaleFactorOf(v) {
    if (v === 'compact') return 0.85;
    if (v === 'large') return 1.15;
    if (v === 'xlarge') return 1.30;
    return 1.0;
}

// Keep RHMI, persisted offsets and the actual panel quads in the same
// coordinate system. The BMW underline on the G30 ends at y=404. The
// lower status strip, including Check Control, starts below the map.
function wideNav(s, turn) {
    // When moving a card, also stop at the edge of the other card.
    // On profile/size changes resolve the turn first, then the trip.
    if (!s.clusterTurnCard || !s.clusterEtaPill) return wideSlot(s,turn);
    const top = wideSlot(s,true);
    const bottom = wideSlot(s,false,top.rect);
    return turn ? wideSlot(s,true,bottom.rect) : bottom;
}

// G30 photo: both rows overshot the h by 30 photo pixels (the 77 px zero was 184 px).
// Move the common ink edge left by 13 panel pixels. Account for the left stop
// on larger cards, while keeping user nudges relative to this position.
function wideOrigin(w) { return Math.max(386,589-Math.round(w/2)); }
function wideTextEnd(w) { return 694-wideOrigin(w); }
function turnPadding(sc) { return Math.max(10,Math.round(14*sc)); }

function wideSlot(s, turn, other) {
    const scale = scaleFactorOf(turn ? s.turnCardScale : s.etaPillScale);
    // Keep even the largest size movable through the space between dials.
    // The painter fits the labels to the available width.
    const w = turn ? Math.min(412, Math.round(400*scale)) :
        Math.min(410, Math.round(356*scale));
    // Trim only vertical padding on large trip plates. Keep the full label
    // scale and 400+ px of lateral adjustment above the GPS pointer.
    const h = turn ? Math.round(96*scale) : Math.min(57, Math.round(50*scale));
    const prefix = turn ? 'wideTurn' : 'wideEta';
    const baseX = wideOrigin(w);
    const baseY = turn ? 314 - h : Math.min(417, 472 - h);
    const ox = baseX + (s.clusterNudgeX || 0), oy = baseY + (s.clusterNudgeY || 0);
    const minX = 386, maxX = 1408 - w, minY = 166, maxY = 530 - h;
    const requestedX = clampNum(ox + (s[prefix+'X'] || 0), minX, maxX);
    const requestedY = clampNum(oy + (s[prefix+'Y'] || 0), minY, maxY);
    // Convert physical keep-out areas (right/bottom exclusive) into
    // forbidden top-left positions for the selected size. Preserve the
    // lower route corridor and the factory gear and speed-limit displays.
    const avoid = [];
    function reserve(left, top, right, bottom) {
        avoid.push([left-w+1, top-h+1, right-1, bottom-1]);
    }
    reserve(292,318,740,414);    // BMW speed digits, units and underline
    reserve(1200,298,1612,430);  // right dial and gear
    reserve(892,472,1028,595);   // phone position pointer
    if (other) reserve(other.x-2,other.y-2,other.x+other.w+2,other.y+other.h+2);
    const inside = (x,y) => avoid.some(([l,t,r,b]) => x>=l && x<=r && y>=t && y<=b);
    let x=requestedX, y=requestedY;
    if (inside(x,y)) {
        // A changed scale, a group nudge or a restored profile may now
        // overlap a gauge. Find the nearest free point on obstacle edges.
        const xs=[x], ys=[y];
        for (const [l,t,r,b] of avoid) {
            xs.push(l-1,r+1);
            ys.push(t-1,b+1);
        }
        let best=Infinity;
        for (const px of xs) for (const py of ys) {
            if (px<minX || px>maxX || py<minY || py>maxY || inside(px,py)) continue;
            const score=(px-requestedX)**2 + (py-requestedY)**2;
            if (score<best) { best=score; x=px; y=py; }
        }
    }
    // A one-pixel step never jumps over a readout. RHMI uses exactly
    // the same reachable interval as the renderer for each axis.
    let left=minX, right=maxX, top=minY, bottom=maxY;
    for (const [l,t,r,b] of avoid) {
        if (y>=t && y<=b) {
            if (x>r) left=Math.max(left,r+1);
            if (x<l) right=Math.min(right,l-1);
        }
        if (x>=l && x<=r) {
            if (y>b) top=Math.max(top,b+1);
            if (y<t) bottom=Math.min(bottom,t-1);
        }
    }
    return {rect:{x,y,w,h}, X:[left-ox,right-ox], Y:[top-oy,bottom-oy],
        offsetX:x-ox, offsetY:y-oy};
}

// Trip and manoeuvre positions belong to the driver. Place only the
// optional readings in the remaining space below the speed display.
function readingSlot(s, rect, occupied) {
    if (s.mapHostMode !== 'fullview_dials' || s.tallPanel) return rect;
    const avoid = [];
    if (s.clusterEtaPill) avoid.push(wideNav(s,false).rect);
    if (s.clusterTurnCard) avoid.push(wideNav(s,true).rect);
    if (occupied) avoid.push(occupied);
    const fits = (x,y,w,h) => x>=386 && x+w<=892 && y>=427 && y+h<=532 &&
        avoid.every(r => x+w+2<=r.x || r.x+r.w+2<=x || y+h+2<=r.y || r.y+r.h+2<=y);
    if (fits(rect.x,rect.y,rect.w,rect.h)) return rect;
    // Use smaller lettering when vertical space is limited.
    const h = Math.min(rect.h,56);
    const xs=[rect.x,386,892-rect.w], ys=[rect.y,532-h,427];
    for (const r of avoid) {
        xs.push(r.x+r.w+2,r.x-rect.w-2);
        ys.push(r.y+r.h+2,r.y-h-2);
    }
    let best=null, score=Infinity;
    for (const x of xs) for (const y of ys) {
        if (!fits(x,y,rect.w,h)) continue;
        const cost=(x-rect.x)**2 + (y-rect.y)**2;
        if (cost<score) { best={x,y,w:rect.w,h}; score=cost; }
    }
    return best;
}

module.exports = { wideTextEnd, turnPadding, readingSlot, mergeExternalLayout, resolveWidgetRect, scaleFactorOf, wideNav };
