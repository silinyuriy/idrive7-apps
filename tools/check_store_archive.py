#!/usr/bin/env python3
"""Check MGU Store's GitHub fallback without access to a car or an SDK."""
import argparse
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile


ROOT = Path(__file__).resolve().parents[1]
RENDERER = "third-party/ambient-ru/store/p96-renderd"
MODELS = {"garage_car.bin", "garage_drift.bin"}
MIB = 1024 * 1024
UNPACKED = {"cluster-render", "waze-on-cluster", "cockpit-fullview", "robertn_waze_cluster"}


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def omitted(name):
    if name.startswith("cockpit-plus/packages/") and name.endswith(".tgz"):
        return Path(name).name.partition("@")[0] in UNPACKED
    return (name in {f"{RENDERER}/{asset}" for asset in MODELS}
            or name.startswith("docs/media/") and name.endswith((".gif", ".webp", ".mp4"))
            or name.startswith("docs/screens/") and name.endswith(".png"))


def check_maps_permissions(proxies):
    # G30 iDrive 7 exposes notifiers but no getters for these fields.
    # Check the shipped manifest independently of the JS permission table.
    signals = {
        "de.bmw.body.DoorsWindowsRoofMirrors": ("CentralLockingSystemAndPanelStatus",),
        "de.bmw.infrastructure.VehicleCondition": ("VehicleCondition", "vehicleConditionNoCrc"),
    }
    for service, fields in signals.items():
        proxy = proxies.get(service)
        attrs = proxy.get("attributes") if isinstance(proxy, dict) else None
        for field in fields:
            if not isinstance(attrs, dict) or attrs.get(field) != "s":
                raise SystemExit(f"Maps on G30 requires subscription only (s) for {service}.{field}")


def check(ref, archive):
    size = archive.stat().st_size
    if size > 64 * MIB:
        raise SystemExit(f"MGU Store archive too large: {size} bytes (limit {64 * MIB})")

    tracked = set(git("ls-tree", "-rz", "--name-only", ref).decode().split("\0")) - {""}
    manifest = json.loads(git("show", f"{ref}:{RENDERER}/component.json"))
    inputs = {item.get("from", item["path"]) for item in manifest["files"]}
    if not MODELS <= inputs or any(f"{RENDERER}/{item}" not in tracked for item in inputs):
        raise SystemExit("Missing renderer input in the Git tree or component manifest")

    expected = {name for name in tracked if not omitted(name)}
    actual = set()
    maps = "cockpit-plus/store/robertn_waze_cluster"
    maps_json = {}
    expanded = 0
    with tarfile.open(archive, "r:gz") as tar:
        for member in tar:
            if member.isdir():
                continue
            expanded += member.size
            if expanded > 200 * MIB:
                raise SystemExit("Unpacked Store build exceeds 200 MiB")
            name = member.name.partition("/")[2]
            actual.add(name)
            if name.startswith(maps + "/") and Path(name).name in {"mgu-app.json", "package.json", "manifest.json"}:
                if not member.isfile() or member.size > MIB or name in maps_json:
                    raise SystemExit("Invalid Store metadata " + name)
                maps_json[name] = json.load(tar.extractfile(member))
    if "cockpit-plus/tools/store.py" in tracked:
        # The app still needs its exact archive. The other four use the
        # expanded directories in both the path download and the fallback.
        repo = json.loads(git("show", f"{ref}:mgu-repo.json"))
        for item in repo["components"]:
            if item["id"] == "robertn_waze_cluster":
                app = maps_json[maps + "/mgu-app.json"]
                root = maps + "/" + app["tree"]
                package = maps_json[root + "/package.json"]
                acl = package["oapAppSettings"].get("someipManifest", "manifest.json")
                check_maps_permissions(maps_json[root + "/" + acl]["proxies"])
            if item["id"] == "id7_cockpit_plus":
                inputs = {*item["build"]["shared"], item["build"]["node"],
                          item["path"] + "/app.json", item["path"] + "/icon.png"}
                if not inputs <= actual:
                    raise SystemExit("Missing Cockpit+ build inputs in Store archive")
            if item["id"] in UNPACKED:
                manifest = "mgu-app.json" if item["kind"] == "app" else "component.json"
                if item["path"] + "/" + manifest not in actual:
                    raise SystemExit("Missing Store input for " + item["id"])
    if expected != actual:
        raise SystemExit(f"Missing files: {sorted(expected - actual)[:10]}\n"
                         f"Unexpected files: {sorted(actual - expected)[:10]}")
    print(f"MGU Store: {size:,} bytes compressed, {expanded:,} bytes of files, "
          f"{len(actual)} paths, {len(MODELS)} separate renderer assets")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default="HEAD")
    parser.add_argument("--archive", type=Path, help="Check a downloaded GitHub tar.gz")
    args = parser.parse_args()
    ref = git("rev-parse", "--verify", "--end-of-options", args.ref).decode().strip()
    if args.archive:
        check(ref, args.archive)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "store.tar.gz"
            git("archive", "--format=tar.gz", f"--prefix=idrive7-apps-{ref}/",
                f"--output={archive}", ref)
            check(ref, archive)


if __name__ == "__main__":
    main()
