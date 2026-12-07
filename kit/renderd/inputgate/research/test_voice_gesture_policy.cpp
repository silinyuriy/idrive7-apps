#include "voice_gesture_policy.h"
#include <cassert>
#include <iostream>
using namespace voice_policy;
int main() {
    Gate g;
    const State ready{true,true,true,true,true};
    State off=ready; off.strobe_running=false;
    int stops=0;
    auto ack=[&](){++stops;return true;};
    auto no_ack=[&](){++stops;return false;};
    auto f=Decision::forward, c=Decision::consume;
    assert(g.event({Phase::press,1},off,0,ack)==f && stops==0);
    assert(g.event({Phase::release,1},off,10,ack)==f);
    assert(g.event({Phase::press,2},ready,100,no_ack)==f && stops==1);
    assert(g.event({Phase::release,2},ready,110,ack)==f && stops==1);
    assert(g.event({Phase::press,3},ready,200,ack)==c && stops==2);
    assert(g.event({Phase::press,3},off,201,ack)==c && stops==2);
    assert(g.event({Phase::held,3},off,1200,ack)==c && stops==2);
    assert(g.event({Phase::release,3},off,2000,ack)==c && stops==2);
    assert(g.event({Phase::press,4},off,2100,ack)==f && stops==2);
    assert(g.event({Phase::press,5},ready,2200,ack)==c);
    assert(g.event({Phase::release,5},off,7200,ack)==f);
    assert(g.event({Phase::held,6},ready,7300,ack)==f);
    for (int i=0;i<4;i++) {
        State s=ready;
        if (i==0) s.consumer_verified=false;
        if (i==1) s.schema_verified=false;
        if (i==2) s.parked=false;
        if (i==3) s.fresh=false;
        int before=stops;
        assert(g.event({Phase::press,7},s,8000,ack)==f && stops==before);
    }
    assert(g.event({Phase::press,8},ready,8100,ack)==c);
    assert(g.event({Phase::invalid,8},ready,8200,ack)==f);
    assert(g.event({Phase::release,8},off,8300,ack)==f);
    assert(g.event({Phase::press,9},ready,8400,ack)==c);
    State stale=off; stale.fresh=false;
    assert(g.event({Phase::held,9},stale,8500,ack)==f);
    assert(g.event({Phase::release,9},off,8600,ack)==f);
    assert(g.event({Phase::press,10},ready,8700,ack)==c);
    assert(g.event({Phase::press,11},off,8800,ack)==f);
    assert(g.event({Phase::release,10},off,8900,ack)==f);
    assert(g.event({Phase::press,12},ready,9000,ack)==c);
    assert(g.event({Phase::release,12},off,8999,ack)==f);
    assert(g.event({Phase::press,0},ready,9100,ack)==f);
    std::cout << "Offline voice gesture policy: all assertions passed\n";
}
