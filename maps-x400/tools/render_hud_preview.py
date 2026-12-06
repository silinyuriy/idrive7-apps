#!/usr/bin/env python3
"""Draw HUD ETA with the packaged renderer's actual GLES shaders and layout.

Input is a JSON capture of the runtime's sceneFor() and Font.options(), plus
its R8 atlas. This is a host rendering check, not a photograph of a BMW HUD.
The upstream software GLES harness is read from the corresponding source
archive, never replaced by a browser font or a hand-drawn text mock-up.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile

from PIL import Image, ImageDraw


def video_rectangles(case):
    rectangles = case.get('videos', [])
    width, height = case['size']['w'], case['size']['h']
    for rect in rectangles:
        if (not all(isinstance(rect.get(k), int) for k in ('x', 'y', 'w', 'h'))
                or rect['w'] <= 0 or rect['h'] <= 0
                or rect['x'] < 0 or rect['y'] < 0
                or rect['x'] + rect['w'] > width or rect['y'] + rect['h'] > height):
            raise ValueError('Invalid protected video rectangle')
    return rectangles


def diagnostic_background(case):
    """A test pattern in the video rectangle, never a simulated Yandex map."""
    image = Image.new('RGBA', (case['size']['w'], case['size']['h']), (0, 0, 0, 255))
    draw = ImageDraw.Draw(image)
    for rect in video_rectangles(case):
        x, y, w, h = (rect[k] for k in ('x', 'y', 'w', 'h'))
        draw.rectangle((x, y, x + w - 1, y + h - 1), fill=(24, 43, 58, 255))
        for px in range(x, x + w, 24):
            draw.line((px, y, px, y + h - 1), fill=(39, 67, 87, 255))
        for py in range(y, y + h, 24):
            draw.line((x, py, x + w - 1, py), fill=(39, 67, 87, 255))
        draw.rectangle((x, y, x + w - 1, y + h - 1), outline=(79, 131, 160, 255))
    return image


def cpp_string(value):
    # The generated C++ is data-only; reject strings that could end its literal.
    value = str(value)
    if ')HUD"' in value or '\x00' in value:
        raise ValueError('Invalid generated literal')
    return 'R"HUD(' + value + ')HUD"'


def render(capture, source_archive, output):
    output.mkdir(parents=True, exist_ok=True)
    data = json.loads(capture.read_text())
    font = data['font']
    atlas_path = capture.parent / data['atlas']
    if len(atlas_path.read_bytes()) != font['w'] * font['h']:
        raise ValueError('Atlas length differs from its declared dimensions')
    with tempfile.TemporaryDirectory(prefix='maps-hud-native-') as tmp:
        tmp = Path(tmp)
        with tarfile.open(source_archive) as tar:
            members = [m for m in tar.getmembers()
                       if m.name.startswith('./native/cluster-render/')]
            tar.extractall(tmp, members=members, filter='data')
        renderer = tmp / 'native/cluster-render'
        blocks = []
        raw_files = []
        for case_index, case in enumerate(data['cases']):
            width, height = case['size']['w'], case['size']['h']
            if not isinstance(width, int) or not isinstance(height, int) or not 1 <= width <= 2048 or not 1 <= height <= 2048:
                raise ValueError('Invalid scene size')
            for line_index, line in enumerate(case['layers']):
                if not line.get('visible', True) or not line.get('text'):
                    continue
                raw = tmp / ('line-%s-%s.rgba' % (case_index, line_index))
                raw_files.append((case_index, line, raw))
                color = line.get('color', [1, 1, 1, 1])
                align = {'left': 'Left', 'center': 'Center', 'right': 'Right'}[line.get('align', 'left')]
                numbers = [line['w'], line['h'], line.get('size', line['h']), *color]
                if not all(isinstance(n, (int, float)) and abs(n) <= 8192 for n in numbers):
                    raise ValueError('Invalid layer dimensions or color')
                blocks.append('''{
                    crs::TextStyle st;
                    st.size = %s;
                    st.align = crs::TextAlign::%s;
                    const float color[4] = {%s};
                    for (int i = 0; i < 4; ++i) st.color[i] = color[i];
                    std::vector<uint32_t> cps;
                    if (!crs::decode_utf8(%s, &cps)) return 4;
                    const Picture pic = draw(f, atlas, cps, st, %s, %s);
                    if (!pic.w || !pic.h) return 5;
                    std::ofstream out(%s, std::ios::binary);
                    out.write(reinterpret_cast<const char *>(pic.px.data()), pic.px.size());
                    if (!out) return 6;
                }''' % (numbers[2], align, ','.join(map(str, color)), cpp_string(line['text']),
                        line['w'], line['h'], cpp_string(raw)))
        harness = '''// SPDX-License-Identifier: GPL-3.0-or-later
        // Reuse the shipped renderer's own host GLES test harness.
        #define main cluster_render_existing_text_check
        #include "test/text_gl_check.cpp"
        #undef main
        #include <fstream>
        #include <iterator>
        int main() {
            std::string why;
            if (!context(&why)) { std::fprintf(stderr, "EGL: %%s\\n", why.c_str()); return 2; }
            std::ifstream in(%s, std::ios::binary);
            std::vector<uint8_t> atlas((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
            crs::Font f;
            if (!crs::parse_font(%s, %s, %s, %s, %s, %s, &f, &why)) {
                std::fprintf(stderr, "font: %%s\\n", why.c_str()); return 3;
            }
            %s
            return 0;
        }
        ''' % (cpp_string(atlas_path.resolve()), cpp_string(font['glyphs']),
               cpp_string(font.get('kerning', '')), font['w'], font['h'],
               font['line'], font.get('sdf', 0), '\n'.join(blocks))
        (tmp / 'capture.cpp').write_text(harness)
        command = ['g++', '-std=c++14', '-O2', '-ffunction-sections', '-fdata-sections',
                   '-I' + str(renderer), '-I' + str(renderer / 'src'),
                   '-I' + str(renderer / 'include'), '-I' + str(renderer / 'kit'),
                   str(tmp / 'capture.cpp'), str(renderer / 'src/text_layer.cpp'),
                   str(renderer / 'client/protocol.cpp'),
                   '-Wl,--gc-sections', '-ldl', '-o', str(tmp / 'capture')]
        subprocess.run(command, check=True)
        subprocess.run([str(tmp / 'capture')], check=True)
        scenes = [diagnostic_background(case) for case in data['cases']]
        video_backgrounds = [scene.copy() for scene in scenes]
        for index, line, raw in raw_files:
            # GLES produces premultiplied RGBA. Convert to straight alpha
            # before source-over so transparent parts cannot paint a black
            # rectangle across the diagnostic video. No manual video mask.
            image = Image.frombytes('RGBa', (line['w'], line['h']), raw.read_bytes()).convert('RGBA')
            scenes[index].alpha_composite(image, (line['x'], line['y']))
        for case, scene, baseline in zip(data['cases'], scenes, video_backgrounds):
            for rect in video_rectangles(case):
                x, y, w, h = (rect[k] for k in ('x', 'y', 'w', 'h'))
                box = (x, y, x + w, y + h)
                if scene.crop(box).tobytes() != baseline.crop(box).tobytes():
                    raise ValueError('HUD text modified a video pixel: ' + case['id'])
                for line in case['layers']:
                    if (line.get('visible', True) and line.get('text')
                            and line['x'] < x + w and line['x'] + line['w'] > x
                            and line['y'] < y + h and line['y'] + line['h'] > y):
                        raise ValueError('HUD text rectangle overlaps video: ' + case['id'])
            scene.convert('RGB').save(output / (case['id'] + '.png'))
    evidence = {k: v for k, v in data.items() if k != 'font'}
    evidence.update({'demo': True, 'renderer': 'cluster-render native text layout + GLES2 shaders (Mesa host)',
                     'carVerified': False,
                     'sceneContains': 'Native navigation text and diagnostic grid inside the protected video rectangles; no Yandex map imagery',
                     'videoPixelsUnchanged': True})
    evidence['pngSHA256'] = {case['id'] + '.png': hashlib.sha256((output / (case['id'] + '.png')).read_bytes()).hexdigest()
                             for case in data['cases']}
    evidence['sourceArchiveSHA256'] = hashlib.sha256(source_archive.read_bytes()).hexdigest()
    (output / 'evidence.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + '\n')
    print('Rendered %d HUD scenes with native GLES text' % len(data['cases']))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--capture', type=Path, required=True)
    parser.add_argument('--source-archive', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    render(args.capture, args.source_archive, args.out)
