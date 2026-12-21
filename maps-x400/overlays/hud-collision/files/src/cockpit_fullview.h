/* SPDX-License-Identifier: GPL-3.0-only
 * FullView KOMBI4 contours and video sampling from Hyperionism, Cockpit+
 * v0.9.29, native/fullview-patch.js (8459ae5f1b70a024cd96aac607f3f5432899b3e4).
 * Based on Robert Nisipeanu's YUV and block samplers. Modified for the
 * X400 input, existing factory instruments and a fixed ID7 panel viewport.
 */
#pragma once
#include <string>

namespace crs {
static const char kFullViewCommon[] = R"(#version 100
precision highp float;
uniform sampler2D u_image;
uniform vec2 u_size;
uniform float u_opacity;
varying vec2 v_uv;
float smin_m(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}

// Fit X400's 504x368+400+72 into the readable centre at a uniform scale
// of 540/480. Only the peripheral scenery fans out under the dials.
// The tangent at either seam is 1/scale. Endpoints land at 0 and 1088.
vec2 mapUV() {
    float x = (v_uv.x - 0.5) * 1632.0;
    float d = max(abs(x) - 283.5, 0.0);
    float side = x < 0.0 ? 400.0 : 184.0;
    float inv = 1.0 / 1.125;
    float extra = d * inv / (1.0 + d * (inv / side - 1.0 / 532.5));
    float px = 652.0 + sign(x) * (min(abs(x) * inv, 252.0) + extra);
    return vec2(clamp(px / 1088.0, 0.0, 1.0), v_uv.y);
}
float dialAlpha(vec3 rgb) {
    float wy = 64.0 + v_uv.y * 540.0;
    float ax = abs(v_uv.x - 0.5) * 1632.0;
    const float fPx = 52.0;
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
    float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
    float dayBoost = smoothstep(0.60, 0.90, luma);
    float fSide = fPx * (1.0 + 0.35 * dayBoost);
    float fTop = clamp(fPx * (0.85 + 0.25 * dayBoost), 24.0, 92.0);
    float fBot = clamp(fPx * 0.85, 28.0, 64.0);
    float nd = -smin_m(-(sdSide / fSide), -(sdTop / fTop), 0.45);
    nd = -smin_m(-nd, -(sdBot / fBot), 0.45);
    float ma = 1.0 - smoothstep(-1.0, 0.0, nd);
    ma = ma * (1.0 - 0.35 * dayBoost * (1.0 - ma));
    // Keep the factory speed, gear and status areas visible. No imitation
    // gauges or diagnostic speed source. Stock assisted driving wins 0x111.
    // Round the inner ends of the two openings. The feather ends before
    // the nearest edge of the X400 guidance area (ax = 283.5).
    vec2 gap = vec2(max(490.0 - ax, 0.0) / 154.0, (wy - 357.0) / 117.0);
    return ma * smoothstep(0.95, 1.33, length(gap));
}
)";
static const char kFullViewAtlas[] = R"(void main() {
    vec2 uv = mapUV();
    vec2 l = uv * u_size;
    float th = u_size.y * 1.5;
    vec2 c = clamp(vec2(l.x * 0.5 + 0.25, l.y * 0.5), vec2(0.5), u_size * 0.5 - 0.5);
    float y = texture2D(u_image, vec2(uv.x, clamp(l.y, 0.5, u_size.y - 0.5) / th)).r;
    float u = texture2D(u_image, vec2(c.x / u_size.x, (u_size.y + c.y) / th)).r - 128.0 / 255.0;
    float v = texture2D(u_image, vec2((u_size.x * 0.5 + c.x) / u_size.x, (u_size.y + c.y) / th)).r - 128.0 / 255.0;
    vec3 rgb = vec3(y + 1.402 * v, y - 0.344136 * u - 0.714136 * v, y + 1.772 * u);
    float ma = dialAlpha(rgb);
    if (ma <= 0.002) discard;
    gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), u_opacity * ma);
})";
static const char kFullViewBlock[] = R"(float byte_of(float s) { return floor(s * 255.0 + 0.5); }
vec3 rgb565(float lo, float hi) {
    float v = hi * 256.0 + lo;
    float r = floor(v / 2048.0);
    float g = floor(mod(v, 2048.0) / 32.0);
    float b = mod(v, 32.0);
    return vec3(r / 31.0, g / 63.0, b / 31.0);
}
void main() {
    vec2 uv = mapUV();
    vec2 p = clamp(floor(uv * u_size), vec2(0.0), u_size - 1.0);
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
    float ma = dialAlpha(c);
    if (ma <= 0.002) discard;
    gl_FragColor = vec4(clamp(c, 0.0, 1.0), u_opacity * ma);
})";
}  // namespace crs
