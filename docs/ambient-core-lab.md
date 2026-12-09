# Independent ambient core lab — 2026-12-10

Status: host-only prototype, not an installed app or vehicle service. Main and the installed Ambient 2.8.45 are unchanged. No external light commands or new UDS requests. No third-party code copied. MIT code from this repository only.

## Survey

Reviewed original Ambient Config (MIT), IterioDev Comfort (PolyForm Strict, permission required to modify), Ambient RGB Controller (custom personal-use licence), NamelsMissing G21 Ambient Lighting (GPL-3), AlexP50 Ambient Studio (MIT), Aref Cabin Light (MIT), Marku Ambient Studio (MIT), DarkMuse1 Russian fork (MIT), Paget96 Garage Lights (GPL-3 with NOTICE), Sembsa Ambient Probe (read-only, no licence located), and SzymonStach19 Ambient (36 modules reported on G05, serial commands).
Sources:
- https://github.com/gavincunningham2003-dot/bmw/blob/3162396048ca5543e535714f2e08bd309758db8b/bmw-g20-idrive-rgb/PROTOCOL_FINDINGS.md
- https://github.com/gavincunningham2003-dot/bmw/blob/3162396048ca5543e535714f2e08bd309758db8b/bmw-g20-idrive-rgb/ARCHITECTURE.md
- https://github.com/IterioDev/car-apps/tree/main/tools/iteriodev-comfort
- https://github.com/NamelsMissing/mgu-apps/tree/main/apps/g21_ambient
- https://github.com/alexp50/bmw-apps/tree/main/apps/ambient_studio_full
- https://github.com/arefahmad/idrive7-apps/tree/main/apps/aref_ambient
- https://github.com/istt1899/x3/tree/main/ambient-studio
- https://github.com/DarkMuse1/idrive7-apps-ru
- https://github.com/Paget96/Paget96-Garage/tree/develop/apps/p96_lights
- https://github.com/sembsa/idrive7-ambient
- https://github.com/SzymonStach19/ambient-modes
- https://github.com/cauliflowermossgrape/idrive7-apps/tree/main/apps/ambient_config

No reviewed code proves simultaneous arbitrary two-colour physical output on this G30. ENET reported ~14 ms ACK latency on a G20, not MGU or optical timing. IterioDev also serializes TASU calls; a different process alone does not remove gateway latency. OEM menu slots are not arbitrary RGB.

## Actual data and proposed next steps

The latest archive (7) was verified against all 15 manifest SHA256 hashes. Two completed normal Champagne/Indigo captures with 39 acknowledged commands each. The fixture added here contains only relative times and already-observed command metadata. The first-pass reply/wait sums are 4009/4004 ms, gaps 55/83 ms. Thus eliminating scheduler gaps alone yields approximately 1.4–2.0% first-pass improvement. ACK spread 3872/3887 ms. ACK is not optical proof. A healthy and exclusively owned inventory with comparable RGB readback is REQUIRED to plan deltas; the actual current 10 flagged records fail. The symbolic planner sends nothing, does not certify FF semantics, and cannot issue a group command. In simulation only, a change to the seven upper modules requires seven symbolic updates instead of nineteen; changing both colours requires nineteen. Cancelling an intent or a refusal requires fresh readback; no two requests in flight.

Next architecture milestone: independent measurement of native transport queueing, method-return and reply latency with passive timing of existing exchanges. Compare a read-only bench/parked ENET measurement with MGU on the same G30 before considering a dedicated service. Retain the already installed 2.8.45 single-console reference experiment and documented OEM brightness hypothesis. A real vehicle adapter, exclusive ownership, tested rollback, verified hardware semantics and in-car results remain necessary before installing a new controller.
