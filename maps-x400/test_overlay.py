#!/usr/bin/env python3
"""Run HUD app/native overlay tests or tests in the prepared upstream app."""
import argparse
import subprocess
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
OVERLAY=HERE/'overlays/hud-eta'


def run(app=None):
    root=app if app else OVERLAY/'files'
    tests=sorted((root/'tests').rglob('test_*.js'))
    if not tests:
        raise SystemExit('No HUD ETA JavaScript tests found in '+str(root/'tests'))
    for test in tests:
        subprocess.run(['node',str(test)],check=True)
    if app is None:
        for overlay in (OVERLAY,HERE/'overlays/hud-collision'):
            python_tests=sorted((overlay/'tests').glob('test_*.py'))
            if not python_tests:
                raise SystemExit('No overlay application tests found in '+str(overlay/'tests'))
            subprocess.run([sys.executable,'-m','unittest','discover','-s',str(overlay/'tests'),
                            '-p','test_*.py','-v'],check=True)
    print('PASS: HUD ETA tests against '+str(root))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app',type=Path,help='Run the test files copied into this prepared app')
    args=parser.parse_args()
    run(args.app.resolve() if args.app else None)
