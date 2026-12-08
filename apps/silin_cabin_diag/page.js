'use strict';
const TITLES={set:'Кнопка SET',cluster:'Приборная панель',palette:'Штатные цвета',export:'Архив журналов'};
function drawPage(cv,t,s){
    const ready=!!s.code,x=ready?550:76,max=1490-x;
    const line=(str,y,size,color,font)=>{const opts={literal:true,font:font||'label',spacing:1};const w=cv.textWidth(str,size,opts);if(w>max)size=Math.floor(size*max/w)-1;cv.text(str,x,y,Math.max(12,size),color,opts);};
    line('Раздел '+({set:'1 / 4',cluster:'2 / 4',palette:'3 / 4',export:'4 / 4'}[s.mode]),45,22,t.dim);
    line(TITLES[s.mode],110,44,t.text,'bold');
    if(ready){
        const n=s.code.size+8,sc=cv.textScale||1,dev=Math.max(1,Math.floor(414*sc/n)),step=dev/sc;
        const box=step*n,qx=Math.round((64+(414-box)/2)*sc)/sc,qy=Math.round((55+(414-box)/2)*sc)/sc;
        cv.fillRect(qx,qy,box,box,'#ffffff');
        for(let r=0;r<s.code.size;r++)for(let c=0;c<s.code.size;){if(!s.code.get(c,r)){c++;continue;}let end=c+1;while(end<s.code.size&&s.code.get(end,r))end++;cv.fillRect(qx+(c+4)*step,qy+(r+4)*step,(end-c)*step,step,'#000000');c=end;}
        if(s.mode==='export'){
            line('Архив готов',183,30,t.ok||t.text);
            line('Журналов: '+s.exported.count+' · '+Math.ceil(s.exported.bytes/1024)+' КБ',241,30,t.text);
            line('Подключите телефон к Wi-Fi BMW.',305,28,t.text);
            line('Откройте QR камерой телефона.',359,25,t.dim);
            line('Скачайте архив и прикрепите его в чат.',413,25,t.dim);
        }else{
        line(s.report.ok?'Запись сохранена':'Запись прервана — журнал сохранён',183,30,s.report.ok?(t.ok||t.text):(t.warn||t.text));
        line('QR '+(s.page+1)+' из '+s.total,241,36,t.text);
        line('Событий: '+s.events,305,28,t.text);
        line('Сфотографируйте все страницы QR.',359,25,t.dim);
        line('Новая запись — «Запись / Стоп».',413,25,t.dim);
        }
    }else if(s.mode==='export'){
        if(s.phase==='pending')line('Сохранение архива…',205,36,t.text);
        else if(s.phase==='export-error'){
            line('Не удалось открыть загрузку.',200,33,t.warn||t.text);
            line(s.error==='no-reports'?'Сначала завершите хотя бы одну запись.':s.error==='hotspot-off'?'Включите точку доступа Wi-Fi BMW.':s.error==='recording-active'?'Сначала остановите запись.':'Проверьте компонент выгрузки и Wi-Fi BMW.',270,27,t.dim);
            line('Нажмите «Создать архив» для повтора.',345,28,t.text);
        }else{
            line('Нажмите «Создать архив».',205,36,t.text);
            line('Включите штатную точку доступа Wi-Fi BMW.',275,28,t.dim);
            line('Все сохранённые журналы — в одном файле.',345,28,t.dim);
        }
    }else if(s.phase==='connecting'||s.phase==='pending'){
        line('Подключение источников…',200,36,t.text);
        line('Дождитесь надписи «Запись идёт».',270,30,t.dim);
    }else if(s.phase==='recording'){
        line('Запись идёт · '+s.remaining+' с · событий '+s.events,185,34,t.ok||t.text);
        const statuses=s.active&&s.active.sources||[];
        line('Источники: '+statuses.filter(z=>z.status==='available').length+' из '+statuses.length+' доступны',240,28,t.dim);
        if(s.mode==='cluster'){
            line('Откройте Яндекс Карты, начните и завершите маршрут.',300,28,t.text);
            line('Запись продолжится при выходе из окна.',355,28,t.text);
        }else if(s.mode==='set'){
            const b=statuses.find(z=>z.tag==='bdc-set');
            if(b&&b.status==='available'&&!b.end){
                line('BDC: SET '+(b.lastValue==='01'?'нажата':'отпущена')+' · нажатий '+(b.presses||0),300,28,t.text);
                line('Удерживайте SET 2–3 с, отпустите. Три раза.',355,27,t.text);
            }else if(b&&b.status==='connecting'&&!b.end){line('BDC: проверка подключения и индекса…',300,28,t.dim);line('Дождитесь состояния SET «отпущена».',355,27,t.dim);}
            else{line('BDC: '+(b&&b.end?'опрос завершён':'источник недоступен'),300,28,t.warn||t.text);line('Остановите запись и выгрузите архив.',355,27,t.dim);}
        }else{
            line('В штатном меню BMW смените цвет подсветки.',300,28,t.text);
            line('Вернитесь в диагностику.',355,28,t.text);
        }
        line('Для завершения нажмите «Запись / Стоп».',413,25,t.dim);
    }else if(s.phase==='error'){
        line('Фоновый регистратор недоступен.',205,34,t.warn||t.text);
        line('Запись не запущена.',275,28,t.dim);
    }else{
        line('Нажмите «Запись / Стоп» для начала.',205,36,t.text);
        line(s.mode==='set'?'Стоянка, селектор P, круиз и LIM выключены.':'Запись сохраняется при смене приложения.',275,28,t.dim);
        line('Другой тест: кнопка «Раздел».',345,28,t.dim);
    }
    line('Только на стоянке. Без команд управления автомобилем.',480,23,t.dim);
}
module.exports={drawPage};
