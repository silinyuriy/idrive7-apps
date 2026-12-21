/* SPDX-License-Identifier: GPL-3.0-only
 * Local offline regression fixture, no BMW hardware or map tiles.
 * Real GLSL from the matching source, simulated instruments and road scene.
 * Usage: node capture.js NATIVE_SOURCE LAYERS_DIR OUTPUT_DIR
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const source = path.resolve(process.argv[2]);

const layersDir = path.resolve(process.argv[3]), out = path.resolve(process.argv[4]);
const scene = JSON.parse(fs.readFileSync(path.join(layersDir, 'layers.json'), 'utf8'));
for (const mode of Object.keys(scene.modes)) for(const layer of scene.modes[mode]) {
    const bytes=fs.readFileSync(path.join(layersDir,mode+'-'+layer.key+'.rgba'));
    if(bytes.length!==layer.rect.w*layer.rect.h*4)throw Error('Missing layer data');
    layer.data=bytes.toString('base64');
}
const renderer = path.join(source, 'native/cluster-render');
function literal(file, name) {
    const text = fs.readFileSync(path.join(renderer, file), 'utf8');
    const start = text.indexOf(' = R"(', text.indexOf(name));
    const end = text.indexOf(')";', start);
    if (!text.includes(name) || start < 0 || end < 0) throw Error('missing shader ' + name);
    return text.slice(start + 6, end);
}
const shaders = {
    vertex: literal('src/compositor.cpp', 'kQuadVertexShader'),
    standard: literal('kit/yuv_atlas.cpp', 'kAtlasFragmentShader'),

    fullscreen: literal('src/video_layer.cpp','kMaskAtlasFragmentShader'),
    block: literal('src/video_layer.cpp','kMaskBlockFragmentShader')
};

async function capture() {
    fs.mkdirSync(out, { recursive: true });
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
        const page = await browser.newPage({ viewport: { width: 1920, height: 720 }, offline: true });
        await page.setContent('<style>body{margin:0;background:#030609}canvas{display:block}</style><main></main>');

        const result = await page.evaluate(render, { scene, shaders });
        for (const id of ['standard','fullscreen','native'].concat(scene.tall ? ['tall'] : [])) {
            await page.locator('#' + id).screenshot({ path: path.join(out, id + '.png') });
        }
        console.log('PASS layer capture, centered vehicle, two mask shaders',result);
    } finally { await browser.close(); }
}

function render({ scene, shaders }) {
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

    // A test street grid and a synthetic phone feed, no baked-in navigation cards.
    function frame() {
        const W=1632,H=720;
        const map = canvas(W, H).getContext('2d');
        box(map, 0, 0, W, H, 0, gradient(map, '#253b55', '#162840', 0, H));

        map.translate(scene.pin,430); map.scale(1.55,1.55); map.translate(-652,-304);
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
        street(582, 226, 'бульвар Мира', -.18);
        street(842, 148, scene.mapsPanel ? 'Невский проспект' : 'ул. Садовая', -.085);
        street(566, 326, 'Лесной пр-т', -.16);
        street(732, 279, 'ул. Мостовая', -.16);
        street(418, 155, 'набережная', .18);
        const route = 'M652 304 L649 201 Q648 187 666 185 L870 166 Q902 163 916 141 L1040 -20';
        line(map, route, '#003a87', 15); line(map, route, '#07cdff', 10); line(map, route, '#7cefff', 3);
        line(map, 'M649 227 L649 200 Q648 187 666 185 L710 181 M699 171 L710 181 L701 192', '#fff', 5);
        map.beginPath(); map.arc(652, 304, 25, 0, Math.PI*2); map.fillStyle='#135cde'; map.fill();
        map.strokeStyle='#72c9ff'; map.lineWidth=2; map.stroke();
        map.fillStyle='#fff'; map.fill(new Path2D('M652 285 L666 318 L652 312 L638 318 Z'));
        return map.canvas;
    }
    const phone=frame();
    const metrics = {};
    // 1920 x 720 M-style fixture matched to G30 dial positions. Guard entire
    // label boxes, including blank pixels, before drawing any mock instruments.
    const kmh = [[435,590],[328,586],[242,521],[180,430],[153,342],[208,258],
        [275,202],[344,159],[435,128],[525,113],[615,100],[699,95]];
    const rpm = [[1490,577],[1590,560],[1660,443],[1699,340],[1630,235],
        [1537,175],[1425,135],[1307,112],[1214,100]];
    const protectedAreas = [
        ...kmh.map(([x,y])=>[x-34,y-17,68,34]), ...rpm.map(([x,y])=>[x-18,y-18,36,36]),
        [320,300,390,125], [1210,300,390,125], [758,76,404,48],
        [515,560,92,56], [1330,555,105,46], [1438,524,105,30], [1414,264,139,36],
        [360,598,1200,18]
    ];
    function checkProtected(visit) {
        let count=0;
        for(const [x,y,w,h] of protectedAreas) {
            for(let j=y;j<y+h;j++) for(let i=x;i<x+w;i++) {
                if(!visit(i,j)) throw Error('instrument covered at '+i+','+j+' in '+[x,y,w,h]);
                count++;
            }
        }
        return count;
    }
    function draw(mode, rect) {

        const isStd=mode==='standard', host=rect.mask_mode ? rect : scene.host;
        // woc::host_crop grows the edges to the next even coordinates (4:2:0).
        const top=2*Math.floor(1.5*host.src_y/2), bottom=2*Math.ceil(1.5*(host.src_y+host.src_h)/2);
        const src=isStd?scene.crop:{x:1.5*host.src_x,y:top,w:1.5*host.src_w,h:bottom-top};
        const W=rect.w,H=rect.h;
        const ctx=canvas(W,H).getContext('2d');
        ctx.drawImage(phone,src.x,src.y,src.w,src.h,0,0,W,H);
        const raw=ctx.getImageData(0,0,W,H).data;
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

        gl.uniform4f(loc('u_mask'),host.mask_mode || 1,host.mask_feather || 52,rect.x,rect.y);
        gl.uniform2f(loc('u_mask_sz'),rect.w,rect.h);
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
        const buf = new Uint8Array(rect.w*rect.h*4);
        const offset = (x,y) => ((rect.h-1-y+rect.y)*rect.w + x-rect.x)*4;
        const alpha = (x,y) => x<rect.x || y<rect.y || x>=rect.x+W || y>=rect.y+H ? 0 : buf[offset(x,y)+3];
        const wide = !isStd && host.mask_mode === 4;
        const widths = wide ? [28,36,44,60,68,76,84,96,52] : [host.mask_feather || 52];
        for (const width of widths) {
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.uniform4f(loc('u_mask'),host.mask_mode || 1,width,rect.x,rect.y);
            gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
            gl.readPixels(0,0,rect.w,rect.h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
            if (gl.getError()) throw Error(mode + ' GL error');
            if (wide) {
                metrics.protected = checkProtected((x,y)=>alpha(x,y)===0);
                if (alpha(960,360)!==255 || [[440,235],[1480,235],[440,502],[1480,502]].some(([x,y])=>!alpha(x,y)))
                    throw Error('lost full-width picture '+width);
            } else if (!isStd && (alpha(960,360)!==255 || (scene.mapsPanel ?
                (rect.x<724 || rect.x+W>1196 || alpha(960,112)!==0) : alpha(145,350)!==0))) throw Error('map mask '+mode);
        }
        if (wide) metrics[mode+'Widths'] = widths.length;
        if (!block) {
            const x=rect.x+(scene.pin-src.x)*W/src.w, y=Math.round(rect.y+(430-src.y)*H/src.h);
            const j=offset(960,y);
            if(x!==960 || buf[j]<230 || buf[j+2]<230) throw Error('vehicle marker '+mode+' '+[x,y,buf[j]]);
        }
        metrics[rect===scene.tall?'tall':mode]=[surface.width,surface.height];
        return surface;
    }

    draw('block',scene.host);
    function cluster(mode, rect, preset) {
        const W=rect.w,H=rect.h;
        const c = canvas(1920,720,preset==='native'?'native':preset==='tall_panel'?'tall':mode).getContext('2d');
        box(c,0,0,1920,720,0,gradient(c,'#060b12','#010205'));
        const video = draw(mode,rect);
        const guarded = rect.mask_mode===4;
        const m = scene.host.mask_mode===4;
        // The OEM cutout is not in the map shader. Simulate it only for standard.
        if (mode === 'standard') {
            const flat = canvas(W,H).getContext('2d');
            flat.drawImage(video,0,0);
            flat.globalCompositeOperation='destination-in';
            const g = flat.createRadialGradient(544,240,0,544,240,470);
            g.addColorStop(0,'black'); g.addColorStop(.71,'black'); g.addColorStop(.87,'#0008');
            g.addColorStop(1,'transparent');
            box(flat,0,0,W,H,0,g);
            const fade = flat.createLinearGradient(0,0,0,H);
            fade.addColorStop(0,'transparent'); fade.addColorStop(.12,'black');
            fade.addColorStop(.9,'black'); fade.addColorStop(1,'transparent');
            box(flat,0,0,W,H,0,fade);
            c.drawImage(flat.canvas,rect.x,rect.y);
        } else if (scene.cutouts) {
            // The standalone map leaves the factory speed and gear visible.
            c.save();
            c.beginPath();
            c.rect(0,0,1920,720);
            for (const r of scene.cutouts) c.rect(r.x,r.y,r.w,r.h);
            c.clip('evenodd');
            c.drawImage(video,rect.x,rect.y);
            c.restore();
        } else if (!guarded) c.drawImage(video,rect.x,rect.y);
        const white='#f4fbff', cool='#acc4d5', blue='#48d4fa';
        if (m) {
            // OEM scale and speed stand-in. Draw BEFORE the wide video.
            for(const right of [false,true]){
                const x = t=>right?1920-t:t;
                c.save();
                if (right) { c.translate(1920,0); c.scale(-1,1); }
                const ring='M730 52 Q455 57 350 99 C188 158 70 274 82 360 Q92 450 246 611 L289 614 H391';
                line(c,ring,'#262d35',12);
                line(c,ring,'#e1e4eb',4);
                line(c,'M193 552 L248 609 H374','#fa2644',5);
                c.restore();
                const ticks=right?rpm:kmh;
                ticks.forEach(([u,v],k)=>{
                    const angle=Math.atan2(365-v, x(519)-u);
                    const dx=Math.cos(angle),dy=Math.sin(angle);
                    const r=right?24:k>=4&&k<=7?37:25;
                    line(c,'M'+(u-dx*(r+15))+' '+(v-dy*(r+15))+' L'+(u-dx*r)+' '+(v-dy*r),white,3);
                    label(c,u,v,String(right?k:k*30),right?34:27,white,700);
                });
            }
        } else {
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
                c.restore();
                const pts=[[238,542],[188,456],[159,374],[185,297],[237,236],[299,187],[371,145],[459,117]];
                for (let k=0;k<pts.length;k++) {
                    const [x,y] = pts[k];
                    const angle = Math.atan2(353-y,450-x);
                    const dx=Math.cos(angle),dy=Math.sin(angle);
                    line(c,'M'+X(x-dx*36)+' '+(y-dy*36)+' L'+X(x-dx*21)+' '+(y-dy*21),white,3);
                    const nums=scene.mapsPanel ? (right ? ['1','2','3','4','5','6','7','8'] : ['30','60','90','120','150','180','210','240']) : right ? ['0','5','10','15','20','','',''] : ['0','40','80','120','160','200','240','260'];
                    if (nums[k]) label(c,X(x),y,nums[k],26,cool,600);
                }
            }
        }
        if(scene.mapsPanel) {
            label(c,548,360,'72',94,white,600);
            label(c,662,378,'km/h',22,cool);
            line(c,'M355 407 H704',white,2);
        } else if(mode==='standard' || scene.cutouts){
            label(c,378,380,'72',108,white,600);
            label(c,486,353,'км/ч',24,cool);
        }
        if(scene.mapsPanel || preset==='native' || scene.cutouts) {
            label(c,1560,385,'D',106,white,600);
            label(c,1482,282,'Ø  7,8',30,white,600);
            label(c,1490,537,'л/100 км',21,cool,500);
        }
        label(c,292,657,'417 км',34,white,500);
        label(c,610,657,scene.cutouts||scene.mapsPanel?'18:30':'14:26',34,white,500);
        label(c,1585,657,'+8,5 °C',34,white,500);
        if (scene.mapsPanel) {
            // Simulated M-style top recess and bottom divider. The road and
            // OEM frame are fixtures. The overlays come from the packaged app.
            box(c,758,-46,404,168,38,'#030507');
            line(c,'M384 614 H667 L696 598 H840 M1080 598 H1224 L1253 614 H1536','#ecf7ff',4);
        }
        const stock = guarded && c.getImageData(0,0,1920,720).data;
        if (guarded) c.drawImage(video,rect.x,rect.y);
        for (const layer of scene.modes[preset]){
            if (guarded && /speed/.test(layer.key)) throw Error('speed overlay');
            const {x,y,w,h}=layer.rect, panel=layer.target==='panel';
            const a=Uint8ClampedArray.from(atob(layer.data),ch=>ch.charCodeAt(0));
            const pix=canvas(w,h).getContext('2d');
            pix.putImageData(new ImageData(a,w,h),0,0);
            c.drawImage(pix.canvas,x+(panel?0:416),y+(panel?0:120),layer.dw || w,layer.dh || h);
        }
        if (guarded) {
            const final = c.getImageData(0,0,1920,720).data;
            metrics.unmodified = checkProtected((x,y)=>{
                const i=4*(y*1920+x);
                return stock[i]===final[i] && stock[i+1]===final[i+1] && stock[i+2]===final[i+2];
            });
        }
    }
    const rect={x:416,y:120,w:1088,h:480};
    cluster('standard',rect,'center_panel');
    cluster('fullscreen',scene.host,'fullview_dials');
    if(scene.tall) cluster('fullscreen',scene.tall,'tall_panel');
    cluster('standard',rect,'native');
    return metrics;
}
capture().catch(e=>{console.error(e);process.exitCode=1;});
