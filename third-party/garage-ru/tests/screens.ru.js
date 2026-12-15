// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// Regression cases from ID7. Use the packaged fonts, settings, recorder and translated display strings.
const assert = require('assert');
const path = require('path');
const noop = () => {};

module.exports = function checkScreens(id, src, defs) {
    if (!['p96_health', 'p96_exhaust', 'p96_hud', 'p96_lights', 'p96_roadconditions'].includes(id)) return;
    const load = name => require(path.join(src, name));
    const { Recorder } = load('kit/record'), { t } = load('kit/i18n'), ui = load('garage_ui');
    const actions = new Proxy({}, {get: () => noop});
    const heights = [520, 670, 765];
    const frame = (h, render) => {
        const raw = new Recorder(1600, h), labels = [], original = raw.text;
        raw.extra = h - 520;
        raw.text = function (s,x,y,sz,c,o) {
            const text = o && o.verbatim ? s : t(s);
            const width = raw.textWidth(s,sz,o);
            const left = x - (o && o.align === 'right' ? width : o && o.align === 'center' ? width / 2 : 0);
            labels.push({text, left, right:left + width, x,y});
            return original.apply(this, arguments);
        };
        render(ui.zoom(raw));
        assert(raw.words().length > 100, id);
        return {labels, targets:raw.targets, text: labels.map(l => l.text).join(' ')};
    };

    if (id === 'p96_roadconditions') {
        const pages = load('pages');
        for (const h of heights) {
            const page = frame(h, cv => pages.draw(cv,
                {outside:14.5, has:k=>k==='outside', temps:[], points:[]},
                {page:'main', tab:0, settings:pages.DEFAULTS, demo:false, now:123000}, 0, actions));
            const icon = page.targets.filter(q => q.key.startsWith('p96info|'))
                .sort((a,b) => a.y - b.y || b.x - a.x)[0].focusBox;
            const temp = page.labels.find(q => q.text === '14,5 °C' && q.x > 800);
            assert(temp && (temp.right < icon.x - 6 || temp.y - 32 * ui.ZOOM > icon.y + icon.h + 6), id + ' focus ' + h);
            assert(page.labels.some(q => q.text === 'НЕТ ПРЕДУПРЕЖДЕНИЙ' && q.left < 700), id + ' verdict ' + h);
            const tick = page.labels.find(q => q.text === '15 °C');
            const note = page.labels.find(q => q.text.includes('10 минут наблюдений'));
            assert(note && tick && note.y - tick.y > 20, id + ' scale ' + h);
            assert(page.labels.every(l => l.y <= h), id);
        }
    }
    if (id === 'p96_lights') {
        const row = ui.DISPLAY_SETTINGS.find(x => x.key === 'timeZone');
        assert.strictEqual(t(row.label), 'Часовой пояс');
        assert.strictEqual(t('Moscow, Turkey'), 'Москва, Турция');
        assert(t(row.hint).includes('по часам автомобиля'));
        for (const pair of row.options) assert(!/[a-z]{3}/i.test(t(pair[1]).replace(/UTC|iDrive/g,'')), pair[1]);
        for (const h of heights) {
            const page = frame(h, cv => {
                ui.settingsShow('Time');
                ui.settingsPage(cv, [], Object.assign({},defs,{timeZone:'msk'}), noop,
                    {title:'Lights RU',appLabel:'Lights RU',car:true,onBack:noop,onHelp:noop});
            });
            assert(page.text.includes('Часовой пояс') && page.text.includes('Москва, Турция'));
            assert(!/clock|zone|Europe/.test(page.text));
        }
    }
    if (id === 'p96_hud') {
        const pages = load('pages'), demo = load('demo');
        for (const h of heights) for (const hudLayout of ['drive','track','turn','minimal','map']) {
            const settings = Object.assign({}, pages.DEFAULTS, {hudLayout, hudOn:'off', speedLimit:true});
            const page = frame(h, cv => pages.draw(cv, demo.frameAt(3100, settings),
                {page:'main',tab:0,settings,demo:true,glass:'off',navMute:true,
                    mapLine:['Speed limits: map of Europe, 2026. OpenStreetMap', 'info']}, 2, actions));
            const tiles = page.targets.filter(q => /^hudlay\|/.test(q.key));
            assert.strictEqual(tiles.length,5);
            for (const tile of tiles) {
                const inside = page.labels.filter(l => l.x >= tile.x && l.x <= tile.x + tile.w && l.y >= tile.y && l.y <= tile.y + tile.h);
                assert.strictEqual(inside.length, 1, tile.key);
                const label = inside[0];
                assert(label.left >= tile.x && label.right <= tile.x + tile.w, label.text);
            }
            assert(page.labels.every(l => l.y <= h && l.left >= 0 && l.right <= 1600), hudLayout);
            assert(page.text.includes('OpenStreetMap') && page.text.includes('Нет данных о манёврах'));
            if (hudLayout === 'turn') {
                const caption = page.labels.find(l => l.text === 'Ближайший манёвр на маршруте');
                assert(caption && caption.y > tiles[2].y + tiles[2].h);
            }
        }
    }
    if (id === 'p96_health') {
        const view = load('view'), demo = load('demo'), model = load('model');
        const car = load('garage_engine').demoCar('b48'), now = Date.UTC(2026,11,14,16,30);
        const state = model.derive(Object.assign({},demo.state(now,car),{at:now,engine:car,demo:true}), defs, noop);
        const page = (h, i, data) => frame(h, cv => view.draw(cv, Object.assign({},state,data),
            {page:i,mode:'main',values:defs}, actions, 2));
        for (const h of heights) {
            const engine = page(h,8,{engineQuiet:load('garage_live').unitName(0x12),
                engine:Object.assign({},car,{family:'unknown',name:null,id:null,engineCode:null,label:null}),
                eng:{cyl:{misfire:{1:0,2:0,3:0,4:0}},knock:0,vanosIn:122.5,vanosEx:120,rail:12}});
            for (const label of ['Блок DME не отвечает','Показаны последние данные','Без коррекции УОЗ',
                'Выпуск 120,0°','Ориентир 40–350 бар','диапазон нормы неизвестен']) {
                assert(engine.text.includes(label), label + ' at ' + h);
            }
            assert(!/градусник|asks|stopped|values|отступать/.test(engine.text));
            const levels = page(h,5,{service:[{id:3,name:'Brake fluid',left:'23 months left',frac:.95,color:'ok'}],
                fluids:{oilCl:58,coolantLow:false,washerLow:false}});
            assert(levels.text.includes('Замена через 23 мес.'));
            assert(levels.labels.every(l => l.y <= h));
        }
        assert.strictEqual(t('due in 3 months over'),'Просрочено на 3 мес.');
        assert.strictEqual(t('due in this month'),'Замена в этом месяце');
        assert.strictEqual(t('° crank'),'°');
        assert.strictEqual(t('The second engine unit (DME 2, bank 2) stopped answering'),'Блок DME 2 не отвечает');
    }
    if (id === 'p96_exhaust') {
        const model = load('model'), demo = load('demo'), view = load('view'), rules = load('rules');
        const now = Date.UTC(2026,11,14,16,30), car = load('garage_engine').demoCar('b48');
        const state = Object.assign(demo.state(now,car),{v:demo.values(now,car),engine:car,
            caps:Object.assign({},model.ALL_CAPS,{flap2:false,load:false,soot:true}),
            rules:rules.defaults(),held:{},active:{},flapLog:[],flap:{sides:['both'],mode:'OEM',
                views:{both:{confirmed:'UNKNOWN',requested:'OEM'}},decided:{}}});
        assert.strictEqual(defs.carBody,'g30');
        assert.deepStrictEqual(view.APP_ROWS.find(x=>x.key==='carBody').options.map(o=>o[0]), ['g30','g20']);
        assert.strictEqual(t('pressure across it 17 mbar'),'Перепад давления 17 мбар');
        assert.strictEqual(t('Engine load 70 %'),'Нагрузка 70 %');
        assert.strictEqual(t('1 more rule'),'Ещё 1 правило');
        assert.strictEqual(t('11 more rules'),'Ещё 11 правил');
        const g30 = load('g30'), original = g30.draw, called = [];
        g30.draw = function (cv,box,yaw,paint) {
            called.push(yaw);
            const image = original(cv,box,yaw,paint);
            const left = image.at('tipL'), right = image.at('tipR');
            assert(left.x < right.x);
            for (const p of [left,right]) assert(p.x > box.x && p.x < box.x+box.w && p.y > box.y && p.y < box.y+box.h);
            return image;
        };
        try {
            for (const h of heights) for (const yaw of [0,2.5,341.5,23.5]) {
                // Older profiles have no carBody key.
                const p = frame(h, cv => view.draw(cv,state,{mode:'main',page:model.HOME,values:{},carView:{yaw,pitch:70}},actions,2));
                assert(p.text.includes('Штатный режим') && p.text.includes('Сажа в OPF'));
                assert(!/вручную| [g] |решает автомобиль/i.test(p.text));
                if (h === 765) assert(p.text.includes('Ещё 4 правила') && p.text.includes('55 °C') && p.text.includes('2 500 об/мин'));
            }
            frame(670,cv => view.draw(cv,state,{mode:'main',page:model.HOME,values:{carBody:'g20'}},actions,2));
            assert.strictEqual(called.length,heights.length*4);
        } finally { g30.draw = original; }
    }
};
