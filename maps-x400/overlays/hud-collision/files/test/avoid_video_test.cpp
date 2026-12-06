/* SPDX-License-Identifier: GPL-3.0-or-later
 * HUD annotation/video collision regressions. Reuses the upstream Rig and
 * its fake renderer, whose pending and successfully flushed states differ. */
#define main upstream_compositor_main
#include "compositor_test.cpp"
#undef main

static bool is_visible(Rig &r, Layer *l)
{
    FakeGraph *g = r.g("hud");
    return g && l->drawable(0) && g->shown.quads[l->drawable(0)].visible;
}

static void collision_case(uint64_t budget)
{
    Rig r(budget);
    r.comp->set_fade_ms(250);
    std::string err;
    VideoParams vp;
    vp.w = 452; vp.h = 200; vp.fps = 30;
    LayerParams mp = params(Klass::Content, R(174, 140, 452, 200), true);
    const uint32_t mid = r.comp->add_video(1, r.hud, mp, vp, r.now, &err);
    VideoLayer *map = static_cast<VideoLayer *>(r.comp->layer(1, mid));
    std::vector<uint8_t> pixels(452 * 300, 127);
    map->offer(pixels.data(), r.now);
    LayerParams tp = params(Klass::Overlay, R(380, 352, 296, 54));
    tp.avoid_video = true; tp.guide_hold = false; tp.yield = true;
    const uint32_t tid = r.comp->add_effect(2, r.hud, tp, "", kFill, 0, r.now, &err);
    Layer *text = r.comp->layer(2, tid);
    ok("video and protected annotation created", map && text && err.empty());
    if (!map || !text) return;
    r.step(10);
    r.slots.on_shown(0x01000400, r.now);
    r.run(1000);
    ok("annotation in free area is visible", is_visible(r, text));
    Compositor::VideoBounds bounds;
    ok("actual map geometry is exported", r.comp->video_bounds(mid, &bounds) && bounds.known &&
       bounds.shown_visible && bounds.shown == mp.rect && bounds.pending == mp.rect);

    // Both sets arrive before a status poll: the next scene must stay safe.
    map->params.rect.y = 220;
    r.comp->changed(map);
    pixels[0] = 180; map->offer(pixels.data(), r.now);
    r.step(1);
    ok("map moving into text hides it in the same scene transaction", !is_visible(r, text));
    std::string reason;
    ok("native status explains collision", r.comp->state(tid, &reason) == LayerState::Suspended &&
       reason.find("video") != std::string::npos);
    r.step(1);
    ok("subsequent tick cannot revive overlapping text", !is_visible(r, text));

    map->params.rect = mp.rect;
    r.comp->changed(map);
    r.run(1200);
    ok("text returns only once both old and pending map rectangles are clear", is_visible(r, text));

    // The failed flush must preserve the previous safe scene, then apply both.
    FakeGraph *g = r.g("hud");
    g->fail_flush = true;
    map->params.rect.y = 220; r.comp->changed(map);
    r.step(1);
    ok("failed flush retains the previous non-overlapping scene", is_visible(r, text));
    g->fail_flush = false;
    r.run(1200);
    ok("retry never shows annotation over the moved map", !is_visible(r, text));

    map->params.rect = mp.rect; r.comp->changed(map); r.run(1200);
    text->params.rect.y = 318; r.comp->changed(text); r.step(1);
    ok("manual annotation offset into video is blocked natively", !is_visible(r, text));
    text->params.rect = tp.rect; r.comp->changed(text); r.run(1200);
    ok("manual annotation offset back outside video recovers", is_visible(r, text));

    map->params.rotate = 1; r.comp->changed(map); r.step(1);
    ok("unknown transformed video footprint fails closed", !is_visible(r, text));
    ok("status marks transformed geometry unknown", r.comp->video_bounds(mid, &bounds) && !bounds.known);
    map->params.rotate = 0; r.comp->changed(map); r.run(1200);
    ok("known geometry returns after transformed placement has flushed away", is_visible(r, text));

    // Both clients hide while the target retains last_drawn for its fade.
    // A moved, now-visible=false video is still drawn at its NEW rectangle.
    map->params.rect.y = 220; map->params.visible = false; r.comp->changed(map);
    text->params.visible = false; r.comp->changed(text);
    r.step(1);
    ok("fade-out hidden-but-drawn pending map still blocks text", !is_visible(r, text));
    for (int i = 0; i < 30; i++) {
        r.step(10);
        ok("every fade-out flush remains free of annotation/video overlap", !is_visible(r, text));
    }
    map->params.rect = mp.rect; map->params.visible = true; r.comp->changed(map);
    text->params.visible = true; r.comp->changed(text);
    map->offer(pixels.data(), r.now);
    r.run(1200);
    ok("annotation returns with a new safe map after fade-out", is_visible(r, text));

    // Border contact is safe; a single pixel of intersection is not.
    text->params.rect.y = 340; r.comp->changed(text); r.run(1200);
    ok("adjacent edges do not count as overlap", is_visible(r, text));
    text->params.rect.y = 339; r.comp->changed(text); r.step(1);
    ok("one pixel of overlap hides the complete protected layer", !is_visible(r, text));

    // Keep an ordinary overlay intact: the extension is opt-in.
    text->params.avoid_video = false; r.comp->changed(text); r.run(1200);
    ok("ordinary overlays preserve upstream behavior", is_visible(r, text));
    text->params.avoid_video = true; r.comp->changed(text); r.step(1);
    ok("enabling the guard on an existing layer takes effect atomically", !is_visible(r, text));
    r.comp->remove_owner(1); r.run(1200);
    ok("removed video no longer reserves its former rectangle", is_visible(r, text));
}

int main()
{
    collision_case(0);
    collision_case(100 * 1024);
    std::printf("avoid_video: %d failures\n", failures);
    return failures ? 1 : 0;
}
