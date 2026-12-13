Based on Paget96 Garage by Danijel Markov (Paget96) - github.com/Paget96/Paget96-Garage

# Графический модуль для «Света и салона»

В основном каталоге `silinyuriy/idrive7-apps` на ветке `main` опубликован [оригинальный p96-renderd 0.3.8](../third-party/ambient-ru/store/p96-renderd/). Для установки обновите источник в MGU Store. «Свет и салон (RU)» запрашивает модуль как зависимость. «Часы и поездки» сохраняют свой отдельный режим отображения. Общий модуль idrive7-renderd остаётся на месте.

[Версия автора](https://github.com/Paget96/Paget96-Garage/tree/d655b4ff02378a0bf07d86a55aeb38f89b10b751/renderer) включена без изменений. [Архив исходников](../third-party/ambient-ru/store/renderer-source.tar.gz) содержит код сборки, инструменты подготовки изображений и уведомления автора. Лицензия GPL-3.0-only с условиями [NOTICE](../third-party/ambient-ru/store/p96-renderd/NOTICE). Изображения BMW G20 330i подготовлены автором в Blender по [модели Gerda](https://sketchfab.com/3d-models/bmw-g20-330i-87c972d41e9e4717b2d2db206bf315ae) с лицензией Sketchfab Free Standard. В комплект входят готовые изображения, исходной 3D-модели в нём нет.

Проверка `python3 third-party/ambient-ru/repo_tree.py` сравнивает содержимое и права каждого файла с деревом `renderer/prebuilt` в Git автора и сверяет архив исходников по SHA-256. При проверке упаковщиком MGU Store файлы программы, ресурсы и службы совпали с [релизом автора](https://github.com/Paget96/Paget96-Garage/releases/tag/catalog). Сведения о зависимостях и удалении в формате репозитория дополнительно находятся в манифесте компонента. Скрипт импорта 0.3.3 относится к исторической версии. Запускать его для установки не требуется.
