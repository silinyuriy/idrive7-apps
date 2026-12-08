'use strict';
// Logical 1600x520 layout. Each text line has its own measured width and
// baseline; QR and instructions never share the same column.
const TITLES={set:'Кнопка SET',cluster:'Приборная панель',palette:'Штатные цвета'};
function drawPage(cv,t,s){
    const ready=!!s.code, x=ready?550:76, max=1490-x;
    const line=(str,y,size,color,font)=>{
        const opts={literal:true,font:font||'label',spacing:1};
        const width=cv.textWidth(str,size,opts);
        if(width>max)size=Math.floor(size*max/width)-1;
        cv.text(str,x,y,Math.max(12,size),color,opts);
    };
    line('Раздел '+({set:'1 / 3',cluster:'2 / 3',palette:'3 / 3'}[s.mode]),45,22,t.dim);
    line(TITLES[s.mode],110,44,t.text,'bold');
    if(ready){
        const n=s.code.size+8, sc=cv.textScale||1, dev=Math.max(1,Math.floor(414*sc/n)), step=dev/sc;
        const box=step*n,qx=Math.round((64+(414-box)/2)*sc)/sc,qy=Math.round((55+(414-box)/2)*sc)/sc;
        cv.fillRect(qx,qy,box,box,'#ffffff');
        for(let r=0;r<s.code.size;r++)for(let c=0;c<s.code.size;){
            if(!s.code.get(c,r)){c++;continue;}
            let end=c+1;while(end<s.code.size&&s.code.get(end,r))end++;
            cv.fillRect(qx+(c+4)*step,qy+(r+4)*step,(end-c)*step,step,'#000000');c=end;
        }
        line(s.report.ok?'Отчёт готов':'Не удалось прочитать данные',183,30,s.report.ok?(t.ok||t.text):(t.warn||t.text));
        line('QR '+(s.page+1)+' из '+s.total,241,36,t.text);
        line('1. Сфотографируйте QR-код.',305,28,t.text);
        line('2. Нажмите «Далее», если есть ещё страницы.',359,25,t.dim);
        line('3. Отправьте все фотографии в чат.',413,25,t.dim);
    }else if(s.phase==='reading'){
        line('Чтение каталога…',200,36,t.text);
        line('Дождитесь следующего экрана.',270,30,t.dim);
    }else{
        line('Нажмите «Запустить» для получения отчёта.',205,36,t.text);
        line('Нажимать кнопки руля не требуется.',275,30,t.dim);
        line('Другой тест: кнопка «Раздел».',345,28,t.dim);
    }
    line('Только на стоянке. Без изменения настроек автомобиля.',480,23,t.dim);
}
module.exports={drawPage};
