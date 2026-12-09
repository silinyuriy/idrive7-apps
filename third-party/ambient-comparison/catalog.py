#!/usr/bin/env python3
"""Build a separate, pinned, non-commercial comparison catalog.
Only Szymon's MIT app is packaged here. The other binaries are fetched for
validation, never copied/rebranded/republished. No BMW SDK is distributed.
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import tarfile
import tempfile

HERE = Path(__file__).resolve().parent
SPEC = json.loads((HERE / "sources.json").read_text())
SZS = SPEC["szs"]
ID = SZS["id"]
VER = SZS["version"]
PKG = f"{ID}@{VER}.tgz"
ICON = f"{ID}.png"
SRC = SZS["sourceArchive"]
PUBLISHED = {"catalog.json", PKG, ICON, SRC}

def require(condition, why):
    if not condition:
        raise ValueError(why)

def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def artifact(path, url):
    return {"name": path.name, "size": path.stat().st_size,
            "sha256": digest(path), "url": url}

def names(tf):
    result = {}
    for member in tf.getmembers():
        name = member.name
        while name.startswith("./"):
            name = name[2:]
        p = PurePosixPath(name)
        require(not p.is_absolute() and ".." not in p.parts, "archive traversal")
        require(member.isfile() or member.isdir(), "unexpected archive link/device")
        if member.isfile():
            require(name not in result, "duplicate archive member")
            result[name] = member
    return result

def inspect_app(path, id, version, id7=True, unit=False):
    with tarfile.open(path, "r:gz") as tf:
        n = names(tf)
        prefix = "package/" if "package/package.json" in n else ""
        def read(name):
            require(prefix + name in n, "missing " + name)
            return tf.extractfile(n[prefix + name]).read()
        package = json.loads(read("package.json"))
        require(package.get("name") == id and package.get("version") == version, "app identity mismatch")
        sdk_files = {k for k in n if "oap-sdk" in PurePosixPath(k).parts and "node_modules" in PurePosixPath(k).parts}
        if unit:
            # Paget's official catalog uses a unit-linked source package.
            # Its two-file SDK shim is author-written glue, not BMW SDK.
            manifest = json.load(tf.extractfile(n["mgu-app.json"]))
            require(manifest.get("schema") == 1 and manifest.get("id") == id and
                    manifest.get("version") == version and manifest.get("tree") == "package", "source identity mismatch")
            require(manifest.get("modules") == ["link_entry.js"] and manifest.get("sdk") ==
                    ["oap-sdk/src/core/OnlineApp.js", "oap-sdk/src/logging/logging"], "unexpected unit linker")
            require("link_entry.js" in n and "package/javascript/garage_app.js" in n, "missing unit entry")
            require("package/javascript/app.js" not in n, "unexpected built unit entry")
            require(sdk_files == {"package/node_modules/oap-sdk/index.js", "package/node_modules/oap-sdk/package.json"}, "unexpected SDK files")
            require(read("node_modules/oap-sdk/index.js") == b"'use strict';\n/* Paget96 Garage, no BMW code: the SDK the head unit linked into javascript/app.js (link_entry.js). */\nmodule.exports = global.p96OapSdk;\n", "unexpected SDK shim")
            require(json.loads(read("node_modules/oap-sdk/package.json")) ==
                    {"name":"oap-sdk","version":"0.0.0","main":"index.js"}, "unexpected SDK shim metadata")
        else:
            require(not sdk_files, "SDK included")
            read(package.get("main", "javascript/app.js"))
        read("manifest.json")
        read("permissions.json")
        ui = json.loads(read("rhmiData/application.json"))
        if id7:
            require(any("ID7" in p.get("hmi", []) for p in ui["application"]["uiDescriptions"]), "no ID7 layout")
        if id == ID:
            require(package.get("mguAppStartType") == "autostart", "original autostart lost")
            for filename in ("LICENSE", "KIT-LICENSE", "KIT-NOTICE", "APP-NOTICE"):
                read("licenses/" + filename)
            require(b"require('oap-sdk')" in read("javascript/kit/mgu.js"), "SDK import missing")
    return package

def inspect_tool(path, id, version):
    with tarfile.open(path, "r:gz") as tf:
        # Official native kits may have relative symlinks; never extract them
        # here. Only read their regular component.json.
        members = [x for x in tf.getmembers() if x.isfile() and PurePosixPath(x.name).name == "component.json"]
        require(len(members) == 1, "tool manifest missing/ambiguous")
        meta = json.load(tf.extractfile(members[0]))
        require(meta.get("id") == id and meta.get("version") == version, "tool identity mismatch")
        require("ID7" in meta.get("mguHmi", []), "tool not ID7 compatible")
        return meta

def fetch(url, dest, expected_hash, expected_size=None):
    require(url.startswith("https://github.com/"), "non-GitHub source")
    subprocess.run(["curl", "--fail", "--location", "--silent", "--show-error",
                    "--retry", "2", "--max-time", "180", "--output", str(dest), url], check=True)
    require(expected_size is None or dest.stat().st_size == expected_size, "official asset size mismatch")
    require(digest(dest) == expected_hash, "official asset SHA256 mismatch")

def check_official():
    with tempfile.TemporaryDirectory(prefix="ambient-official-") as d:
        d = Path(d)
        for c in SPEC["official"]:
            a = c["artifact"]
            p = d / a["name"]
            fetch(a["url"], p, a["sha256"], a["size"])
            if c["kind"] == "app":
                pkg = inspect_app(p, c["id"], c["version"], unit=c.get("build") == "unit")
                actual = pkg.get("mguRequires", pkg.get("requires"))
                if actual is not None and isinstance(actual, dict):
                    print("Package dependency metadata:", c["id"], actual)
            else:
                meta = inspect_tool(p, c["id"], c["version"])
                # deploy/hu artifact may omit catalog-only requires. Keep
                # every minimum from the author's source component.json.
                # If an internal dependency is present, do not understate it.
                declared = meta.get("requires") or {}
                minimum = c.get("requires", {})
                def semver(v):
                    return tuple(int(x) for x in v.split("."))
                require(isinstance(declared, dict) and all(k in minimum and semver(minimum[k]) >= semver(v)
                    for k, v in declared.items()), "tool dependencies not covered: " + repr(declared))
                print("Verified tool dependencies", declared, "catalog", minimum)
            if c.get("icon"):
                icon = d / (c["id"] + ".png")
                fetch(c["icon"], icon, c["iconSha256"])
                require(icon.stat().st_size <= 131072 and icon.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n", "invalid original icon")
            print("Verified original", c["id"], c["version"], a["sha256"])

def catalog(out):
    app = {"id": ID, "kind": "app", "title": "Ambient", "version": VER,
           "author": "SzymonStach19", "description": "Original Ambient for iDrive 7; built from the author's pinned MIT source.",
           "artifact": artifact(out / PKG, PKG), "icon": ICON, "iconSha256": digest(out / ICON),
           "requires": SZS["requires"], "uninstallable": True, "mguHmi": ["ID7"]}
    return {"schema": 2, "components": [SPEC["official"][0], app] + SPEC["official"][1:]}

def check_published(out):
    require({p.name for p in out.iterdir()} == PUBLISHED and all(p.is_file() and not p.is_symlink() for p in out.iterdir()), "unexpected publish files")
    inspect_app(out / PKG, ID, VER)
    require((out / ICON).stat().st_size <= 131072 and (out / ICON).read_bytes()[:8] == b"\x89PNG\r\n\x1a\n", "bad icon")
    require(json.loads((out / "catalog.json").read_text()) == catalog(out), "catalog/hash/identity mismatch")
    with tarfile.open(out / SRC, "r:gz") as tf:
        n = names(tf)
        require("LICENSE" in n and "kit/LICENSE" in n and "apps/szs_ambient/NOTICE" in n and "apps/szs_ambient/main.js" in n, "source or notices missing")
        require(not any("oap-sdk" in PurePosixPath(k).parts for k in n), "SDK in source archive")
    print("Validated 3 app entries, original renderer dependency, Szymon package, licenses and corresponding source.")

def build(upstream, out):
    require(subprocess.check_output(["git", "-C", str(upstream), "rev-parse", "HEAD"], text=True).strip() == SZS["commit"], "wrong source commit")
    require(not out.exists(), "output already exists")
    spec = json.loads((upstream / "apps" / ID / "app.json").read_text())
    require(spec["id"] == ID and spec["version"] == VER, "wrong upstream version")
    sdk = upstream / "oap-sdk"
    require(not sdk.exists(), "unexpected SDK")
    # Upstream builder only copies these files; the empty CI stand-in
    # never enters our output. MGU Store generates the real SDK on the car.
    sdk.mkdir()
    (sdk / "index.js").write_text("")
    (sdk / "package.json").write_text('{"name":"oap-sdk","version":"0.0.0"}\n')
    subprocess.run(["python3", "kit/tools/build.py", ID], cwd=upstream, check=True)
    staged = upstream / "dist" / ID / "source"
    require((staged / "package.json").is_file(), "upstream build missing")
    shutil.rmtree(staged / "node_modules" / "oap-sdk")
    require(not any((staged / "node_modules").iterdir()), "unexpected dependencies")
    (staged / "node_modules").rmdir()
    licenses = staged / "licenses"
    licenses.mkdir()
    for old, new in (("LICENSE", "LICENSE"), ("kit/LICENSE", "KIT-LICENSE"),
                     ("kit/NOTICE", "KIT-NOTICE"), (f"apps/{ID}/NOTICE", "APP-NOTICE")):
        shutil.copyfile(upstream / old, licenses / new)
    out.mkdir(parents=True)
    # Preserve the author's staged code, RHMI and original icon. Repack
    # solely to remove the stand-in and retain the MIT attribution.
    with (out / PKG).open("wb") as file, gzip.GzipFile(fileobj=file, mode="wb", mtime=0) as gz, tarfile.open(fileobj=gz, mode="w") as tf:
        for p in sorted(staged.rglob("*")):
            require(not p.is_symlink() and (p.is_dir() or p.is_file()), "unexpected staged entry")
            if not p.is_file():
                continue
            info = tf.gettarinfo(str(p), "package/" + p.relative_to(staged).as_posix())
            info.uid = info.gid = info.mtime = 0
            info.uname = info.gname = ""
            with p.open("rb") as f:
                tf.addfile(info, f)
    shutil.copyfile(staged / "rhmiData" / "variantGroups" / "Common" / "images" / (ID + "_icon.png"), out / ICON)
    subprocess.run(["git", "-C", str(upstream), "archive", "--format=tar.gz", "--output", str(out / SRC), SZS["commit"]], check=True)
    shutil.rmtree(sdk)
    (out / "catalog.json").write_text(json.dumps(catalog(out), indent=2, ensure_ascii=False) + "\n")
    check_published(out)
    check_official()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upstream", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.check:
        check_published(args.out.resolve())
    else:
        require(args.upstream is not None, "upstream required")
        build(args.upstream.resolve(), args.out.resolve())

if __name__ == "__main__":
    main()
