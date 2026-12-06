# System Monitor — Монитор системы

Russian localization **1.0.10** of [hexlay/idrive7-system-monitor](https://github.com/hexlay/idrive7-system-monitor), based on upstream **1.0.9**, commit `145ca1f72b1e3e13ea9b2fb33ab3300700378077`.

**[Описание, настройки и пояснение показаний на русском](README.ru.md)**

The application monitors the MGU head unit’s processor and memory. It does not read vehicle signals, open network connections, change the car, or terminate processes. Monitoring runs only while its screen is visible.

App source and System Monitor-specific tests: **GPL-3.0-or-later**, see [LICENSE](LICENSE). The inherited runtime, memory icon and renderer integration retain the MIT notice in [LICENSE.MIT](LICENSE.MIT) and [NOTICE](NOTICE). LICENSE and NOTICE ship in the application package. Original app author: **hexlay**; app runtime: **cauliflowermossgrape**.

Local changes: Russian UI and dynamic units, readable Russian card/chart layouts, literal rendering of process names, and an explicit synthetic-data label. Sampling, grouping, sorting, read-only permissions and foreground-only operation are preserved.
