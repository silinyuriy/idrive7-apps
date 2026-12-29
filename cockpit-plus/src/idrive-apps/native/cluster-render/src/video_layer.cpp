/* SPDX-License-Identifier: GPL-3.0-or-later
 * Copyright (C) 2026 Robert Nisipeanu */
#include "video_layer.h"

#include <algorithm>

#include <cstdio>
#include <cstring>

#include "block_pack.h"
#include "yuv_atlas.h"

namespace crs {

using crk::PixelRect;
using crk::UploadPlan;

/* An edge quad (VideoEdge): rgb_at(x) is the picture's colour at x on row
 * u_edge.x (a pixel centre), as its own shader draws it; d, the distance
 * past the rect, runs from u_edge.y at the quad's top to u_edge.z at its
 * bottom (negative: inside, where the picture fades into the edge over
 * u_edge.w px); u_look is dim and the blur's sigma in the frame's pixels:
 * nine taps sigma / 2 apart. The two differ in rgb_at only. */

/* yuv_atlas.cpp's colour at a point of the row */
const char *const kEdgeAtlasFragmentShader = R"(#version 100
precision highp float;
uniform sampler2D u_image;
uniform vec2 u_size;
uniform vec4 u_edge;
uniform vec2 u_look;
uniform float u_opacity;
varying vec2 v_uv;
vec3 rgb_at(float px, float inv_x, float ly_uv, float cy_uv, float xmax, float cmax) {
    float lx = clamp(px, 0.5, xmax);
    float cx = clamp(lx * 0.5 + 0.25, 0.5, cmax) * inv_x;
    float y = texture2D(u_image, vec2(lx * inv_x, ly_uv)).r;
    float u = texture2D(u_image, vec2(cx, cy_uv)).r - 128.0 / 255.0;
    float v = texture2D(u_image, vec2(0.5 + cx, cy_uv)).r - 128.0 / 255.0;
    return clamp(vec3(y + 1.402 * v, y - 0.344136 * u - 0.714136 * v, y + 1.772 * u), 0.0, 1.0);
}
void main() {
    float d = mix(u_edge.y, u_edge.z, v_uv.y);
    float x = v_uv.x * u_size.x;
    float s = u_look.y;
    vec2 inv = 1.0 / vec2(u_size.x, u_size.y * 1.5);
    float ly_uv = u_edge.x * inv.y;
    float cy_uv = (u_size.y + clamp(u_edge.x * 0.5, 0.5, u_size.y * 0.5 - 0.5)) * inv.y;
    float xmax = u_size.x - 0.5;
    float cmax = u_size.x * 0.5 - 0.5;
    vec3 c;
    if (s <= 0.0) {
        c = rgb_at(x, inv.x, ly_uv, cy_uv, xmax, cmax);
    } else {
        c = 0.20416369 * rgb_at(x, inv.x, ly_uv, cy_uv, xmax, cmax)
          + 0.18017382 * (rgb_at(x - 0.5 * s, inv.x, ly_uv, cy_uv, xmax, cmax) + rgb_at(x + 0.5 * s, inv.x, ly_uv, cy_uv, xmax, cmax))
          + 0.12383154 * (rgb_at(x - 1.0 * s, inv.x, ly_uv, cy_uv, xmax, cmax) + rgb_at(x + 1.0 * s, inv.x, ly_uv, cy_uv, xmax, cmax))
          + 0.06628225 * (rgb_at(x - 1.5 * s, inv.x, ly_uv, cy_uv, xmax, cmax) + rgb_at(x + 1.5 * s, inv.x, ly_uv, cy_uv, xmax, cmax))
          + 0.02763055 * (rgb_at(x - 2.0 * s, inv.x, ly_uv, cy_uv, xmax, cmax) + rgb_at(x + 2.0 * s, inv.x, ly_uv, cy_uv, xmax, cmax));
    }
    float dim = u_look.x > 0.0 ? max(0.25, 1.0 - max(d, 0.0) / u_look.x) : 1.0;
    float a = d >= 0.0 ? 1.0 : clamp(1.0 + d / max(u_edge.w, 1.0), 0.0, 1.0);
    gl_FragColor = vec4(c * dim, a * u_opacity);
})";

/* block_pack.cpp's colour at a point of the row */
const char *const kEdgeBlockFragmentShader = R"(#version 100
precision highp float;
uniform sampler2D u_image;
uniform vec2 u_size;
uniform vec4 u_edge;
uniform vec2 u_look;
uniform float u_opacity;
varying vec2 v_uv;
float byte_of(float s) { return floor(s * 255.0 + 0.5); }
vec3 rgb565(float lo, float hi) {
    float r = floor(hi * 0.125);
    float g_hi = hi - r * 8.0;
    float g_lo = floor(lo * 0.03125);
    float b = lo - g_lo * 32.0;
    float g = g_hi * 8.0 + g_lo;
    return vec3(r * (1.0 / 31.0), g * (1.0 / 63.0), b * (1.0 / 31.0));
}
vec3 rgb_at(float px, float inv_tx, float ty, float qy, float xmax) {
    float x = clamp(floor(px), 0.0, xmax);
    float blkx = floor(x * 0.25);
    float qx = x - blkx * 4.0;
    vec4 e = texture2D(u_image, vec2((blkx * 2.0 + 0.5) * inv_tx, ty));
    vec4 s = texture2D(u_image, vec2((blkx * 2.0 + 1.5) * inv_tx, ty));
    vec3 c0 = rgb565(byte_of(e.r), byte_of(e.g));
    vec3 c1 = rgb565(byte_of(e.b), byte_of(e.a));
    float row = byte_of(qy < 1.0 ? s.r : qy < 2.0 ? s.g : qy < 3.0 ? s.b : s.a);
    float mul = qx < 1.0 ? 1.0 : qx < 2.0 ? 0.25 : qx < 3.0 ? 0.0625 : 0.015625;
    float shifted = floor(row * mul);
    float sel = shifted - floor(shifted * 0.25) * 4.0;
    float w = sel < 0.5 ? 0.0 : sel < 1.5 ? 1.0 : sel < 2.5 ? (1.0 / 3.0) : (2.0 / 3.0);
    return mix(c0, c1, w);
}
void main() {
    float d = mix(u_edge.y, u_edge.z, v_uv.y);
    float x = v_uv.x * u_size.x;
    float s = u_look.y;
    float py = clamp(floor(u_edge.x), 0.0, u_size.y - 1.0);
    float blky = floor(py * 0.25);
    float qy = py - blky * 4.0;
    vec2 inv_tex = vec2(2.0, 4.0) / u_size;
    float ty = (blky + 0.5) * inv_tex.y;
    float xmax = u_size.x - 1.0;
    vec3 c;
    if (s <= 0.0) {
        c = rgb_at(x, inv_tex.x, ty, qy, xmax);
    } else {
        c = 0.20416369 * rgb_at(x, inv_tex.x, ty, qy, xmax)
          + 0.18017382 * (rgb_at(x - 0.5 * s, inv_tex.x, ty, qy, xmax) + rgb_at(x + 0.5 * s, inv_tex.x, ty, qy, xmax))
          + 0.12383154 * (rgb_at(x - 1.0 * s, inv_tex.x, ty, qy, xmax) + rgb_at(x + 1.0 * s, inv_tex.x, ty, qy, xmax))
          + 0.06628225 * (rgb_at(x - 1.5 * s, inv_tex.x, ty, qy, xmax) + rgb_at(x + 1.5 * s, inv_tex.x, ty, qy, xmax))
          + 0.02763055 * (rgb_at(x - 2.0 * s, inv_tex.x, ty, qy, xmax) + rgb_at(x + 2.0 * s, inv_tex.x, ty, qy, xmax));
    }
    float dim = u_look.x > 0.0 ? max(0.25, 1.0 - max(d, 0.0) / u_look.x) : 1.0;
    float a = d >= 0.0 ? 1.0 : clamp(1.0 + d / max(u_edge.w, 1.0), 0.0, 1.0);
    gl_FragColor = vec4(c * dim, a * u_opacity);
})";

// These functions are also compiled verbatim by the offline G30 fixture.
static const char *const kG30Shared = R"(
// Both passes sample the very same texels. The small opaque centre is
// rendered in its own viewport, not with a different video crop.
vec2 mapUV(vec2 uv) {
    return u_mask.x > 4.5 ? (vec2(928.0,512.0) + uv*vec2(64.0,72.0) - u_mask.zw) / u_mask_sz : uv;
}
// Smooth positive part with a linear tail. Its slope stays in [0,1].
float lowerRamp(float v, float radius) {
    float t = clamp(v + radius, 0.0, 2.0*radius);
    return max(0.0,v-radius) + t*t/(4.0*radius);
}
// The phone ends at panel y=584. Leave the pointer and adjacent rows
// at native scale. Follow the slope of the 44 x 34 bevels so the
// extra 38 / 50 rows below them do not put a kink in a straight road.
float g30SourceY(vec2 uv) {
    vec2 panel = u_mask.zw + uv * u_mask_sz;
    float ax = abs(panel.x - 960.0);
    float bevel = lowerRamp(ax-63.0,10.0) - lowerRamp(ax-122.0,17.0);
    float start = 575.0 - 1.225*bevel - 11.0*smoothstep(114.0,224.0,ax);
    float radius = 4.0 + 12.0*smoothstep(65.0,129.0,ax);
    float correction = 0.37 * lowerRamp(panel.y-start,radius);
    return (uv.y * u_mask_sz.y + 32.0 - correction) * (u_size.y / 576.0);
}
float smin_m(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}
// Corrections along the stationary bezel. Each vanishes with zero
// slope at the neighbouring marks. No video or needle samples here.
float markReach(float v, float lo, float at, float hi) {
    return smoothstep(lo, at, v) * (1.0 - smoothstep(at, hi, v));
}
float g30Mask(float wx, float wy, float fPx) {
    // 1920x720 G30 M. Trace the silver arcs, including the region
    // behind their labels. Only the base curve is mirrored.
    float ax = abs(wx - 960.0);
    // In (x-y,x+y) the entire shoulder is single-valued, even
    // at a vertical tangent. Its joins are at (390,85), (94,316).
    float px = 960.0 - ax;
    float diag = px - wy;
    float arc = 0.0;
    if (diag > 305.0) {
        float d = max(730.0 - px, 0.0) / 340.0;
        float roof = 48.0 + d * (14.784 + d * (6.159 + d * (3.019 + d * 13.038)));
        float slope = (14.784 + d * (12.318 + d * (9.057 + d * 52.152))) / 340.0;
        arc = (wy - roof) * inversesqrt(1.0 + slope*slope);
    }
    // Drop the flat lip 4 px. Move the fillet centre inward by
    // 4 * 0.37 to keep the sloping edges tangent to the housing.
    vec2 cut = vec2(ax - 161.30, wy - 94.0);
    float housing = cut.y < 0.37 * max(cut.x, 0.0)
        ? dot(cut, vec2(0.937862, 0.347009)) - 42.0
        : length(vec2(max(0.0, cut.x),cut.y)) - 42.0;
    // All frames meet the short tick tips. Offset the outline
    // along its normal; a horizontal inset changes width as it
    // turns the corner at 120 km/h. Blend the common tangent at
    // both joins instead of cutting along a diagonal.
    bool solid = u_mask.y == 1.0;
    if (diag < 320.0) {
        if (diag > -240.0) {
            // Invert x(t)-y(t) on the calibrated cubic shoulder.
            float k = clamp((305.0 - diag) / 527.0, -0.06, 1.06);
            for (int j = 0; j < 3; ++j) {
                float err = 305.0 - diag + k * (-264.0 + k * (-747.0 + k * 484.0));
                k += err / (264.0 + k * (1494.0 - 1452.0 * k));
            }
            vec2 c = vec2(390.0,85.0) + k * (vec2(-210.0,54.0) +
                k * (vec2(-417.0,330.0) + k * vec2(331.0,-153.0)));
            vec2 normal = vec2(54.0,210.0) + k * (vec2(660.0,834.0) +
                k * vec2(-459.0,-993.0));
            float curve = dot(vec2(px,wy) - c, normalize(normal));
            arc = mix(curve, arc, smoothstep(305.0,320.0,diag));
        }
        if (diag < -204.0) {
            // Exact quadratic from (94,316) through (75,409) to (204,559).
            float k = (sqrt(34596.0 + 228.0 * (wy - 316.0)) - 186.0) / 114.0;
            float slope = (296.0 * k - 38.0) / (186.0 + 114.0 * k);
            float dist = (px - 94.0 + k * (38.0 - k * 148.0)) * inversesqrt(1.0 + slope * slope);
            arc = mix(dist, arc, smoothstep(-240.0,-204.0,diag));
        }
    }
    // Calibrated against the stationary short scale marks. The two
    // lower turns meet the horizontal shelf at x=315 and x=1605.
    // y'(0)/111 = 300/258, the slope of the side at its endpoint.
    if (wy > 500.0 && px > 187.0) {
        // At 0.5 move the bend along the shelf, preserving its height.
        float cornerX = px;
        if (wx > 960.0) cornerX += 11.0 * markReach(px,249.0,304.0,345.0);
        float u = clamp((cornerX - 204.0) / 111.0, -0.16, 1.0);
        float y = 559.0 + u * (129.07 + u * (14.86 - 52.93*u));
        float slope = (129.07 + u * (29.72 - 158.79*u)) / 111.0;
        float corner = (y - wy) * inversesqrt(1.0 + slope*slope);
        arc = mix(arc, corner, smoothstep(187.0, 221.0, px));
    }
    // The reference by 7/270 is already on the tip. Between 6/240
    // and 5/210 the stock bezel turns later than the cubic above.
    // Correct along the normal, with zero slope at both joins.
    float shoulder = smoothstep(-30.0,205.0,diag) *
                     (1.0-smoothstep(205.0,475.0,diag)) *
                     (1.0-smoothstep(208.0,290.0,wy));
    // Both zero ticks protrude another 5 px. Only the side shelves
    // rise; the centre and the camera cutout keep their registration.
    float inset = 12.0 - 8.5*shoulder + 5.0*smoothstep(559.0,633.0,wy);
    // The short stationary tips do not have equal spacing on the two
    // dials. Interpolate offsets in panel pixels along the normal. Use
    // x-y above the equator and x+y on the return to avoid a fold near 1.
    // The small tick at 5.5 lies between the original knot intervals.
    if (wy < 200.0 && wx > 960.0)
        inset -= 3.5 * markReach(diag,148.0,242.0,330.0);
    if (wy < 315.0 && diag < 290.0) {
        if (wx < 960.0) {
            // 150, 180, 210. Join the original curve before 120 and 240.
            inset -= (2.5*smoothstep(-216.0,-117.0,diag) +
                      3.0*smoothstep(-117.0,26.0,diag) -
                      2.0*smoothstep(26.0,170.0,diag)) *
                     (1.0-smoothstep(170.0,280.0,diag));
        } else {
            // 4 and 5, between the unchanged 3 and 6.
            inset -= (4.0*smoothstep(-202.0,-58.0,diag) -
                      1.0*smoothstep(-58.0,146.0,diag)) *
                     (1.0-smoothstep(146.0,273.0,diag));
        }
    } else if (wy > 415.0 && px < 320.0) {
        // Leave the straight shelves, both zeroes and the centre alone.
        float s = px + wy;
        float reach = wx < 960.0
            ? 4.5*smoothstep(602.0,735.0,s) + 2.5*smoothstep(735.0,858.0,s)
            : 7.0*smoothstep(659.0,837.0,s);
        inset -= reach * (1.0-smoothstep(887.0,947.0,s));
        // 60 and 30 km/h on the left, 1.5 on the right. Keep 2.5 fixed.
        inset -= wx < 960.0
            ? 3.25 * markReach(s,610.0,735.0,830.0) + 2.5 * markReach(s,810.0,886.0,947.0)
            : 3.75 * markReach(s,635.0,732.0,832.0);
    }
    float soft = solid ? 1.5 : 1.75 + 0.020 * fPx;
    soft = mix(soft, 1.5, max(smoothstep(510.0,582.0,wy),
               1.0 - smoothstep(20.0,42.0,housing)));
    float rim = smin_m(arc - inset + 0.5 * soft, housing - 2.0, 14.0);
    // Preserve BMW's lane arrows even before a route update. The two
    // 44 x 34 bevels meet a flat top from x=892 to x=1028 at y=588.
    float rise = clamp((752.0 - px) * (2.0/3.0), 0.0, 11.75);
    float lanes = clamp((112.0 - ax) * (34.0 / 44.0), 0.0, 34.0);
    rim = min(rim, 622.0 + rise - lanes - wy);
    return smoothstep(0.0, soft, rim);
}

float luma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
}
// Average the two darkest neighbours, including adjacent samples at
// bends. A single dark neighbour on a light field must not be enough.
float roadBackground(vec2 x, vec2 y) {
    float side = min(x.x,x.y) + min(y.x,y.y);
    return 0.5*min(side,min(x.x+x.y,y.x+y.y));
}
// Reserve contrast around the actual BMW readings, including their
// alternate positions, without dimming a whole side of the display.
// This weight only affects detail recovery, never coverage or flat RGB.
float reading(vec2 p, vec2 lo, vec2 hi) {
    vec2 gap = max(max(lo-p,p-hi),0.0);
    return 1.0-smoothstep(0.0,24.0,length(gap));
}
float g30Road(vec2 p) {
    // Inside edges of the scale labels on the two calibrated dials.
    float ax = abs(p.x-960.0);
    float span = 198.0 + 130.0*smoothstep(112.0,135.0,p.y)
                       + 125.0*smoothstep(136.0,167.0,p.y)
                       + 82.0*smoothstep(174.0,207.0,p.y)
                       + 63.0*smoothstep(216.0,245.0,p.y)
                       + 72.0*smoothstep(272.0,309.0,p.y);
    span -= 30.0*smoothstep(423.0,485.0,p.y);
    float guard;
    if (p.x < 960.0) {
        // Speed with underline, sign, lower scale and unit.
        guard = reading(p,vec2(292.0,298.0),vec2(737.0,427.0));
        guard = max(guard,reading(p,vec2(478.0,532.0),vec2(622.0,636.0)));
        guard = max(guard,reading(p,vec2(398.0,605.0),vec2(523.0,637.0)));
        guard = max(guard,reading(p,vec2(302.0,568.0),vec2(480.0,604.0)));
    } else {
        // G30 M puts the gear below the silver rail. The right-hand
        // widget is absent; the full route can cross that space.
        // Leave contrast at Start/Stop, the unit, 0, 1 and the foot.
        span += 11.0*smoothstep(363.0,410.0,p.y) + 28.0*smoothstep(473.0,503.0,p.y);
        guard = reading(p,vec2(1300.0,546.0),vec2(1516.0,637.0));
        guard = max(guard,reading(p,vec2(1572.0,540.0),vec2(1623.0,582.0)));
        guard = max(guard,reading(p,vec2(1516.0,580.0),vec2(1637.0,633.0)));
    }
    return (1.0-smoothstep(span-26.0,span,ax))*(1.0-guard);
}
// A lime/yellow navigation ribbon may cross the dial between two
// numbers. Keep the two calibrated sets of label bounds (including
// tracking) and the actual readouts protected, without the broad
// side exclusion used for white detail. Coordinates in panel pixels.
float labelGap(vec2 p, vec2 lo, vec2 hi) {
    vec2 gap = max(lo-p,p-hi);
    return smoothstep(0.0,16.0,length(max(gap,0.0)));
}
float ribbonClearance(vec2 p) {
    float w = 1.0;
    if (p.x < 780.0) {
        if (p.y < 195.0) {
            w = labelGap(p,vec2(487.0,81.0),vec2(761.0,122.0)); // 270-330
            w = min(w,labelGap(p,vec2(397.0,110.0),vec2(502.0,142.0)));
            w = min(w,labelGap(p,vec2(306.0,133.0),vec2(420.0,173.0)));
        }
        if (p.y > 160.0 && p.y < 295.0) {
            w = min(w,labelGap(p,vec2(237.0,182.0),vec2(359.0,216.0)));
            w = min(w,labelGap(p,vec2(170.0,241.0),vec2(285.0,272.0)));
        }
        if (p.y > 275.0 && p.y < 466.0) {
            w = min(w,labelGap(p,vec2(292.0,298.0),vec2(737.0,427.0))); // speed
            w = min(w,labelGap(p,vec2(115.0,319.0),vec2(235.0,356.0)));
            w = min(w,labelGap(p,vec2(154.0,416.0),vec2(206.0,444.0)));
            w = min(w,labelGap(p,vec2(210.0,406.0),vec2(262.0,434.0)));
        }
        if (p.y > 475.0) {
            w = labelGap(p,vec2(216.0,498.0),vec2(308.0,535.0));
            w = min(w,labelGap(p,vec2(302.0,568.0),vec2(480.0,604.0)));
            w = min(w,labelGap(p,vec2(478.0,532.0),vec2(622.0,636.0)));
            w = min(w,labelGap(p,vec2(398.0,605.0),vec2(523.0,637.0)));
        }
    } else if (p.x > 1175.0) {
        if (p.y < 220.0) {
            w = labelGap(p,vec2(1196.0,82.0),vec2(1245.0,122.0)); // 8
            w = min(w,labelGap(p,vec2(1289.0,94.0),vec2(1365.0,134.0)));
            w = min(w,labelGap(p,vec2(1407.0,117.0),vec2(1481.0,153.0)));
            w = min(w,labelGap(p,vec2(1519.0,157.0),vec2(1586.0,198.0)));
        }
        if (p.y > 195.0 && p.y < 500.0) {
            w = min(w,labelGap(p,vec2(1612.0,217.0),vec2(1648.0,253.0)));
            w = min(w,labelGap(p,vec2(1641.0,235.0),vec2(1677.0,271.0)));
            w = min(w,labelGap(p,vec2(1681.0,322.0),vec2(1730.0,362.0)));
            w = min(w,labelGap(p,vec2(1642.0,425.0),vec2(1692.0,472.0)));
        } else if (p.y >= 500.0) {
            w = labelGap(p,vec2(1300.0,546.0),vec2(1516.0,637.0));
            w = min(w,labelGap(p,vec2(1572.0,540.0),vec2(1623.0,582.0)));
            w = min(w,labelGap(p,vec2(1516.0,580.0),vec2(1637.0,633.0)));
        }
    }
    return w;
}
// At bends a single arm can see the road surround. Its luminance
// may be higher than the road in day mode. Reuse the four samples.
float roadContrast(float y, vec2 hx, vec2 hy) {
    vec2 diff = max(abs(hx-y),abs(hy-y));
    return max(diff.x,diff.y);
}
vec4 g30Colour(vec3 colour, float wx, float wy, float fade, float detail, float contrast) {
    float ax = abs(wx - 960.0);
    vec3 ink = clamp(colour, 0.0, 1.0);
    float lum = luma(ink);
    // Keep a single response across the width of the display. A
    // monotone highlight curve retains separation on pale roads.
    float hi = max(lum - 0.365, 0.0);
    // Reserve headroom for bright streets behind the fixed readouts
    // on source-over panels. Roll off highlights before restoring
    // detail so unobstructed route and pointer pixels keep source RGB.
    float shoulder = max(lum - 0.565, 0.0);
    float tone = lum - hi + 0.13*hi - 0.095*shoulder;
    vec3 target = ink * (tone / max(lum, 0.001));
    // Compare with the road surround, not the hue of a label. A
    // navigation line can be white, green, yellow or red in one frame.
    float accent = 0.0;
    if (detail > 0.04) accent = smoothstep(0.04,0.19,detail) * g30Road(vec2(wx,wy));
    // Keep source RGB, including the green-to-yellow transition.
    // No tint or extra sample, and no gain on a uniform green field.
    float ribbon = smoothstep(0.01,0.06,contrast) * smoothstep(0.50,0.70,ink.g)
                 * smoothstep(0.18,0.40,ink.g-ink.b);
    if (ribbon > accent) accent = max(accent,ribbon*ribbonClearance(vec2(wx,wy)));
    // The marker spans amber to yellow. Keep its gradient and edges,
    // including the darker, antialiased edge pixels.
    float amber = smoothstep(0.06,0.22,ink.g-ink.b) *
                  smoothstep(0.22,0.52,ink.r-ink.b) * smoothstep(0.53,0.84,ink.r);
    float pin = (1.0-smoothstep(82.0,118.0,ax))*smoothstep(324.0,372.0,wy);
    float keep = max(accent, amber*pin);
    // A renderer without access to the underlying pixel still needs
    // a floor to cover BMW's dark panel texture in the MAX pass.
    vec3 floorRGB = vec3(0.154,0.161,0.205);
    // Under an actual reading keep the luminance ceiling, but do
    // not add the blue-grey panel floor to a vivid route pixel.
    target = mix(max(floorRGB,target),target,ribbon);
    target = mix(target,ink,keep);
    if (u_mask.x > 4.5) {
        // MAX cannot remove red from an underlying BMW location icon.
        // Source-over only at that icon, never over the dials or lane strip.
        float cover = (1.0-smoothstep(24.0,32.0,ax)) *
                      smoothstep(512.0,520.0,wy) * (1.0-smoothstep(576.0,584.0,wy));
        return vec4(target, cover * fade);
    }
    return vec4(target * fade, 0.22 * fade);
}
)";

static const char *const kAtlasMaskSource = R"(#version 100
precision highp float;
uniform sampler2D u_image;
uniform vec2 u_size;
uniform float u_opacity;
uniform vec4 u_mask;
uniform vec2 u_mask_sz;
varying vec2 v_uv;
// G30_SHARED
void main() {
    vec2 coord = mapUV(v_uv);
    vec2 l = coord * u_size;
    if (u_mask.x > 3.5) l.y = g30SourceY(coord);
    float th = u_size.y * 1.5;
    vec2 c = clamp(vec2(l.x * 0.5 + 0.25, l.y * 0.5), vec2(0.5), u_size * 0.5 - 0.5);
    float y = texture2D(u_image, vec2(coord.x, clamp(l.y, 0.5, u_size.y - 0.5) / th)).r;
    float u = texture2D(u_image, vec2(c.x / u_size.x, (u_size.y + c.y) / th)).r - 128.0 / 255.0;
    float v = texture2D(u_image, vec2((u_size.x * 0.5 + c.x) / u_size.x, (u_size.y + c.y) / th)).r - 128.0 / 255.0;
    float detail = 0.0, contrast = 0.0;
    if (u_mask.x > 3.5) {
        vec2 uv = vec2(coord.x, clamp(l.y, 0.5, u_size.y - 0.5) / th);
        vec2 dx = vec2(2.0 / u_size.x, 0.0);
        float sides = texture2D(u_image, uv - dx).r + texture2D(u_image, uv + dx).r;
        sides += texture2D(u_image, vec2(uv.x, max(uv.y - 2.0/th, 0.5/th))).r;
        sides += texture2D(u_image, vec2(uv.x, min(uv.y + 2.0/th, (u_size.y - 0.5)/th))).r;
        float edge = y - 0.25*sides;
        // A broad white line can sit inside a green navigation ribbon.
        // Look past it on the cross axis so its centre stays connected.
        // Clamp vertically inside Y, above the U and V planes.
        vec2 tx = vec2(28.0 / u_size.x, 0.0);
        vec2 hx = vec2(texture2D(u_image,uv-tx).r,texture2D(u_image,uv+tx).r);
        vec2 hy = vec2(texture2D(u_image,vec2(uv.x,max(uv.y-28.0/th,0.5/th))).r,
                       texture2D(u_image,vec2(uv.x,min(uv.y+28.0/th,(u_size.y-0.5)/th))).r);
        float back = roadBackground(hx,hy);
        contrast = roadContrast(y,hx,hy);
        detail = (y - back) * (1.0 - smoothstep(0.61,0.86,back));
        y += clamp(0.26 * edge, -0.035, 0.04);
    }
    vec3 rgb = vec3(y + 1.402 * v, y - 0.344136 * u - 0.714136 * v, y + 1.772 * u);
    float ma = 1.0;
    if (u_mask.x > 0.5) {
        float wx = u_mask.z + coord.x * u_mask_sz.x;
        float wy = u_mask.w + coord.y * u_mask_sz.y;
        float ax = abs(wx - 960.0);
        float fPx = clamp(u_mask.y > 1.0 ? u_mask.y : 52.0, 28.0, 160.0);
        if (u_mask.x > 3.5) {
            float fade = u_opacity * g30Mask(wx, wy, fPx);
            if (fade <= 0.002) discard;
            gl_FragColor = g30Colour(rgb, wx, wy, fade, detail, contrast);
            return;
        } else if (u_mask.x < 1.5) {
            if (ax < 620.0 - fPx * 1.4 && wy > 112.0 + fPx * 1.2 && wy < 598.0 - fPx) {
                ma = 1.0;
            } else {
                float halfW;
                float invSec;
                if (wy <= 360.0) {
                    float u = clamp((360.0 - wy) * (1.0 / 237.0), 0.0, 1.4);
                    halfW = 808.0 + u * (-42.11 + u * (-230.84 + u * (172.68 - 157.64 * u)));
                    invSec = clamp(0.9935 + u * (-0.4654 - 0.1617 * u), 0.25, 1.0);
                } else {
                    float v = clamp((wy - 360.0) * (1.0 / 239.0), 0.0, 1.4);
                    halfW = 808.0 + v * (-30.44 + v * (-144.06 + 18.44 * v));
                    invSec = clamp(1.0045 + v * (-0.3488 + 0.0061 * v), 0.60, 1.0);
                }
                float sdSide = (ax - halfW) * invSec;
                float tTop = clamp(ax * (1.0 / 560.0), 0.0, 1.4);
                float topY = 86.0 + 26.0 * tTop * tTop;
                float sdTop = topY - wy;
                float tBot = clamp(ax * (1.0 / 560.0), 0.0, 1.0);
                float botY = 606.0 - 8.0 * tBot * tBot;
                float sdBot = wy - botY;
                float fSide = fPx;
                float fTop = clamp(fPx * 0.85, 24.0, 92.0);
                float fBot = clamp(fPx * 0.85, 28.0, 64.0);
                float nd = -smin_m(-(sdSide / fSide), -(sdTop / fTop), 0.45);
                nd = -smin_m(-nd, -(sdBot / fBot), 0.45);
                ma = 1.0 - smoothstep(-1.0, 0.0, nd);
            }
        } else {
            float dy = (wy - 360.0) / 248.0;
            float sdTop = 112.0 - wy;
            float sdBot = wy - 608.0;
            float fC = clamp(fPx * 0.85, 24.0, 88.0);
            float aDy = sqrt(dy * dy + 0.025);
            float halfW = 560.0 - 220.0 * aDy;
            float dHalf = (-220.0 * (dy / aDy)) / 248.0;
            float sdSide = (ax - halfW) / sqrt(1.0 + dHalf * dHalf);
            float sd = -smin_m(-sdSide, -sdTop, 30.0);
            sd = -smin_m(-sd, -sdBot, 30.0);
            ma = 1.0 - smoothstep(-fC, 0.0, sd);
        }
        if (ma <= 0.002) discard;
    }
    gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), u_opacity * ma);
})";

static const char *const kBlockMaskSource = R"(#version 100
precision highp float;
uniform sampler2D u_image;
uniform vec2 u_size;
uniform float u_opacity;
uniform vec4 u_mask;
uniform vec2 u_mask_sz;
varying vec2 v_uv;
float byte_of(float s) { return floor(s * 255.0 + 0.5); }
vec3 rgb565(float lo, float hi) {
    float v = hi * 256.0 + lo;
    float r = floor(v / 2048.0);
    float g = floor(mod(v, 2048.0) / 32.0);
    float b = mod(v, 32.0);
    return vec3(r / 31.0, g / 63.0, b / 31.0);
}
// G30_SHARED
// Motion frames store two RGB565 endpoints for each 4x4 block. Sample
// the brighter endpoint across the road to avoid brightening flat fields.
float nearLight(vec2 b, vec2 sz) {
    b = clamp(b, vec2(0.0), vec2(sz.x/2.0,sz.y)-1.0);
    vec4 e = texture2D(u_image,(b*vec2(2.0,1.0)+0.5)/sz);
    return max(luma(rgb565(byte_of(e.r),byte_of(e.g))),
               luma(rgb565(byte_of(e.b),byte_of(e.a))));
}
void main() {
    vec2 coord = mapUV(v_uv);
    vec2 l = coord * u_size;
    if (u_mask.x > 3.5) l.y = g30SourceY(coord);
    vec2 p = clamp(floor(l), vec2(0.0), u_size - 1.0);
    vec2 blk = floor(p / 4.0);
    vec2 q = p - blk * 4.0;
    vec2 tex = vec2(u_size.x * 0.5, u_size.y * 0.25);
    vec4 e = texture2D(u_image, vec2(blk.x * 2.0 + 0.5, blk.y + 0.5) / tex);
    vec4 s = texture2D(u_image, vec2(blk.x * 2.0 + 1.5, blk.y + 0.5) / tex);
    vec3 c0 = rgb565(byte_of(e.r), byte_of(e.g));
    vec3 c1 = rgb565(byte_of(e.b), byte_of(e.a));
    float row = byte_of(q.y < 1.0 ? s.r : q.y < 2.0 ? s.g : q.y < 3.0 ? s.b : s.a);
    float div = q.x < 1.0 ? 1.0 : q.x < 2.0 ? 4.0 : q.x < 3.0 ? 16.0 : 64.0;
    float sel = mod(floor(row / div), 4.0);
    vec3 c = sel < 0.5 ? c0 : sel < 1.5 ? c1 : sel < 2.5 ? (2.0 * c0 + c1) / 3.0 : (c0 + 2.0 * c1) / 3.0;
    float ma = 1.0;
    if (u_mask.x > 0.5) {
        float wx = u_mask.z + coord.x * u_mask_sz.x;
        float wy = u_mask.w + coord.y * u_mask_sz.y;
        float ax = abs(wx - 960.0);
        float fPx = clamp(u_mask.y > 1.0 ? u_mask.y : 52.0, 28.0, 160.0);
        if (u_mask.x > 3.5) {
            float fade = u_opacity * g30Mask(wx, wy, fPx);
            if (fade <= 0.002) discard;
            // Match the atlas's 28-pixel cross in four-pixel blocks.
            vec2 hx = vec2(nearLight(blk-vec2(7.0,0.0),tex),nearLight(blk+vec2(7.0,0.0),tex));
            vec2 hy = vec2(nearLight(blk-vec2(0.0,7.0),tex),nearLight(blk+vec2(0.0,7.0),tex));
            float back = roadBackground(hx,hy);
            float detail = (luma(c) - back) * (1.0 - smoothstep(0.61,0.86,back));
            gl_FragColor = g30Colour(c, wx, wy, fade, detail, roadContrast(luma(c),hx,hy));
            return;
        } else if (u_mask.x < 1.5) {
            if (ax < 620.0 - fPx * 1.4 && wy > 112.0 + fPx * 1.2 && wy < 598.0 - fPx) {
                ma = 1.0;
            } else {
                float halfW;
                float invSec;
                if (wy <= 360.0) {
                    float u = clamp((360.0 - wy) * (1.0 / 237.0), 0.0, 1.4);
                    halfW = 808.0 + u * (-42.11 + u * (-230.84 + u * (172.68 - 157.64 * u)));
                    invSec = clamp(0.9935 + u * (-0.4654 - 0.1617 * u), 0.25, 1.0);
                } else {
                    float v = clamp((wy - 360.0) * (1.0 / 239.0), 0.0, 1.4);
                    halfW = 808.0 + v * (-30.44 + v * (-144.06 + 18.44 * v));
                    invSec = clamp(1.0045 + v * (-0.3488 + 0.0061 * v), 0.60, 1.0);
                }
                float sdSide = (ax - halfW) * invSec;
                float tTop = clamp(ax * (1.0 / 560.0), 0.0, 1.4);
                float topY = 86.0 + 26.0 * tTop * tTop;
                float sdTop = topY - wy;
                float tBot = clamp(ax * (1.0 / 560.0), 0.0, 1.0);
                float botY = 606.0 - 8.0 * tBot * tBot;
                float sdBot = wy - botY;
                float fSide = fPx;
                float fTop = clamp(fPx * 0.85, 24.0, 92.0);
                float fBot = clamp(fPx * 0.85, 28.0, 64.0);
                float nd = -smin_m(-(sdSide / fSide), -(sdTop / fTop), 0.45);
                nd = -smin_m(-nd, -(sdBot / fBot), 0.45);
                ma = 1.0 - smoothstep(-1.0, 0.0, nd);
            }
        } else {
            float dy = (wy - 360.0) / 248.0;
            float sdTop = 112.0 - wy;
            float sdBot = wy - 608.0;
            float fC = clamp(fPx * 0.85, 24.0, 88.0);
            float aDy = sqrt(dy * dy + 0.025);
            float halfW = 560.0 - 220.0 * aDy;
            float dHalf = (-220.0 * (dy / aDy)) / 248.0;
            float sdSide = (ax - halfW) / sqrt(1.0 + dHalf * dHalf);
            float sd = -smin_m(-sdSide, -sdTop, 30.0);
            sd = -smin_m(-sd, -sdBot, 30.0);
            ma = 1.0 - smoothstep(-fC, 0.0, sd);
        }
        if (ma <= 0.002) discard;
    }
    gl_FragColor = vec4(c, u_opacity * ma);
})";

static std::string g30_shader(const char *source)
{
    std::string shader(source);
    const char tag[] = "// G30_SHARED";
    shader.replace(shader.find(tag), sizeof(tag) - 1, kG30Shared);
    return shader;
}

static const std::string kAtlasMask = g30_shader(kAtlasMaskSource);
static const std::string kBlockMask = g30_shader(kBlockMaskSource);
const char *const kMaskAtlasFragmentShader = kAtlasMask.c_str();
const char *const kMaskBlockFragmentShader = kBlockMask.c_str();

VideoLayer::VideoLayer(uint32_t id, int target, uint64_t seq, crk::UploadPacer &pacer, int atlas_effect,
                       int block_effect, const VideoParams &p, int64_t now_ms)
    : Layer(id, target, seq, pacer), p_(p), atlas_effect_(atlas_effect), block_effect_(block_effect),
      atlas_bytes_((size_t)p.w * crk::atlas_height(p.h)), atlas_h_(crk::atlas_height(p.h)),
      planner_(p.w, crk::atlas_height(p.h), 1, crk::kTileSize, crk::kTileSize, p.dirty_threshold, p.dirty_settle_ms),
      motion_(p.w, crk::atlas_height(p.h), 1, crk::kTileSize, crk::kTileSize, p.dirty_threshold, 0)
{
    if (p_.h % 4)
        p_.pan_blocks = false;
    if (!p_.pan_blocks)
        p_.always_packed = false;
    if (p_.always_packed)
        packed_.resize(crk::block_bytes(p_.w, p_.h));
    clock_.configure(p_.fps);
    clock_.reset(now_ms);
}

void VideoLayer::cap_fps(uint32_t cap, int64_t now_ms)
{
    const uint32_t fps = cap && (p_.fps == 0 || p_.fps > cap) ? cap : p_.fps;
    if (fps != clock_.fps())
        clock_.retime(fps, now_ms);
}

const char *VideoLayer::size_error(uint32_t w, uint32_t h)
{
    if (w < 64 || h < 32)
        return "video smaller than 64x32";
    if (w > 1920 || h > 720)
        return "video larger than 1920x720";
    if (w % 4 || h % 2)
        return "video width must be a multiple of 4 and its height even";
    return nullptr;
}

void VideoLayer::offer(const uint8_t *atlas, int64_t now_ms)
{
    if (front_pending_)
        superseded_++;   /* the newest frame replaces the unsent one: it skips ahead, never replays */
    repeated_ = front_stale_ = false;
    front_.resize(atlas_bytes_);
    crk::round_levels(front_.data(), atlas, atlas_bytes_, p_.level_bits);
    front_pending_ = true;
    front_ms_ = last_frame_ms_ = picture_ms_ = now_ms;
    have_ = true;
}

void VideoLayer::on_screen_again(int64_t now_ms)
{
    if (p_.fresh_ms > 0 && front_pending_ && !repeated_ && !source_ && (shown_ms_ >= 0 || wrote_) &&
        picture_ms_ < now_ms) {
        hold_from_ms_ = picture_ms_;
        hold_until_ms_ = now_ms + p_.fresh_ms;
    }
}

void VideoLayer::repeat(int64_t now_ms)
{
    if (!have_)
        return;
    if (front_stale_) {
        front_ = shown_;   /* once after each whole write */
        front_stale_ = false;
    }
    if (front_pending_)
        superseded_++;
    else
        repeated_ = true;
    front_pending_ = true;
    front_ms_ = last_frame_ms_ = now_ms;
}

void VideoLayer::to_source()
{
    source_ = true;
    /* The newest frame into front_, as attach() finds it. */
    if (!front_pending_ && !planner_.quiet() && !held_n_ && shown_.size() == atlas_bytes_) {
        front_.swap(shown_);
        front_ms_ = shown_ms_;
    }
    repeated_ = front_stale_ = false;
    front_pending_ = false;
}

void VideoLayer::direct()
{
    source_ = false;
    repeated_ = false;
    front_pending_ = front_.size() == atlas_bytes_ && front_ms_ >= 0;
}

uint8_t *VideoLayer::taken()
{
    if (shown_.size() != atlas_bytes_)
        shown_.assign(atlas_bytes_, 0);
    return shown_.data();
}

uint8_t *VideoLayer::canvas()
{
    if (front_.size() != atlas_bytes_) {
        front_.assign(atlas_bytes_, 128);   /* black: Y 0, U and V neutral */
        std::fill(front_.begin(), front_.begin() + (size_t)p_.w * p_.h, 0);
    } else if (front_stale_) {
        front_ = shown_;   /* once after each whole write */
    }
    front_stale_ = false;
    return front_.data();
}

void VideoLayer::canvas_changed(int64_t now_ms)
{
    if (front_pending_)
        superseded_++;
    repeated_ = front_stale_ = false;
    front_pending_ = true;
    front_ms_ = last_frame_ms_ = picture_ms_ = now_ms;
    have_ = true;
}

bool VideoLayer::due(int64_t now_ms)
{
    const bool uncover = uncovering();
    return (clock_.due(now_ms) || parked_ || uncover) && (pacer_.ready(now_ms) || (force_ && uncover));
}

void VideoLayer::hide(const uint8_t *tiles)
{
    hiding_ = false;
    shown_drawn_ = g_ && drawn_;
    if (!tiles || no_hide_ || p_.always_packed)   /* the packed quad hides nothing */
        return;
    hidden_.assign(tiles, tiles + planner_.tiles());
    hiding_ = std::find(hidden_.begin(), hidden_.end(), 1) != hidden_.end();
}

void VideoLayer::occluded(const Coverage &cov, const Shown &s)
{
    shown_drawn_ = g_ && s.drawn;
    if (!shown_drawn_ || cov.empty() || s.turned || no_hide_ || p_.always_packed) {
        hiding_ = false;
        return;
    }
    hiding_ = hidden_tiles(cov, p_.w, p_.h, s.rect, &hidden_);
}

void VideoLayer::occlude(Coverage *cov, const Shown &s)
{
    /* Drawn at u_opacity, 0 until its first frame is written. */
    if (g_ && s.drawn && opaque_ && s.opacity * s.fade >= 1.0f && !s.turned && !edge_.has_mask())
        cov->add(box_of(s.rect));
}

bool VideoLayer::uncovering() const
{
    if (!held_n_ || !g_ || !shown_drawn_ || blocks_shown_)
        return false;
    if (!hiding_)
        return true;
    for (size_t i = 0; i < held_.size(); i++)
        if (held_[i] && !hidden_[i])
            return true;
    return false;
}

bool VideoLayer::held_differ()
{
    const uint32_t T = crk::kTileSize, cols = (p_.w + T - 1) / T;
    bool any = false;
    for (size_t i = 0; i < held_.size(); i++) {
        if (!held_[i] || (hiding_ && hidden_[i]))
            continue;
        const uint32_t x0 = (uint32_t)(i % cols) * T, y0 = (uint32_t)(i / cols) * T;
        const uint32_t w = std::min(T, p_.w - x0), h = std::min(T, atlas_h_ - y0);
        bool differs = false;
        for (uint32_t y = y0; y < y0 + h && !differs; y++) {
            const size_t off = (size_t)y * p_.w + x0;
            differs = crk::max_abs_diff(&front_[off], &shown_[off], w) > p_.dirty_threshold;
        }
        if (differs) {
            any = true;
        } else {
            held_[i] = 0;
            held_n_--;
        }
    }
    return any;
}

void VideoLayer::planned_hidden(bool whole)
{
    if (!held_n_ && !hiding_)
        return;
    held_n_ = 0;
    if (whole || !hiding_) {
        std::fill(held_.begin(), held_.end(), 0);
        return;
    }
    for (size_t i = 0; i < held_.size(); i++) {
        held_[i] = hidden_[i] ? held_plan_[i] : 0;
        held_n_ += held_[i];
    }
}

bool VideoLayer::ready(int64_t now_ms) const
{
    return have_ && now_ms - last_frame_ms_ <= p_.stall_ms;
}

bool VideoLayer::attach(Graph *g, int64_t now_ms, std::string *err)
{
    g_ = g;
    /* The scene starts from the newest frame: one not yet written, the
     * newest partly written (quiet or held tiles), or what the last scene's
     * buffer held. The first stage() writes it whole, checked like any other
     * write; a layer whose frames have stopped is not ready, so not drawn. */
    if (!front_pending_ && !planner_.quiet() && !held_n_ && shown_.size() == atlas_bytes_) {
        front_.swap(shown_);
        front_ms_ = shown_ms_;
    }
    repeated_ = front_stale_ = false;
    front_pending_ = front_.size() == atlas_bytes_ && front_ms_ >= 0;
    shown_.assign(atlas_bytes_, 0);
    wrote_ = wrote_ || shown_ms_ >= 0;
    shown_ms_ = -1;
    planner_.reset();
    held_.assign(planner_.tiles(), 0);
    held_n_ = 0;
    hiding_ = shown_drawn_ = false;
    buffer_stale_ = true;
    opaque_ = false;
    blocks_shown_ = parked_ = masked_quads_ = false;
    first_ = true;
    refine_due_ms_ = -1;
    drawn_ = false;

    bool good = true;
    if (!p_.always_packed) {
        atlas_buf_ = g->buffer(TexFormat::R8, p_.w, atlas_h_, Sampling::Bilinear);
        good = atlas_buf_ && make_atlas_quads(g);
    } else {
        const uint32_t bw = crk::block_texels_w(p_.w), bh = crk::block_texels_h(p_.h);
        good = (block_buf_[0] = g->buffer(TexFormat::RGBA8, bw, bh, Sampling::Nearest)) != 0;
        good = good && make_block_quads(g);
        block_bank_ = 0;
    }
    if (!good) {
        *err = p_.always_packed ? "video buffers, samplers or quads refused" : "video buffer, sampler or quad refused";
        detach(true);
        return false;
    }
    make_edge_quads();
    clock_.reset(now_ms);
    return true;
}

bool VideoLayer::ensure_block_resources()
{
    if (packed_.empty())
        packed_.resize(crk::block_bytes(p_.w, p_.h));
    if (block_buf_[0])
        return true;
    const uint32_t bw = crk::block_texels_w(p_.w), bh = crk::block_texels_h(p_.h);
    const int banks = p_.always_packed ? 1 : 2;
    bool good = true;
    for (int k = 0; k < banks && good; k++)
        good = (block_buf_[k] = g_->buffer(TexFormat::RGBA8, bw, bh, Sampling::Nearest)) != 0;
    good = good && make_block_quads(g_);
    if (!good) {
        if (block_quad_) {
            g_->drop_quad(block_quad_);
            block_quad_ = 0;
        }
        for (int k = 0; k < 2; k++)
            if (block_buf_[k]) {
                g_->drop_buffer(block_buf_[k]);
                block_buf_[k] = 0;
            }
        return false;
    }
    block_bank_ = 0;
    if (edge_.on() || edge_.mask_mode == 4) {
        drop_edge_quads();
        make_edge_quads();
    }
    set_opacity();
    return true;
}

// Both dials must keep the entire stock silver sweep. Never clear or
// classify the underlying pixels between ticks before drawing the map.
// Only the guarded G30 host targets the dial surface. Supply the actual
// MAX state on both video paths, including a motion quad made on demand.
// A shader written for MAX must never be shown with ordinary alpha blending.
static bool g30_blend(Graph *g, int quad)
{
    PartLook look = quad_look();
    look.blend = Blend::Max;
    return g->style(quad, look);
}

bool VideoLayer::make_atlas_quads(Graph *g)
{
    const Rect r = drawn_params().rect;
    const float size[2] = {(float)p_.w, (float)p_.h}, zero = 0.0f;
    const bool masked = edge_.has_mask() && mask_fx_[0] && (!p_.pan_blocks || mask_fx_[1]);
    if (edge_.mask_mode == 4 && !masked)
        return false;
    atlas_quad_ = g->quad(masked ? mask_fx_[0] : atlas_effect_, r);
    bool ok = atlas_quad_ && g->turn(atlas_quad_, drawn_params().turn()) && g->texture(atlas_quad_, "u_image", atlas_buf_) &&
              g->uniform(atlas_quad_, "u_size", size, 2) && g->uniform(atlas_quad_, "u_opacity", &zero, 1) &&
              g->show(atlas_quad_, false) && g->order(atlas_quad_, order_);
    if (ok && edge_.mask_mode == 4)
        ok = g30_blend(g, atlas_quad_);
    if (ok && masked) {
        const float mask[4] = {(float)edge_.mask_mode, (float)edge_.mask_feather, (float)r.x, (float)r.y};
        const float mask_sz[2] = {(float)r.w, (float)r.h};
        ok = g->uniform(atlas_quad_, "u_mask", mask, 4) && g->uniform(atlas_quad_, "u_mask_sz", mask_sz, 2);
    }
    if (!ok && edge_.mask_mode == 4 && atlas_quad_) {
        g->drop_quad(atlas_quad_);
        atlas_quad_ = 0;
    }
    masked_quads_ = ok && masked;
    return ok;
}

bool VideoLayer::make_block_quads(Graph *g)
{
    const Rect r = drawn_params().rect;
    const float size[2] = {(float)p_.w, (float)p_.h}, zero = 0.0f;
    const bool masked = edge_.has_mask() && mask_fx_[1] && (p_.always_packed || mask_fx_[0]);
    if (edge_.mask_mode == 4 && !masked)
        return false;
    block_quad_ = g->quad(masked ? mask_fx_[1] : block_effect_, r);
    bool ok = block_quad_ && g->turn(block_quad_, drawn_params().turn()) && g->texture(block_quad_, "u_image", block_buf_[0]) &&
              g->uniform(block_quad_, "u_size", size, 2) && g->uniform(block_quad_, "u_opacity", &zero, 1) &&
              g->show(block_quad_, false) && g->order(block_quad_, order_ + 1);
    if (ok && edge_.mask_mode == 4)
        ok = g30_blend(g, block_quad_);
    if (ok && masked) {
        const float mask[4] = {(float)edge_.mask_mode, (float)edge_.mask_feather, (float)r.x, (float)r.y};
        const float mask_sz[2] = {(float)r.w, (float)r.h};
        ok = g->uniform(block_quad_, "u_mask", mask, 4) && g->uniform(block_quad_, "u_mask_sz", mask_sz, 2);
    }
    if (!ok && edge_.mask_mode == 4 && block_quad_) {
        g->drop_quad(block_quad_);
        block_quad_ = 0;
    }
    if (p_.always_packed)
        masked_quads_ = ok && masked;
    return ok;
}

void VideoLayer::set_mask()
{
    if (!g_ || (!atlas_quad_ && !block_quad_) || !masked_quads_)
        return;
    const Rect r = drawn_params().rect;
    const float mask[4] = {(float)edge_.mask_mode, (float)edge_.mask_feather, (float)r.x, (float)r.y};
    const float mask_sz[2] = {(float)r.w, (float)r.h};
    for (auto q : {atlas_quad_, block_quad_}) {
        if (!q)
            continue;
        const bool ok = g_->uniform(q, "u_mask", mask, 4) && g_->uniform(q, "u_mask_sz", mask_sz, 2);
        if (!ok && edge_.mask_mode == 4) {
            masked_quads_ = false;
            show_quads(blocks_shown_);
            return;
        }
    }
}

void VideoLayer::drop_quads()
{
    if (atlas_quad_) g_->drop_quad(atlas_quad_);
    if (block_quad_) g_->drop_quad(block_quad_);
    drop_edge_quads();
}

bool VideoLayer::set_edge(const VideoEdge &e, int atlas_effect, int block_effect, int mask_atlas, int mask_block)
{
    if (e == edge_ && (e.mask_mode != 4 || masked_quads_) && (!e.on() || (atlas_effect == edge_fx_[0] && block_effect == edge_fx_[1])) &&
        (!e.has_mask() || (mask_atlas == mask_fx_[0] && mask_block == mask_fx_[1])))
        return false;
    // Mask uniforms can change in place. Entering or leaving G30 also
    // changes the blend equation, so rebuild the quads before showing.
    const bool change_blend = (edge_.mask_mode == 4) != (e.mask_mode == 4);
    edge_ = e;
    edge_fx_[0] = atlas_effect;
    edge_fx_[1] = block_effect;
    mask_fx_[0] = mask_atlas;
    mask_fx_[1] = mask_block;
    if (g_) {
        const bool want_mask = edge_.has_mask() && (p_.always_packed ? (mask_fx_[1] != 0) : (mask_fx_[0] != 0 && (!p_.pan_blocks || mask_fx_[1] != 0)));
        if ((change_blend || want_mask != masked_quads_) && (atlas_quad_ || block_quad_ ||
                (e.mask_mode == 4 && want_mask && (atlas_buf_ || block_buf_[0])))) {
            if (atlas_quad_) {
                g_->drop_quad(atlas_quad_);
                atlas_quad_ = 0;
            }
            if (block_quad_) {
                g_->drop_quad(block_quad_);
                block_quad_ = 0;
            }
            if (!p_.always_packed && atlas_buf_)
                make_atlas_quads(g_);
            if ((p_.always_packed || p_.pan_blocks) && block_buf_[0]) {
                if (!make_block_quads(g_) && e.mask_mode == 4)
                    masked_quads_ = false;
                if (block_quad_ && block_bank_)
                    g_->texture(block_quad_, "u_image", block_buf_[block_bank_]);
            }
            show_quads(blocks_shown_);
            set_opacity();
        } else if (masked_quads_) {
            set_mask();
        } else if (e.mask_mode == 4) {
            // An orphaned producer can outlive the requesting client.
            // Never flush an unmasked quad if mask compilation failed.
            show_quads(blocks_shown_);
        }
        drop_edge_quads();
        make_edge_quads();
    }
    return true;
}

/* Over the picture (its order + 2), each sampling what its kind's quad
 * does, shown and faded as that is; a kind or side the renderer refuses is
 * not drawn. */
void VideoLayer::make_edge_quads()
{
    if (!g_ || (!edge_.on() && edge_.mask_mode != 4))
        return;
    const Rect r = edge_at_ = drawn_params().rect;
    const float size[2] = {(float)p_.w, (float)p_.h}, zero = 0.0f;
    // The guarded G30 host disallows top/bottom extensions, so its
    // small centre pass can share their texture, bank and lifetime.
    if (edge_.mask_mode == 4) {
        const Turn turn = drawn_params().turn();
        if (!masked_quads_ || r != Rect{96,40,1728,600} || turn.rotate != 0 || turn.sx != 1 || turn.sy != 1) return;
        const float mask[4] = {5, (float)edge_.mask_feather, (float)r.x, (float)r.y};
        const float dim[2] = {(float)r.w, (float)r.h};
        for (int k = 0; k < 2; ++k) {
            if (!(k ? block_quad_ : atlas_quad_)) continue;
            int &q = edge_quad_[k][0];
            q = g_->quad(mask_fx_[k], Rect{928,512,64,72});
            if (q && !(g_->show(q, false) && g_->texture(q, "u_image", k ? block_buf_[block_bank_] : atlas_buf_) &&
                       g_->uniform(q, "u_size", size, 2) && g_->uniform(q, "u_mask", mask, 4) &&
                       g_->uniform(q, "u_mask_sz", dim, 2) && g_->uniform(q, "u_opacity", &zero, 1) &&
                       g_->order(q, order_ + 2))) {
                g_->drop_quad(q);
                q = 0;
            }
        }
        show_quads(blocks_shown_);
        set_opacity();
        return;
    }
    const float look[2] = {(float)edge_.dim, r.w ? (float)edge_.blur * p_.w / r.w : 0.0f};
    const uint32_t in = std::min(kEdgeInset, p_.h - 1);
    for (int k = p_.always_packed ? 1 : 0; k < (p_.pan_blocks && block_buf_[0] ? 2 : 1); k++)
        for (int side = 0; side < 2; side++) {
            const uint32_t past = side ? edge_.bottom : edge_.top;
            if (!past || !edge_fx_[k])
                continue;
            const Rect er = side ? Rect{r.x, r.y + (int32_t)(r.h - edge_.fade), r.w, edge_.fade + past}
                                 : Rect{r.x, r.y - (int32_t)past, r.w, past + edge_.fade};
            const float e[4] = {(float)(side ? p_.h - 1 - in : in) + 0.5f, side ? -(float)edge_.fade : (float)past,
                                side ? (float)past : -(float)edge_.fade, (float)edge_.fade};
            int &q = edge_quad_[k][side];
            q = g_->quad(edge_fx_[k], er);
            if (q && !(g_->texture(q, "u_image", k ? block_buf_[block_bank_] : atlas_buf_) &&
                       g_->uniform(q, "u_size", size, 2) && g_->uniform(q, "u_edge", e, 4) &&
                       g_->uniform(q, "u_look", look, 2) && g_->uniform(q, "u_opacity", &zero, 1) &&
                       g_->order(q, order_ + 2))) {
                g_->drop_quad(q);
                q = 0;
            }
        }
    show_quads(blocks_shown_);
    set_opacity();
}

void VideoLayer::drop_edge_quads()
{
    for (auto &kind : edge_quad_)
        for (int &q : kind) {
            if (q && g_)
                g_->drop_quad(q);
            q = 0;
        }
}

void VideoLayer::drop_objects()
{
    if (!g_)
        return;
    drop_quads();
    if (atlas_buf_) g_->drop_buffer(atlas_buf_);
    for (int k = 0; k < 2; k++)
        if (block_buf_[k]) g_->drop_buffer(block_buf_[k]);
}

void VideoLayer::detach(bool drop)
{
    if (drop)
        drop_objects();
    /* A frame the packed quad showed never reached the atlas: the next scene
     * starts from it. With always_packed shown_ is what the packed quad
     * shows, taken as the atlas's would be (attach, to_source). */
    if (blocks_shown_ && !p_.always_packed)
        front_pending_ = true;
    g_ = nullptr;
    hiding_ = shown_drawn_ = forced_write_ = false;
    atlas_buf_ = atlas_quad_ = block_quad_ = 0;
    edge_quad_[0][0] = edge_quad_[0][1] = edge_quad_[1][0] = edge_quad_[1][1] = 0;
    block_buf_[0] = block_buf_[1] = 0;
    blocks_shown_ = parked_ = masked_quads_ = false;
    drawn_ = false;
    refine_due_ms_ = -1;
    staged_ = Staged();
}

void VideoLayer::show_blocks(bool on)
{
    blocks_shown_ = on;
    if (!g_)
        return;
    show_quads(on);
}

void VideoLayer::show_quads(bool blocks)
{
    const bool safe = edge_.mask_mode != 4 || (masked_quads_ && mask_fx_[0] && mask_fx_[1]);
    if (atlas_quad_) g_->show(atlas_quad_, safe && drawn_ && !blocks);
    if (block_quad_) g_->show(block_quad_, safe && drawn_ && blocks);
    for (int side = 0; side < 2; side++)
        for (int k = 0; k < 2; k++)
            if (edge_quad_[k][side])
                g_->show(edge_quad_[k][side], safe && drawn_ && blocks == (k == 1));
}

bool VideoLayer::bank_quads(int buf)
{
    bool ok = g_->texture(block_quad_, "u_image", buf);
    for (int side = 0; side < 2; side++)
        if (edge_quad_[1][side])
            ok = g_->texture(edge_quad_[1][side], "u_image", buf) && ok;
    return ok;
}

void VideoLayer::set_opacity()
{
    const float a = opaque_ ? drawn_params().opacity * fade_ : 0.0f;
    if (atlas_quad_) g_->uniform(atlas_quad_, "u_opacity", &a, 1);
    if (block_quad_) g_->uniform(block_quad_, "u_opacity", &a, 1);
    for (auto &kind : edge_quad_)
        for (int q : kind)
            if (q)
                g_->uniform(q, "u_opacity", &a, 1);
}

void VideoLayer::arrange(bool drawn, int32_t order)
{
    order_ = order;
    if (!g_)
        return;
    drawn_ = drawn;
    show_blocks(blocks_shown_);
    if (atlas_quad_) g_->order(atlas_quad_, order);
    if (block_quad_) g_->order(block_quad_, order + 1);
    for (auto &kind : edge_quad_)
        for (int q : kind)
            if (q)
                g_->order(q, order + 2);
}

void VideoLayer::place()
{
    if (!g_)
        return;
    if (atlas_quad_) {
        g_->place(atlas_quad_, drawn_params().rect);
        g_->turn(atlas_quad_, drawn_params().turn());
    }
    if (block_quad_) {
        g_->place(block_quad_, drawn_params().rect);
        g_->turn(block_quad_, drawn_params().turn());
    }
    if ((edge_.on() || edge_.mask_mode == 4) && drawn_params().rect != edge_at_) {   /* the edge's quads and blur follow the rect */
        drop_edge_quads();
        make_edge_quads();
    }
    set_mask();
    set_opacity();
}

Stage VideoLayer::stage(int64_t now_ms)
{
    staged_ = Staged();
    if (!g_ || !drawn_)
        return Stage::Idle;
    /* On screen again: the frame from before waits for a newer one, unless
     * the target waits on this layer (tiles a change uncovers, a buffer left
     * half written): then it goes, so only this frame is ever held. */
    if (hold_until_ms_ >= 0) {
        if (front_pending_ && picture_ms_ == hold_from_ms_ && now_ms < hold_until_ms_ && !uncovering() &&
            !holds_flush())
            return Stage::Idle;
        hold_until_ms_ = -1;
    }
    /* Quiet tiles due to settle are written from front_, still the newest
     * frame, when no newer one waits; the packed quad gives way to the exact
     * atlas when no newer frame needed it for kRefineMs. */
    const int64_t settle_ms = planner_.settle_due_ms();
    const bool settle = !front_pending_ && settle_ms >= 0 && now_ms >= settle_ms;
    const bool refine = !p_.always_packed && blocks_shown_ && !front_pending_ && now_ms >= refine_due_ms_;
    /* Held tiles no longer hidden go now, whatever the frame clock. */
    const bool uncover = uncovering();
    if (!(front_pending_ || settle || refine || uncover) || (!clock_.due(now_ms) && !parked_ && !uncover))
        return Stage::Idle;
    const bool paced = pacer_.ready(now_ms);
    if (!paced && !(force_ && uncover)) {
        held_budget_++;
        return Stage::Idle;
    }
    /* A forced write (compositor.h) hides nothing. With packed blocks it is
     * the newest frame packed, the atlas hidden until a write the budget
     * allows brings it back exact; without, every changed tile, the held
     * ones with it. */
    forced_write_ = !paced;
    if (forced_write_) {
        /* Held tiles the newest frame no longer differs from past the
         * threshold are as the planner leaves quiet ones: no write. */
        if (!held_differ()) {
            forced_write_ = false;
            return Stage::Idle;
        }
        hiding_ = false;
        if (p_.pan_blocks && !first_ && !p_.always_packed)
            return stage_blocks(now_ms, front_pending_);
    }
    return stage_exact(now_ms, front_pending_);
}

/* always_packed: the blocks of the picture the plan's atlas rects touch (one
 * block more on every side, which their colours reach) that pack otherwise
 * from front_ than from shown_, packed into the packed buffer in place, in
 * as few rects as their rows give and at most kPackedRects; fill: every
 * block. They are packed from shown_ with the rects copied in (whole: from
 * front_), so the packed buffer stays shown_'s packing. The bytes written;
 * *written false on a refusal. */
size_t VideoLayer::write_packed(const std::vector<PixelRect> &rects, bool whole, bool fill, bool *written)
{
    const uint32_t bw = p_.w / 4, bh = p_.h / 4, cw = p_.w / 2;
    block_mask_.assign((size_t)bw * bh, fill ? 1 : 0);
    auto mark = [&](uint32_t x0, uint32_t y0, uint32_t x1, uint32_t y1) {   /* a picture rect */
        const uint32_t bx0 = x0 / 4 ? x0 / 4 - 1 : 0, by0 = y0 / 4 ? y0 / 4 - 1 : 0;
        const uint32_t bx1 = std::min(bw, (x1 + 3) / 4 + 1), by1 = std::min(bh, (y1 + 3) / 4 + 1);
        for (uint32_t by = by0; by < by1; by++)
            for (uint32_t bx = bx0; bx < bx1; bx++) {
                uint8_t &m = block_mask_[(size_t)by * bw + bx];
                m = m || crk::block_differs(front_.data(), shown_.data(), p_.w, p_.h, bx, by);
            }
    };
    for (const PixelRect &r : rects) {
        if (fill)
            break;
        if (r.y < p_.h)
            mark(r.x, r.y, r.x + r.w, std::min(r.y + r.h, p_.h));
        if (r.y + r.h > p_.h) {   /* chroma rows, U then V side by side: 2 pixels a sample */
            const uint32_t y0 = 2 * (std::max(r.y, p_.h) - p_.h), y1 = 2 * (r.y + r.h - p_.h);
            if (r.x < cw)
                mark(2 * r.x, y0, 2 * std::min(r.x + r.w, cw), y1);
            if (r.x + r.w > cw)
                mark(2 * (std::max(r.x, cw) - cw), y0, 2 * (r.x + r.w - cw), y1);
        }
    }
    if (!whole)
        crk::copy_rects(shown_.data(), front_.data(), p_.w, 1, rects);
    const uint8_t *src = whole ? front_.data() : shown_.data();
    /* Each row's runs of marked blocks, a run under one of the same columns
     * in the row above extending its rect; past kPackedRects every cell of
     * 2, then 4, 8 ... blocks a side with a mark is marked whole. */
    std::vector<PixelRect> &out = packed_out_;
    std::vector<size_t> &open = packed_open_, &next = packed_next_;
    for (uint32_t s = 2;; s *= 2) {
        out.clear();
        open.clear();
        for (uint32_t by = 0; by < bh; by++) {
            next.clear();
            for (uint32_t bx = 0; bx < bw;) {
                if (!block_mask_[(size_t)by * bw + bx]) {
                    bx++;
                    continue;
                }
                const uint32_t x0 = bx;
                while (bx < bw && block_mask_[(size_t)by * bw + bx])
                    bx++;
                size_t i = 0;
                while (i < open.size() && !(out[open[i]].x == x0 && out[open[i]].w == bx - x0))
                    i++;
                if (i < open.size()) {
                    out[open[i]].h++;
                    next.push_back(open[i]);
                } else {
                    out.push_back(PixelRect{x0, by, bx - x0, 1});
                    next.push_back(out.size() - 1);
                }
            }
            open.swap(next);
        }
        if (out.size() <= kPackedRects)
            break;
        for (uint32_t cy = 0; cy < bh; cy += s)
            for (uint32_t cx = 0; cx < bw; cx += s) {
                const uint32_t x1 = std::min(bw, cx + s), y1 = std::min(bh, cy + s);
                bool any = false;
                for (uint32_t by = cy; by < y1 && !any; by++) {
                    const uint8_t *row = block_mask_.data() + (size_t)by * bw;
                    any = std::find(row + cx, row + x1, 1) != row + x1;
                }
                for (uint32_t by = cy; by < y1 && any; by++)
                    std::fill(block_mask_.data() + (size_t)by * bw + cx, block_mask_.data() + (size_t)by * bw + x1, 1);
            }
    }
    /* Into packed_: all of it on the packing threads, else each row's
     * marked blocks from the first to the last, its rows converted once. */
    if (out.size() == 1 && out[0].w == bw && out[0].h == bh) {
        crk::pack_blocks(src, p_.w, p_.h, packed_.data(), kPackThreads);
    } else {
        for (uint32_t by = 0; by < bh; by++) {
            const uint8_t *row = block_mask_.data() + (size_t)by * bw;
            uint32_t x0 = 0, x1 = bw;
            while (x0 < bw && !row[x0])
                x0++;
            while (x1 > x0 && !row[x1 - 1])
                x1--;
            if (x0 < x1)
                crk::pack_block_rect(src, p_.w, p_.h, x0, by, x1, by + 1, packed_.data() + ((size_t)by * bw + x0) * 8);
        }
    }
    size_t bytes = 0;
    *written = true;
    for (const PixelRect &b : out) {
        const size_t n = (size_t)b.w * b.h * 8;
        const uint8_t *px = packed_.data() + (size_t)b.y * bw * 8;   /* whole rows: in place */
        if (b.w < bw) {
            block_scratch_.resize(n);
            for (uint32_t y = 0; y < b.h; y++)
                std::memcpy(block_scratch_.data() + (size_t)y * b.w * 8,
                            packed_.data() + ((size_t)(b.y + y) * bw + b.x) * 8, (size_t)b.w * 8);
            px = block_scratch_.data();
        }
        if (!g_->write(block_buf_[block_bank_], 2 * b.x, b.y, 2 * b.w, b.h, px)) {
            *written = false;
            return bytes;
        }
        bytes += n;
    }
    return bytes;
}

/* Whether a new frame whose exact write costs raw goes packed: from a share
 * (the HUD's) while the budget's other side is in debt, so the two do not
 * starve each other and a share writing alone goes exact into debt; from
 * the budget itself when raw is more than it allows at that moment. */
static bool pack_now(const crk::UploadPacer &pacer, size_t raw)
{
    return pacer.share() ? pacer.contended() : pacer.allowance() < (int64_t)raw;
}

/* The plan's rectangles go into the one buffer in place; the compositor's
 * one flush then shows them, so the cluster never shows a frame half
 * written. setData's bytes travel raw in the flush: what the budget
 * charges. A new frame whose exact write costs more than the packed one goes
 * packed instead when pack_now() says so, except the layer's first frame in
 * a scene: that goes whole and exact, its bytes charged as debt. */
Stage VideoLayer::stage_exact(int64_t now_ms, bool fresh)
{
    /* A repeat of the picture last staged: its plan would find what that
     * picture's found, nothing to write, unless tiles are due to settle.
     * transient: pan_blocks' packed quad shows (with always_packed the
     * packed quad is the only one, written as the atlas would be). */
    const bool transient = blocks_shown_ && !p_.always_packed;
    const int64_t settle_ms = planner_.settle_due_ms();
    const bool uncover = uncovering();
    if (fresh && repeated_ && !uncover &&
        (transient || (opaque_ && !buffer_stale_ && (settle_ms < 0 || now_ms < settle_ms)))) {
        repeated_ = false;
        ((transient ? motion_.quiet() : planner_.quiet()) ? quiet_ : same_)++;
        if (!transient)
            shown_ms_ = front_ms_;
        front_pending_ = false;
        return Stage::Idle;
    }
    repeated_ = false;
    const bool refine = transient;
    const uint8_t *hidden = hiding_ ? hidden_.data() : nullptr;
    const size_t blk_bytes = crk::block_bytes(p_.w, p_.h);
    if (transient && fresh) {
        const UploadPlan m = motion_.plan(block_src_.data(), front_.data(), now_ms, nullptr, nullptr, false);
        if (m.rects.empty()) {
            (m.quiet_tiles ? quiet_ : same_)++;
            front_pending_ = false;
            return Stage::Idle;
        }
    }
    if (fresh && !first_ && p_.pan_blocks && !p_.always_packed && buffer_stale_ && !hidden &&
        front_.size() > blk_bytes && pack_now(pacer_, front_.size())) {
        planner_.reset();
        return stage_blocks(now_ms, fresh);
    }
    if (hidden)
        held_plan_.assign(planner_.tiles(), 0);
    const UploadPlan p =
        planner_.plan(shown_.data(), front_.data(), now_ms, hidden, hidden ? held_plan_.data() : nullptr, false);
    hidden_tiles_ += p.hidden_tiles;
    if (p.rects.empty() && opaque_ && !refine && !buffer_stale_) {
        planned_hidden(false);
        if (uncover)
            uncovers_++;
        if (fresh)
            (p.quiet_tiles ? quiet_ : same_)++;
        shown_ms_ = front_ms_;   /* the buffer is front_ to within the threshold */
        front_pending_ = false;
        return Stage::Idle;
    }
    /* Whole: a plan of most tiles, or a buffer a failed write (or a new
     * scene) left unlike shown_. */
    const bool whole = p.whole || buffer_stale_;
    const size_t raw = whole ? front_.size() : p.bytes;
    if (fresh && !first_ && p_.pan_blocks && !p_.always_packed && raw > blk_bytes &&
        pack_now(pacer_, raw)) {
        planner_.reset();   /* the atlas is not written: no tile of it is left quiet */
        /* Nor are the held ones written: they stay held, with the hidden
         * tiles this plan found changed. */
        for (size_t i = 0; hidden && i < held_.size(); i++)
            if (hidden_[i] && held_plan_[i] && !held_[i]) {
                held_[i] = 1;
                held_n_++;
            }
        return stage_blocks(now_ms, fresh);
    }
    settled_ += p.settled_tiles;
    const std::vector<PixelRect> all{PixelRect{0, 0, p_.w, atlas_h_}};
    staged_.kind = Kind::Exact;
    staged_.fresh = fresh;
    staged_.offered_ms = front_ms_;
    staged_.whole = whole;
    staged_.refine = refine;
    staged_.raw = raw;
    staged_.rects = whole ? all : p.rects;
    bool written = true;
    if (p_.always_packed) {
        /* the blocks that changed, the buffer whole when stale */
        staged_.packed = true;
        staged_.raw = staged_.accepted = write_packed(staged_.rects, whole, buffer_stale_, &written);
    } else {
        staged_.accepted = crk::write_rects(
            front_.data(), p_.w, 1, staged_.rects, &rect_scratch_,
            [this](const uint8_t *px, const PixelRect &r) { return g_->write(atlas_buf_, r.x, r.y, r.w, r.h, px); },
            &written);
    }
    if (!written) {
        refused_++;
        return Stage::Failed;
    }
    /* A failed flush makes the next write whole, and until it goes the
     * target holds or the packed quad shows: the held tiles can be taken as
     * written now. */
    planned_hidden(whole);
    if (uncover)
        uncovers_++;
    if (!opaque_) {
        opaque_ = true;   /* undone in committed() if the flush fails */
        set_opacity();
    }
    parked_ = false;
    show_blocks(p_.always_packed || (refine ? false : blocks_shown_));
    return Stage::Wrote;
}

/* The whole of front_ packed into the bank not shown, which then shows: a
 * failed write or flush leaves the shown bank and quad as they were. */
Stage VideoLayer::stage_blocks(int64_t, bool fresh)
{
    if (!ensure_block_resources()) {
        refused_++;
        return Stage::Failed;
    }
    crk::pack_blocks(front_.data(), p_.w, p_.h, packed_.data(), kPackThreads);
    staged_.kind = Kind::Blocks;
    staged_.fresh = fresh;
    staged_.offered_ms = front_ms_;
    staged_.next_bank = 1 - block_bank_;
    staged_.was_shown = blocks_shown_;
    staged_.was_parked = parked_;
    staged_.raw = packed_.size();
    bool written = g_->write(block_buf_[staged_.next_bank], 0, 0, crk::block_texels_w(p_.w),
                             crk::block_texels_h(p_.h), packed_.data());
    staged_.accepted = written ? packed_.size() : 0;
    if (!written)
        refused_++;
    if (written)
        written = bank_quads(block_buf_[staged_.next_bank]);
    if (!written)
        return Stage::Failed;
    if (!opaque_) {
        opaque_ = true;
        set_opacity();
    }
    parked_ = false;   /* the stale atlas is hidden in this flush */
    show_blocks(true);
    return Stage::Wrote;
}

void VideoLayer::committed(bool ok, int64_t now_ms)
{
    const Staged s = staged_;
    staged_ = Staged();
    const bool forced = forced_write_;
    forced_write_ = false;
    if (s.kind != Kind::None && ok) {
        /* After a forced write nothing is hidden until a write the budget
         * allowed has gone: it started from a positive allowance, so the
         * forced write's debt was repaid. */
        if (forced) {
            no_hide_ = true;
            forced_++;
        } else {
            no_hide_ = false;
        }
    }
    if (s.kind == Kind::None)
        return;
    /* A failed update is retried with the newest frame: packed blocks at the
     * next deadline, an exact write as soon as the budget allows. */
    clock_.sent(now_ms);
    if (!ok) {
        failed_++;
        pacer_.spend(s.accepted);
        if (s.kind == Kind::Blocks) {
            bank_quads(block_buf_[block_bank_]);
            parked_ = s.was_parked;
            show_blocks(s.was_shown);
        } else {
            /* Part of front_ may be in the buffer, unflushed: the next write
             * is whole, and until it goes the target holds its flushes
             * (holds_flush), so the cluster keeps showing the last frame
             * and never a half-written one. The packed quad keeps showing
             * if it was. */
            buffer_stale_ = true;
            parked_ = !s.refine;
            show_blocks(s.refine ? true : blocks_shown_);
            /* A settle write that failed still has a frame to show: the next
             * deadline writes it whole. */
            if (!s.refine)
                front_pending_ = true;
        }
        if (shown_ms_ < 0 && !blocks_shown_) {
            opaque_ = false;
            set_opacity();
        }
        return;
    }
    if (s.fresh) {
        sent_++;
        age_ms_ += (uint64_t)std::max<int64_t>(0, now_ms - s.offered_ms);
    }
    bytes_ += s.raw;
    pacer_.spend(s.raw);
    if (s.kind == Kind::Blocks) {
        block_bank_ = s.next_bank;
        block_src_.assign(front_.begin(), front_.end());
        motion_.reset();   /* the packed frame is front_: nothing of it is left quiet */
        refine_due_ms_ = now_ms + kRefineMs;
        packed_writes_++;
        front_pending_ = false;   /* buffer_stale_ stays: the atlas still needs a whole write */
        return;
    }
    buffer_stale_ = false;
    first_ = false;
    /* shown_ is what the buffer holds: all of front_, or front_ in the
     * written rectangles; front_ stays the newest frame while quiet tiles
     * are left (planner_.quiet()). */
    if (s.whole) {
        shown_.swap(front_);
        front_stale_ = true;
        planner_.reset();
    } else if (!s.packed) {   /* a packed write copied its rects into shown_ (write_packed) */
        crk::copy_rects(shown_.data(), front_.data(), p_.w, 1, s.rects);
    }
    if (s.refine) {
        refine_due_ms_ = -1;
        refines_++;
    }
    if (s.packed) {   /* always_packed: shown_ is what the packed buffer holds */
        packed_writes_++;
    } else {
        (s.whole ? whole_writes_ : partial_writes_)++;
        rects_ += s.rects.size();
    }
    shown_ms_ = front_ms_;
    front_pending_ = false;
}

int64_t VideoLayer::wake_in_ms(int64_t now_ms) const
{
    if (!g_ || !drawn_)
        return -1;
    int64_t best = -1;
    auto at = [&](int64_t w) {
        if (w > 0 && (best < 0 || w < best))
            best = w;
    };
    const int64_t cw = clock_.ms_until_due(now_ms);
    if (hold_until_ms_ >= 0 && front_pending_ && picture_ms_ == hold_from_ms_ && now_ms < hold_until_ms_ &&
        !uncovering() && !holds_flush()) {
        at(hold_until_ms_ - now_ms);
    } else if (front_pending_) {
        at(cw);
    }
    const int64_t settle_ms = planner_.settle_due_ms();
    if (!front_pending_ && settle_ms >= 0)
        at(std::max(settle_ms - now_ms, cw));
    if (!p_.always_packed && blocks_shown_ && !front_pending_ && refine_due_ms_ >= 0)
        at(std::max(refine_due_ms_ - now_ms, cw));
    return best;
}

WriteStats VideoLayer::write_stats() const
{
    WriteStats w;
    w.frames = sent_;
    w.age_ms = age_ms_;
    w.bytes = bytes_;
    w.failed = failed_;
    w.holds = held_budget_;
    return w;
}

size_t VideoLayer::buffer_bytes() const
{
    if (!g_)
        return 0;
    const size_t b = crk::block_bytes(p_.w, p_.h);
    if (p_.always_packed)
        return block_buf_[0] ? b : 0;
    return atlas_bytes_ + (block_buf_[0] ? b : 0) + (block_buf_[1] ? b : 0);
}

std::string VideoLayer::stats() const
{
    char b[400];
    std::snprintf(b, sizeof b,
                  "%s%llu sent, %llu unchanged, %llu within threshold, %llu superseded, %llu settled, %llu failed "
                  "(%llu refused), %llu KB, %llu whole, %llu partial, %llu rects, %llu packed, %llu back to exact, "
                  "%llu budget holds",
                  source_ ? "drawn by the target's composite; " : "", (unsigned long long)sent_,
                  (unsigned long long)same_, (unsigned long long)quiet_,
                  (unsigned long long)superseded_, (unsigned long long)settled_, (unsigned long long)failed_,
                  (unsigned long long)refused_, (unsigned long long)(bytes_ / 1024),
                  (unsigned long long)whole_writes_, (unsigned long long)partial_writes_, (unsigned long long)rects_,
                  (unsigned long long)packed_writes_, (unsigned long long)refines_,
                  (unsigned long long)held_budget_);
    std::string s = b;
    if (clock_.fps() != p_.fps)
        s += ", at most " + std::to_string(clock_.fps()) + " a second for another client (others_fps)";
    if (!hidden_tiles_)
        return s;
    char h[96];
    std::snprintf(h, sizeof h, ", %llu tiles left hidden, %llu uncovered (%llu forced)",
                  (unsigned long long)hidden_tiles_, (unsigned long long)uncovers_, (unsigned long long)forced_);
    return s + h;
}

}  // namespace crs
