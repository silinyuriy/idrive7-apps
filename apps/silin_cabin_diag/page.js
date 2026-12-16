'use strict';
const {summarize}=require('./palette');
const TITLES={set:'Кнопка SET',cluster:'Приборная панель',palette:'Штатные цвета',order:'Автозапуск · 1CR',fsc:'Автозапуск · FSC 017C',strobe:'Журнал стробоскопа',export:'Архив журналов'};
const MODES=Object.keys(TITLES);
function routeProgress(events){
    let active=null,starts=0,ended=0;
    for(const row of events||[]){
        if(row[1]==='capture'&&/^worker restarted/.test(row[2])){
            active=null;starts=ended=0;continue;
        }
        if(row[1]!=='carplay.projectedGuidanceActive'||!['true','false'].includes(row[2]))continue;
        const next=row[2]==='true';
        if(next&&active===false)starts++;
        if(!next&&active&&ended<starts)ended++;
        active=next;
    }
    return {active,starts,ended};
}
// Observations only. M view on HUD does not establish that the M badge is visible on the cluster.
const displayNames={
    ANZEIGE_RADIOBUTTON_AUS_AKTIV:'Выкл.',
    ANZEIGE_RADIOBUTTON_FAHRZEUGUMGEBUNG_AKTIV:'Окружение автомобиля',
    ANZEIGE_RADIOBUTTON_KARTENANSICHT_AKTIV:'Карта',
    ANZEIGE_RADIOBUTTON_TAFELANSICHT_AKTIV:'Табличный вид'
};
function clusterSummary(events){
    let display='',scene='';
    for(const row of events||[]){
        const key=row[1],v=row[2];
        if(key==='capture'&&/^worker restarted/.test(v)){display='';scene='';}
        if(key==='kombi.statusConfigurationKombi5'){
            display='';
            try{
                const name=JSON.parse(v).statusNavigationDisplayType;
                if(typeof name==='string'&&Object.prototype.hasOwnProperty.call(displayNames,name))display=displayNames[name];
            }catch(e){/* Never put arbitrary diagnostic data on screen. */}
        }
        if(key==='renderer.log'&&/\bgap\b/.test(v))scene='';
        if(key!=='renderer.status'||!/^slot 0x105 status \d+:/.test(v))continue;
        // A map value of 3 means parked. Missing or partial data is not evidence that the slot is clear.
        const front=/\b(0x[0-9a-f]+) class \d+ map 1\b/i.exec(v);
        const id=front?parseInt(front[1],16):null;
        scene=id===0x10004f1?'Пустое окно на переднем плане':
            id===0x1000310?'Подсказка BMW на переднем плане':
            id===0x1000314?'Предупреждение о ремне':
            !front&&/\b0x0*1000310 class 0 map 0\b/i.test(v)&&/\b0x0*10004f1 class 0 map 0\b/i.test(v)?
                'Оба окна скрыты':'';
    }
    return [display?'Режим «'+display+'»':'',scene].filter(Boolean).join(' · ');
}
const reasons={
    'stationary-check':'Приложение не подтвердило стоянку',
    'controller-unavailable':'Блок управления светом не найден',
    'invalid-reply':'Некорректный ответ блока',
    'transport-error':'Ошибка передачи запроса',
    pending:'Окончательный ответ не получен',
    'session-unconfirmed':'Сеанс диагностики не подтверждён',
    'no-data':'Нет ответа или данных',
    'temperature':'Высокая температура фар',
    'cooldown':'Обязательная пауза для охлаждения',
    'output-mismatch':'Состояние фар не совпало с командой',
    'time-limit':'Время работы истекло',
    'set-pressed':'Нажата кнопка SET',
    'set-unavailable':'Нет данных от кнопки SET',
    indicator:'Сигнал поворотника',
    'beam-signal':'Сигнал дальнего света',
    stopped:'Остановка без уточнения',
    'app-check':'Не пройдена проверка приложения'
};
function exteriorSummary(result){
    if(!result)return 'За последний час сохранённых результатов нет.';
    let reason='Причина неизвестна';
    if(result.reason==='negative-reply'&&/^[0-9A-F]{2}$/.test(result.nrc)){
        const unit=result.unit==='bdc'?'BDC':result.unit==='headlights'?'Фары':'Блок';
        reason=(result.stage==='session'?unit+' · Вход в сеанс':'Отказ блока')+', NRC '+result.nrc+
            (result.nrc==='22'?' — условия не выполнены':'');
    }else if(Object.prototype.hasOwnProperty.call(reasons,result.reason))reason=reasons[result.reason];
    return (result.mode==='show'?'Световое шоу':'Стробоскоп')+' · '+reason;
}
function preferredEvent(history){
    // Newest first. A later manual stop should not hide a prior refusal.
    const index=history.findIndex(r=>r.speedSample==='nonzero'&&
        ['negative-reply','stationary-check','session-unconfirmed','no-data','invalid-reply','pending','transport-error',
            'output-mismatch','app-check','controller-unavailable','temperature','cooldown','set-unavailable'].includes(r.reason));
    return index<0?0:index;
}
function historyPage(line,t,s){
    const item=s.history[s.page];
    if(!item){
        line(s.supported?'За последние сутки событий нет.':'Журнал «Подсветки» недоступен.',192,32,t.text);
        line(s.supported?'Результат сохранится автоматически.':'Проверьте, запущена ли «Подсветка» версии 2.8.49 или новее.',259,26,t.dim);
        line('Во время движения никаких действий не требуется.',325,25,t.dim);
        line('Другие приложения управления светом сюда данные не передают.',395,24,t.dim);
        return;
    }
    const date=new Date(item.at).toISOString();
    const source=item.trigger==='lever'?'Рычаг':'Экран';
    const speed=v=>v==='nonzero'?'есть движение':v==='zero'?'скорость 0':'нет свежих данных';
    const phase={gate:'Проверка приложения',session:'Вход в сеанс',readback:'Проверка состояния фар',
        output:'Команда освещения',active:'Работа эффекта'}[item.stage];
    const unit=item.unit==='bdc'?' · BDC':item.unit==='headlights'?' · Блок фар':'';
    line('Событие '+(s.page+1)+' из '+s.history.length+'   ·   '+date.slice(8,10)+'.'+date.slice(5,7)+'  '+
        date.slice(11,19)+' UTC   ·   '+source,164,24,t.dim);
    line(exteriorSummary(item),221,32,t.text);
    line(phase+unit+'   ·   Подтверждено команд освещения — '+item.confirmedOutputs,274,25,t.text);
    line('При запуске — '+speed(item.startSpeed)+'   ·   В момент события — '+speed(item.speedSample),326,25,t.text);
    const beam={unknown:'нет данных',on:'включён',off:'выключен',changed:'менялся'}[item.beamSignal];
    line(item.reason==='negative-reply'&&item.nrc==='22'?'Блок не уточнил, какое условие не выполнено.':
        item.setReadNrc?'Отказ BDC при чтении SET, NRC '+item.setReadNrc+'. Это ответ на запрос кнопки.':
        item.stage==='gate'?'Приложение остановило запуск до отправки команды.':
        'Сигнал дальнего света — '+(beam||'нет данных')+'   ·   От запроса до события — '+(item.at-item.startAt)+' мс.',378,23,t.dim);
    line('«Назад» и «Далее» — события. «Раздел» — выгрузка архива.',441,23,t.dim);
}
// A SET capture reports BDC reads only. FSC and the vehicle order come from separate checks.
function bdcSummary(b){
    if(!b)return 'Нет данных BDC';
    if(/^[0-9A-F]{2}$/.test(b.identityNrc))return 'BDC отклонил чтение индекса · NRC '+b.identityNrc;
    if(/^[0-9A-F]{2}$/.test(b.setNrc))return 'BDC отклонил чтение SET · NRC '+b.setNrc;
    if(b.index&&b.index!=='0F2680')return 'Индекс BDC '+b.index+' не поддерживается';
    if(b.detail==='unexpected BDC identity')return 'Не удалось прочитать индекс BDC';
    if(b.detail==='no BDC reply')return 'Нет ответа BDC при чтении SET';
    if(b.detail==='unexpected')return 'Неизвестный формат ответа BDC';
    if(b.status==='available')return 'BDC · чтений SET '+(b.samples||0)+' · нажатий '+(b.presses||0);
    if(b.status==='invalid')return 'BDC не передал состояние кнопки SET';
    return 'BDC · нет подтверждённых данных SET';
}
function fscPage(line,t,s){
    if(s.phase==='idle'){
        line('Принял ли блок двигателя код автозапуска?',179,33,t.text);
        line('На стоянке включите P и стояночный тормоз. Заглушите двигатель.',242,26,t.text);
        line('Для режима диагностики трижды быстро нажмите Start/Stop без педали тормоза.',299,25,t.text);
        line('Затем один раз нажмите «Запись / Стоп» в приложении.',356,27,t.text);
        line('Проверка займёт до 15 секунд. Кодирование и запуск не выполняются.',414,23,t.dim);
        return;
    }
    if(s.phase!=='ready'){
        line('Проверяю разрешение в блоке двигателя…',200,34,t.text);
        line('Дождитесь результата. Для отмены нажмите «Запись / Стоп».',266,26,t.dim);
        return;
    }
    const report=s.report||{},r=report.fsc017C||{},id=r.stage==='identity';
    const messages={
        accepted:'Блок двигателя принял код автозапуска.',
        loaded:'Код загружен. Принятие не подтверждено.',
        absent:'Блок двигателя сообщил об отсутствии кода FSC.',
        rejected:'Блок двигателя отклонил код автозапуска.',
        cancelled:'Код автозапуска аннулирован.',
        'not-listed':'В ответе блока нет строки 017C.',
        'other-index':'Для 017C указан другой индекс версии.',
        ambiguous:'В ответе несколько записей 017C.',
        'unknown-state':'Неизвестный статус кода автозапуска.',
        'unknown-format':'Не удалось распознать ответ блока.',
        unsupported:'Эта версия блока пока не поддерживается.',
        refused:id?'DME отклонил запрос идентификатора.':'DME отклонил запрос статуса FSC.',
        'swt-error':'Блок вернул ошибку чтения статуса FSC.',
        'no-response':'Ответ блока двигателя не получен.',
        busy:'Диагностический канал занят.',
        'transport-error':'Не удалось передать запрос через MGU.',
        unavailable:'Диагностический канал недоступен.',
        'user-stop':'Проверка остановлена.',
        'time-limit':'Время проверки истекло.',
        interrupted:'Проверка прервана.',panic:'Проверка прервана.'
    };
    const accepted=r.status==='accepted';
    const detail=['DME 1'];
    if(/^[0-9A-F]{6}$/.test(r.index))detail.push('Блок '+r.index);
    if(/^[0-9A-F]{4}$/.test(r.upgrade))detail.push('Индекс '+r.upgrade);
    for(const pair of [['state','FSC'],['nrc','NRC'],['swt','SWT']]){
        if(/^[0-9A-F]{2}$/.test(r[pair[0]]))detail.push(pair[1]+' '+r[pair[0]]);
    }
    const date=new Date(report.endedAt);
    if(Number.isFinite(date.getTime()))detail.push(date.toISOString().slice(0,19).replace('T',' ')+' UTC');
    line(detail.join('   ·   '),163,22,t.dim);
    line(messages[r.status||report.end]||'Результат недоступен.',222,33,accepted?(t.ok||t.text):t.text);
    const hint=accepted?'Проверьте пункт дистанционного запуска в меню климата iDrive.':
        ['absent','rejected','cancelled'].includes(r.status)?'Уточните в BMW возможность активации для вашего автомобиля.':
        id?'Тип блока не подтверждён. Запрос FSC не отправлялся.':
        r.nrc==='7E'||r.nrc==='7F'?'В текущем сеансе чтение недоступно. Статус FSC неизвестен.':
        r.status==='busy'?'Завершите другие сеансы диагностики и повторите проверку.':
        r.status==='no-response'?'Убедитесь, что автомобиль находится в режиме диагностики.':
        'Статус FSC не подтверждён. По этому ответу нельзя исключить наличие кода.';
    line(hint,281,25,t.text);
    if(r.fault1F2113==='reported')line('Ошибка 1F2113 — неверный код автозапуска. Запись может быть старой.',341,24,t.warn||t.text);
    else if(r.fault1F2113==='not-reported')line('DME не сообщил об ошибке 1F2113. Это не подтверждает активацию.',341,23,t.dim);
    else if(r.fault1F2113==='unavailable')line('Проверить ошибку 1F2113 не удалось.',341,24,t.dim);
    else if(accepted)line('Принятый код сам по себе не гарантирует запуск двигателя с ключа.',341,24,t.dim);
    const sessionRefusal=!id&&r.status==='refused'&&(r.nrc==='7E'||r.nrc==='7F');
    line(sessionRefusal?'Проверьте FSC 017C0001 в DME 1 через BMW ISTA. Опция 1CR — в разделе 4.':
        'Последняя проверка. Для повтора нажмите «Запись / Стоп».',410,24,t.dim);
}
function paletteValues(events){
    const result=summarize(events),seq=result.sequence;
    const codes=seq.slice(-12).map(e=>e.code);
    result.codes=codes.length?'Коды BMW по порядку — '+(seq.length>12?'... ':'')+codes.join(', '):'';
    result.summary='Переключений — '+result.switches+' · разных кодов — '+result.distinct;
    return result;
}
function drawPage(cv,t,s){
    const ready=!!s.code,x=ready?550:76,max=1490-x;
    const line=(str,y,size,color,font)=>{const opts={literal:true,font:font||'label',spacing:1};const w=cv.textWidth(str,size,opts);if(w>max)size=Math.floor(size*max/w)-1;cv.text(str,x,y,Math.max(12,size),color,opts);};
    line('Раздел '+(MODES.indexOf(s.mode)+1)+' / '+MODES.length,45,22,t.dim);
    line(TITLES[s.mode],110,44,t.text,'bold');
    if(s.mode==='strobe')return historyPage(line,t,s);
    if(ready){
        const n=s.code.size+8,sc=cv.textScale||1,dev=Math.max(1,Math.floor(414*sc/n)),step=dev/sc;
        const box=step*n,qx=Math.round((64+(414-box)/2)*sc)/sc,qy=Math.round((55+(414-box)/2)*sc)/sc;
        cv.fillRect(qx,qy,box,box,'#ffffff');
        for(let r=0;r<s.code.size;r++)for(let c=0;c<s.code.size;){if(!s.code.get(c,r)){c++;continue;}let end=c+1;while(end<s.code.size&&s.code.get(end,r))end++;cv.fillRect(qx+(c+4)*step,qy+(r+4)*step,(end-c)*step,step,'#000000');c=end;}
        if(s.mode==='export'){
            line('Архив готов',183,30,t.ok||t.text);
            const contents=s.exported.exterior?(s.exported.count?'Журналы и наружный свет':'Только наружный свет'):'Журналов: '+s.exported.count;
            line(contents+' · '+Math.ceil(s.exported.bytes/1024)+' КБ',241,30,t.text);
            line(s.exported.strobeCount?'Событий стробоскопа в архиве — '+s.exported.strobeCount:
                exteriorSummary(s.exported.outcome),301,24,t.text);
            line('Подключите телефон к Wi-Fi BMW.',359,25,t.dim);
            line('Откройте QR камерой телефона и скачайте архив.',413,25,t.dim);
        }else{
            const palette=s.mode==='palette'&&paletteValues(s.report.events),noColour=palette&&!palette.count;
            line(noColour?'Журнал сохранён без показаний цвета BMW':s.report.ok?'Запись сохранена':'Запись прервана — журнал сохранён',
                palette&&palette.count?173:183,30,s.report.ok&&!noColour?(t.ok||t.text):(t.warn||t.text));
            if(palette&&palette.count){
                line(palette.summary,227,29,t.text);
                line(palette.codes,279,26,t.text);
                line(palette.gap?'В записи есть перерыв. Подсчёт может быть неполным.':
                    palette.sequence.length>12?'Показаны последние 12 кодов. Номера в меню могут отличаться.':
                    'Первый код — исходный. Номера в меню могут отличаться.',326,23,palette.gap?(t.warn||t.text):t.dim);
                line('QR '+(s.page+1)+' из '+s.total+' · Сфотографируйте все страницы QR.',375,25,t.text);
                line('Новая запись — «Запись / Стоп».',423,25,t.dim);
            }else{
                line('QR '+(s.page+1)+' из '+s.total,241,36,t.text);
                const observed=s.mode==='cluster'?clusterSummary(s.report.events):
                    s.mode==='set'?bdcSummary((s.report.sources||[]).find(z=>z.tag==='bdc-set')):null;
                line(observed||(palette?'Показаний BMW — 0':'Событий: '+s.events),305,observed?23:28,t.text);
                line('Сфотографируйте все страницы QR.',359,25,t.dim);
                line('Новая запись — «Запись / Стоп».',413,25,t.dim);
            }
        }
    }else if(s.phase==='write-error'||s.phase==='missed'){
        line(s.phase==='write-error'?'Не удалось сохранить команду.':'Фоновый регистратор не ответил.',200,34,t.warn||t.text);
        line(s.active?'Остановка не подтверждена.':'Запуск записи не подтверждён.',270,28,t.text);
        line('Нажмите «Запись / Стоп» ещё раз.',340,27,t.dim);
    }else if(s.phase==='stopping'){
        line('Сохраняю запись…',200,34,t.text);
    }else if(s.phase==='pending'&&s.mode==='palette'){
        line('Запускаю запись…',200,34,t.text);
        line('Ожидаю ответ регистратора до 5 секунд.',270,28,t.dim);
    }else if(s.mode==='fsc'&&s.phase!=='error'){
        fscPage(line,t,s);
    }else if(s.mode==='order'&&s.phase!=='error'){
        const result=s.report&&s.report.option1CR;
        if(s.phase==='ready'){
            const reason={present:'Код 1CR есть в комплектации.', 'not-listed':'Код 1CR в комплектации не указан.',
                'unknown-format':'Не удалось распознать комплектацию G30.',refused:'Шлюз отклонил запрос.',
                'no-response':'Шлюз не ответил.', 'user-stop':'Проверка остановлена.',
                'time-limit':'Время проверки истекло.',interrupted:'Проверка прервана.'};
            line(reason[result]||'Данные комплектации недоступны.',200,34,result==='present'?(t.ok||t.text):t.text);
            line('Для проверки блока двигателя откройте «Автозапуск · FSC 017C».',266,27,t.text);
        }else if(s.phase==='idle'){
            line('Проверить наличие опции 1CR в комплектации G30',200,34,t.text);
            line('Нажмите «Запись / Стоп». В журнал попадёт только результат.',266,27,t.text);
        }else{
            line('Читаю комплектацию автомобиля…',200,34,t.text);
            line('Проверка завершится автоматически. Для отмены — «Запись / Стоп».',266,27,t.text);
        }
        line('Проверка не подтверждает активацию и не запускает двигатель.',330,26,t.dim);
        if(s.phase==='ready')line('Повторная проверка — «Запись / Стоп».',395,24,t.dim);
    }else if(s.mode==='export'){
        if(s.phase==='pending')line('Сохранение архива…',205,36,t.text);
        else if(s.phase==='export-error'){
            line('Не удалось открыть загрузку.',200,33,t.warn||t.text);
            line(s.error==='no-reports'?'Сначала завершите хотя бы одну запись.':s.error==='hotspot-off'?'Включите точку доступа Wi-Fi BMW.':s.error==='recording-active'?'Сначала остановите запись.':'Проверьте компонент выгрузки и Wi-Fi BMW.',270,27,t.dim);
            line('Нажмите «Создать архив» для повтора.',345,28,t.text);
            if(s.outcome)line(exteriorSummary(s.outcome),413,24,t.text);
        }else{
            line('Наружный свет · последний результат за час',180,28,t.dim);
            line(exteriorSummary(s.outcome),239,32,t.text);
            line(s.strobeCount?'В архив войдут события стробоскопа за сутки — '+s.strobeCount:
                s.outcome&&s.outcome.nrc==='22'?'Блок не уточнил, какое именно условие не выполнено.':
                'Здесь показан результат приложения «Подсветка».',296,24,t.dim);
            line('Для выгрузки включите точку доступа Wi-Fi BMW.',359,25,t.dim);
            line('Нажмите «Создать архив».',413,28,t.text);
        }
    }else if(s.phase==='connecting'||s.phase==='pending'){
        line('Подключение источников…',200,36,t.text);
        line('Дождитесь надписи «Запись идёт».',270,30,t.dim);
    }else if(s.phase==='recording'){
        line('Запись идёт · '+s.remaining+' с · событий '+s.events,185,34,t.ok||t.text);
        const statuses=s.active&&s.active.sources||[];
        if(s.mode==='palette'){
            const bmw=statuses.find(z=>z.tag==='ambient'),palette=paletteValues(s.active&&s.active.events),count=palette.count;
            const journal=statuses.find(z=>z.tag==='ambient-trace');
            const missing=!count&&(s.remaining<=175||(bmw&&bmw.status==='unavailable'));
            line(count?'Показаний BMW — '+count:missing?'Показаний цвета BMW пока нет.':'Жду данные о цвете от BMW…',
                240,28,missing?(t.warn||t.text):t.text);
            line(count?palette.codes:journal&&journal.status==='available'?'Журнал Ambient config подключён.':
                'Журнал Ambient config недоступен. Он необязателен.',300,26,t.dim);
            line(count?(palette.gap?'В записи есть перерыв. Подсчёт может быть неполным.':
                palette.switches?palette.summary:'В меню BMW смените цвет подсветки и вернитесь сюда.'):
                missing?'Сбор продолжается. Если данных нет, остановите запись и повторите.':
                'Дождитесь первого показания перед сменой цвета.',355,26,t.text);
        }else line('Источники: '+statuses.filter(z=>z.status==='available').length+' из '+statuses.length+' доступны',240,28,t.dim);
        if(s.mode==='cluster'){
            const r=routeProgress(s.active&&s.active.events);
            const late=r.active&&r.starts===0;
            line(late?'Маршрут уже активен. Завершите его, запись оставьте включённой.':
                r.active===null?'Ожидаю данные CarPlay. Пока не запускайте маршрут.':
                r.active?'Завершите маршрут в Яндекс Картах. Запись продолжится.':
                r.ended>=2?'Оба маршрута записаны. Можно остановить запись.':
                'Запустите маршрут в Яндекс Картах и подождите 20–30 секунд.',300,28,late?(t.warn||t.text):t.text);
            line('Маршруты CarPlay · запущено '+r.starts+' · завершено '+r.ended,355,26,t.dim);
        }else if(s.mode==='set'){
            const b=statuses.find(z=>z.tag==='bdc-set');
            if(b&&b.status==='available'&&!b.end){
                line('BDC: SET '+(b.lastValue==='01'?'нажата':'отпущена')+' · нажатий '+(b.presses||0),300,28,t.text);
                line('SET 2–3 с, пауза 2–3 с. Три раза.',355,27,t.text);
            }else if(b&&b.status==='connecting'&&!b.end){line('BDC: проверка подключения и индекса…',300,28,t.dim);line('Дождитесь состояния SET «отпущена».',355,27,t.dim);}
            else{line(bdcSummary(b),300,28,t.warn||t.text);line('Остановите запись и выгрузите архив.',355,27,t.dim);}
        }
        const observed=s.mode==='cluster'&&clusterSummary(s.active&&s.active.events);
        line(observed||'Для завершения нажмите «Запись / Стоп».',413,25,t.dim);
    }else if(s.phase==='error'){
        line('Фоновый регистратор недоступен.',205,34,t.warn||t.text);
        line('Запись не запущена.',275,28,t.dim);
    }else{
        line(s.mode==='cluster'?'Завершите маршрут и нажмите «Запись / Стоп».':'Нажмите «Запись / Стоп» для начала.',205,36,t.text);
        line(s.mode==='set'?'Стоянка, селектор P, круиз и LIM выключены.':'Запись сохраняется при смене приложения.',275,28,t.dim);
        line('Другой тест: кнопка «Раздел».',345,28,t.dim);
    }
    line('Только на стоянке. Без команд управления автомобилем.',480,23,t.dim);
}
module.exports={drawPage,routeProgress,clusterSummary,exteriorSummary,MODES,preferredEvent};
