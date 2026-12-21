/* SPDX-License-Identifier: GPL-3.0-only
 * Local offline regression fixture, no BMW hardware or map tiles.
 * Real GLSL from the matching source, simulated instruments and road scene.
 * Usage: node capture_fullview.js PREPARED_SOURCE OUTPUT_DIR
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const source = path.resolve(process.argv[2]);
const out = path.resolve(process.argv[3]);
const app = path.join(source, 'apps/robertn_waze_cluster');
const { PANEL } = require(path.join(app, 'src/cockpit_fullview.js'));
const ui = require(path.join(app, 'package/rhmiData/uiDescriptions/ID7/uiDescription.json'));
const ru = require(path.join(app, 'package/locales/ru.json'));
const menu = ui.containers[1].components[75];
if (menu.name !== 'wocMapView' || menu.rows.length !== 2) throw Error('missing view control');
const renderer = path.join(source, 'native/cluster-render');
function literal(file, name) {
    const text = fs.readFileSync(path.join(renderer, file), 'utf8');
    const start = text.indexOf(' = R"(', text.indexOf(name));
    const end = text.indexOf(')";', start);
    if (!text.includes(name) || start < 0 || end < 0) throw Error('missing shader ' + name);
    return text.slice(start + 6, end);
}
const common = literal('src/cockpit_fullview.h', 'kFullViewCommon');
const shaders = {
    vertex: literal('src/compositor.cpp', 'kQuadVertexShader'),
    standard: literal('kit/yuv_atlas.cpp', 'kAtlasFragmentShader'),
    fullscreen: common + literal('src/cockpit_fullview.h', 'kFullViewAtlas'),
    block: common + literal('src/cockpit_fullview.h', 'kFullViewBlock')
};

async function capture() {
    fs.mkdirSync(out, { recursive: true });
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
        const page = await browser.newPage({ viewport: { width: 1920, height: 720 }, offline: true });
        await page.setContent('<style>body{margin:0;background:#030609}canvas{display:block}</style><main></main>');
        const result = await page.evaluate(render, { panel: PANEL, menu, ru, shaders });
        for (const id of ['standard', 'fullscreen', 'settings']) {
            await page.locator('#' + id).screenshot({ path: path.join(out, id + '.png') });
        }
        console.log('PASS: rendered real GLSL, both video formats, X400, instrument margins, RHMI', result);
    } finally { await browser.close(); }
}

function render({ panel, menu, ru, shaders }) {
    function canvas(w, h, id) {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        if (id) { c.id = id; document.querySelector('main').append(c); }
        return c;
    }
    function line(ctx, d, colour, w) {
        ctx.lineWidth = w; ctx.strokeStyle = colour; ctx.lineJoin = ctx.lineCap = 'round';
        ctx.stroke(new Path2D(d));
    }
    function box(ctx, x, y, w, h, r, colour) {
        ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fillStyle = colour; ctx.fill();
    }
    function label(ctx, x, y, text, size, colour, weight = 400, align = 'center') {
        if (!text) throw Error('missing label');
        ctx.fillStyle = colour;
        ctx.font = weight + ' ' + size + 'px "Liberation Sans",sans-serif';
        ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y);
    }
    function gradient(ctx, top, bottom, y = 0, h = 720) {
        const g = ctx.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, top); g.addColorStop(1, bottom); return g;
    }
    // Same frame for both displays. Core X400 guidance stays inside [400,904) x [72,440).
    const W = 1088, H = 480;
    function frame() {
        const map = canvas(W, H).getContext('2d');
        box(map, 0, 0, W, H, 0, gradient(map, '#253b55', '#162840', 0, H));
        let seed = 261;
        const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
        map.save(); map.translate(500, 300); map.rotate(-0.31);
        for (let x = -700; x < 820; x += 87) {
            for (let y = -600; y < 570; y += 63) {
                box(map, x, y, 81, 57, 4, rand() > .92 ? '#234f4c' : '#1a304a');
                for (let i = 0; i < 10; i++) {
                    box(map, x + 5 + rand() * 53, y + 6 + rand() * 36, 6 + rand() * 17, 7, 1, '#2b4259');
                }
                line(map, 'M' + (x-3) + ' ' + y + ' v64 M' + x + ' ' + (y-3) + ' h88', '#3a506b', 3);
            }
        }
        map.restore();
        const river = 'M188 -15 C186 95 230 128 326 166 S454 320 339 530';
        line(map, river, '#416f86', 82); line(map, river, '#0f5478', 74);
        line(map, river, '#146086', 61);
        const ways = [
            'M-45 316 L535 200 Q588 188 637 187 L876 166 Q902 163 916 141 L1040 -20',
            'M190 530 L538 397 L632 389 Q665 385 652 299 L648 116 L650 -10',
            'M0 114 L230 70 L436 35 Q477 27 498 0',
            'M320 -20 L415 105 L500 312 L562 500', 'M-20 439 L813 299 L1120 270',
            'M902 520 L837 300 L829 171 L825 -20', 'M558 -10 L561 118 L645 187 L850 401 L1090 420',
            'M238 -15 L293 108 L529 322 L660 329 L873 370 L1100 349',
            'M728 -10 L720 114 L770 237 L770 510', 'M22 -20 L75 97 L160 268 L270 513'
        ];
        ways.forEach((road, i) => {
            line(map, road, '#13253e', i < 3 ? 17 : 10);
            line(map, road, i < 3 ? '#597492' : '#425e7a', i < 3 ? 12 : 7);
            if (i < 3) line(map, road, '#384e6b', 1.5);
        });
        function street(x, y, name, angle) {
            map.save(); map.translate(x, y); map.rotate(angle);
            map.shadowColor = '#031023'; map.shadowBlur = 3;
            label(map, 0, 0, name, 13, '#c2d6ec'); map.restore();
        }
        street(532, 226, 'бульвар Мира', -.18);
        street(758, 148, 'ул. Садовая', -.085);
        street(557, 326, 'Лесной пр-т', -.16);
        street(747, 281, 'ул. Мостовая', -.16);
        street(315, 141, 'набережная', .62);
        const route = 'M652 304 L649 201 Q648 187 666 185 L870 166 Q902 163 916 141 L1040 -20';
        line(map, route, '#003a87', 15); line(map, route, '#07cdff', 10); line(map, route, '#7cefff', 3);
        line(map, 'M649 227 L649 200 Q648 187 666 185 L710 181 M699 171 L710 181 L701 192', '#fff', 5);
        map.beginPath(); map.arc(652, 304, 25, 0, Math.PI*2); map.fillStyle='#135cde'; map.fill();
        map.strokeStyle='#72c9ff'; map.lineWidth=2; map.stroke();
        map.fillStyle='#fff'; map.fill(new Path2D('M652 285 L666 318 L652 312 L638 318 Z'));
        box(map, 416, 84, 206, 80, 14, '#006c63');
        line(map, 'M438 126 V113 Q438 102 452 102 L470 102 M461 93 L470 102 L461 111','#fff',5);
        label(map, 489, 111, '350 м', 28, '#fff', 700, 'left');
        label(map, 433, 144, 'ул. Садовая', 19, '#fff', 600, 'left');
        box(map, 526, 385, 252, 42, 21, '#07182dea');
        label(map, 652, 407, '18:42   ·   12 мин   ·   8,4 км', 18, '#fff', 600);
        return map.getImageData(0, 0, W, H).data;
    }
    const raw = frame();
    const yuv = new Uint8ClampedArray(W * H * 1.5);
    for (let y=0;y<H;y+=2) for (let x=0;x<W;x+=2) {
        let u = 0, v = 0;
        for (const i of [0,1,W,W+1]) {
            const j = y*W+x+i, r=raw[j*4], g=raw[j*4+1], b=raw[j*4+2];
            const lum = .299*r+.587*g+.114*b;
            yuv[j]=lum; u += (b-lum)*.564; v += (r-lum)*.713;
        }
        const idx=W*H + y/2*W + x/2;
        yuv[idx]=u/4+128; yuv[idx+W/2]=v/4+128;
    }

    const metrics = {};
    function draw(mode, rect) {
        const surface = canvas(rect.w, rect.h);
        const gl = surface.getContext('webgl', { preserveDrawingBuffer: true, premultipliedAlpha: false });
        const program = gl.createProgram();
        function compile(type, text) {
            const s = gl.createShader(type);
            gl.shaderSource(s,text); gl.compileShader(s);
            if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
            gl.attachShader(program,s);
        }
        compile(gl.VERTEX_SHADER, shaders.vertex); compile(gl.FRAGMENT_SHADER, shaders[mode]);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
        gl.useProgram(program);
        const loc = name => gl.getUniformLocation(program, name);
        gl.uniformMatrix4fv(loc('u_mvp'), false, [2,0,0,0, 0,2,0,0, 0,0,1,0, -1,-1,0,1]);
        gl.uniform2f(loc('u_size'),W,H); gl.uniform1f(loc('u_opacity'),1); gl.uniform1i(loc('u_image'),0);
        const pos = gl.getAttribLocation(program, 'a_position');
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0,0, 1,0, 0,1, 1,1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(pos); gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
        const tex = gl.TEXTURE_2D, block = mode === 'block';
        gl.bindTexture(tex,gl.createTexture());
        for (const key of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(tex,key,gl.CLAMP_TO_EDGE);
        for (const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(tex,key,block ? gl.NEAREST : gl.LINEAR);
        if (block) gl.texImage2D(tex,0,gl.RGBA,W/2,H/4,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(W*H/2).fill(255));
        else gl.texImage2D(tex,0,gl.LUMINANCE,W,H*1.5,0,gl.LUMINANCE,gl.UNSIGNED_BYTE,new Uint8Array(yuv.buffer));
        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
        const buf = new Uint8Array(rect.w*rect.h*4);
        gl.readPixels(0,0,rect.w,rect.h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
        if (gl.getError()) throw Error(mode + ' GL error');
        const offset = (x,y) => ((rect.h-1-y+rect.y)*rect.w + x-rect.x)*4;
        const alpha = (x,y) => buf[offset(x,y)+3];
        if (mode !== 'standard') {
            for (const [x,y] of [[360,350],[1550,360],[960,68],[960,602]]) {
                if (alpha(x,y)>(y===602 ? 5 : 0)) throw Error('mask ' + [mode,x,y,alpha(x,y)]);
            }
            for (let y=145;y<559;y++) for (let x=677;x<1243;x++) {
                if (alpha(x,y)<242) throw Error('X400 clipping ' + [mode,x,y,alpha(x,y)]);
            }
            for (const x of [404,1516]) if (alpha(x,525)<100) throw Error('side margin ' + [mode,x,alpha(x,525)]);
        }
        if (!block) {
            const j=mode==='standard'? offset(1068,424) : offset(960,406);
            if (buf[j]<230 || buf[j+2]<230) throw Error('missing vehicle marker ' + mode);
        }
        metrics[mode]=[surface.width,surface.height];
        return surface;
    }
    draw('block',panel);
    function cluster(mode, rect) {
        const c = canvas(1920,720,mode).getContext('2d');
        box(c,0,0,1920,720,0,gradient(c,'#060b12','#010205'));
        const video = draw(mode,rect);
        // The OEM cutout is not in the map shader. Simulate it only for standard.
        if (mode === 'standard') {
            const flat = canvas(W,H).getContext('2d');
            flat.drawImage(video,0,0);
            flat.globalCompositeOperation='destination-in';
            const g = flat.createRadialGradient(598,240,0,598,240,470);
            g.addColorStop(0,'black'); g.addColorStop(.71,'black'); g.addColorStop(.87,'#0008');
            g.addColorStop(1,'transparent');
            box(flat,0,0,W,H,0,g);
            const fade = flat.createLinearGradient(0,0,0,H);
            fade.addColorStop(0,'transparent'); fade.addColorStop(.12,'black');
            fade.addColorStop(.9,'black'); fade.addColorStop(1,'transparent');
            box(flat,0,0,W,H,0,fade);
            c.drawImage(flat.canvas,rect.x,rect.y);
        } else c.drawImage(video,rect.x,rect.y);
        const white='#f4fbff', cool='#acc4d5', blue='#48d4fa';
        for (const right of [false,true]) {
            const X = x => right ? 1920-x : x;
            c.save();
            if (right) { c.translate(1920,0); c.scale(-1,1); }
            const ring = 'M758 82 L442 82 Q382 82 319 116 C207 179 110 268 103 350 Q98 431 202 571 Q220 600 262 600 H639 L672 564';
            line(c, ring, '#263746', 15);
            line(c, ring, '#ecf7ff', 5);
            c.shadowBlur=22; c.shadowColor='#07b4f8';
            line(c,'M412 92 Q376 92 317 130 C205 197 119 275 114 352 Q110 430 214 567 Q225 581 250 584', blue, 6);
            c.shadowBlur=0;
            line(c,'M202 321 H558','#c2d5db',3);
            line(c,'M202 321 H274',blue,6);
            line(c,'M573 321 H594','#c2d5db',3);
            c.restore();
            const pts=[[238,542],[188,456],[159,374],[185,297],[237,236],[299,187],[371,145],[459,117]];
            for (let k=0;k<pts.length;k++) {
                const [x,y] = pts[k];
                const angle = Math.atan2(353-y,450-x);
                const dx=Math.cos(angle),dy=Math.sin(angle);
                line(c,'M'+X(x-dx*36)+' '+(y-dy*36)+' L'+X(x-dx*21)+' '+(y-dy*21),white,3);
                const nums=right ? ['0','5','10','15','20','','',''] : ['0','40','80','120','160','200','240','260'];
                if (nums[k]) label(c,X(x),y,nums[k],26,cool,600);
            }
        }
        label(c,337,399,'68',124,white,600);
        label(c,450,363,'км/ч',29,cool);
        label(c,1570,399,'D',118,white,600);
        label(c,442,284,'COMFORT',25,'#73dbff',600);
        label(c,1482,282,'Ø  7,8',30,white,600);
        label(c,1550,543,'л/100 км',23,cool,500);
        label(c,292,657,'417 км',34,white,500);
        label(c,610,657,'18:30',34,white,500);
        label(c,1585,657,'+8,5 °C',34,white,500);
        box(c,188,650,32,14,2,'#d7e8f3');
        box(c,186,647,10,20,1,white);
        box(c,225,654,3,7,0,white);
        label(c,960,42,'СТЕНД   /   '+ru[menu.rows[mode==='standard'?0:1].ItemText.value].toUpperCase(),
            18,'#8ba3b7',600);
    }
    cluster('standard',{x:416,y:120,w:W,h:H});
    cluster('fullscreen',panel);
    // Screen mock from shipped ID7 strings. Real widget artwork belongs to the head unit.
    const c = canvas(1920,720,'settings').getContext('2d');
    box(c,0,0,1920,720,0,gradient(c,'#182032','#070b12'));
    box(c,0,0,1920,91,0,'#090d17');
    c.fillStyle='#f0f3f5'; c.fill(new Path2D('M47 45 L71 25 L95 45 V66 H77 V51 H65 V66 H47Z'));
    label(c,142,51,ru['Maps on cluster'],44,'white',400,'left');
    label(c,1580,51,'СТЕНД   /   МАКЕТ МЕНЮ',18,'#abc0d5',600);
    label(c,1820,51,'18:30',32,'#eee');
    line(c,'M35 88 H1885','#dce5ec',3);
    label(c,185,146,ru.General,31,'#afc4db',600,'left');
    const rows = [
        [ru['Show on'],ru['Cluster and HUD (experimental)']],
        [ru[menu.cells.HeaderText.value],ru[menu.rows[0].ItemText.value]],
        [ru['Own settings for this driver'],''],
        [ru["Hide BMW's turn box"],''],
        [ru.Logs,'']
    ];
    rows.forEach(([text,value],i) => {
        const y=193+i*94;
        box(c,155,y,1600,91,1,i===1 ? gradient(c,'#84132a','#ce0623',y,91) : '#1a2331');
        line(c,'M155 '+(y+92)+' h1600','#445169',1);
        label(c,184,y+47,text,34,'#f3f6fc',400,'left');
        if (value) label(c,1680,y+47,value,32,'#fff',400,'right');
        if (i<2) line(c,'M1704 '+(y+41)+' l11 11 11 -11','#fafbfd',3);
    });
    line(c,'M85 365 l-18 17 18 17','#ff1636',7);
    box(c,1088,380,666,183,5,'#54647c');
    menu.rows.forEach((row,i)=>{
        const y=382+90*i;
        box(c,1090,y,662,89,2,i===1?gradient(c,'#93112c','#cb001f',y,89):'#0b1220');
        c.beginPath(); c.arc(1142,y+44,14,0,Math.PI*2); c.lineWidth=3; c.strokeStyle='white'; c.stroke();
        if (!i) { c.beginPath(); c.arc(1142,y+44,8,0,Math.PI*2); c.fillStyle='white'; c.fill(); }
        label(c,1194,y+46,ru[row.ItemText.value],33,'#fff',400,'left');
    });
    return metrics;
}
capture().catch(err => { console.error(err); process.exitCode = 1; });
