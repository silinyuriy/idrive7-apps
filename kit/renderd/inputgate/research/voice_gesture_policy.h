#pragma once
#include <cstdint>

// Offline reference policy only. The production inputgate does not include it.
// A future consumer adapter must provide validated, decoded gesture events,
// a verified consumer identity, and a nonblocking, acknowledged stop request.
namespace voice_policy {
enum class Phase { press, held, release, invalid };
enum class Decision { forward, consume };
struct Event {
    Phase phase;
    std::uint64_t gesture; // adapter-assigned identity, never an assumed wire field
};
struct State {
    bool consumer_verified;
    bool schema_verified;
    bool parked;
    bool fresh;
    bool strobe_running;
};
class Gate {
public:
    static constexpr std::uint64_t max_gesture_ms = 5000;
    template <class Stop>
    Decision event(Event e, State s, std::uint64_t now, Stop request_stop) {
        if (!s.consumer_verified || !s.schema_verified || !s.parked || !s.fresh ||
            !e.gesture || e.phase == Phase::invalid) {
            clear();
            return Decision::forward;
        }
        if (active_ && (now < started_ || now - started_ >= max_gesture_ms)) clear();
        if (active_ && e.gesture == gesture_) {
            if (e.phase == Phase::release) clear();
            return Decision::consume;
        }
        // Never swallow an orphan release/hold or an unrelated gesture.
        if (active_) { clear(); return Decision::forward; }
        if (e.phase != Phase::press || !s.strobe_running) return Decision::forward;
        // No acknowledgement, no interception. This callback must be nonblocking.
        // It confirms admission of the stop request, not completion of the lamps' cleanup.
        if (!request_stop()) return Decision::forward;
        active_ = true;
        gesture_ = e.gesture;
        started_ = now;
        return Decision::consume;
    }
    void clear() { active_ = false; gesture_ = 0; started_ = 0; }
private:
    bool active_ = false;
    std::uint64_t gesture_ = 0, started_ = 0;
};
}
