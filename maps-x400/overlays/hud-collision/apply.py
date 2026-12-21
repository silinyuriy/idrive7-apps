#!/usr/bin/env python3
"""Apply the reviewed HUD/video collision extension to cluster-render.

Every anchor and copied file is validated before the first write. The overlay
is idempotent and fails closed on upstream changes instead of guessing them.
"""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent


def planned(root):
    out = {}
    # Reverse the overlapping preparation extension before the older patches;
    # then reapply all reviewed anchors in order (idempotent).
    for ext in ('fullview.json', 'carplay-early.json', 'carplay-preload.json'):
        early = json.loads((ROOT / ext).read_text())['replacements']
        current = {root / e['file']: out.get(root / e['file'], (root / e['file']).read_text()) for e in early}
        if any(e['new'] in current[root / e['file']] for e in early):
            for e in reversed(early):
                dest = root / e['file']
                value = out.get(dest, current[dest])
                if value.count(e['new']) != 1:
                    raise ValueError('upstream anchor changed: ' + e['file'])
                out[dest] = value.replace(e['new'], e['old'], 1)
    fixed = json.loads((ROOT / 'hud-fixed-map.json').read_text())['replacements']
    current = {root / e['file']: out.get(root / e['file'], (root / e['file']).read_text()) for e in fixed}
    if any(e['new'] in current[root / e['file']] for e in fixed):
        for e in reversed(fixed):
            dest = root / e['file']
            value = out.get(dest, current[dest])
            if value.count(e['new']) != 1:
                raise ValueError('upstream anchor changed: ' + e['file'])
            out[dest] = value.replace(e['new'], e['old'], 1)
    # Each extension has its own idempotence check: a published source
    # archive may include collision avoidance but not the newer policy.
    for patch in ('patches.json', 'carplay-guide.json', 'hud-fixed-map.json', 'carplay-preload.json', 'carplay-early.json', 'fullview.json'):
        edits = json.loads((ROOT / patch).read_text())['replacements']
        initial = {}
        for edit in edits:
            dest = root / edit['file']
            initial[dest] = out[dest] if dest in out else dest.read_text()
        already = any(edit['new'] in initial[root / edit['file']] for edit in edits)
        for edit in edits:
            dest = root / edit['file']
            value = out.get(dest, initial[dest])
            old, new = edit['old'], edit['new']
            if new in value:
                if value.count(new) != 1:
                    raise ValueError('ambiguous applied anchor: ' + edit['file'])
            elif not already and value.count(old) == 1:
                value = value.replace(old, new, 1)
            else:
                raise ValueError('upstream anchor changed: ' + edit['file'])
            out[dest] = value
    for source in sorted((ROOT / 'files').rglob('*')):
        if not source.is_file():
            continue
        dest = root / source.relative_to(ROOT / 'files')
        value = source.read_text()
        if dest.exists() and dest.read_text() != value:
            raise ValueError('overlay file differs: ' + str(dest))
        out[dest] = value
    return out


def apply(root):
    changes = planned(Path(root).resolve())
    for path, value in changes.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(value)
    return len(changes)


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit('usage: apply.py <native/cluster-render>')
    print('HUD/video collision overlay: %d files' % apply(sys.argv[1]))
