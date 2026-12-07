/* SPDX-License-Identifier: GPL-3.0-or-later */
#define main upstream_compositor_main
#include "compositor_test.cpp"
#undef main
static bool visible(Rig &r, Layer *l)
{
    FakeGraph *g = r.g("hud");
    return g && l->drawable(0) && g->shown.quads[l->drawable(0)].visible;
}
static void fixed_case(uint64_t budget)
{
    Rig r(budget);
    r.comp->set_fade_ms(250);
    std::string err;
    VideoParams vp; vp.w=452; vp.h=200; vp.fps=30;
    LayerParams mp=params(Klass::Content,R(174,140,452,200),true);
    mp.x400_map_video=true;
    uint32_t mid=r.comp->add_video(1,r.hud,mp,vp,r.now,&err);
    auto *map=static_cast<VideoLayer*>(r.comp->layer(1,mid));
    std::vector<uint8_t> pixels(452*300,127);
    LayerParams tp=params(Klass::Overlay,R(380,352,296,54));
    tp.avoid_video=true;tp.x400_eta_over_map=true;tp.guide_hold=false;tp.yield=true;
    uint32_t tid=r.comp->add_effect(2,r.hud,tp,"",kFill,0,r.now,&err);
    auto *label=r.comp->layer(2,tid);
    ok("created fixed overlay",map&&label&&err.empty());
    if(!map||!label)return;
    map->offer(pixels.data(),r.now);
    r.step(10);r.slots.on_shown(0x01000400,r.now);r.run(1000);
    ok("fixed label visible",visible(r,label));
    map->params.rect.y=250;r.comp->changed(map);
    r.run(1000);
    ok("known map can move under fixed label",visible(r,label));
    ok("label retains configured coordinates",label->params.rect==tp.rect);
    map->params.rotate=1;r.comp->changed(map);r.run(1000);
    ok("unknown map geometry still blocks",!visible(r,label));
    map->params.rotate=0;r.comp->changed(map);r.run(1000);
    ok("known map returns",visible(r,label));
    LayerParams fp=params(Klass::Content,R(390,350,400,120));
    uint32_t fid=r.comp->add_video(3,r.hud,fp,vp,r.now,&err);
    auto *foreign=static_cast<VideoLayer*>(r.comp->layer(3,fid));
    ok("foreign video created",foreign!=nullptr);
    if(!foreign)return;
    foreign->offer(pixels.data(),r.now);r.run(1000);
    ok("unrelated video remains protected",!visible(r,label));
    r.comp->remove_owner(3);r.run(1200);
    ok("removing unrelated video restores fixed label",visible(r,label));
    label->params.x400_eta_over_map=false;r.comp->changed(label);r.run(1000);
    ok("legacy guarded label cannot overlap map",!visible(r,label));
}
int main()
{
    fixed_case(0);fixed_case(100*1024);
    std::printf("fixed_map_overlap: %d failures\n",failures);
    return failures?1:0;
}
