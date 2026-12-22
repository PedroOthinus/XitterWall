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


def isolate_shared_content_scripts(out_dir: Path, manifest: dict) -> None:
    """Contorna Chromium Bug #324096753: nenhum arquivo JS pode ser compartilhado entre MAIN e ISOLATED."""
    content_scripts = manifest.get("content_scripts")
    if not isinstance(content_scripts, list):
        return

    main_scripts: set[str] = set()
    for entry in content_scripts:
        if entry.get("world") == "MAIN":
            main_scripts.update(entry.get("js") or [])

    if not main_scripts:
        return

    for entry in content_scripts:
        if entry.get("world") == "MAIN":
            continue
        js_list = entry.get("js")
        if not isinstance(js_list, list):
            continue
        updated_js = []
        for rel_path in js_list:
            if rel_path in main_scripts:
                src_file = out_dir / rel_path
                isolated_rel = f"isolated/{rel_path}"
                dst_file = out_dir / isolated_rel
                dst_file.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src_file, dst_file)
                updated_js.append(isolated_rel)
            else:
                updated_js.append(rel_path)
        entry["js"] = updated_js


def build_chrome() -> None:
    out_dir = DIST / "chrome"
    copy_src_to(out_dir)

    manifest_path = out_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    # Remove chaves exclusivas do Firefox
    manifest.pop("browser_specific_settings", None)
    manifest["background"] = {"service_worker": "background/serviceWorker.js"}
    isolate_shared_content_scripts(out_dir, manifest)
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


def build_android_userscript() -> None:
    manifest = json.loads((SRC / "manifest.json").read_text(encoding="utf-8"))
    version = manifest.get("version", "1.2.0")
    content_css = (SRC / "content" / "styles.css").read_text(encoding="utf-8")

    # Ordem crítica: adapter e domController DEVEM rodar antes de interceptor.js
    # (interceptor.js remove globalThis.__XBF_NS__ no bootstrap).
    ordered_parts = [
        SRC / "core" / "constants.js",
        SRC / "core" / "presets.js",
        SRC / "core" / "normalizer.js",
        SRC / "core" / "matcher.js",
        SRC / "core" / "parser.js",
        SRC / "core" / "pipeline.js",
        SRC / "core" / "graphCache.js",
        SRC / "injected" / "lookupQueue.js",
        None,  # placeholder para injeção de CSS + versão
        SRC / "android" / "userscript_adapter.js",
        SRC / "content" / "domController.js",
        SRC / "injected" / "interceptor.js",
    ]

    header = "\n".join([
        "// ==UserScript==",
        "// @name         XitterWall",
        "// @namespace    https://github.com/PedroOthinus/XitterWall",
        f"// @version      {version}",
        "// @description  Filtra clickbait, ragebait e golpes no X (Twitter) no Android com proteção por bolha de confiança (1º e 2º grau) e zero flicker.",
        "// @match        https://x.com/*",
        "// @match        https://mobile.x.com/*",
        "// @match        https://twitter.com/*",
        "// @match        https://mobile.twitter.com/*",
        "// @run-at       document-start",
        "// @grant        none",
        "// @noframes",
        "// ==/UserScript==",
        "",
        "(() => {",
        '  "use strict";',
        '  const GUARD = Symbol.for("xitterwall.android.userscript.v1");',
        "  if (globalThis[GUARD]) return;",
        "  globalThis[GUARD] = true;",
        "",
    ])

    chunks = [header]
    for part in ordered_parts:
        if part is None:
            chunks.append(
                f"globalThis.__XBF_NS__.__APP_VERSION__ = {json.dumps(version)};\n"
                f"globalThis.__XBF_NS__.__CONTENT_CSS__ = {json.dumps(content_css, ensure_ascii=False)};\n"
            )
            continue
        rel = part.relative_to(ROOT).as_posix()
        chunks.append(f"// --- {rel} ---\n{part.read_text(encoding='utf-8').rstrip()}\n")

    chunks.append("})();\n")

    out_file = DIST / "xitterwall-android.user.js"
    out_file.write_text("\n".join(chunks), encoding="utf-8")
    print(f"Android script: {out_file}")


def main() -> None:
    DIST.mkdir(parents=True, exist_ok=True)
    for old_artifact in DIST.glob("x-bubblefilter-*"):
        old_artifact.unlink(missing_ok=True)
    build_chrome()
    build_firefox()
    build_android_userscript()


if __name__ == "__main__":
    main()
