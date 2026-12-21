#!/usr/bin/env python3
"""Apply the reviewable HUD ETA overlay to upstream Maps on cluster.

All anchors and JSON structures are checked before any target file is written.
The upstream locale generator is run by prepare.py after this program.
"""
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
MARKER = 'MAPS_X400_HUD_ETA'

RU_CONTROLS = {
    "Restart head unit": "Перезапустить головное устройство",
    "Hide BMW's turn box": "Скрыть подсказки навигации BMW",
    "Not supported on this head unit": "Головное устройство не поддерживает функцию",
    "Not supported — no cluster display": "Нет экрана на приборной панели",
    "Not supported — this cluster": "Эта приборная панель не поддерживается",
    "Not supported — this CarPlay version": "Версия CarPlay не поддерживается",
    "Not supported — this Android Auto version": "Версия Android Auto не поддерживается",
    "Changed by another tool": "Изменено другой программой",
    "Removed after restart": "Патч будет удалён после перезапуска",
    "Removed — head unit kept restarting": "Патч удалён из-за повторных перезапусков",
    "Removed — Android Auto crashed": "Патч удалён из-за сбоя Android Auto",
    "Patched after restart": "Патч применится после перезапуска",
    "Cluster map: {0}": "Карта на приборной панели — {0}",
    "Showing {0}": "На экране — {0}",
    "Hide phone's turn card": "Скрыть подсказки навигации с телефона",
    "Failed — press Patch to try again": "Сбой. Для повтора нажмите «Применить патч»",
    "{0} — possible in {1} min": "{0} — повтор через {1} мин",
    "Possible in {0} min": "Повтор через {0} мин",
    "{0} MB": "{0} МБ",
    "{0} KB": "{0} КБ",
    "Wi-Fi hotspot off": "Точка доступа Wi-Fi выключена",
    "the head unit stayed on": "головное устройство не выключилось",
    "Too large to save": "Файл слишком велик",
    "Show on": "Где показывать карту",
    "Cluster": "Приборная панель",
    "HUD (experimental)": "Проекция (тест)",
    "Cluster and HUD (experimental)": "Панель и проекция (тест)",
    "HUD": "Проекция",
    "HUD map: {0}": "Карта на проекции — {0}",
    "Showing": "Отображается",
    "Centre": "По центру",
    "{0} px right": "Вправо на {0} пкс",
    "{0} px left": "Влево на {0} пкс",
    "{0} px up": "Вверх на {0} пкс",
    "{0} px down": "Вниз на {0} пкс",
    "Own settings for this driver": "Отдельные настройки для этого водителя",
    "Driver profile can't be read": "Не удалось прочитать профиль водителя",
    "Keep HUD map over BMW's pop-ups": "Карта на проекции поверх уведомлений BMW"
}

PREVIOUS_WORDS = {
    'HUD ETA': 'ETA на проекции',
    'Show arrival on HUD': 'Время прибытия на проекции',
    'ETA placement': 'Расположение ETA',
    'Bottom right': 'Снизу справа',
    'Top right': 'Сверху справа',
    'ETA offset: {0}, {1}': 'Сдвиг ETA: {0}, {1}',
    'Move ETA left': 'ETA влево',
    'Move ETA right': 'ETA вправо',
    'Move ETA up': 'ETA вверх',
    'Move ETA down': 'ETA вниз',
    'Reset ETA position': 'Сбросить положение ETA',
    'ETA: Off': 'ETA: выключено',
    'ETA: Connecting to renderer…': 'ETA: подключение…',
    'ETA: HUD is unavailable': 'ETA: проекция недоступна',
    'ETA: Renderer cannot show text': 'ETA: текст недоступен на проекции',
    'ETA: Waiting for route data': 'ETA: нет свежих данных маршрута',
    'ETA: Waiting for the map on HUD': 'ETA: ожидание карты на проекции',
    'ETA: Sending to HUD…': 'ETA: передача на проекцию…',
    'ETA: Shown on HUD': 'ETA: показано на проекции',
}
WORDS = dict(PREVIOUS_WORDS)
WORDS.update({
    'Map view': 'Вид карты',
    'Fullscreen': 'Полноэкранный',
    'Cluster map: Fullscreen': 'Карта на приборной панели во весь экран',
    'Fullscreen requires a compatible ID7 renderer': 'Полноэкранный режим недоступен на этой версии iDrive',
    'Cluster map: Standard until the panel is free': 'Пока приборная панель занята, карта в стандартном режиме',
    'HUD ETA': 'Навигация на проекции',
    'Show arrival on HUD': 'Подсказки на проекции',
    'ETA placement': 'Положение',
    'ETA element: {0}': 'Элемент: {0}',
    'ETA element: All hints': 'Элемент: Все подсказки',
    'All hints': 'Все подсказки',
    'Next maneuver': 'Ближайший манёвр',
    'Arrival time': 'Время прибытия',
    'Remaining trip': 'Остаток пути',
    'ETA offset: {0}, {1}': 'Сдвиг подсказок: {0}, {1}',
    'Move ETA left': 'Подсказки влево', 'Move ETA right': 'Подсказки вправо',
    'Move ETA up': 'Подсказки вверх', 'Move ETA down': 'Подсказки вниз',
    'Reset ETA position': 'Сбросить положение подсказок',
    'ETA: Off': 'Подсказки выключены',
    'ETA: Connecting to renderer…': 'Подключение…',
    'ETA: HUD is unavailable': 'Проекция недоступна',
    'ETA: Renderer cannot show text': 'Текст недоступен на проекции',
    'ETA: Waiting for route data': 'Нет свежих данных маршрута',
    'ETA: Waiting for the map on HUD': 'Ожидание карты на проекции',
    'ETA: Sending to HUD…': 'Передача подсказок на проекцию…',
    'ETA: Shown on HUD': 'Подсказки показаны на проекции',
    'ETA: Renderer update required': 'Требуется обновление службы',
    'ETA: Map geometry unavailable': 'Геометрия карты недоступна',
    'ETA: No room outside the map': 'Нет свободного места вне карты',
})

# Attributes are read/subscribe. queryContent is the schema's read-only
# request for the next navigation events; no route/control writes are added.
NAV_PROXIES = {
    'de.bmw.infotainment.navigation.guiding.GuidanceEventList': {
        'instances': ['Main_Instance'], 'methods': ['queryContent']},
    'de.bmw.infotainment.KombiIF': {
        'instances': ['1'], 'attributes': {'statusShowTimeDate': 'rs'}},
    'de.bmw.infotainment.navigation.projectedmodeguiding.ProjectedModeGuiding': {
        'instances': ['Main_Instance'], 'attributes': {'waypoints': 'rs'}},
    'de.bmw.infotainment.navigation.guiding.Guidance': {
        'instances': ['Main_Instance'], 'attributes': {'guidingProvider': 'rs'}},
    'de.bmw.infotainment.a4a.carplay.CarPlayManager': {
        'instances': ['CarPlayManagerInst1'],
        'attributes': {'projectedGuidanceActive': 'rs', 'projectedGuidanceMetadataAvailable': 'rs'}},
    'de.bmw.infotainment.sdi.aap.androidautoprojectedmanager.AndroidAutoProjectedManager': {
        'instances': ['AndroidAutoProjectedManagerInst1'],
        'attributes': {'projectedGuidanceActive': 'rs', 'projectedGuidanceMetadataAvailable': 'rs'}},
}


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode()


def replace_once(text, old, new, name):
    if text.count(new) == 1:
        return text  # idempotent on this exact wiring
    if text.count(old) == 1:
        return text.replace(old, new, 1)
    raise ValueError(f'{name}: expected one unchanged anchor (found {text.count(old)})')


def wire_entry(text):
    # Normalize our previous release's exact status block, then apply the
    # same anchored baseline wiring. This permits an archive from either
    # release to be rebuilt without duplicated RHMI bindings.
    old_status = "            hud: t('ETA: HUD is unavailable'), unsupported: t('ETA: Renderer cannot show text'),\n"
    new_status = old_status + (
        "            update: t('ETA: Renderer update required'), geometry: t('ETA: Map geometry unavailable'),\n"
        "            space: t('ETA: No room outside the map'),\n")
    if new_status in text:
        if text.count(new_status) != 1:
            raise ValueError('status upgrade normalization: ambiguous block')
        text = text.replace(new_status, old_status, 1)
    replacements = [
        ("const { ProfileSync, sessionReader } = require('./profile_sync.js');",
         "const { ProfileSync, sessionReader } = require('./profile_sync.js');\n"
         "/* MAPS_X400_HUD_ETA: drawing has its own lifecycle, independent of the control panel. */\n"
         "const { HudEtaRuntime, PLACES: ETA_PLACES } = require('./hud_eta_runtime.js');"),
        ("const HUD_CENTRE_NAME = 'wocHudCentre';",
         "const HUD_CENTRE_NAME = 'wocHudCentre';\n"
         "const ETA_HEAD_NAME = 'wocEtaHead';\n"
         "const ETA_NAME = 'wocEta';\n"
         "const ETA_PLACE_NAME = 'wocEtaPlace';\n"
         "const ETA_STATUS_NAME = 'wocEtaStatus';\n"
         "const ETA_POS_NAME = 'wocEtaPos';\n"
         "const ETA_RESET_NAME = 'wocEtaReset';\n"
         "const ETA_MOVE_NAMES = { left: 'wocEtaLeft', right: 'wocEtaRight', up: 'wocEtaUp', down: 'wocEtaDown' };"),
        ("        this._control = new WazeClusterControl({ log: logger });",
         "        this._eta = new HudEtaRuntime({ someipBuilders, log: logger });\n"
         "        this._eta.on('change', () => this._render());\n"
         "        this._eta.on('settings', () => {\n"
         "            this._reportVisibilityStatus(this._visible);\n"
         "            this._render();\n"
         "        });\n"
         "        this.on('appStatusProxyReady', () => {\n"
         "            if (this._eta.enabled()) Promise.resolve().then(() => this.registerActive())\n"
         "                .catch((err) => logger.warn(`HUD ETA active status: ${err && err.message}`));\n"
         "        });\n"
         "        this._control = new WazeClusterControl({ log: logger });"),
        ("        this._profiles.start();\n        if (!this.rhmiApplication) {",
         "        this._profiles.start();\n"
         "        this._eta.start();\n"
         "        if (this._eta.enabled()) this.registerActive();\n"
         "        if (!this.rhmiApplication) {"),
        ("            .concat(Object.values(HUD_MOVE_NAMES), [HUD_CENTRE_NAME, CAPTURE_NAME, CAPTURE_STATUS,",
         "            .concat(Object.values(ETA_MOVE_NAMES), [ETA_HEAD_NAME, ETA_NAME, ETA_PLACE_NAME, ETA_STATUS_NAME, ETA_POS_NAME, ETA_RESET_NAME])\n"
         "            .concat(Object.values(HUD_MOVE_NAMES), [HUD_CENTRE_NAME, CAPTURE_NAME, CAPTURE_STATUS,"),
        ("        this._bind(PROFILE_NAME, () => {",
         "        this._bind(ETA_NAME, () => {\n"
         "            delete this._written[`selected:${ETA_NAME}`];\n"
         "            this._eta.setEnabled(!this._eta.enabled());\n"
         "            this._render();\n"
         "        });\n"
         "        this._components[ETA_PLACE_NAME].on('action', (ev) => this._press(ETA_PLACE_NAME, () => {\n"
         "            delete this._written[`cell:${ETA_PLACE_NAME}:SelectedItem`];\n"
         "            this._eta.setPlace(ETA_PLACES[ev && ev.row]);\n"
         "            this._render();\n"
         "        }));\n"
         "        Object.keys(ETA_MOVE_NAMES).forEach((dir) => this._bind(ETA_MOVE_NAMES[dir], () => this._eta.move(dir)));\n"
         "        this._bind(ETA_RESET_NAME, () => this._eta.reset());\n"
         "        this._bind(PROFILE_NAME, () => {"),
        ("            this._control.showOn(SHOWN_ON[ev && ev.row]);",
         "            const nextTarget = SHOWN_ON[ev && ev.row];\n"
         "            if (nextTarget === 'cluster' || nextTarget === 'off') this._eta.mapMovedAway();\n"
         "            this._control.showOn(nextTarget);"),
        ("            [this.unregisterHmiVisible(), this.registerInactive()];",
         "            [this.unregisterHmiVisible(), this._eta.enabled() ? this.registerActive() : this.registerInactive()];"),
        ("        this._setEnabled(HUD_CENTRE_NAME, c.canCentreHud());",
         "        this._setEnabled(HUD_CENTRE_NAME, c.canCentreHud());\n"
         "        const eta = this._eta, etaPos = eta.position();\n"
         "        this._write(ETA_HEAD_NAME, t('HUD ETA'));\n"
         "        this._write(ETA_NAME, t('Show arrival on HUD'));\n"
         "        this._setSelected(ETA_NAME, eta.enabled());\n"
         "        this._writeCell(ETA_PLACE_NAME, 'HeaderText', t('ETA placement'), 'Text');\n"
         "        [t('Bottom right'), t('Top right')].forEach((text, row) =>\n"
         "            this._writeCell(ETA_PLACE_NAME, 'ItemText', text, 'Text', row));\n"
         "        this._writeCell(ETA_PLACE_NAME, 'SelectedItem', ETA_PLACES.indexOf(eta.placement()), 'UInt');\n"
         "        this._setEnabled(ETA_PLACE_NAME, eta.enabled());\n"
         "        this._write(ETA_POS_NAME, t('ETA offset: {0}, {1}', etaPos.x, etaPos.y));\n"
         "        const etaStates = { off: t('ETA: Off'), connecting: t('ETA: Connecting to renderer…'),\n"
         "            hud: t('ETA: HUD is unavailable'), unsupported: t('ETA: Renderer cannot show text'),\n"
         "            route: t('ETA: Waiting for route data'), map: t('ETA: Waiting for the map on HUD'),\n"
         "            sending: t('ETA: Sending to HUD…'), shown: t('ETA: Shown on HUD') };\n"
         "        this._write(ETA_STATUS_NAME, etaStates[eta.status] || etaStates.route);\n"
         "        const etaMoveWords = { left: t('Move ETA left'), right: t('Move ETA right'),\n"
         "            up: t('Move ETA up'), down: t('Move ETA down') };\n"
         "        Object.keys(ETA_MOVE_NAMES).forEach((dir) => {\n"
         "            this._write(ETA_MOVE_NAMES[dir], etaMoveWords[dir]);\n"
         "            this._setEnabled(ETA_MOVE_NAMES[dir], eta.enabled());\n"
         "        });\n"
         "        this._write(ETA_RESET_NAME, t('Reset ETA position'));\n"
         "        this._setEnabled(ETA_RESET_NAME, eta.enabled());"),
        ("        clearTimeout(this._hideTimer);\n        this._control.close();",
         "        clearTimeout(this._hideTimer);\n        this._eta.stop();\n        this._control.close();"),
    ]
    for i, (old, new) in enumerate(replacements):
        text = replace_once(text, old, new, f'entry hook {i + 1}')
    return replace_once(text, old_status, new_status, 'status upgrade')


def component(kind, name, word='', focus=0):
    value = {'type': kind, 'name': name,
             'properties': {'Visible': {'value': 1, 'type': 'UInt'}, 'Focusable': {'value': focus, 'type': 'UInt'}},
             'rows': [{'Text': {'value': word, 'type': 'Text'}}]}
    if kind == 'checkBox':
        value['rows'][0]['eParam_RowSelected'] = {'value': True, 'type': 'Bool'}
    return value


def wire_page_test(text):
    """Keep the upstream exact UI assertions, including the new fifth section."""
    replacements = [
        ("the main page's four sections in order (General, HUD, CarPlay,",
         "the main page's five sections in order (General, HUD, HUD ETA, CarPlay,"),
        ("        'wocHeadCarPlay CarPlay', 'wocStatus Status: Connecting…',",
         "        'wocEtaHead HUD ETA', 'wocEta Show arrival on HUD', 'wocEtaPlace ETA placement: Bottom right',\n"
         "        'wocEtaStatus ETA: Waiting for route data', 'wocEtaPos ETA offset: 0, 0',\n"
         "        'wocEtaLeft Move ETA left', 'wocEtaRight Move ETA right', 'wocEtaUp Move ETA up',\n"
         "        'wocEtaDown Move ETA down', 'wocEtaReset Reset ETA position',\n"
         "        'wocHeadCarPlay CarPlay', 'wocStatus Status: Connecting…',"),
        ("'the main page: four sections, in order'", "'the main page: five sections, in order'"),
        ("['wocHeadGeneral', 'wocHeadHud', 'wocHeadCarPlay', 'wocHeadAa'].map((n) => widgets[n]), Array(4)",
         "['wocHeadGeneral', 'wocHeadHud', 'wocEtaHead', 'wocHeadCarPlay', 'wocHeadAa'].map((n) => widgets[n]), Array(5)"),
        ("['wocHeadGeneral', 'wocHeadHud', 'wocHeadCarPlay', 'wocHeadAa'].map((n) => [focus[n]",
         "['wocHeadGeneral', 'wocHeadHud', 'wocEtaHead', 'wocHeadCarPlay', 'wocHeadAa'].map((n) => [focus[n]"),
        ("Array(4).fill(['0', 0]), 'the section headers take no focus'",
         "Array(5).fill(['0', 0]), 'the section headers take no focus'"),
        ("['wocAaCard', 'wocGuide', 'wocProfile', 'wocHudKeep'].map((n) => widgets[n]), Array(4)",
         "['wocAaCard', 'wocGuide', 'wocProfile', 'wocHudKeep', 'wocEta'].map((n) => widgets[n]), Array(5)"),
        ("        'where the map shows: a drop-down of four; the HUD\\'s size: a slider');",
         "        'where the map shows: a drop-down of four; the HUD\\'s size: a slider');\n"
         "    assert.strictEqual(widgets.wocEtaPlace, 'LT_DropDownMenu_1Row_2Col3070', 'ETA placement is a drop-down');\n"
         "    assert.deepStrictEqual(components['66'].rows.map((r) => r.ItemText.value), ['Bottom right', 'Top right']);\n"
         "    assert.strictEqual(components['65'].rows[0].eParam_RowSelected.value, true, 'HUD hints default on');"),
        ("!/^wocHead|^(wocProfileStatus|wocRestartStatus|wocWifi|wocWifiHint)$/.test(name)",
         "!/^wocHead|^(wocEtaHead|wocEtaPos|wocProfileStatus|wocRestartStatus|wocWifi|wocWifiHint)$/.test(name)"),
        ("'info rows as Name: Value');\n    const hidden",
         "'info rows as Name: Value');\n"
         "    assert.strictEqual(shipped(components['68']), 'ETA offset: 0, 0', 'the numeric ETA position stays explicit');\n"
         "    const hidden"),
        ("the main page: General, HUD, CarPlay and Android Auto under unfocusable header rows",
         "the main page: General, HUD, HUD ETA, CarPlay and Android Auto under unfocusable header rows"),
        ("'wocAaZoomOut', 'wocCapture', 'wocDisable', 'wocEnable',\n            'wocGuide'",
         "'wocAaZoomOut', 'wocCapture', 'wocDisable', 'wocEnable',\n"
         "            'wocEta', 'wocEtaDown', 'wocEtaLeft', 'wocEtaReset', 'wocEtaRight', 'wocEtaUp',\n"
         "            'wocGuide'"),
    ]
    for i, (old, new) in enumerate(replacements):
        text = replace_once(text, old, new, f'page test hook {i + 1}')
    return text


def wire_independent_entry(text):
    # Keep baseline hooks intact so already-overlaid archives remain upgradeable.
    previous = "        this._write(ETA_ELEMENT_NAME, t('ETA element: {0}', t(eta.elementName())));\n"
    if previous in text:
        text = text.replace(previous, "        const elementLabels = {'All hints': t('All hints'), 'Next maneuver': t('Next maneuver'),\n"
                            "            'Arrival time': t('Arrival time'), 'Remaining trip': t('Remaining trip')};\n"
                            "        this._write(ETA_ELEMENT_NAME, eta.elementName() === 'All hints' ? t('ETA element: All hints') : t('ETA element: {0}', elementLabels[eta.elementName()] || elementLabels['All hints']));\n", 1)
    changes = [
        ("const ETA_MOVE_NAMES = { left: 'wocEtaLeft', right: 'wocEtaRight', up: 'wocEtaUp', down: 'wocEtaDown' };",
         "const ETA_MOVE_NAMES = { left: 'wocEtaLeft', right: 'wocEtaRight', up: 'wocEtaUp', down: 'wocEtaDown' };\n"
         "const ETA_ELEMENT_NAME = 'wocEtaElement';"),
        ("            .concat(Object.values(ETA_MOVE_NAMES), [ETA_HEAD_NAME, ETA_NAME, ETA_PLACE_NAME, ETA_STATUS_NAME, ETA_POS_NAME, ETA_RESET_NAME])",
         "            .concat([ETA_ELEMENT_NAME])\n"
         "            .concat(Object.values(ETA_MOVE_NAMES), [ETA_HEAD_NAME, ETA_NAME, ETA_PLACE_NAME, ETA_STATUS_NAME, ETA_POS_NAME, ETA_RESET_NAME])"),
        ("        this._bind(ETA_NAME, () => {",
         "        this._bind(ETA_ELEMENT_NAME, () => this._eta.selectNext());\n"
         "        this._bind(ETA_NAME, () => {"),
        ("        this._setEnabled(ETA_RESET_NAME, eta.enabled());",
         "        this._setEnabled(ETA_RESET_NAME, eta.enabled());\n"
         "        const elementLabels = {'All hints': t('All hints'), 'Next maneuver': t('Next maneuver'),\n"
         "            'Arrival time': t('Arrival time'), 'Remaining trip': t('Remaining trip')};\n"
         "        this._write(ETA_ELEMENT_NAME, eta.elementName() === 'All hints' ? t('ETA element: All hints') : t('ETA element: {0}', elementLabels[eta.elementName()] || elementLabels['All hints']));\n"
         "        this._setEnabled(ETA_ELEMENT_NAME, eta.enabled());"),
    ]
    for i, (old, new) in enumerate(changes):
        text = replace_once(text, old, new, f'independent entry hook {i + 1}')
    return text


def wire_independent_page_test(text):
    # Normalize previous application of this small second overlay before the
    # original exact hooks are checked. Nothing from upstream is discarded.
    extra_row = "        'wocEtaElement ETA element: All hints',\n"
    text = text.replace(extra_row, '', 1)
    text = text.replace("'wocEtaDown', 'wocEtaElement', 'wocEtaLeft'", "'wocEtaDown', 'wocEtaLeft'", 1)
    text = wire_page_test(text)
    text = replace_once(text,
        "        'wocHeadCarPlay CarPlay', 'wocStatus Status: Connecting…',",
        extra_row + "        'wocHeadCarPlay CarPlay', 'wocStatus Status: Connecting…',",
        'independent page row')
    return replace_once(text,
        "'wocEtaDown', 'wocEtaLeft'", "'wocEtaDown', 'wocEtaElement', 'wocEtaLeft'",
        'independent page binding')



# These hooks overlap the older ETA startup lines. Unwind the exact
# extension before validating those lines on an already patched archive.
COCKPIT = [
    ("const SHOW_ON_NAME = 'wocShowOn';",
     """const SHOW_ON_NAME = 'wocShowOn';
const VIEW_NAME = 'wocMapView';
const { CockpitFullView } = require('./cockpit_fullview.js');"""),
    ("        this._eta = new HudEtaRuntime({ someipBuilders, log: logger });",
     """        this._view = new CockpitFullView();
        this._view.on('change', () => this._render());
        this._view.on('unsaved', () => logger.warn('FullView preference not saved'));
        this._eta = new HudEtaRuntime({ someipBuilders, log: logger });"""),
    ("            if (this._eta.enabled()) Promise.resolve().then(() => this.registerActive())",
     "            if (this._eta.enabled() || this._view.full) Promise.resolve().then(() => this.registerActive())"),
    ("        this._eta.start();\n        if (this._eta.enabled()) this.registerActive();",
     """        this._eta.start();
        this._view.start();
        if (this._eta.enabled() || this._view.full) this.registerActive();"""),
    ("this.unregisterHmiVisible(), this._eta.enabled() ?",
     "this.unregisterHmiVisible(), (this._eta.enabled() || this._view.full) ?"),
    ("HEAD_GENERAL_NAME, HEAD_HUD_NAME, SHOW_ON_NAME, PROFILE_NAME,",
     "HEAD_GENERAL_NAME, HEAD_HUD_NAME, SHOW_ON_NAME, VIEW_NAME, PROFILE_NAME,"),
    ("        this._components[SHOW_ON_NAME].on('action', (ev) => this._press(SHOW_ON_NAME, () => {",
     """        // Explicit choices are idempotent. Debouncing a toggle here would lose
        // a quick return to Standard while the RHMI already shows the new row.
        this._components[VIEW_NAME].on('action', (ev) => {
            delete this._written['cell:' + VIEW_NAME + ':SelectedItem'];
            if (ev && (ev.row === 0 || (ev.row === 1 && this._control.clusterOn() === true)) &&
                this._view.full !== (ev.row === 1)) {
                this._view.select(ev.row);
                this._reportVisibilityStatus(this._visible);
            }
            this._render();
        });
        this._components[SHOW_ON_NAME].on('action', (ev) => this._press(SHOW_ON_NAME, () => {"""),
    ("        this._write(MAP_NAME, c.mapText());",
     """        const view = this._view;
        this._writeCell(VIEW_NAME, 'HeaderText', t('Map view'), 'Text');
        [t('Standard'), t('Fullscreen')].forEach((label, row) =>
            this._writeCell(VIEW_NAME, 'ItemText', label, 'Text', row));
        this._writeCell(VIEW_NAME, 'SelectedItem', view.full ? 1 : 0, 'UInt');
        this._setEnabled(VIEW_NAME, view.full || c.clusterOn() === true);
        let mapText = c.mapText();
        if (view.full && c.clusterOn() === true) {
            if (view.state === 'full') mapText = t('Cluster map: Fullscreen');
            if (view.state === 'unsupported') mapText = t('Fullscreen requires a compatible ID7 renderer');
            if (view.state === 'fallback') mapText = t('Cluster map: Standard until the panel is free');
        }
        this._write(MAP_NAME, mapText);"""),
    ("        this._eta.stop();\n        this._control.close();",
     "        this._view.stop();\n        this._eta.stop();\n        this._control.close();"),
]


def cockpit_entry(text):
    if 'new CockpitFullView()' in text:
        for i, (old, new) in enumerate(reversed(COCKPIT)):
            if text.count(new) != 1:
                raise ValueError(f'Cockpit entry hook {i} changed')
            text = text.replace(new, old, 1)
    text = wire_independent_entry(wire_entry(text))
    for i, (old, new) in enumerate(COCKPIT):
        text = replace_once(text, old, new, f'Cockpit entry hook {i}')
    return text


def cockpit_page(text):
    text = wire_independent_page_test(text)
    text = replace_once(text, "'wocShowOn Show on: Cluster',",
                        "'wocShowOn Show on: Cluster', 'wocMapView Map view: Standard',", 'map view order')
    only_hud = "        await until('the size and position enabled', () => hudRows().every((e) => e === true));"
    text = replace_once(text, only_hud, only_hud + "\n" + '''        assert.strictEqual(view.enabled, false);
        view.pick(1);
        assert(!controller.full && view.shown() === 'Map view: Standard', 'HUD alone ignores FullView');''', 'view on HUD alone')
    return replace_once(text, '        const showOn = byName.wocShowOn;', """        const showOn = byName.wocShowOn;
        const view = byName.wocMapView;
        assert.strictEqual(widgets.wocMapView, 'LT_DropDownMenu_1Row_2Col3070');
        assert.strictEqual(focus.wocMapView, '3');
        assert.strictEqual(view.cells.HeaderText, 'Map view');
        assert.deepStrictEqual([view.cells['0:ItemText'], view.cells['1:ItemText']], ['Standard', 'Fullscreen']);
        assert.strictEqual(view.cells.SelectedItem, 0);
        const controller = OnlineApp.instance._view;
        controller.file = false;
        controller.cr.path = RSOCK + '.unused';
        await until('map view selector enabled', () => view.enabled === true);
        view.pick(1);
        assert(controller.full && view.shown() === 'Map view: Fullscreen');
        view.pick(0);
        assert(!controller.full && view.shown() === 'Map view: Standard');
        assert(!controller.timer && !controller.anchor);
        console.log('ok   RHMI selects FullView and immediately returns to Standard');""", 'map view tests')


def cockpit_hmi(main, xml):
    if main.get('62', {}).get('name') != 'wocShowOn' or main.get('63', {}).get('name') != 'wocProfile':
        raise ValueError('map view HMI anchors changed')
    row = component('dropDownMenu', 'wocMapView', focus=3)
    row['cells'] = {'HeaderText': {'value': 'Map view', 'type': 'Text'},
                    'SelectedItem': {'value': 0, 'type': 'UInt'}}
    row['rows'] = [{'ItemText': {'value': text, 'type': 'Text'}} for text in ['Standard', 'Fullscreen']]
    block = ('            <component id="75" type="dropDownMenu" widget="LT_DropDownMenu_1Row_2Col3070">\n'
             '                <property id="2" value="1"/>\n'
             '                <property id="3" value="3"/>\n'
             '            </component>\n')
    anchor = '            <component id="63" type="checkBox" widget="LT_CheckBox_1Row">'
    if '75' in main or '<component id="75" ' in xml:
        if main.get('75') != row or xml.count(block + anchor) != 1:
            raise ValueError('HMI component 75 changed')
    main['75'] = row
    return replace_once(xml, anchor, block + anchor, 'map view xml')


def hmi_components():
    comps = {
        '94': component('label', 'wocEtaHead', 'HUD ETA'),
        '65': component('checkBox', 'wocEta', 'Show arrival on HUD', 3),
        '66': component('dropDownMenu', 'wocEtaPlace', focus=3),
        '67': component('label', 'wocEtaStatus', 'ETA: Waiting for route data'),
        '68': component('label', 'wocEtaPos', 'ETA offset: 0, 0'),
        '69': component('button', 'wocEtaLeft', 'Move ETA left', 3),
        '70': component('button', 'wocEtaRight', 'Move ETA right', 3),
        '71': component('button', 'wocEtaUp', 'Move ETA up', 3),
        '72': component('button', 'wocEtaDown', 'Move ETA down', 3),
        '73': component('button', 'wocEtaReset', 'Reset ETA position', 3),
        '74': component('button', 'wocEtaElement', 'ETA element: All hints', 3),
    }
    comps['66']['cells'] = {'HeaderText': {'value': 'ETA placement', 'type': 'Text'},
                            'SelectedItem': {'value': 0, 'type': 'UInt'}}
    comps['66']['rows'] = [{'ItemText': {'value': text, 'type': 'Text'}} for text in ['Bottom right', 'Top right']]
    return comps


def patch_hmi(tree, outputs):
    desc_path = tree / 'rhmiData/uiDescriptions/ID7/uiDescription.json'
    desc = json.loads(desc_path.read_text())
    main = desc['containers']['1']['components']
    if main.get('50', {}).get('name') != 'wocHud' or main.get('90', {}).get('name') != 'wocHeadCarPlay':
        raise ValueError('HMI main HUD/CarPlay anchors changed')
    additions = hmi_components()
    for key, value in additions.items():
        if key in main and main[key] != value:
            raise ValueError(f'HMI component id {key} is already in use')
    clean = {k: v for k, v in main.items() if k not in additions}
    reordered = {}
    for k, v in clean.items():
        if k == '90':
            reordered.update(additions)
        reordered[k] = v
    desc['containers']['1']['components'] = reordered

    xml_path = tree / 'rhmiData/uiDescriptions/ID7/application.xml'
    xml = xml_path.read_text()
    markup = '            <!-- MAPS_X400_HUD_ETA -->\n'
    widgets = {'label': 'LT_Label_1Row', 'checkBox': 'LT_CheckBox_1Row',
               'dropDownMenu': 'LT_DropDownMenu_1Row_2Col3070', 'button': 'LT_Button_1Row'}
    for key, value in additions.items():
        widget = 'LT_Label_Header_1Row' if key == '94' else widgets[value['type']]
        markup += (f'            <component id="{key}" type="{value["type"]}" widget="{widget}">\n'
                   '                <property id="2" value="1"/>\n'
                   f'                <property id="3" value="{value["properties"]["Focusable"]["value"]}"/>\n'
                   '            </component>\n')
    anchor = '            <component id="90" type="label" widget="LT_Label_Header_1Row">'
    if MARKER not in xml:
        for key in additions:
            if f'<component id="{key}" ' in xml:
                raise ValueError(f'application.xml component id {key} is already in use')
        xml = replace_once(xml, anchor, markup + anchor, 'application.xml')
    elif markup not in xml:
        # The previous tested source archive has exactly the baseline block.
        extra = ('            <component id="74" type="button" widget="LT_Button_1Row">\n'
                 '                <property id="2" value="1"/>\n'
                 '                <property id="3" value="3"/>\n'
                 '            </component>\n')
        if '<component id="74" ' in xml:
            raise ValueError('application.xml component id 74 is already in use')
        xml = replace_once(xml, markup.replace(extra, ''), markup, 'HUD independent HMI upgrade')
    xml = cockpit_hmi(reordered, xml)
    outputs[desc_path] = encoded(desc)
    outputs[xml_path] = xml.encode()


def apply(root):
    root = root.resolve()
    spec_path = root / 'mgu-app.json'
    spec = json.loads(spec_path.read_text())
    if spec.get('id') != 'robertn_waze_cluster':
        raise ValueError('Expected upstream app robertn_waze_cluster')
    tree = (root / spec['tree']).resolve()
    if root not in tree.parents:
        raise ValueError('mgu-app tree must be inside the app')
    outputs = {}
    # The Store linker indexes modules by basename including .js, not by path.
    legacy_decoder = root / 'src/vendor/redline_nav.js'
    spec['modules'] = [m for m in spec['modules'] if m != 'src/vendor/redline_nav.js']
    entry = root / 'src/robertn_waze_cluster.js'
    outputs[entry] = cockpit_entry(entry.read_text()).encode()
    page_test = root / 'tools/test_page.js'
    outputs[page_test] = cockpit_page(page_test.read_text()).encode()
    patch_hmi(tree, outputs)
    for source in sorted((HERE / 'files/src').rglob('*')):
        if not source.is_file():
            continue
        relative = source.relative_to(HERE / 'files/src')
        outputs[root / 'src' / relative] = source.read_bytes()
        module = 'src/' + str(relative)
        if source.suffix == '.js' and module not in spec['modules']:
            spec['modules'].append(module)
    outputs[spec_path] = encoded(spec)
    for source in sorted((HERE / 'files/tests').rglob('*')):
        if source.is_file():
            outputs[root / 'tests' / source.relative_to(HERE / 'files/tests')] = source.read_bytes()

    release_path = root / 'release.json'
    release = json.loads(release_path.read_text())
    requires = release.setdefault('requires', {})
    if 'cluster-render' in requires and requires['cluster-render'] not in ('0.8.24', '0.8.1024', '0.8.2024', '0.8.3024', '0.8.4024', '0.8.5024', '0.8.6024', '0.8.7024'):
        raise ValueError('release.json already has a different cluster-render requirement')
    # The release pipeline remaps this reviewed upstream version to REV2.
    requires['cluster-render'] = '0.8.24'
    outputs[release_path] = encoded(release)

    manifest_path = tree / 'manifest.json'
    manifest = json.loads(manifest_path.read_text())
    for name, value in NAV_PROXIES.items():
        if name in manifest['proxies'] and manifest['proxies'][name] != value:
            raise ValueError(f'Manifest already has different permissions for {name}')
        manifest['proxies'][name] = value
    outputs[manifest_path] = encoded(manifest)

    # Source releases have root/locales (with metadata); staged Store packages
    # have only tree/locales (word maps). Update both if present.
    source_locales = list((root / 'locales').glob('*.json'))
    runtime_locales = list((tree / 'locales').glob('*.json'))
    if not any(p.stem == 'ru' for p in source_locales + runtime_locales):
        raise ValueError('Russian locale not found')
    for locale_path in source_locales + runtime_locales:
        value = json.loads(locale_path.read_text())
        words = value['words'] if locale_path.parent == root / 'locales' else value
        # Change existing controls only. ETA labels are added separately below.
        if locale_path.stem == 'ru':
            for en, ru in RU_CONTROLS.items():
                if en in words:
                    words[en] = ru
        for en, ru in WORDS.items():
            new = ru if locale_path.stem == 'ru' else en
            if en in words and words[en] not in (en, new, PREVIOUS_WORDS.get(en), 'Расположение подсказок' if en == 'ETA placement' else None):
                raise ValueError(f'{locale_path}: different translation for {en}')
            words[en] = new
        outputs[locale_path] = encoded(value)

    pkg_path = tree / 'package.json'
    pkg = json.loads(pkg_path.read_text())
    # OAP Store uses this metadata to start the ETA reader after ignition,
    # with no RHMI page required. Existing FOREGROUND HMI settings stay intact.
    if pkg.get('mguAppStartType') not in (None, 'autostart'):
        raise ValueError('package.json already has a different app start type')
    pkg['mguAppStartType'] = 'autostart'
    for source in sorted((HERE / 'files/licenses').glob('*')):
        outputs[tree / source.name] = source.read_bytes()
        if source.name not in pkg['files']:
            pkg['files'].append(source.name)
    outputs[pkg_path] = encoded(pkg)

    for destination, content in outputs.items():
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(content)
    if legacy_decoder.is_file():
        legacy_decoder.unlink()
    print(json.dumps({'overlay': 'hud-eta', 'files': len(outputs), 'root': str(root)}, ensure_ascii=False))


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('usage: apply.py <upstream robertn_waze_cluster directory>')
    apply(Path(sys.argv[1]))
