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
    edits = json.loads((ROOT / 'patches.json').read_text())['replacements']
    initial = {root / edit['file']: (root / edit['file']).read_text() for edit in edits}
    # A partially edited prior overlay is corruption, not an upstream tree to
    # patch again. Many anchors are intentionally retained in the new block.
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
