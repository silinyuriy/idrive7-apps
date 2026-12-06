# Снимки выпуска System Monitor и новых defaults

Все показания на этих PNG синтетические. Снимки System Monitor построены из его SampleSampler и проверочных сценариев реальным русским рендерером; никакие процессы рабочей среды или автомобиля здесь не показаны.

- `system-monitor-overview.png` — обзор памяти, CPU и трёхминутная история.
- `system-monitor-processor.png` — ядра, температура MGU и загрузка программ.
- `system-monitor-processes.png` — таблица приложений/процессов.
- `system-monitor-restricted.png` — ограниченная видимость процессов без ложного нуля.
- `fuel-price-unset.png` — новая установка Live Data: RUB и цена «Не задана».

Версии: System Monitor 1.0.10, Live Data 1.2.21. Полный набор проверок и происхождение исходников описаны в [RUSSIAN-QUALITY.md](../../../RUSSIAN-QUALITY.md). Сценарии повторяются командами `test_sys_monitor_layout.js` и `test_ru_all_apps.py` после русской preview-сборки. Снимки не подтверждают установку пакетов на автомобиль.
