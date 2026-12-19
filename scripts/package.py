#!/usr/bin/env python3
"""Empacota XitterWall para Chrome/Chromium (.zip) e Firefox/LibreWolf (.xpi)."""
import json
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
DIST = ROOT / "dist"


def copy_src_to(target_dir: Path) -> None:
    if target_dir.exists():
        shutil.rmtree(target_dir)
    shutil.copytree(SRC, target_dir)


def zip_dir(source_dir: Path, out_file: Path) -> None:
    if out_file.exists():
        out_file.unlink()
    with zipfile.ZipFile(out_file, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(source_dir.rglob("*")):
            if file_path.is_file():
                zf.write(file_path, arcname=file_path.relative_to(source_dir))


def build_chrome() -> None:
    out_dir = DIST / "chrome"
    copy_src_to(out_dir)

    manifest_path = out_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    # Remove chaves exclusivas do Firefox
    manifest.pop("browser_specific_settings", None)
    manifest["background"] = {"service_worker": "background/serviceWorker.js"}
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    zip_path = DIST / "xitterwall-chrome.zip"
    zip_dir(out_dir, zip_path)
    print(f"Chrome build:  {out_dir} -> {zip_path}")


def build_firefox() -> None:
    out_dir = DIST / "firefox"
    copy_src_to(out_dir)

    manifest_path = out_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["background"] = {
        "scripts": [
            "core/constants.js",
            "core/presets.js",
            "core/graphCache.js",
            "background/serviceWorker.js",
        ]
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    xpi_path = DIST / "xitterwall-firefox.xpi"
    zip_dir(out_dir, xpi_path)
    print(f"Firefox build: {out_dir} -> {xpi_path}")


def main() -> None:
    DIST.mkdir(parents=True, exist_ok=True)
    for old_artifact in DIST.glob("x-bubblefilter-*"):
        old_artifact.unlink(missing_ok=True)
    build_chrome()
    build_firefox()


if __name__ == "__main__":
    main()
