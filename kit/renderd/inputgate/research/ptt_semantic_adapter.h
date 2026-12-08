#pragma once
#include "voice_gesture_policy.h"
#include <cstdint>
#include <cstring>

// Host-side semantic adapter. No wire offsets, HMI hooks or vehicle writes.
// The caller must decode the notification through the verified schema and
// prove which actual consumer receives it before enabling this policy.
namespace voice_policy {
constexpr std::uint16_t ptt_service=0xB505, ptt_notification=0x8004, ptt_instance=1;
enum class Ptt : int { idle=0, pressed=1, touched=2, invalid=3 };
inline Ptt decode_ptt(int v) {
    switch(v) {
    case 0: return Ptt::idle;
    case 1: return Ptt::pressed;
    case 2: return Ptt::touched;
    default: return Ptt::invalid;
    }
}
inline Ptt decode_ptt(const char *v) {
    if (!v) return Ptt::invalid;
    if (std::strcmp(v,"KEINE_AKTION")==0) return Ptt::idle;
    if (std::strcmp(v,"PTT_MINUS_TASTER_GEDRUECKT")==0) return Ptt::pressed;
    if (std::strcmp(v,"PTT_MINUS_TASTER_BERUEHRT")==0) return Ptt::touched;
    return Ptt::invalid;
}
struct PttSource { std::uint16_t service, notification, instance; };
class PttAdapter {
public:
    template<class Stop>
    Decision event(PttSource src, Ptt value, State s, std::uint64_t now, Stop request_stop) {
        if(src.service!=ptt_service || src.notification!=ptt_notification || src.instance!=ptt_instance)
            return Decision::forward;
        if(!s.consumer_verified || !s.schema_verified || !s.parked || !s.fresh || value==Ptt::invalid) {
            clear();
            return Decision::forward;
        }
        // Never arm from a held button, reconnect, or invalid reading.
        // Establish a neutral baseline before treating any press as new.
        if(value==Ptt::idle) {
            Decision d=Decision::forward;
            if(down_) d=gate_.event({Phase::release,serial_},s,now,request_stop);
            neutral_=true; down_=false;
            return d;
        }
        if(!neutral_) return Decision::forward;
        if(value==Ptt::touched) {
            if(!down_) return Decision::forward;
            // Touch is NOT an observed release: wait for explicit neutral.
            return gate_.event({Phase::held,serial_},s,now,request_stop);
        }
        if(value!=Ptt::pressed) { clear(); return Decision::forward; }
        if(down_) return gate_.event({Phase::held,serial_},s,now,request_stop);
        down_=true;
        if(++serial_==0) ++serial_;
        return gate_.event({Phase::press,serial_},s,now,request_stop);
    }
    void clear() { gate_.clear(); neutral_=false; down_=false; }
private:
    Gate gate_;
    bool neutral_=false, down_=false;
    std::uint64_t serial_=0;
};
}
