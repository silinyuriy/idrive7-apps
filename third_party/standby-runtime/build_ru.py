#!/usr/bin/env python3
"""Reproduce the archived Standby version for regression tests only.

Uses the project's Russian resources and the pinned Garage runtime overlay.
Never replaces the shared runtime used by other apps.
"""
import argparse
import hashlib
import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[2]
OVERLAY = ROOT / "third_party" / "standby-runtime"

def verify_overlay():
    info = json.loads((OVERLAY / "UPSTREAM.json").read_text(encoding="utf-8"))
    for item in info["files"]:
        data = (OVERLAY / item["name"]).read_bytes()
        sha = hashlib.sha1(("blob %d\0" % len(data)).encode("ascii") + data).hexdigest()
        if sha != item["sha"]:
            raise SystemExit("Overlay checksum mismatch: " + item["name"])
    return info

def copy_file(src, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(str(src), str(dst))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app")
    parser.add_argument("--language", choices=["ru"], default="ru")
    parser.add_argument("--preview-only", action="store_true")
    args = parser.parse_args()
    app_id = args.app
    if not re.fullmatch(r"silin_standby(?:[2-9]|[1-9][0-9]+)?", app_id):
        parser.error("Expected silin_standby or the Store-assigned numeric suffix")
    info = verify_overlay()
    app = OVERLAY / "legacy"
    spec = json.loads((app / "app.json").read_text(encoding="utf-8"))
    if spec["id"] != app_id:
        raise SystemExit("Unexpected app ID")
    if not args.preview_only and not all((ROOT / "oap-sdk" / n).is_file() for n in ("index.js", "package.json")):
        raise SystemExit("Missing BMW oap-sdk; use the SDK from your own head unit or --preview-only")
    dist = ROOT / "dist" / "standby-legacy"
    dist.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="standby-ru-", dir=str(ROOT)) as temporary:
        stage = pathlib.Path(temporary)
        for folder in ("kit/runtime", "kit/platform", "kit/localization", "kit/tools/oapgen"):
            shutil.copytree(str(ROOT / folder), str(stage / folder))
        for name in ("build.py", "pack_data.py", "localize.py", "locale-revisions.json", "make_icon.js",
                     "build_diagnostic_ru.py", "build_diagnostic_zh.py"):
            source = ROOT / "kit" / "tools" / name
            if source.is_file():
                copy_file(source, stage / "kit" / "tools" / name)
        for item in info["files"]:
            copy_file(OVERLAY / item["name"], stage / "kit" / "runtime" / item["name"])
        shutil.copytree(str(app), str(stage / "apps" / app_id))
        sdk = ROOT / "oap-sdk"
        if sdk.is_dir():
            shutil.copytree(str(sdk), str(stage / "oap-sdk"))
        argv = [sys.executable, str(stage / "kit/tools/build.py"), app_id, "--language", "ru"]
        if args.preview_only:
            argv.append("--preview-only")
        subprocess.check_call(argv, cwd=str(stage))
        built = stage / "dist" / app_id
        if not (built / "source/javascript/kit/app-spec.json").is_file():
            raise SystemExit("Missing staged app")
        for filename in ("app.js", "pages.js", "model.js", "garage_ui.js", "LICENSE", "NOTICE"):
            if not (built / "source/javascript" / filename).is_file():
                raise SystemExit("Missing staged file: " + filename)
        package = stage / "dist" / (app_id + "@" + spec["version"] + ".tgz")
        if not args.preview_only and not package.is_file():
            raise SystemExit("Missing installable package")
        target = dist / app_id
        if target.exists():
            shutil.rmtree(str(target))
        shutil.move(str(built), str(target))
        if not args.preview_only:
            for file in (stage / "dist").iterdir():
                if file.is_file():
                    shutil.copy2(str(file), str(dist / file.name))
    print("Standby RU: " + ("preview, not installable" if args.preview_only else str(dist / package.name)))

if __name__ == "__main__":
    main()
