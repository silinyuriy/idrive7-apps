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
const mask = key => literal('src/video_layer.cpp', key).replace('// G30_SHARED',
    literal('src/video_layer.cpp', 'kG30Shared'));
const shaders = {
    vertex: literal('src/compositor.cpp', 'kQuadVertexShader'),
    standard: literal('kit/yuv_atlas.cpp', 'kAtlasFragmentShader'),

    fullscreen: mask('kAtlasMaskSource'),
    block: mask('kBlockMaskSource')
};

async function capture() {
    fs.mkdirSync(out, { recursive: true });
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    try {
        const page = await browser.newPage({ viewport: { width: 1920, height: 720 }, offline: true });
        await page.setContent('<style>body{margin:0;background:#030609}canvas{display:block}</style><main></main>');

        const result = await page.evaluate(render, { scene, shaders });
        for (const id of ['standard','fullscreen','native'].concat(scene.tall ? (scene.mapsPanel ? ['tall','day','crossing'].concat(scene.modes.resumed ? ['resumed'] : [],scene.modes.aligned ? ['aligned'] : [],scene.modes.framed ? ['framed'] : [],scene.modes.parked ? ['parked'] : [],scene.modes.left ? ['left','route','directions','kmh-ticks','rpm-ticks','sweep','details'] : []) : ['tall']) : [])) {
            await page.locator('#' + id).screenshot({ path: path.join(out, id + '.png') });
        }
        if (scene.mapsPanel && scene.modes.left && scene.tall) {
            for (const [dial, count, step] of [['kmh',12,30], ['rpm',9,1]]) {
                const grid = page.locator('#'+dial+'-ticks');
                for(let i=0;i<count;i++) {
                    // Read canvas coordinates. A full-page screenshot clip is document-relative
                    // and depends on where the previous locator scrolled the viewport.
                    const data=await grid.evaluate((node,idx)=>{
                        const c=document.createElement('canvas');
                        c.width=480; c.height=320;
                        c.getContext('2d').drawImage(node,4+idx%3*488,4+Math.floor(idx/3)*328,
                            480,320,0,0,480,320);
                        return c.toDataURL('image/png').split(',')[1];
                    },i);
                    fs.writeFileSync(path.join(out,dial+'-'+String(i*step).padStart(3,'0')+'.png'),
                        Buffer.from(data,'base64'));
                }
            }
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
    let pinY=430;
    function frame(light, crossing, left, turn) {
        const W=1632,H=720;
        const map = canvas(W, H).getContext('2d');
        box(map, 0, 0, W, H, 0, light ? '#e7eaed' : gradient(map, '#253b55', '#162840', 0, H));

        map.translate(scene.pin,pinY); map.scale(1.55,1.55); map.translate(-652,-304);
        let seed = 261;
        const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
        map.save(); map.translate(500, 300); map.rotate(-0.31);
        for (let x = -700; x < 820; x += 87) {
            for (let y = -600; y < 570; y += 63) {
                box(map, x, y, 81, 57, 4, rand() > .92 ? (light ? '#c1e6c6' : '#234f4c') : (light ? '#f0efed' : '#1a304a'));
                for (let i = 0; i < 10; i++) {
                    box(map, x + 5 + rand() * 53, y + 6 + rand() * 36, 6 + rand() * 17, 7, 1, light ? '#dddcda' : '#2b4259');
                }
                line(map, 'M' + (x-3) + ' ' + y + ' v64 M' + x + ' ' + (y-3) + ' h88', light ? '#ffffff' : '#3a506b', 3);
            }
        }
        map.restore();
        const river = 'M188 -15 C186 95 230 128 326 166 S454 320 339 530';
        line(map, river, light ? '#b5dce7' : '#416f86', 82); line(map, river, light ? '#84c9ed' : '#0f5478', 74);
        line(map, river, light ? '#8dcff2' : '#146086', 61);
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
            line(map, road, light ? '#d1ccca' : '#13253e', i < 3 ? 17 : 10);
            line(map, road, light ? '#ffffff' : (i < 3 ? '#597492' : '#425e7a'), i < 3 ? 12 : 7);
            if (i < 3) line(map, road, light ? '#e9e9eb' : '#384e6b', 1.5);
        });
        if (scene.mapsPanel && pinY===657) {
            line(map,'M1008 359 L1035 310 L1060 300 L1110 300','#2c5363',15);
            line(map,'M1008 359 L1035 310 L1060 300 L1110 300','#45bf65',8);
        }
        if (crossing) {
            line(map,'M-40 270 L530 253 L800 254 L1140 278','#fff',28);
            line(map,'M-40 270 L530 253 L800 254 L1140 278','#ff6600',13);
        }
        function street(x, y, name, angle) {
            map.save(); map.translate(x, y); map.rotate(angle);
            map.shadowColor = light ? '#ffffff' : '#031023'; map.shadowBlur = 3;
            label(map, 0, 0, name, 13, light ? '#273334' : '#c2d6ec'); map.restore();
        }
        street(582, 226, 'бульвар Мира', -.18);
        if (left) street(532, 173, 'Заозёрная ул.', -.055);
        else if(!turn) street(842, 148, scene.mapsPanel ? 'Невский проспект' : 'ул. Садовая', -.085);
        street(566, 326, 'Лесной пр-т', -.16);
        if (!turn) street(732, 279, 'ул. Мостовая', -.16);
        if (!left && !turn) street(418, 155, 'набережная', .18);
        const route = left ? 'M652 304 L649 201 Q650 185 631 187 L588 188 Q566 190 535 200 L-45 316' :
            'M652 304 L649 201 Q648 187 666 185 L870 166 Q902 163 916 141 L1040 -20';
        // Input pixels only. The client never places a substitute GPS pin.
        const yellow=scene.mapsPanel && pinY>500;
        if (!turn) {
            line(map, route, yellow?'#155535':'#003a87',15);
            line(map, route, yellow?'#69dc42':'#07cdff',10);
            line(map, route, yellow?'#a1f858':'#7cefff',3);
            line(map, left ? 'M649 227 L649 201 Q650 185 631 187 L590 188 M601 178 L590 188 L601 198' :
                'M649 227 L649 200 Q648 187 666 185 L710 181 M699 171 L710 181 L701 192', '#fff', 5);
        } else {
            // Multicolour route, white turn arrow above 1 and a
            // light street label in the former widget reservation.
            line(map,'M652 304 L652 280 Q652 270 664 270 L1014 270 Q1046 270 1032 241 L920 100','#95ea29',18);
            line(map,'M1022 229 L920 100','#ffdf20',18);
            line(map,'M999 270 L1020 270 Q1046 270 1032 244 L1015 224 M1017 240 L1015 224 L1031 229','#fff',7);
            street(871,249,'Солнечная ул.',0);
        }
        if (yellow) {
            const arrow = new Path2D('M652 280 L671 322 L652 314 L633 322 Z');
            map.strokeStyle='#1b2230'; map.lineJoin='round'; map.lineWidth=7; map.stroke(arrow);
            map.strokeStyle='#fff'; map.lineWidth=3.5; map.stroke(arrow);
            const paint=map.createLinearGradient(641,280,657,322);
            paint.addColorStop(0,'#ffe947'); paint.addColorStop(.6,'#ffca00'); paint.addColorStop(1,'#ff8700');
            map.fillStyle=paint; map.fill(arrow);
        } else {
            map.beginPath(); map.arc(652, 304, 25, 0, Math.PI*2); map.fillStyle='#135cde'; map.fill();
            map.strokeStyle='#72c9ff'; map.lineWidth=2; map.stroke();
            map.fillStyle='#fff'; map.fill(new Path2D('M652 285 L666 318 L652 312 L638 318 Z'));
        }
        return map.canvas;
    }
    let phone=frame();
    const metrics = {};
    // 1920 x 720 M-style fixture matched to G30 dial positions. Guard entire
    // label boxes, including blank pixels, before drawing any mock instruments.
    // Account for both the original calibration and the physical M dial
    // seen while the phone map was absent. Check blank pixels as well as ink.
    const kmh = [[455,582],[350,582],[282,512],[236,420],[197,333],[247,255],
        [321,196],[382,147],[464,124],[552,108],[640,102],[723,96]];
    const rpm = [[1494,583],[1605,563],[1674,454],[1712,344],[1659,253],
        [1568,180],[1463,135],[1347,116],[1227,104]];
    const kmhRef = [[435,590],[328,586],[242,521],[180,430],[153,342],[208,258],
        [275,202],[344,159],[435,128],[525,113],[615,100],[699,95]];
    const rpmRef = [[1490,577],[1590,560],[1660,443],[1699,340],[1630,235],
        [1537,175],[1425,135],[1307,112],[1214,100]];
    // The speed dial has 21 px digits and 3 px tracking, the rev
    // counter has 30 px digits. Protect every glyph box plus 3 px
    // on all sides in both calibrations, including the spaces.
    const speedBoxes = centres => centres.map(([x,y],i)=>{
        const digits=String(30*i).length;
        const r=Math.ceil((21*digits+3*(digits-1))/2)+3;
        return [x-r,y-14,2*r,28];
    });
    // Check the physical scales directly, independently of the polynomial
    // approximation in the two shaders. Sample each arc at sub-pixel steps.
    const rimPath = 'M730 48 C615 53 490 59 390 85 C320 103 111 231 94 316 Q75 409 204 559 C241 602 278 650 315 650 H385';
    // Short tick tips reconstructed from the two G30 photos relative
    // to the reference spline. Signed depth along inward normals. The
    // bezels curve differently at the upper and lower shoulders.
    function tipDepth(right,x,y) {
        const upper = right ?
            [[-330,12],[-185,12],[-60,8],[42,6.5],[148,2],[199,1.8],[263,4.4]] :
            [[-330,12],[-211,12],[-120,9.5],[28,5],[125,2],[170,0.5],[210,1],[263,4]];
        const lower = right ?
            [[390,12],[660,12],[699,11],[760,8],[800,6.6]] :
            [[390,12],[600,12],[695,8.5],[736,7.5],[800,7]];
        const marks = y>=340 ?
            lower.concat([[846,8],[888,10],[910,12],[931,14.7],[952,17],[1100,17]]) :
            upper.concat([[305,6],[340,8],[382,10],[448,12],[800,12]]);
        const v=y>=340 ? x+y : x-y;
        for(let i=1;i<marks.length;i++) {
            const [a,u]=marks[i-1],[b,w]=marks[i];
            if(v<=b) return u+(w-u)*(v-a)/(b-a);
        }
        throw Error('outside sampled bezel '+[x,y]);
    }
    // Independent photo samples along the silver spline. Approximate the
    // correction between samples linearly, without calling the shader.
    function targetDepth(ray) {
        const [x,y]=ray.point(ray.tip), right=x>960, px=right?1920-x:x;
        const v=y<340 ? px-y : px+y;
        const marks=y<340 ? (right ?
            [[148,0],[192,1.5],[244,3.5],[282,2],[330,0]] : []) : right ?
            [[635,0],[677,1.5],[732,3.75],[781,2],[832,0],[850,0],[876,1],[886,2],[895,3],
             [914,3.1],[924,2.65],[937,1.1],[948,0]] :
            [[610,0],[675,1.7],[735,3.25],[790,1.4],[821,.4],[843,1],[887,2.5],[921,1],[946,0]];
        for(let i=1;i<marks.length;i++) {
            const [a,u]=marks[i-1],[b,w]=marks[i];
            if(v>=a && v<=b) return ray.tip-Math.round(u+(w-u)*(v-a)/(b-a));
        }
        return ray.tip;
    }
    const rimProbes = [], rings=[new Path2D(),new Path2D()];
    {
        const path = document.createElementNS('http://www.w3.org/2000/svg','path');
        path.setAttribute('d',rimPath);
        const length=path.getTotalLength();
        for (let d=0;d<length;d+=0.5) {
            const p=path.getPointAtLength(d);
            if (p.x>=370 && p.y>640) break;
            const v=path.getPointAtLength(d+0.2);
            const norm=Math.hypot(v.x-p.x,v.y-p.y);
            const nx=(v.y-p.y)/norm, ny=(p.x-v.x)/norm;
            for (const right of [false,true]) {
                // Trace the physical rim, 12 px outside the short tips.
                // Keep the 17 px shelf height at the two zeroes.
                const shelf = Math.max(0,Math.min(1,(p.y-559)/74));
                const depth = 12+5*shelf*shelf*(3-2*shelf);
                const shift=tipDepth(right,p.x,p.y)-depth;
                const ax=p.x+shift*nx, ay=p.y+shift*ny;
                rings[Number(right)].lineTo(ax,ay);
                const ray=[];
                ray.tip=Math.round(depth);
                ray.point=r=>[right ? 1920-ax-r*nx : ax+r*nx,ay+r*ny];
                for (let r=0;r<=35;r++) {
                    const x=Math.floor(ax+r*nx);
                    ray.push([right ? 1919-x : x,Math.floor(ay+r*ny)]);
                }
                rimProbes.push(ray);
            }
        }
    }

    // All label pixels retain at least 78% of their original colour,
    // including the spaces between digits and the alternate calibration.
    const dialBoxes = [...speedBoxes(kmh), ...speedBoxes(kmhRef),
        ...rpm.concat(rpmRef).map(([x,y])=>[x-18,y-18,36,36])];
    // FullView M has its gear below the map. Retain the alpha check
    // over the entire legacy widget, but test the contrast of the real
    // readings and require the open part to retain route colour.
    const readouts = [...dialBoxes,[292,298,445,129],[478,532,144,104],
        [398,605,125,32],[1300,546,216,91],[1516,580,121,53]];
    const alphaAreas = [...readouts,[1205,298,407,129],[1414,264,139,36],[1420,514,137,122]];
    // These parts of the instrument graphics must be unchanged, even after
    // drawing the turn card and the trip pill.
    const protectedAreas = [[96,640,1728,80],[752,622,416,18],[892,588,136,34]];
    const guardedPixels = [];
    {
        const seen=new Uint8Array(1920*720);
        const save=(x,y)=>{
            const pos=y*1920+x;
            if (!seen[pos]) guardedPixels.push(pos);
            seen[pos]=1;
        };
        for(const [x,y,w,h] of protectedAreas)
            for(let j=y;j<y+h;j++) for(let i=x;i<x+w;i++) save(i,j);
        // No video in either slope next to the factory lane arrows.
        for(let y=588;y<622;y++) {
            const half=68+Math.floor((y-588)*44/34);
            for(let x=960-half;x<960+half;x++) save(x,y);
        }
        // Both bevels measured from the silver rule, not from the shader.
        for(let x=724;x<752;x++) {
            const start=Math.ceil(622+(752-x)*28/42);
            for(let y=start;y<640;y++) { save(x,y); save(1919-x,y); }
        }
        for(let x=758;x<1162;x++) for(let y=40;y<122;y++)
            if(Math.hypot(Math.max(0,Math.abs(x+0.5-960)-164),Math.max(0,y+0.5-84))<=38) save(x,y);
        // Independent, conservatively rounded samples of the camera body.
        for(const [y,half] of [[52,219],[64,215],[76,210],[86,206],[97,202],[111,196],[120,185],[124,186],[128,178],[131,168],[133,162],[135,162],[137,161]]) {
            for(let x=960-half;x<960+half;x++) save(x,y);
        }
        for(const ray of rimProbes) for(let d=0;d<=1;d++) save(...ray[d]);
    }
    function checkProtected(visit) {
        for (const pos of guardedPixels) {
            const x=pos%1920,y=Math.floor(pos/1920);
            if(!visit(x,y)) throw Error('instrument covered at '+x+','+y);
        }
        return guardedPixels.length;
    }
    function checkContour(alpha,width) {
        if (width===1) for (const right of [false,true]) {
            // Trace subpixel coverage around both lateral joins, including
            // the 120, 3 and 2 marks. A notch survives a centre-span test.
            let last,velocity;
            for(let y=274;y<=488;y++) {
                let fade=0, reach=0;
                for(let x=96;x<245;x++) {
                    const a=alpha(right?1919-x:x,y);
                    if(a>0 && a<56) fade++;
                    reach+=a/56;
                }
                if (fade>2) throw Error('bezel gradient '+[y,fade]);
                if (velocity!==undefined && Math.abs(reach-last-velocity)>0.26)
                    throw Error('bezel kink '+[y,reach,last,velocity]);
                if (last!==undefined) velocity=reach-last;
                last=reach;
            }
        }
        let reach=0, nearest=Infinity;
        for(const ray of rimProbes) {
            const first=ray.findIndex(([x,y])=>alpha(x,y)>=26);
            nearest=Math.min(nearest,first);
            const [x,y]=ray[0];
            const depth=targetDepth(ray);
            const low=Math.round(depth)-1, high=Math.round(depth)+2;
            if(first<low || first>high) throw Error('margin at bezel '+[x,y,first,width,low,high]);
            reach=Math.max(reach,first);
        }
        // Every scale value sits on map pixels, including 0, 30 and 1
        // close to the lower silver rule. No windows around the glyphs.
        for (const [x,y] of [...kmh,...rpm,...kmhRef,...rpmRef])
            if(alpha(x,y)<10) throw Error('missing map behind numeral '+[x,y,width]);
        for(let y=40;y<640;y++) {
            // Only the camera and raised BMW strip may interrupt a row. Check the
            // sign position even when the BMW sign is disabled.
            let spans=0, prev=0;
            for (let x=96;x<1824;++x) {
                const a=alpha(x,y);
                if (a && !prev) {
                    if(spans && !(y<=138 && x>=1118 && x<=(y<68?1310:1206)) &&
                       !(y>=588 && y<622 && x>=1028 && x<=1072) &&
                       !(y>=621 && y<640 && x>=1167 && x<=1199))
                        throw Error('gap '+[x,y,width]);
                    spans++;
                }
                prev=a;
            }
            if (spans>2 || (y>=65 && y<=632 && !spans)) throw Error('split or missing row '+[y,spans,width]);
        }
        let lastHalf=230;
        for(let y=68;y<=137;y++) {
            let half=0;
            while(half<=230 && !alpha(960+half,y)) half++;
            if (half>lastHalf+1 || half<163) throw Error('camera taper '+[y,half]);
            for (let k=0;k<=230;k++) {
                if(Math.abs(alpha(959-k,y)-alpha(960+k,y))>1)
                    throw Error('asymmetric camera '+[width,y,k]);
            }
            if(y===68 && (half<213 || half>220)) throw Error('camera top '+half);
            if(y===135 && half>184) throw Error('camera corner '+half);
            lastHalf=half;
        }
        for(let x=799;x<=1120;x++)
            if(alpha(x,137) || !alpha(x,139)) throw Error('lower camera lip '+[x,width]);
        // The edge meets the lower tick tips near y=633. From there the edge
        // follows the upper side of the silver trim, including both bends.
        for(const [x,edge] of [[245,596],[267,618],[295,631],[315,633],[330,633],[360,633],[380,633],[420,633]]) {
            for(const index of [x,1919-x]) {
                let y=580;
                while(y<640 && alpha(index,y)>=28) ++y;
                if(Math.abs(y-edge)>2) throw Error('corner at 1 '+[index,y,edge,width]);
            }
        }
        for(let x=420;x<1500;x++) {
            const sx=Math.min(x,1919-x);
            const ref=sx<735 ? 633 : sx<752 ? 622+(752-sx-0.5)*28/42 :
                sx<848 ? 622 : 588+Math.max(0,892-sx-0.5)*34/44;
            let y=580;
            while (y<640 && alpha(x,y)) y++;
            if (Math.abs(y-ref)>1.1 || !alpha(x,y-2)) throw Error('bottom rail '+[x,y,ref,width]);
            if (sx<733 && (alpha(x,631)!==56 || !alpha(x,632) || alpha(x,634))) throw Error('short tick '+[x,width]);
            if (sx>=752 && sx<848 && (!alpha(x,621) || alpha(x,622))) throw Error('silver trim '+[x,width]);
        }
        for(let x=848;x<960;x++) for(let y=586;y<622;y++)
            if(Math.abs(alpha(x,y)-alpha(1919-x,y))>1) throw Error('asymmetric lane cut '+[x,y]);
        if (width===1) {
            metrics.tickDepths={};
            for (const [name,side,x,y,depth] of [['30',false,263,625,13.8],['60',false,188,545,8.7],
                ['0.5',true,1615.5,626,15.65],['1.5',true,1731,541,8.2],
                ['2.5',true,1803,412,11.92],['5.5',true,1572.5,102,8.53]]) {
                const ray=rayAt(side,x,y);
                function sample(t) {
                    const [px,py]=ray.point(t), i=Math.floor(px-.5), j=Math.floor(py-.5);
                    const u=px-.5-i, v=py-.5-j;
                    const row=k=>alpha(i,k)*(1-u)+alpha(i+1,k)*u;
                    return row(j)*(1-v)+row(j+1)*v;
                }
                if (sample(depth-.65)>=28 || sample(depth+.65)<28)
                    throw Error('stationary tick '+name);
                let d=0;
                while(d<35 && sample(d)<28) d+=.01;
                metrics.tickDepths[name]=Math.round(d*100)/100;
            }
            metrics.ticks=tickEnds.map((ends,side)=>ends.map(([x,y])=>{
                const ray=rayAt(!!side,x,y);
                const offset=ray.findIndex(([a,b])=>alpha(a,b)>=26)-targetDepth(ray);
                if(Math.abs(offset)>1) throw Error('short tick gap '+[side,x,y,offset]);
                return offset;
            }));
            metrics.minWideMargin=nearest;
            metrics.wideMargin=reach;
            metrics.housing=[52,68,100,124,131,133,135,137].map(y=>{
                let x=960;
                while (x<1220 && !alpha(x,y)) x++;
                return [y,2*(x-960)];
            });
        }
        if (width===52) {
            metrics.rimRays=rimProbes.length;
            metrics.maxMargin=reach;
            // Width and area use 10% opacity, excluding the faint fringe.
            const rows=[[140,1180],[160,1250],[180,1310],[200,1400],[220,1475],[260,1580],
                [300,1650],[340,1675],[360,1675],[400,1620],[440,1590],[480,1550],
                [500,1520],[510,1510],[520,1500],[530,1480],[575,1320]];
            metrics.spans=rows.map(([y,min])=>{
                let count=0;
                for(let x=96;x<1824;x++) if(alpha(x,y)>=26) count++;
                if (count<min) throw Error('narrow row '+[y,count,min]);
                return [y,count];
            });
        }
    }
    // Dial markings are fixed test inputs measured on the independent
    // silver reference path. Their position never queries the map mask.
    const rayAt = (right,x,y) => {
        let ray,best=Infinity;
        for (let q=Number(right);q<rimProbes.length;q+=2) {
            const r=rimProbes[q], d=(r[0][0]-x)**2+(r[0][1]-y)**2;
            if (d<best) { best=d; ray=r; }
        }
        return ray;
    };
    const tickEnds = [
        [[380,650],[263,625],[188,545],[126,448],[89,344],[130,252],
            [205,180],[292,117],[385,82],[490,67],[594,55],[703,46]],
        [[1544,650],[1687,602],[1775,480],[1831,344],[1758,221],
            [1642,128],[1503,76],[1355,59],[1203,43]]
    ];
    const revNeedles = [
        [1633,611,1534,577],[1673,592,1587,562],[1763,472,1673,452],
        [1811,344,1722,344],[1742,229,1660,251],[1632,145,1568,180],
        [1501,91,1463,135],[1353,72,1347,116],[1218,65,1227,104]
    ];
    function revAt(n) {
        const i=Math.floor(n);
        return revNeedles[i].map((x,k)=>x+(n-i)*(revNeedles[Math.ceil(n)][k]-x));
    }
    function needle(ctx, index) {
        const [x,y,a,b]=revAt(index);
        const d=Math.hypot(x-a,y-b), u=5*(b-y)/d, v=5*(x-a)/d;
        ctx.fillStyle='#ff1026';
        ctx.fill(new Path2D('M'+[x+u,y+v]+' L'+[a,b]+' L'+[x-u,y-v]+' Z'));
    }
    const blockAlpha = new Map();
    function draw(mode, rect, backdrop) {

        const isStd=mode==='standard', host=rect.mask_mode ? rect : scene.host;
        // woc::host_crop grows the edges to the next even coordinates (4:2:0).
        const top=2*Math.floor(1.5*host.src_y/2), bottom=2*Math.ceil(1.5*(host.src_y+host.src_h)/2);
        const src=isStd?scene.crop:{x:1.5*host.src_x,y:top,w:1.5*host.src_w,h:bottom-top};
        // Hosted video is scaled to at most the destination by map_feed.
        // On FullView the GPU magnifies the 1632x540 4:2:0 texture.
        const wide = !isStd && host.mask_mode === 4;
        const W=wide ? src.w : rect.w, H=wide ? src.h : rect.h;
        if(wide && (W!==1632 || H!==540 || top!==180 || rect.w!==1728 || rect.h!==600 ||
            rect.x!==96 || rect.y!==40)) throw Error('wrong FullView source or destination');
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
        function compile(type, text, target=program) {
            const s = gl.createShader(type);
            gl.shaderSource(s,text); gl.compileShader(s);
            if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
            gl.attachShader(target,s);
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
        const feed=gl.createTexture(); gl.bindTexture(tex,feed);
        for (const key of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(tex,key,gl.CLAMP_TO_EDGE);
        for (const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(tex,key,block ? gl.NEAREST : gl.LINEAR);
        if (block) gl.texImage2D(tex,0,gl.RGBA,W/2,H/4,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(W*H/2).fill(255));
        else gl.texImage2D(tex,0,gl.LUMINANCE,W,H*1.5,0,gl.LUMINANCE,gl.UNSIGNED_BYTE,new Uint8Array(yuv.buffer));
        const buf = new Uint8Array(rect.w*rect.h*4);
        const offset = (x,y) => ((rect.h-1-y+rect.y)*rect.w + x-rect.x)*4;
        const alpha = (x,y) => x<rect.x || y<rect.y || x>=rect.x+rect.w || y>=rect.y+rect.h ? 0 : buf[offset(x,y)+3];
        const widths = wide ? [28,36,44,60,68,76,84,96,1,52] : [host.mask_feather || 52];
        // The last draw is used for the preview and the pan checks.
        if (wide && host.mask_feather===1) widths.push(widths.splice(widths.indexOf(1),1)[0]);
        for (const width of widths) {
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.uniform4f(loc('u_mask'),host.mask_mode || 1,width,rect.x,rect.y);
            gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
            gl.readPixels(0,0,rect.w,rect.h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
            if (gl.getError()) throw Error(mode + ' GL error');
            if (wide) {
                metrics.protected = checkProtected((x,y)=>alpha(x,y)===0);
                let peak=0, start=-1, last=-1;
                for(const [x,y,w,h] of alphaAreas) for(let j=y;j<y+h;j++) for(let i=x;i<x+w;i++) {
                    const a=alpha(i,j);
                    if (a>peak) peak=a;
                    if(a>56)throw Error('map over instruments '+[i,j,a,width]);
                }
                for (let x=0;x<1920;++x) if (alpha(x,360)) {
                    if (start<0) start=x;
                    if (last>=0 && last!==x-1) throw Error('gap at '+x);
                    last=x;
                }
                // Guard against even a single transparent pixel cutting
                // through the lateral band, including the entire speed.
                for (let y=298;y<=426;y++) for (let x=320;x<1600;x++) {
                    if (!alpha(x,y)) throw Error('map hole '+[x,y,width]);
                    if (x>=360 && x<=736 && alpha(x,y)!==56)
                        throw Error('speed backing '+[x,y,width,alpha(x,y)]);
                }
                if (start>119 || last<1800) throw Error('map too narrow '+[width,start,last]);
                metrics.middle=last-start+1;
                metrics.peak=peak;
                // A change of packing between stationary and moving frames
                // must never expose a different part of the panel.
                const pixels = block ? new Uint8Array(rect.w*rect.h) : blockAlpha.get(width);
                let visible=0, coverage=0, area=0;
                for (let i=0;i<pixels.length;i++) {
                    const a=buf[i*4+3];
                    if (block) pixels[i]=a;
                    else if (a!==pixels[i]) throw Error('video masks differ at '+i);
                    if (a) coverage++;
                    if (a>=26) area++;
                    if (a===56) visible++;
                }
                if (block) {
                    checkContour(alpha,width);
                    blockAlpha.set(width,pixels);
                } else if (width===52) {
                    metrics.coverage=coverage;
                    metrics.area=area;
                    metrics.fullWeight=visible;
                    // An almost transparent border alone must not count
                    // as opening the picture up.
                    if (area<760000 || visible<736000) throw Error('lost wide map area');
                }
                if (alpha(960,360)!==56 || [[440,235],[1480,235],[440,502],[1480,502]].some(([x,y])=>!alpha(x,y)))
                    throw Error('lost full-width picture '+width);
            } else if (!isStd && (alpha(960,360)!==255 || (scene.mapsPanel ?
                (rect.x<724 || rect.x+W>1196 || alpha(960,112)!==0) : alpha(145,350)!==0))) throw Error('map mask '+mode);
        }
        // An intact mask alone cannot detect a clamped last texture row.
        // Send alternating black/white rows in 4px groups down to the last
        // texel. Read the production program, including the two bevels.
        if (wide && !metrics[mode+'Bottom']) {
            const bars = new Uint8Array(block ? W*H/2 : W*H*1.5);
            if (block) {
                for (let y=0;y<H;y+=8) for(let i=y*W/2;i<(y+4)*W/2;i+=8)
                    bars.fill(255,i,i+4);
            } else {
                bars.fill(128,W*H);
                for (let y=0;y<H;y+=8) bars.fill(255,y*W,(y+4)*W);
            }
            function upload(bytes) {
                gl.texSubImage2D(tex,0,0,0,block?W/2:W,block?H/4:H*1.5,
                    block?gl.RGBA:gl.LUMINANCE,gl.UNSIGNED_BYTE,bytes);
                gl.clear(gl.COLOR_BUFFER_BIT);
                gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
                gl.readPixels(0,0,rect.w,rect.h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
                if (gl.getError()) throw Error('bottom pattern GL error');
            }
            upload(bars);
            let columns=0, worst=0;
            for (let x=rect.x;x<rect.x+rect.w;x++) {
                let last=null, run=0;
                if (!alpha(x,584)) continue;
                columns++;
                for (let y=554;y<640 && alpha(x,y);y++) {
                    const bright = buf[offset(x,y)+1]*56 > 72*alpha(x,y);
                    run = bright===last ? run+1 : 1;
                    last = bright;
                    worst = Math.max(worst,run);
                    if (run>8) throw Error('vertical smear '+[mode,x,y,run]);
                }
            }
            if (columns<1300) throw Error('bottom coverage '+columns);
            let aligned=0;
            for(let y=473;y<567;y++) for(let x=896;x<1024;x++) {
                if (Math.abs(buf[offset(x,y)+1]-buf[offset(960,y)+1])>1)
                    throw Error('warped marker row '+[mode,x,y]);
                ++aligned;
            }
            const underlay=new ImageData(rect.w,rect.h);
            for(let i=3;i<underlay.data.length;i+=4) underlay.data[i]=255;
            display(underlay);
            const clean=buf.slice(), points=[];
            for(let y=526;y<=570;y++) {
                const r=Math.floor((y-526)/2);
                for(let x=960-r;x<=960+r;x++) {
                    underlay.data[4*((y-rect.y)*rect.w+x-rect.x)]=255;
                    points.push(offset(x,y));
                }
            }
            display(underlay,false);
            const leaked=points.filter(i=>buf[i]>clean[i]+64).length;
            if (leaked<150) throw Error('missing red control '+[mode,leaked]);
            display(underlay);
            for (const i of points) for(let c=0;c<4;c++)
                if (buf[i+c]!==clean[i+c]) throw Error('red arrow leaked '+[mode,i,c]);
            metrics[mode+'Bottom']={columns,worst,aligned,leaked,covered:points.length};
            upload(block?new Uint8Array(W*H/2).fill(255):new Uint8Array(yuv.buffer));
        }
        // Pan the phone image below the fixed instruments. Exercise the
        // real planar atlas, including its half-resolution U and V rows.
        if (wide && !block && !metrics.panFrames) {
            const original=new Uint8Array(yuv.buffer), shifted=original.slice();
            const mask=blockAlpha.get(host.mask_feather===1 ? 1 : 52);
            const centre=offset(960,Math.round(rect.y-32+(pinY-src.y)*576/src.h));
            let changed=false;
            metrics.panFrames=0;
            for (const step of [4,16,32,64,96,128,64,0]) {
                for (let p=0; p<original.length;) {
                    const row=p<W*H ? W : W/2;
                    const shift=step*row/W;
                    shifted.set(original.subarray(p+shift,p+row),p);
                    shifted.set(original.subarray(p,p+shift),p+row-shift);
                    p+=row;
                }
                gl.texSubImage2D(tex,0,0,0,W,H*1.5,gl.LUMINANCE,gl.UNSIGNED_BYTE,shifted);
                gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
                gl.readPixels(0,0,rect.w,rect.h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
                if (gl.getError()) throw Error('pan GL error');
                for (let i=0; i<mask.length; ++i) {
                    if (buf[i*4+3]!==mask[i]) throw Error('moving boundary '+[step,i]);
                }
                if (step && buf[centre]<180) changed=true;
                ++metrics.panFrames;
            }
            if (!changed) throw Error('stationary image during pan');
        }
        // Draw against the unchanged instrument fixture. This models a
        // shared framebuffer, not a software reordering of the two layers.
        function display(stock, coverPointer=true) {
            const ext=gl.getExtension('EXT_blend_minmax');
            if(!ext) throw Error('missing MAX blend equation');
            const base=gl.createTexture(), fb=gl.createFramebuffer();
            gl.bindTexture(tex,base);
            gl.texParameteri(tex,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
            gl.texParameteri(tex,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
            gl.texParameteri(tex,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
            gl.texParameteri(tex,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
            gl.texImage2D(tex,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,stock);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
            gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
            gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,tex,base,0);
            if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error('bad display');
            gl.bindTexture(tex,feed);
            gl.enable(gl.BLEND);
            gl.blendEquationSeparate(ext.MAX_EXT,ext.MAX_EXT);
            gl.blendFunc(gl.ONE,gl.ONE);
            gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
            if (wide && coverPointer) {
                // The client submits a second, tightly bounded centre quad
                // from the same frame. The viewport origin here is bottom left.
                gl.viewport(928-rect.x,rect.h-(512-rect.y)-72,64,72);
                gl.blendEquationSeparate(gl.FUNC_ADD,gl.FUNC_ADD);
                gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
                gl.uniform4f(loc('u_mask'),5,widths[widths.length-1],rect.x,rect.y);
                gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
                gl.uniform4f(loc('u_mask'),4,widths[widths.length-1],rect.x,rect.y);
                gl.viewport(0,0,rect.w,rect.h);
            }
            gl.readPixels(0,0,rect.w,rect.h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
            if(gl.getError()) throw Error('MAX composite GL error');
            gl.disable(gl.BLEND);
            gl.bindFramebuffer(gl.FRAMEBUFFER,null);
            gl.deleteFramebuffer(fb);
            gl.deleteTexture(base);
        }
        if (block && wide) {
            // Alternating RGB565 bands near the bottom of the phone picture.
            // A full-height UV transform would clip both of the last bands.
            const test=new Uint8Array(W*H/2);
            for (let py=H-24;py<H;py+=4) {
                const colour=py===H-4 ? 0xffe0 : 0x07e0;
                for(let k=py*W/2;k<(py+4)*W/2;k+=8) {
                    test[k]=colour&255;
                    test[k+1]=colour>>8;
                }
            }
            gl.texSubImage2D(tex,0,0,0,W/2,H/4,gl.RGBA,gl.UNSIGNED_BYTE,test);
            gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
            gl.readPixels(0,0,rect.w,rect.h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
            for (const [y,r,g] of [[554,39,41],[576,0,255],[586,255,255]]) {
                const p=offset(960,y);
                if (Math.abs(buf[p]-r)>1 || Math.abs(buf[p+1]-g)>1 || buf[p+2] !== (y>=576 ? 0 : 52)) throw Error('packed lower edge '+[y,...buf.slice(p,p+3)]);
            }
            // A flat field can expose the readout guard even when the map
            // has no holes. Check the blended colour on the dark panel between
            // the arcs. Use equal RGB565 endpoints for every four-pixel block.
            const packed=new Uint8Array(W*H/2);
            let worst=0;
            for (const colour of [0x222e,0xef5d,0x0000]) {
                for (let j=0;j<packed.length;j+=8) {
                    packed[j]=packed[j+2]=colour&255;
                    packed[j+1]=packed[j+3]=colour>>8;
                }
                gl.texImage2D(tex,0,gl.RGBA,W/2,H/4,0,gl.RGBA,gl.UNSIGNED_BYTE,packed);
                gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
                gl.readPixels(0,0,rect.w,rect.h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
                if (gl.getError()) throw Error('flat field GL error');
                const blended=(x,y,k)=>{
                    const j=offset(x,y), a=buf[j+3]/255;
                    return a*buf[j+k]+(1-a)*[4,6,9][k];
                };
                for (const x of [643,672,1247,1276]) for(let k=0;k<3;++k) {
                    const ref=blended(x,352,k);
                    for(let y=230;y<=463;++y) {
                        worst=Math.max(worst,Math.abs(ref-blended(x,y,k)));
                    }
                }
            }
            metrics.flatDelta=Math.ceil(worst);
            if(worst>10) throw Error('visible readout band '+worst);
        }
        if (wide) metrics[mode+'Widths'] = widths.length;
        if (!block) {
            const x=rect.x+(scene.pin-src.x)*rect.w/src.w, y=Math.round(rect.y-(wide?32:0)+(pinY-src.y)*(wide?576:rect.h)/src.h);
            const j=offset(960,y);
            if(x!==960 || buf[j]<230 || (wide && scene.mapsPanel ? buf[j+1]<180 || buf[j+2]>45 : buf[j+2]<230)) throw Error('vehicle marker '+mode+' '+[x,y,buf[j]]);
        }
        metrics[rect===scene.tall?'tall':mode]=[surface.width,surface.height];
        if (wide && !metrics[mode+'Fields']) {
            // Flat plates uncover the two dark shoulders even where there
            // are no holes in the map. Include both sides of the actual
            // colour transitions in the instrument fixture.
            const panel=canvas(1920,720).getContext('2d');
            box(panel,0,0,1920,720,0,gradient(panel,'#060b12','#010205'));
            mockCluster(panel,108);
            const stock=panel.getImageData(rect.x,rect.y,rect.w,rect.h);
            const fields=[0x222e,0xef5d,0,0xffff,0x07ff,0x07e0,0xf800,0x001f,0x39cc,0x5ab0];
            let delta=0, checked=0;
            for (const colour of fields) {
                if (block) {
                    const packed=new Uint8Array(W*H/2);
                    for(let j=0;j<packed.length;j+=8) {
                        packed[j]=packed[j+2]=colour&255;
                        packed[j+1]=packed[j+3]=colour>>8;
                    }
                    gl.texImage2D(tex,0,gl.RGBA,W/2,H/4,0,gl.RGBA,gl.UNSIGNED_BYTE,packed);
                } else {
                    const r=(colour>>11)*255/31,g=((colour>>5)&63)*255/63,b=(colour&31)*255/31;
                    const lum=.299*r+.587*g+.114*b;
                    const field=new Uint8ClampedArray(yuv.length);
                    field.fill(lum,0,W*H);
                    for(let p=W*H;p<field.length;p+=W) {
                        field.fill((b-lum)*.564+128,p,p+W/2);
                        field.fill((r-lum)*.713+128,p+W/2,p+W);
                    }
                    gl.texSubImage2D(tex,0,0,0,W,H*1.5,gl.LUMINANCE,gl.UNSIGNED_BYTE,new Uint8Array(field.buffer));
                }
                gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
                gl.readPixels(0,0,rect.w,rect.h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
                const orig=[(colour>>11)*255/31,((colour>>5)&63)*255/63,(colour&31)*255/31];
                // Equal input in the centre and below both gauges must
                // yield equal RGBA before blending. Neither a gain gradient
                // nor an opacity ramp can pass this flat-field test.
                const mid=offset(960,368);
                for (const y of [224,368,510,548]) for (let x=284;x<1636;++x) {
                    const j=offset(x,y);
                    for(let k=0;k<4;k++) if (Math.abs(buf[j+k]-buf[mid+k])>1)
                        throw Error('lateral dimming '+[mode,x,y,colour,k,buf[j+k],buf[mid+k]]);
                    if (colour===0x39cc && orig.some((v,i)=>Math.abs(buf[j+i]-v)>4))
                        throw Error('midtone altered '+[mode,x,y,colour,...orig,...buf.slice(j,j+3)]);
                }
                display(stock);
                const ref=offset(960,250);
                for (let y=162;y<=524;++y) for(let x=360;x<=959;++x) for(const u of [x,1919-x]) {
                    const i=4*((y-rect.y)*rect.w+u-rect.x);
                    // Exclude the ink and anti-aliased edges of the instruments.
                    if(stock.data[i]>39 || stock.data[i+1]>40 || stock.data[i+2]>52) continue;
                    const j=offset(u,y);
                    for(let k=0;k<3;++k) delta=Math.max(delta,Math.abs(buf[ref+k]-buf[j+k]));
                    checked++;
                }
            }
            if(delta>1 || checked<2000000) throw Error('visible dial background '+[mode,delta,checked]);
            metrics[mode+'Fields']={count:fields.length,checked,delta};
            // Run one 24 px route ribbon under the scales, in the
            // former right widget and at the right turn above 1. Test
            // the colour fed into MAX independently of the BMW surface.
            let error=0, samples=0, edgeError=0, edgeSamples=0, protectedRibbon=0;
            // Also draw two greener ribbons against a light grey street,
            // where the old dark-surround detector cannot see the edge.
            for (const [colour,light] of [[0xffff],[0x87e6],[0xff20],[0xfa07],[0x67a2,true],[0x87e6,true]]) {
                const r=(colour>>11)*255/31,g=((colour>>5)&63)*255/63,b=(colour&31)*255/31;
                const y=.299*r+.587*g+.114*b;
                // The lower test ribbon must cover y=488..496 across the new bend.
                const bands=[164,296,436];
                if (block) {
                    const bytes=new Uint8Array(W*H/2);
                    if (light) for (let j=0;j<bytes.length;j+=8) {
                        bytes[j]=bytes[j+2]=0x9c;
                        bytes[j+1]=bytes[j+3]=0xe7; // 0xe79c, light grey
                    }
                    for (const start of bands) for(let j=start*W/2;j<(start+24)*W/2;j+=8) {
                        bytes[j]=bytes[j+2]=colour&255;
                        bytes[j+1]=bytes[j+3]=colour>>8;
                    }
                    gl.texSubImage2D(tex,0,0,0,W/2,H/4,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
                } else {
                    const bytes=new Uint8ClampedArray(yuv.length);
                    bytes.fill(128,W*H);
                    if (light) bytes.fill(232,0,W*H);
                    for (const start of bands) {
                        bytes.fill(y,start*W,(start+24)*W);
                        for (let j=(H+start/2)*W;j<(H+start/2+12)*W;j+=W) {
                            bytes.fill((b-y)*.564+128,j,j+W/2);
                            bytes.fill((r-y)*.713+128,j+W/2,j+W);
                        }
                    }
                    gl.texSubImage2D(tex,0,0,0,W,H*1.5,gl.LUMINANCE,gl.UNSIGNED_BYTE,new Uint8Array(bytes.buffer));
                }
                gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
                gl.readPixels(0,0,rect.w,rect.h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
                if (!light) for(const [py,left,right] of [[194,556,1364],[334,762,1596],[492,362,1596]]) {
                    for(let x=left;x<=right;x++) {
                        const j=offset(x,py);
                        error=Math.max(error,Math.abs(buf[j]-r),Math.abs(buf[j+1]-g),Math.abs(buf[j+2]-b));
                        samples++;
                    }
                }
                // G30: follow lime and yellow across both dials, including
                // the open gaps outside the digits where MAX used to dim
                // the route. Sample the source contribution before MAX.
                if (light || colour===0x87e6 || colour===0xff20) {
                    const open=[[194,385,490],[194,1400,1498],[334,256,271],
                                [334,1632,1660],[334,1751,1778],[492,330,350],
                                [492,1614,1674],[492,180,195]];
                    for (const [cy,left,right] of open) for (let py=cy-4;py<=cy+4;py++) {
                        for (let x=left;x<=right;x++) {
                            const j=offset(x,py);
                            if (buf[j+3]!==56) throw Error('route outside mask '+[mode,x,py,buf[j+3]]);
                            edgeError=Math.max(edgeError,Math.abs(buf[j]-r),Math.abs(buf[j+1]-g),Math.abs(buf[j+2]-b));
                            edgeSamples++;
                        }
                    }
                }
                // The same band must remain behind the instruments. The
                // dial guard can lower luminance but may not turn lime grey.
                for (const [x0,y0,w,h] of readouts) for (const py of [194,334,492]) {
                    if (py<y0 || py>=y0+h) continue;
                    for (let x=x0;x<x0+w;x++) {
                        const j=offset(x,py);
                        const lum=.299*buf[j]+.587*buf[j+1]+.114*buf[j+2];
                        if (lum>116 || buf[j+3]!==56) throw Error('bright route under dial '+[x,py,colour,lum]);
                        if (colour===0x67a2 && buf[j+2]>20) throw Error('grey floor on lime '+[x,py,buf[j+2]]);
                        protectedRibbon++;
                    }
                }
                for (const x of [197,490,700,1710]) {
                    const j=offset(x,334);
                    const lum=.299*buf[j]+.587*buf[j+1]+.114*buf[j+2];
                    if (lum>116 || buf[j+3]!==56) throw Error('route above instrument '+[x,colour,lum]);
                }
            }
            if (error>2) throw Error('route tint '+[mode,error]);
            if (edgeError>2) throw Error('route at dials '+[mode,edgeSamples,edgeError]);
            metrics[mode+'Route']={samples,error,edgeSamples,edgeError,protectedRibbon};
            // MAX ignores blend factors. At zero opacity even RGB must be
            // dark, including on the bright marker and at the feather.
            gl.uniform1f(loc('u_opacity'),0);
            display(stock);
            for(let y=0;y<rect.h;++y) for(let x=0;x<rect.w;++x) {
                const i=4*(y*rect.w+x), j=offset(x+rect.x,y+rect.y);
                for(let k=0;k<4;++k) if (buf[j+k]!==stock.data[i+k]) throw Error('leaking fade '+[x,y,k]);
            }
            gl.uniform1f(loc('u_opacity'),1);
            if (!block) gl.texSubImage2D(tex,0,0,0,W,H*1.5,gl.LUMINANCE,gl.UNSIGNED_BYTE,new Uint8Array(yuv.buffer));
        }
        if (wide && backdrop) {
            const stock=backdrop.getImageData(rect.x,rect.y,rect.w,rect.h);
            // Some heads could composite the panel on a second pass. Bound
            // the contrast of bright instrument strokes even if that pass
            // uses straight or premultiplied source-over instead of MAX.
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
            gl.readPixels(0,0,rect.w,rect.h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
            if(gl.getError()) throw Error('panel surface GL error');
            const lum = (p,i)=>.299*p[i]+.587*p[i+1]+.114*p[i+2];
            let weakest=255, straight=0, premul=0, strokes=0, backgrounds=0;
            for (const [left,top,w,h] of readouts) {
                for (let y=top;y<top+h;y++) for(let x=left;x<left+w;x++) {
                    if (x<rect.x || y<rect.y || x>=rect.x+rect.w || y>=rect.y+rect.h) continue;
                    const i=4*((y-rect.y)*rect.w+x-rect.x), j=offset(x,y);
                    const a=buf[j+3]/255, ink=lum(stock.data,i), tile=lum(buf,j);
                    if (a>.22 || tile>119 || (!a && tile>1)) throw Error('unbounded source '+[x,y,a,tile]);
                    if (!a) continue;
                    if (ink>=232) {
                        weakest=Math.min(weakest,ink*(1-a)+tile*a);
                        ++strokes;
                    }
                    if (ink<45) {
                        straight=Math.max(straight,ink*(1-a)+tile*a);
                        premul=Math.max(premul,ink*(1-a)+tile);
                        ++backgrounds;
                    }
                }
            }
            const bounds=[Math.floor(weakest),Math.ceil(straight),Math.ceil(premul)];
            if (strokes<5000 || backgrounds<50000 || weakest<180 ||
                weakest-straight<120 || weakest-premul<50)
                throw Error('second pass contrast '+[strokes,backgrounds,...bounds]);
            if (!metrics.secondPass) metrics.secondPass=[];
            metrics.secondPass.push(bounds);

            if (!metrics.sweep && scene.modes.left) {
                // Fixed phone frame over the actual dial input at every
                // position. Sample between markings on both ascent and return.
                display(new ImageData(rect.w,rect.h),false);
                const phonePixels=buf.slice();
                const strip=canvas(1520,528,'sweep').getContext('2d');
                box(strip,0,0,1520,528,0,'#090d14');
                let compared=0, silver=0;
                const panel=canvas(1920,720).getContext('2d');
                const layer=panel.createImageData(rect.w,rect.h);
                const row=rect.w*4;
                const stops=[0,1,1.5,2,2.4,2.8,3,3.5,4,5,6,7,8,4,2.5,1.5,0];
                for(const n of stops) {
                    box(panel,0,0,1920,720,0,gradient(panel,'#060b12','#010205'));
                    mockCluster(panel,0,false,'rpm'+n);
                    const dial=panel.getImageData(rect.x,rect.y,rect.w,rect.h);
                    display(dial,false);
                    const [rootX,rootY,tipX,tipY]=revAt(n);
                    let visible=0;
                    for(let y=0;y<rect.h;++y) {
                        const j=(rect.h-1-y)*row, a=y*row;
                        for(let i=0;i<row;++i) {
                            const base=dial.data[a+i], result=buf[j+i];
                            if (result!==Math.max(base,phonePixels[j+i]))
                                throw Error('dial sector or map changed '+[n,y,i]);
                            if (i%4===0 && base>=135 && base<205 &&
                                Math.abs(base-dial.data[a+i+2])<20 && base>phonePixels[j+i]) silver++;
                            ++compared;
                            if (i%4===0 && dial.data[a+i]===255 && dial.data[a+i+1]<24 &&
                                buf[j+i]!==255) throw Error('lost red pointer '+[n,y,i]);
                            if (i%4===0 && Math.min(dial.data[a+i],dial.data[a+i+1],dial.data[a+i+2])>=225 &&
                                Math.min(buf[j+i],buf[j+i+1],buf[j+i+2])<225) throw Error('lost dial markings');
                            if (i%4===0 && dial.data[a+i]===255 && dial.data[a+i+1]<24 &&
                                Math.abs(y+rect.y-(rootY+tipY)*.5)<48 &&
                                Math.abs(i/4+rect.x-(rootX+tipX)*.5)<48) visible++;
                        }
                        layer.data.set(buf.subarray(j,j+row),a);
                    }
                    if (visible<140) throw Error('rev needle lost '+n);
                    // The fixture must include metallic backing in
                    // each gap, not just directly beneath a number.
                    for (const [passed,x,y] of [[1,1646,598],[2,1718,512],[3,1781,388]]) {
                        if(n<passed) continue;
                        const k=((y-rect.y)*rect.w+x-rect.x)*4;
                        if(dial.data[k]<135 || buf[offset(x,y)]<dial.data[k])
                            throw Error('missing silver between ticks '+[n,x,y,dial.data[k]]);
                    }
                    const col=[0,1.5,2.4,3.5].indexOf(n);
                    if(col>=0) {
                        panel.putImageData(layer,rect.x,rect.y);
                        strip.drawImage(panel.canvas,1454,210,398,448,6+col*378,47,368,414);
                        label(strip,190+col*378,25,['Холостой ход','1 500 об/мин','2 400 об/мин','3 500 об/мин'][col],21,'#e7ebf3',600);
                    }
                }
                label(strip,760,500,'Стенд G30 M   ·   Карта неподвижна   ·   Шкалы смоделированы',20,'#bfc9dc');
                if(silver<10000) throw Error('missing silver sweep '+silver);
                metrics.sector={compared,silver,changed:0};
                metrics.sweep=stops.length;
            }
            display(stock);
            const pixels=canvas(rect.w,rect.h).getContext('2d');
            const row=rect.w*4;
            for(let j=0;j<rect.h;++j) stock.data.set(buf.subarray(j*row,(j+1)*row),(rect.h-1-j)*row);
            pixels.putImageData(stock,0,0);
            return pixels.canvas;
        }
        return surface;
    }

    if(scene.mapsPanel && (scene.host.mask_mode!==4 || scene.cutouts))
        throw Error('expected protected G30 host without legacy cutouts');
    draw('block',scene.host);
    // The speed values in this fixture exercise the wide, upright
    // glyph boxes from a G30 M cluster. No font or speed data goes to Maps.
    function mockCluster(c,velocity,sign=true,preset) {
        const pearl='#fbfaf7', silver='#b6bac3';
        // A simple geometry fixture for the 0–330 and 0–8 scales.
        const digits = [
            'M0 11Q0 0 13 0H87Q100 0 100 11V89Q100 100 87 100H13Q0 100 0 89ZM28 20V80H72V20Z',
            'M12 13L53 0H80V100H50V24L12 31Z',
            'M0 0H88Q100 0 100 12V48Q100 60 88 60H28V80H100V100H0V52Q0 40 12 40H72V20H0Z',
            'M0 0H88Q100 0 100 12V39Q100 48 91 50Q100 52 100 61V88Q100 100 88 100H0V80H72V60H15V40H72V20H0Z',
            'M0 0H28V56H64V0H92V56H100V76H92V100H64V76H0Z',
            'M0 0H100V20H28V40H88Q100 40 100 52V88Q100 100 88 100H0V80H72V60H0Z',
            'M12 0H100V20H28V40H88Q100 40 100 52V88Q100 100 88 100H12Q0 100 0 88V12Q0 0 12 0ZM28 60V80H72V60Z',
            'M0 0H100V20L53 100H22L69 20H0Z',
            'M12 0H88Q100 0 100 12V38Q100 48 91 50Q100 52 100 62V88Q100 100 88 100H12Q0 100 0 88V62Q0 52 9 50Q0 48 0 38V12Q0 0 12 0ZM28 19V40H72V19ZM28 60V81H72V60Z',
            'M12 0H88Q100 0 100 12V88Q100 100 88 100H0V80H72V60H12Q0 60 0 48V12Q0 0 12 0ZM28 20V40H72V20Z'
        ].map(d=>new Path2D(d));
        function number(value,x,y,w,h,gap) {
            const str=String(value);
            c.save();
            c.translate(x-(str.length*(w+gap)-gap)/2,y-h/2);
            c.fillStyle=pearl;
            c.scale(w/100,h/100);
            for (const ch of str) {
                c.fill(digits[Number(ch)],'evenodd');
                c.translate((w+gap)*100/w,0);
            }
            c.restore();
        }
        const rev=/^rpm[0-8](?:[.][0-9])?$/.test(preset) ? Number(preset.slice(3)) : 0;
        for (const right of [false,true]) {
            c.save();
            if(right){ c.translate(1920,0); c.scale(-1,1); }
            const ring=rings[Number(right)];
            const dial = new Path2D(ring);
            dial.lineTo(610,650); dial.quadraticCurveTo(570,513,534,392);
            dial.quadraticCurveTo(494,302,690,126); dial.closePath();
            const shade = c.createLinearGradient(110,0,700,0);
            shade.addColorStop(0,'#0c0e15'); shade.addColorStop(.24,'#262733');
            shade.addColorStop(.76,'#161821'); shade.addColorStop(1,'#070a10');
            c.fillStyle=shade; c.fill(dial);
            c.shadowBlur=9; c.shadowColor='#8798b875';
            c.lineJoin=c.lineCap='round';
            c.lineWidth=10; c.strokeStyle='#51545d'; c.stroke(ring);
            c.lineWidth=3; c.strokeStyle=pearl; c.stroke(ring);
            c.shadowBlur=0;
            if(!right) line(c,'M373 582 H425','#ba1332',4);
            c.fillStyle='#ff203d';
            if(!right) c.fill(new Path2D('M380 631 L450 595 L387 639 L380 639Z'));
            if(right){
                line(c,'M717 58 L626 63 M614 64 L557 69','#fb2341',8);
                line(c,'M544 71 L499 76','#ffb332',6);
            }
            c.restore();
        }

        // Continuous stock backing between the fixed zero and the
        // moving needle. Build from the reference rim and inward edge,
        // never from the application mask. The car supplies these pixels.
        if (rev) {
            const [rx,ry,tx,ty]=revAt(rev);
            const nearest=(x,y)=>rimProbes.indexOf(rayAt(true,x,y));
            const start=nearest(1633,611), end=nearest(rx,ry);
            const band=new Path2D();
            for(let q=start;q>=end;q-=2) band.lineTo(...rimProbes[q].point(rimProbes[q].tip+3));
            band.lineTo(rx,ry); band.lineTo(tx,ty);
            for(let i=Math.ceil(rev)-1;i>=0;--i) band.lineTo(...revNeedles[i].slice(2));
            band.closePath();
            c.fillStyle='#504f50'; c.fill(band);
            c.save(); c.clip(band);
            for(let d=20;d<=95;d+=2) {
                const contour=new Path2D();
                for(let q=Math.min(start+120,rimProbes.length-1);q>=Math.max(1,end-120);q-=4) {
                    contour.lineTo(...rimProbes[q].point(d));
                }
                const l=Math.round(200-1.6*(d-20));
                c.strokeStyle='rgb('+[l,l-4,l-9]+')'; c.lineWidth=4; c.stroke(contour);
            }
            c.restore();
        }
        // Original metal foot in the no-map reference, even while
        // idling. Neutral greys exercise the previous false positive.
        const foot='M1494 602 L1534 577 L1633 611 Q1614 627 1540 632 Z';
        c.fillStyle=gradient(c,'#222324','#bcbab7',577,55);
        c.fill(new Path2D(foot));
        line(c,'M1494 602 L1540 632 Q1614 627 1633 611','#b6b4af',3);
        const [rx,ry,tx,ty]=revAt(rev);
        // Move the entire needle fixture including its dim base and arc.
        // This is a dial input, not a graphics layer sent to the car.
        c.save(); c.translate(tx,ty); c.rotate(Math.atan2(ry-ty,rx-tx)-0.53);
        line(c,'M0 0 H26 Q52 -1 76 -27','#ba1332',3);
        c.restore();
        needle(c,rev);
        for (const right of [false,true]) {
            const edge=tickEnds[Number(right)], ticks=right?rpm:kmh;
            ticks.forEach(([u,v],k)=>{
                if (k>=1) {
                    const [x,y]=edge[k], ray=rayAt(right,x,y);
                    const [a,b]=ray[0], [l,h]=ray[ray.tip];
                    line(c,'M'+[a,b]+' L'+[l,h],pearl,3);
                    if (k <= (right?5:7)) {
                        const d=Math.hypot(u-l,v-h), dx=(u-l)/d, dy=(v-h)/d;
                        const len=Math.min(36,d-(right?24:Math.abs(dx)>.7?41:20));
                        if(len>0) {
                            c.fillStyle='#bcb8b4';
                            c.fill(new Path2D('M'+[l-2*dy,h+2*dx]+' L'+[l+len*dx,h+len*dy]+
                                ' L'+[l+2*dy,h-2*dx]+' Z'));
                        }
                    }
                    {
                        const count=right?2:3;
                        for(let j=1;j<count;j++) {
                            const [m,n]=edge[k-1], t=j/count;
                            const r=rayAt(right,m+(x-m)*t,n+(y-n)*t);
                            line(c,'M'+r[0]+' L'+r[6],silver,2);
                        }
                    }
                }
                number(right?k:k*30,u,v,right?30:21,right?30:21,3);
            });
        }
        // Upright readout, units, underline and lower status strip.
        number(velocity,589-(String(velocity).length-1)*42,356,77,60,7);
        // Reference photo projected to 1920x720: the last visible pixel of
        // the h and the end of the BMW line both sit at x=694. The fixture
        // font has a 3 px right bearing. Only BMW paints this on the car.
        label(c,697,375,'km/h',27,pearl,600,'right');
        line(c,'M305 405 H694',silver,3);
        c.fillStyle=pearl; c.fill(new Path2D('M298 400H353L361 407H306Z'));
        label(c,472,623,'km/h',19,silver,500);
        label(c,1410,622,'1/min x1000',20,silver,500);
        const bar='M334 650 H710 L752 622 H852 M1068 622 H1168 L1210 650 H1586';
        line(c,bar,'#54535d',9); line(c,bar,'#e0deda',3);
        line(c,'M376 650 L378 633 H382 L384 650 M1536 650 L1538 633 H1542 L1544 650',pearl,2);
        // Model the factory lane panel underneath the video. checkProtected
        // compares this fixture before and after both map and app overlays.
        if (preset==='left' || preset==='resumed') {
            box(c,896,596,128,55,3,'#030609');
            for (const x of [938,982]) for (let y=600;y<=645;y+=12)
                line(c,'M'+x+' '+y+'v6',silver,2);
            line(c,'M922 643 V611 H908 M915 604 L908 611 L915 618',pearl,5);
            line(c,'M960 643 V604 M953 612 L960 604 L967 612',silver,4);
            line(c,'M1000 643 V604 M993 612 L1000 604 L1007 612 M1000 631 H1015 M1009 625 L1015 631 L1009 637',silver,4);
        }
        if (sign) {
            for(const [size,colour] of [[35,'#ed1231'],[29,pearl]]) {
                c.fillStyle=colour; c.beginPath(); c.arc(547,622,size,0,2*Math.PI); c.fill();
            }
            label(c,547,623,'110',23,'#191923',700);
        }
        c.save(); c.translate(0,27);
        line(c,'M135 666 V640 H151 V666 M131 667 H155 M154 647 L161 652 V662 Q157 665 155 661 V657 H151',silver,3);
        box(c,137,643,12,8,1,silver);
        label(c,230,656,'643 км',37,pearl,600);
        label(c,391,656,preset==='parked'?'10:13':preset==='resumed'?'00:17':(preset==='aligned'||preset==='framed')?'02:13':'18:30',37,pearl,500);
        c.fillStyle=pearl;
        const drive='M1443 673V641H1477Q1487 641 1487 651V663Q1487 673 1477 673ZM1455 648V666H1475V648Z';
        const park='M1443 673V641H1478Q1487 641 1487 648V655Q1487 662 1478 662H1455V673ZM1455 648V655H1475V648Z';
        c.fill(new Path2D(velocity ? drive : park),'evenodd');
        for(let j=0;j<3;j++)line(c,'M1495 '+(649+j*8)+'h16l12 5',silver,4);
        label(c,1638,656,'+7,5 °C',36,pearl,500);
        c.restore();
        c.fillStyle='#030507';
        c.fill(new Path2D('M730 0 L758 84 Q765 131 796 131 H1124 Q1155 131 1162 84 L1190 0 Z'));
    }

    function checkPerimeter(before,after) {
        const luma = (v,i) => 0.299*v[i]+0.587*v[i+1]+0.114*v[i+2];
        let count=0, minContrast=255, original=0;
        for (const [x,y,w,h] of [...speedBoxes(kmh), ...rpm.map(([x,y])=>[x-18,y-18,36,36])]) {
            let ink=255, bg=0, bright=0, dark=0;
            for(let j=y;j<y+h;j++) for(let k=x;k<x+w;k++) {
                const i=4*(1920*j+k);
                const base=luma(before,i), pixel=luma(after,i);
                if (base>=232) { ink=Math.min(ink,pixel); bright++; }
                if (base<=45) { bg=Math.max(bg,pixel); dark++; }
            }
            if (!bright || !dark || ink<178 || ink-bg<95 || bg>115)
                throw Error('unreadable scale '+[x,y,bright,dark,ink,bg]);
            minContrast=Math.min(minContrast,ink-bg);
        }
        // Check the real tick marks, underlying redline and lower
        // silver trim too. The factory geometry must remain visible.
        for (let y=40;y<656;++y) for (let x=96;x<1824;++x) {
            const i=4*(y*1920+x);
            if(Math.max(before[i],before[i+1],before[i+2])<96) continue;
            if (Math.min(before[i],before[i+1],before[i+2])>=225) {
                for(let k=0;k<3;++k)
                    if(after[i+k]!==before[i+k]) throw Error('changed white dial ink '+[x,y,k]);
                original++;
            }
            for(let c=0;c<3;c++)
                if(after[i+c]+1<before[i+c]*0.78) throw Error('dimmed instrument '+[x,y,...before.slice(i,i+3),...after.slice(i,i+3)]);
            count++;
        }
        if (count<26000) throw Error('missing dial fixture '+count);
        if (original<12000) throw Error('missing original dial ink '+original);
        return [count,Math.floor(minContrast),original];
    }

    // Check readout contrast after compositing, including a bright
    // road crossing the speed. This measures fixture pixels, not nits.
    function readoutContrast(before, after) {
        const luma = (v,i) => 0.299*v[i]+0.587*v[i+1]+0.114*v[i+2];
        let ink=255, bg=0, bright=0, dark=0;
        for(let y=322;y<=390;y++) for(let x=375;x<=711;x++) {
            const i=4*(y*1920+x), base=luma(before,i), pixel=luma(after,i);
            if(base>=232) { ink=Math.min(ink,pixel); bright++; }
            if(base<=45) { bg=Math.max(bg,pixel); dark++; }
        }
        if(!bright || !dark || ink<178 || ink-bg<95 || bg>115)
            throw Error('instrument contrast '+[bright,dark,ink,bg]);
        return [Math.floor(ink),Math.ceil(bg)];
    }

    function cluster(mode, rect, preset, id, velocity=0) {
        const W=rect.w,H=rect.h;
        const c = canvas(1920,720,id || (preset==='resumed'?'resumed':preset==='native'?'native':preset==='tall_panel'?'tall':mode)).getContext('2d');
        box(c,0,0,1920,720,0,gradient(c,'#060b12','#010205'));
        const guarded = rect.mask_mode===4;
        const video = !guarded && draw(mode,rect);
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
        if (scene.mapsPanel) mockCluster(c,velocity,velocity>0,preset);
        else {
            const white="#f4fbff", cool="#acc4d5", blue="#48d4fa";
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
                    const nums=right ? ['0','5','10','15','20','','',''] : ['0','40','80','120','160','200','240','260'];
                    if (nums[k]) label(c,X(x),y,nums[k],26,cool,600);
                }
            }

            if (mode==='standard' || scene.cutouts) {
                label(c,378,380,'72',108,white,600);
                label(c,486,353,'км/ч',24,cool);
            }
            if(preset==='native' || scene.cutouts) {
                label(c,1560,385,'D',106,white,600);
                label(c,1482,282,'Ø  7,8',30,white,600);
                label(c,1490,537,'л/100 км',21,cool,500);
            }
            label(c,292,657,'417 км',34,white,500);
            label(c,610,657,scene.cutouts?'18:30':'14:26',34,white,500);
            label(c,1585,657,'+8,5 °C',34,white,500);
        }
        // Preserve every instrument in the reference, excluding only the
        // duplicate location icon which must disappear in the composite.
        const stock = guarded && c.getImageData(0,0,1920,720).data;
        let cleanCentre;
        if (guarded && preset==='parked') {
            const clean=canvas(1920,720).getContext('2d');
            clean.drawImage(c.canvas,0,0);
            clean.drawImage(draw(mode,rect,clean),rect.x,rect.y);
            cleanCentre=clean.getImageData(936,520,48,56).data;
            // Simulate the OEM pointer behind the live phone map at 0 km/h.
            c.fillStyle='#ff1430';
            c.fill(new Path2D('M960 527 L939 571 L960 564 L981 571 Z'));
        }
        if (guarded) c.drawImage(draw(mode,rect,c),rect.x,rect.y);
        if (cleanCentre) {
            const withIcon=c.getImageData(936,520,48,56).data;
            if (!cleanCentre.every((v,i)=>v===withIcon[i])) throw Error('parked pointer bleed');
        }
        // Test actual ink, excluding the now legible street labels.
        const baseMap = guarded && c.getImageData(0,0,1920,720).data;
        for (const layer of scene.modes[preset]){
            if (scene.mapsPanel && /^(map_)?speed$/.test(layer.key)) throw Error('speed overlay');
            const {x,y,w,h}=layer.rect, panel=layer.target==='panel';
            const a=Uint8ClampedArray.from(atob(layer.data),ch=>ch.charCodeAt(0));
            if (preset==='framed' && layer.key==='eta_pill') {
                let top=720, right=0;
                for(let j=3;j<a.length;j+=4) if (a[j]>=160) {
                    top=Math.min(top, y+Math.floor(j/(w*4)));
                    right=Math.max(right, x+((j-3)/4)%w);
                }
                if (top<417 || top>426 || right!==694) throw Error('trip frame bounds '+[top,right]);
                metrics.tripFrame={top,right};
            }
            const pix=canvas(w,h).getContext('2d');
            pix.putImageData(new ImageData(a,w,h),0,0);
            c.drawImage(pix.canvas,x+(panel?0:416),y+(panel?0:120),layer.dw || w,layer.dh || h);
        }
        if (guarded) {
            const final = c.getImageData(0,0,1920,720).data;
            if (['aligned','resumed','left','right','straight','uturn'].includes(preset)) {
                // Independent end-to-end check of the uploaded quads. Read
                // the dark-background clock, street, distance and speed ink
                // after the shader and the final compositing pass.
                const end = (image, left, top, bottom) => {
                    for (let x=795;x>=left;--x) for (let y=top;y<bottom;++y) {
                        const i=4*(1920*y+x);
                        if (image!==stock && Math.abs(image[i]-baseMap[i])<=3 &&
                            Math.abs(image[i+1]-baseMap[i+1])<=3 && Math.abs(image[i+2]-baseMap[i+2])<=3) continue;
                        if (Math.min(image[i],image[i+1],image[i+2])>=130) return x;
                    }
                    throw Error('missing text at '+[left,top,bottom]);
                };
                const speed=end(stock,640,354,392);
                const ends=[end(final,630,226,264),end(final,630,269,308),end(final,490,416,455)];
                if (speed!==694 || ends.some(x=>x!==speed))
                    throw Error('speed and guidance mismatch '+[preset,speed,...ends]);
                metrics[preset+'RightEdges']=[speed,...ends];
            }
            metrics.unmodified = checkProtected((x,y)=>{
                const i=4*(y*1920+x);
                return stock[i]===final[i] && stock[i+1]===final[i+1] && stock[i+2]===final[i+2];
            });
            const x=960, y=Math.round(rect.y-32+(pinY-180)*576/540), j=4*(y*1920+x);
            const reference=phone.getContext('2d').getImageData(0,0,1632,720).data;
            if (preset==='left') {
                // Compare white ink inside the route and light street labels
                // with the synthetic phone. Skip its antialiased boundary.
                let ink=0, sum=0, bright=0, white=0;
                for(let py=268;py<438;py++) for(let px=796;px<1120;px++) {
                    const ux=Math.floor((px-rect.x+.5)*1632/rect.w);
                    const uy=Math.floor(180+(py-rect.y+32+.5)*540/576);
                    const q=4*(uy*1632+ux), f=4*(py*1920+px);
                    if (reference[q]===255 && reference[q+1]===255 && reference[q+2]===255) {
                        ++white;
                        if(Math.min(final[f],final[f+1],final[f+2])>200) bright++;
                    }
                    if(py>368 && px<930 && reference[q]>158 && reference[q+2]>reference[q]+20) {
                        ++ink;
                        sum+=final[f+1];
                    }
                }
                if(white<600 || bright<white*.88 || ink<120 || sum/ink<155)
                    throw Error('street or route contrast '+[white,bright,ink,sum/ink]);
                metrics.phoneInk={white,bright,ink,green:Math.round(sum/ink)};
            }
            if (id==='route') {
                let white=0, bright=0, green=0, clear=0;
                for(let py=368;py<488;py++) for(let px=1100;px<1615;px++) {
                    const ux=Math.floor((px-rect.x+.5)*1632/rect.w);
                    // The outer ramp can affect the final twelve rows of this sample.
                    const t=Math.max(0,Math.min(1,(px+.5-960-114)/110));
                    const d=py+.5-(575-1.225*59-11*t*t*(3-2*t));
                    const bend=.37*Math.pow(Math.max(0,d+16),2)/64;
                    const uy=Math.floor(180+(py-rect.y+32+.5-bend)*540/576);
                    const q=4*(uy*1632+ux), f=4*(py*1920+px);
                    if (reference[q]===255 && reference[q+1]===255 && reference[q+2]===255) {
                        ++white;
                        if(Math.min(final[f],final[f+1],final[f+2])>200) bright++;
                    }
                    if(reference[q]===149 && reference[q+1]===234 && reference[q+2]===41) {
                        ++green;
                        if(final[f+1]>210) clear++;
                    }
                }
                if(white<1400 || green<11000 || bright<white*.93 || clear<green*.97)
                    throw Error('right turn dull '+[white,bright,green,clear]);
                metrics.rightTurn={white,bright,green,clear};
            }
            // Inspect the tip and both rear corners after the final composite.
            for (const [dx,dy] of [[0,0],[0,-26],[-23,22],[23,22]]) {
                const k=j+4*(dy*1920+dx);
                const sample=4*(Math.floor(180+(y+dy-8+.5)*540/576)*1632+
                                      Math.floor((960+dx-96+.5)*1632/1728));
                for(let t=0;t<3;t++) if(Math.abs(final[k+t]-reference[sample+t])>12)
                    throw Error('marker colour changed '+[velocity,y,dx,dy,...final.slice(k,k+3),...reference.slice(sample,sample+3)]);
                if (final[k]<225 || final[k+1]<118 || final[k+2]>85 || y+33>584)
                    throw Error('marker covered '+[velocity,y,dx,dy,...final.slice(k,k+3)]);
            }
            for (let py=298;py<=414;py++) for (let px=292;px<737;px++) {
                const i=4*(py*1920+px);
                for(let c=0;c<3;c++) if (stock[i+c]>180 && final[i+c]<stock[i+c])
                    throw Error('speed or BMW underline covered '+[px,py]);
            }
            metrics[preset==='parked' ? 'parkedMarker' : 'marker'+velocity]=[pinY,y];
            for (let sy=588;sy<598;sy++) {
                const f=4*(sy*1920+547);
                if (velocity>0 && final[f]<213) throw Error('BMW sign obscured '+[velocity,sy]);
                if (!velocity && sy<592 && final[f]+final[f+1]+final[f+2]<=30) throw Error('notch with sign off');
            }
            if (scene.mapsPanel) metrics['scaleInk'+velocity]=checkPerimeter(stock,final);
            if (scene.mapsPanel) metrics['inkBg'+velocity]=readoutContrast(stock,final);
        }
    }
    const rect={x:416,y:120,w:1088,h:480};
    cluster('standard',rect,'center_panel');
    if (scene.mapsPanel) { pinY=657; phone=frame(); }
    cluster('fullscreen',scene.host,'fullview_dials');
    pinY=430; phone=frame();
    if(scene.tall) cluster('fullscreen',scene.tall,'tall_panel');
    cluster('standard',rect,'native');
    if (scene.mapsPanel && scene.tall) {
        if (scene.modes.resumed) {
            pinY=657; phone=frame(false,false,true);
            cluster('fullscreen',scene.host,'resumed');
        }
        if (scene.modes.aligned) {
            pinY=657; phone=frame();
            cluster('fullscreen',scene.host,'aligned','aligned');
            if (scene.modes.framed) cluster('fullscreen',scene.host,'framed','framed');
            if (scene.modes.parked) {
                pinY=686; phone=frame();
                cluster('fullscreen',scene.host,'parked','parked');
            }
        }
        if (scene.modes.left) {
            const grid=canvas(1600,920,'directions').getContext('2d');
            grid.fillStyle='#070a11'; grid.fillRect(0,0,1600,920);
            pinY=657; phone=frame(false,false,true);
            ['left','right','straight','uturn'].forEach((view,i)=>{
                cluster('fullscreen',scene.host,view,view);
                const x=8+(i%2)*800, y=8+Math.floor(i/2)*460;
                grid.drawImage(document.getElementById(view),304,202,448,254,x,y,784,444);
            });
            phone=frame(false,false,false,true);
            cluster('fullscreen',scene.host,'fullview_dials','route');
            // Each detail is a crop of the final panel, never a separate
            // drawing of its boundary. All digits on both dials are included.
            const source=document.getElementById('left');
            const details=canvas(1152,876,'details').getContext('2d');
            details.drawImage(source,672,193,576,438,0,0,1152,876);
            for(const [name,marks] of [['kmh-ticks',kmh],['rpm-ticks',rpm]]) {
                const details=canvas(1464,328*marks.length/3,name).getContext('2d');
                details.fillStyle='#06080c'; details.fillRect(0,0,1464,details.canvas.height);
                marks.forEach(([x,y],i)=>{
                    const dx=(y>=170 && y<580 ? 44 : 0)*(x>960?1:-1);
                    const dy=y<170?-16:y>=540?21:0;
                    details.drawImage(source,x+dx-120,y+dy-80,240,160,4+i%3*488,
                        4+Math.floor(i/3)*328,480,320);
                });
                metrics[name]=marks.length;
            }
        }
        pinY=686; phone=frame(true,false);
        cluster('fullscreen',scene.host,'fullview_dials','day',108);
        pinY=570; phone=frame(false,true);
        cluster('fullscreen',scene.host,'fullview_dials','crossing',88);
    }
    return metrics;
}
capture().catch(e=>{console.error(e);process.exitCode=1;});
