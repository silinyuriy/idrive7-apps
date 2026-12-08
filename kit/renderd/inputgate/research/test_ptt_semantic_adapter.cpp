#include "ptt_semantic_adapter.h"
#include <cassert>
#include <iostream>
using namespace voice_policy;
int main() {
    assert(decode_ptt("KEINE_AKTION")==Ptt::idle);
    assert(decode_ptt("PTT_MINUS_TASTER_GEDRUECKT")==Ptt::pressed);
    assert(decode_ptt("PTT_MINUS_TASTER_BERUEHRT")==Ptt::touched);
    assert(decode_ptt("SIGNAL_UNGUELTIG")==Ptt::invalid);
    assert(decode_ptt("unknown")==Ptt::invalid);
    assert(decode_ptt(-1)==Ptt::invalid && decode_ptt(3)==Ptt::invalid && decode_ptt(255)==Ptt::invalid);
    assert(decode_ptt(0)==Ptt::idle && decode_ptt(1)==Ptt::pressed && decode_ptt(2)==Ptt::touched);
    PttAdapter a;
    const PttSource p{ptt_service,ptt_notification,ptt_instance};
    const State ready{true,true,true,true,true};
    State off=ready;off.strobe_running=false;
    const auto f=Decision::forward,c=Decision::consume;
    int stops=0;
    auto stop=[&](){++stops;return true;};
    auto refused=[&](){++stops;return false;};
    assert(a.event(p,Ptt::pressed,ready,0,stop)==f && stops==0);
    assert(a.event(p,Ptt::idle,ready,1,stop)==f);
    assert(a.event(p,Ptt::touched,ready,2,stop)==f && stops==0);
    assert(a.event({0xb508,ptt_notification,1},Ptt::pressed,ready,3,stop)==f && stops==0);
    assert(a.event({ptt_service,0x8005,1},Ptt::pressed,ready,3,stop)==f && stops==0);
    assert(a.event({ptt_service,ptt_notification,2},Ptt::pressed,ready,3,stop)==f && stops==0);
    assert(a.event(p,Ptt::pressed,ready,4,stop)==c && stops==1);
    assert(a.event(p,Ptt::pressed,off,5,stop)==c && stops==1);
    assert(a.event(p,Ptt::touched,off,6,stop)==c && stops==1);
    assert(a.event(p,Ptt::idle,off,7,stop)==c && stops==1);
    assert(a.event(p,Ptt::idle,off,8,stop)==f);
    assert(a.event(p,Ptt::pressed,off,10,stop)==f);
    assert(a.event(p,Ptt::pressed,ready,11,stop)==f && stops==1);
    assert(a.event(p,Ptt::idle,ready,12,stop)==f);
    assert(a.event(p,Ptt::pressed,ready,13,refused)==f && stops==2);
    assert(a.event(p,Ptt::pressed,ready,14,stop)==f && stops==2);
    assert(a.event(p,Ptt::idle,ready,15,stop)==f);
    // Verify the four observed press intervals without pretending that the
    // old report's unknown value on release was a verified idle observation.
    const std::uint64_t intervals[]={100,82,896,198};
    std::uint64_t t=1000;
    for(auto dt:intervals) {
        const int before=stops;
        assert(a.event(p,Ptt::pressed,ready,t,stop)==c && stops==before+1);
        assert(a.event(p,Ptt::invalid,off,t+dt,stop)==f);
        assert(a.event(p,Ptt::pressed,ready,t+dt+1,stop)==f && stops==before+1);
        assert(a.event(p,Ptt::idle,off,t+dt+2,stop)==f);
        t+=dt+1000;
    }
    State unverified=ready;unverified.consumer_verified=false;
    assert(a.event(p,Ptt::pressed,unverified,t,stop)==f);
    assert(a.event(p,Ptt::pressed,ready,t+1,stop)==f);
    assert(a.event(p,Ptt::idle,ready,t+2,stop)==f);
    assert(a.event(p,Ptt::pressed,ready,t+3,stop)==c);
    State stale=off;stale.fresh=false;
    assert(a.event(p,Ptt::pressed,stale,t+4,stop)==f);
    assert(a.event(p,Ptt::idle,off,t+5,stop)==f);
    assert(a.event(p,Ptt::pressed,ready,t+6,stop)==c);
    assert(a.event(p,Ptt::idle,off,t+6+Gate::max_gesture_ms,stop)==f);
    std::cout<<"Semantic PTT adapter: exact symbols, four observed intervals, neutral baseline and fail-open cases passed\n";
}
