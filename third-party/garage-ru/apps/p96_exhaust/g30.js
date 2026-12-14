// SPDX-License-Identifier: GPL-3.0-only
'use strict';
// G30 LCI, rear view for the Exhaust page. Original vector illustration.
// Positions are [across, down, distance from the back]. Project the two
// outlets with the body so the vapour follows them throughout a drag.
function draw(cv, box, yaw, paint) {
    const angle = Math.max(-25, Math.min(25, ((yaw || 0) + 540) % 360 - 180)) * Math.PI / 180;
    const c = Math.cos(angle), s = Math.sin(angle), side = s < 0 ? -1 : 1;
    const scale = Math.min(box.w / (442 * c + 928 * Math.abs(s)), box.h / 316);
    const ox = box.x + box.w / 2 - 440 * s * scale, oy = box.y + box.h / 2 - 128 * scale;
    const project = ([x, y, d]) => [ox + scale * (x * c + d * s), oy + scale * (y - (d * c - x * s) * 0.065)];
    const mirror = ([x,y,d]) => [-x,y,d];
    const face = (colour, points) => cv.fill(points.map(project), colour);
    const edge = (colour, width, points) => cv.stroke(points.map(project), Math.max(0.8, scale * width), colour);
    const band = (colour, top, base) => face(colour, top.slice().reverse().map(mirror).concat(top, base, base.slice().reverse().map(mirror)));
    const paintRGB = paint || [184,196,209];
    const tone = light => paintRGB.slice(0,3).map(v => Math.round(light < 0 ? v * (1 + light) : v + light * (255 - v)));
    const dark = '#111722', glass = '#253447', chrome = '#edf5ff';
    function oval(x,y,d,rx,ry,rz) {
        const points = [];
        for (let i = 0; i < 24; i++) {
            const a = i * Math.PI / 12;
            points.push([x + rx * Math.cos(a), y + ry * Math.sin(a), d + rz * Math.cos(a)]);
        }
        return points;
    }
    // Diffuse shadow, sill, doors, wheel arches and wheel faces on the visible side.
    for (let i = 0; i < 5; i++) face([0,5,14,33], oval(0,265,280,217-i*12,18-i*2,380));
    if (Math.abs(s) > 0.015) {
        const flank = points => points.map(([d,y,x]) => [side * (x || 178),y,d]);
        face(tone(-0.3), flank([[50,105],[190,83],[590,79],[773,95],[860,115,157],[881,163,162],[865,217,164],[758,235],[60,237]]));
        face(tone(0.16), flank([[61,107],[230,79],[610,82],[837,111,164],[872,139,166],[200,137]]));
        edge(tone(0.7), 3, flank([[44,142,183],[590,140],[846,143,169]]));
        edge(tone(-0.69), 3, flank([[95,217],[681,215]]));
        face(dark, flank([[137,98],[263,35,135],[330,25,132],[453,26,133],[534,37,138],[645,94,164]]));
        face(glass, flank([[177,90],[273,40,137],[320,34,136],[416,34,138],[411,91,173]]));
        face(glass, flank([[441,91,173],[440,34,136],[523,43,139],[620,91,166]]));
        for (const z of [234,435,632]) {
            edge(tone(-0.54), 1.8, flank([[z,96],[z-5,153,181],[z+9,216]]));
            if (z !== 632) edge(chrome,4,flank([[z+22,123],[z+67,123]]));
        }
        for (const z of [169,737]) {
            face('#0b0e16', oval(side*183,205,z,0,66,69));
            face('#6a7485', oval(side*184,211,z,0,47,45));
            face(dark, oval(side*185,211,z,0,42,41));
            for (let i = 0; i < 8; i++) {
                const a = i * Math.PI / 4;
                edge('#b2bfce', 4, flank([[z,211,185],[z+41*Math.cos(a),211+42*Math.sin(a),185]]));
            }
        }
    }
    for (const sign of [-1,1]) {
        const pair = points => sign > 0 ? points : points.map(mirror);
        face('#0b0e16',pair([[119,196,152],[181,166,148],[182,241,140],[177,269,133],[167,274,132],[127,274,132],[119,260,131]]));
        face(dark,pair([[152,81,589],[213,75,589],[209,95,578],[173,101,575],[154,96,574]]));
        face(tone(0.2),pair([[161,79,589],[176,70,593],[204,72,590],[214,79,579],[212,85,573],[166,84,573]]));
    }

    // Roof, C pillars and rear glass.
    const roof = [[43,14,368],[107,19,351],[130,26,340],[142,40,320]];
    const shoulder = [[116,112,118],[171,113,99],[179,118,84]];
    band(tone(0.38),roof,shoulder.slice().reverse());
    band(tone(0.82),roof,[[127,34,302],[96,26,311],[43,22,316]]);
    face(tone(-0.15),[[-10,24,370],[-4,4,373],[0,2,375],[4,4,373],[10,24,370]]);
    band(dark,[[54,26,313],[101,30,304],[125,36,295]],[[148,93,158],[129,96,153],[45,94,154]]);
    band(glass,[[61,30,304],[112,35,295],[123,39,288]],[[142,88,164],[64,87,164]]);
    band('#3a4b60',[[60,30,304],[121,37,293]],[[132,58,234],[50,47,264]]);
    for (const sign of [-1,1]) {
        face('#141d2a',[[51,89,165],[55,69,205],[62,65,215],[94,65,215],[101,71,206],[104,89,165]].map(([x,y,d])=>[x*sign,y,d]));
    }
    edge('#81132a',3,[[-42,33,296],[42,33,296]]);
    // Crown of the boot, recessed plate and bumper.
    const lip = [[73,109,14],[128,110,15],[168,113,31],[178,119,51]];
    band(tone(0.69),[[116,92,155],[150,92,149],[169,101,118]],lip.slice().reverse());
    band(tone(0.02),lip,[[187,179,73],[184,193,52],[157,212,16],[48,220,1]]);
    band(tone(0.91),lip,[[175,120,43],[127,115,16],[73,114,14]]);
    band(tone(-0.26),[[85,121,13],[156,121,22]],[[130,147,19],[70,136,9]]);
    band(tone(-0.41),[[73,137,8]],[[97,169,10],[65,172,8]]);
    band(tone(-0.09),[[66,143,9]],[[90,170,7],[66,171,7]]);
    band(dark,[[50,143,7]],[[50,167,6]]);
    band('#e1e9f2',[[47,145,6]],[[47,165,5]]);
    // Plate lettering is projected too. It is a model designation, never a registration.
    for (const path of [
        [[-9,149],[-18,149],[-20,151],[-20,159],[-18,161],[-9,161],[-9,155],[-14,155]],
        [[-4,149],[5,149],[5,161],[-4,161]], [[-2,155],[5,155]],
        [[12,149],[20,149],[20,161],[11,161],[11,149],[12,149]]
    ]) edge(dark,2.4,path.map(([x,y])=>[x,y,4]));
    face(chrome,oval(0,125,9,10,10,0));
    face(dark,oval(0,125,8,8,8,0));
    face('#9cbbd5',oval(0,125,7,5,5,0));
    const seam = [[93,177,6],[133,174,13],[173,169,41],[187,163,77]];
    band(tone(-0.55),seam,[[185,210,61],[171,230,34],[136,235,17],[58,240,9]]);
    band(tone(0.30),[[89,180,4],[131,178,11],[171,172,40],[186,167,64]],[[187,201,57],[156,213,27],[68,211,2]]);
    band(tone(0.67),[[102,183,2],[178,175,48]],[[175,182,45],[93,187,1]]);
    band(dark,[[70,220,4],[98,207,8],[154,203,22],[171,210,35]],[[162,241,32],[77,244,10]]);
    band('#303945',[[68,228,7]],[[83,244,15],[57,250,37]]);

    // G30 LCI smoked lamps, single sweeping L-shaped light guides and trapezoidal tips.
    for (const sign of [-1,1]) {
        const pair = points => sign > 0 ? points : points.map(mirror);
        face('#211a29',pair([[62,132,11],[119,124,18],[170,116,43],[179,120,68],[181,143,70],[172,149,41],[78,151,12],[68,147,10]]));
        face('#8d1028',pair([[68,133,11],[126,127,17],[172,120,45],[177,126,60],[176,141,54],[169,145,38],[77,147,10]]));
        face('#ff213d',pair([[72,141,11],[150,137,27],[156,132,33],[157,124,33],[173,121,49],[173,136,49],[166,142,38],[78,147,11]]));
        edge('#ffb3af',1.8,pair([[79,145,11],[164,140,38],[169,137,43],[170,124,44]]));
        edge(tone(-0.65),1.6,pair([[121,112,14],[124,147,15],[118,170,12],[114,175,11]]));
        edge('#941728',4,pair([[131,190,14],[175,184,39]]));
        face('#c1cbd9',pair([[90,233,12],[99,216,12],[152,213,22],[159,219,28],[156,233,23],[95,236,12]]));
        face('#080c12',pair([[97,232,11],[103,219,11],[151,216,21],[155,220,27],[153,230,22]]));
        edge(chrome,2,pair([[94,230,10],[101,217,10],[151,214,21]]));
    }
    return { at(name) {
        if (name !== 'tipL' && name !== 'tipR') return null;
        const p = project([name === 'tipL' ? -126 : 126,225,17]);
        return { x: p[0], y: p[1] };
    } };
}
module.exports = { draw };
