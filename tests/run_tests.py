#!/usr/bin/env python3
"""Runner headless em Firefox real para a suíte de testes do XitterWall."""
import http.server
import json
import mimetypes
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RESULT_EVENT = threading.Event()
TEST_REPORT = None


def build_sample_timeline_py():
    def make_user(uid, screen_name, following=False, legacy_only=False):
        if legacy_only:
            return {
                "result": {
                    "__typename": "User",
                    "rest_id": uid,
                    "legacy": {"screen_name": screen_name, "name": screen_name, "following": following},
                }
            }
        return {
            "result": {
                "__typename": "User",
                "rest_id": uid,
                "core": {"screen_name": screen_name, "name": screen_name},
                "relationship_perspectives": {"following": following},
            }
        }

    def make_entry(tid, text, user, quote=None, sc=None, vis=False, note=None):
        t = {
            "__typename": "Tweet",
            "rest_id": tid,
            "core": {"user_results": user},
            "legacy": {"id_str": tid, "full_text": text},
        }
        if note:
            t["note_tweet"] = {"note_tweet_results": {"result": {"text": note}}}
        if quote:
            t["quoted_status_result"] = {"result": quote}
        if vis:
            t = {"__typename": "TweetWithVisibilityResults", "tweet": t}
        ic = {"__typename": "TimelineTweet", "itemType": "TimelineTweet", "tweet_results": {"result": t}}
        if sc:
            ic["socialContext"] = sc
        return {"entryId": f"tweet-{tid}", "sortIndex": str(9000 - int(tid)), "content": {"__typename": "TimelineTimelineItem", "itemContent": ic}}

    friend = make_user("100", "amigo_dev", following=True)
    s1 = make_user("201", "random_rage", following=False)
    s2 = make_user("202", "guru_pix", following=False)
    s3 = make_user("203", "redpill_br", following=False)
    sm = make_user("204", "conhecido_ok", following=False)
    lf = make_user("105", "legacy_amigo", following=True, legacy_only=True)

    qt = {
        "__typename": "Tweet",
        "rest_id": "9001",
        "core": {"user_results": s3},
        "legacy": {"id_str": "9001", "full_text": "Homem de alto valor nunca paga a conta pra mulher interesseira"},
    }

    return {
        "data": {
            "home": {
                "home_timeline_urt": {
                    "instructions": [
                        {
                            "type": "TimelineAddEntries",
                            "entries": [
                                make_entry("1", "CachyOS rodando liso em 2026 com css3!", s1),
                                make_entry("2", "Voce nao vai acreditar nesse segredo! Leia antes que apaguem https://t.co/xyz123", s1, vis=True),
                                make_entry("3", "Essa onda de redpill tá estragando o feed inteiro", friend),
                                make_entry("4", "olha que absurdo esse cara falando", friend, quote=qt),
                                make_entry("5", "99% das pessoas nao sabem disso", sm, sc={"contextType": "Follow", "text": "Seguido por Alice e outros 2 que você segue"}),
                                make_entry("6", "Clique aqui...", s2, note="Renda extra no PIX todo dia com o tigrinho, link na bio!"),
                                make_entry("7", "Receita deliciosa de suco de beterraba", s2),
                                make_entry("8", "Tigrinho é puro golpe gente, cuidado", lf),
                                {
                                    "entryId": "cursor-bottom-12345",
                                    "sortIndex": "1",
                                    "content": {"__typename": "TimelineTimelineCursor", "cursorType": "Bottom", "value": "DAAHCgABcursor"},
                                },
                            ],
                        }
                    ]
                }
            }
        }
    }


SAMPLE_TIMELINE_BYTES = json.dumps(build_sample_timeline_py()).encode("utf-8")


class HarnessHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def do_GET(self):
        path = self.path.split("?")[0]

        if "/i/api/graphql/" in path and path.endswith("/HomeTimeline"):
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(SAMPLE_TIMELINE_BYTES)))
            self.end_headers()
            self.wfile.write(SAMPLE_TIMELINE_BYTES)
            return

        rel = path.lstrip("/")
        target = (ROOT / rel).resolve()
        if not str(target).startswith(str(ROOT.resolve())) or not target.is_file():
            self.send_response(404)
            self.end_headers()
            return

        mime, _ = mimetypes.guess_type(str(target))
        content = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", f"{mime or 'application/octet-stream'}; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_POST(self):
        global TEST_REPORT
        if self.path == "/__test_result":
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length).decode("utf-8")
            TEST_REPORT = json.loads(body)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"ok":true}')
            RESULT_EVENT.set()
            return
        self.send_response(404)
        self.end_headers()


def marionette_recv(sock):
    buf = b""
    while b":" not in buf:
        chunk = sock.recv(1)
        if not chunk:
            raise RuntimeError("Marionette connection closed")
        buf += chunk
    length = int(buf.split(b":", 1)[0])
    data = b""
    while len(data) < length:
        chunk = sock.recv(length - len(data))
        if not chunk:
            raise RuntimeError("Marionette truncated payload")
        data += chunk
    return json.loads(data.decode("utf-8"))


def marionette_send(sock, msg_id, command, params=None):
    payload = json.dumps([0, msg_id, command, params or {}]).encode("utf-8")
    sock.sendall(f"{len(payload)}:".encode("ascii") + payload)
    return marionette_recv(sock)


def test_real_webextension_load() -> tuple[bool, str]:
    addon_dir = ROOT / "dist" / "firefox"
    if not (addon_dir / "manifest.json").is_file():
        return False, "dist/firefox/manifest.json não encontrado (rode scripts/package.py)"

    # Encontra porta livre para o Marionette
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        m_port = s.getsockname()[1]

    profile_dir = tempfile.mkdtemp(prefix="xbf_marionette_")
    user_js = Path(profile_dir) / "user.js"
    user_js.write_text(
        f'user_pref("marionette.port", {m_port});\n'
        'user_pref("xpinstall.signatures.required", false);\n',
        encoding="utf-8",
    )

    proc = subprocess.Popen(
        ["firefox", "--headless", "--no-remote", "--marionette", "--profile", profile_dir],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    sock = None
    try:
        # Aguarda Marionette aceitar conexão
        deadline = time.time() + 15
        while time.time() < deadline:
            try:
                sock = socket.create_connection(("127.0.0.1", m_port), timeout=5)
                break
            except OSError:
                time.sleep(0.25)
        if sock is None:
            return False, "Timeout conectando ao Marionette do Firefox"

        # Handshake inicial
        _hello = marionette_recv(sock)
        resp_session = marionette_send(sock, 1, "WebDriver:NewSession", {"capabilities": {}})
        if resp_session[2] is not None:
            return False, f"NewSession erro: {resp_session[2]}"

        resp_install = marionette_send(
            sock,
            2,
            "Addon:Install",
            {"path": str(addon_dir.resolve()), "temporary": True},
        )
        if resp_install[2] is not None:
            return False, f"Addon:Install erro: {resp_install[2]}"

        installed_id = resp_install[3].get("value") if isinstance(resp_install[3], dict) else resp_install[3]
        if installed_id != "xitterwall@pedroothinus.dev":
            return False, f"ID inesperado: {installed_id}"

        return True, f"Instalada com sucesso no Firefox 162 (id={installed_id})"
    finally:
        if sock is not None:
            try:
                marionette_send(sock, 99, "WebDriver:DeleteSession", {})
            except Exception:
                pass
            sock.close()
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
        shutil.rmtree(profile_dir, ignore_errors=True)


def test_android_artifacts() -> tuple[bool, str]:
    ff_manifest_path = ROOT / "dist" / "firefox" / "manifest.json"
    ch_manifest_path = ROOT / "dist" / "chrome" / "manifest.json"
    us_path = ROOT / "dist" / "xitterwall-android.user.js"

    if not ff_manifest_path.is_file():
        return False, "dist/firefox/manifest.json ausente"
    if not ch_manifest_path.is_file():
        return False, "dist/chrome/manifest.json ausente"
    if not us_path.is_file():
        return False, "dist/xitterwall-android.user.js ausente"

    ff = json.loads(ff_manifest_path.read_text(encoding="utf-8"))
    gecko_android = ff.get("browser_specific_settings", {}).get("gecko_android", {})
    if gecko_android.get("strict_min_version") != "128.0":
        return False, f"gecko_android.strict_min_version inválido: {gecko_android}"
    if ff.get("options_ui", {}).get("page") != "popup/popup.html?mode=full":
        return False, f"options_ui.page inválido no Firefox: {ff.get('options_ui')}"
    for host in ("https://mobile.x.com/*", "https://mobile.twitter.com/*"):
        if host not in ff.get("host_permissions", []):
            return False, f"{host} ausente em Firefox host_permissions"

    ch = json.loads(ch_manifest_path.read_text(encoding="utf-8"))
    if "browser_specific_settings" in ch:
        return False, "browser_specific_settings não deve existir no dist/chrome/manifest.json"
    if ch.get("background", {}).get("service_worker") != "background/serviceWorker.js":
        return False, "background.service_worker inválido no Chrome"
    if ch.get("options_ui", {}).get("page") != "popup/popup.html?mode=full":
        return False, f"options_ui.page inválido no Chrome: {ch.get('options_ui')}"
    for host in ("https://mobile.x.com/*", "https://mobile.twitter.com/*"):
        if host not in ch.get("host_permissions", []):
            return False, f"{host} ausente em Chrome host_permissions"

    us_text = us_path.read_text(encoding="utf-8")
    for token in (
        "@run-at       document-start",
        "@match        https://mobile.x.com/*",
        "@match        https://mobile.twitter.com/*",
        f"@version      {ff.get('version')}",
    ):
        if token not in us_text:
            return False, f"Token ausente no userscript: {token}"

    return True, f"Manifests Firefox/Chrome + userscript v{ff.get('version')} OK"


def main() -> int:
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), HarnessHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    profile_dir = tempfile.mkdtemp(prefix="xbf_ff_test_")
    proc = None
    try:
        url = f"http://127.0.0.1:{port}/tests/harness.html"
        proc = subprocess.Popen(
            ["firefox", "--headless", "--no-remote", "--profile", profile_dir, url],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        ok = RESULT_EVENT.wait(timeout=30)
        if not ok or TEST_REPORT is None:
            print("FAIL: Timeout aguardando resultados do Firefox headless.", file=sys.stderr)
            return 1

        print(f"\n=== XitterWall Test Report: {TEST_REPORT['passed']}/{TEST_REPORT['total']} passed ===")
        for item in TEST_REPORT["results"]:
            status = "PASS" if item["ok"] else "FAIL"
            line = f"  [{status}] {item['name']}"
            if not item["ok"]:
                line += f" -> {item.get('error', '')}"
            print(line)

        art_ok, art_msg = test_android_artifacts()
        print(f"  [{'PASS' if art_ok else 'FAIL'}] Android Artifacts & Manifests: {art_msg}")

        ext_ok, ext_msg = test_real_webextension_load()
        print(f"  [{'PASS' if ext_ok else 'FAIL'}] WebExtension Load (Marionette dist/firefox): {ext_msg}")

        total_ok = (TEST_REPORT["failed"] == 0) and art_ok and ext_ok
        return 0 if total_ok else 1
    finally:
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
        server.shutdown()
        shutil.rmtree(profile_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
