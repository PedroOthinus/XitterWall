#!/usr/bin/env python3
"""Runner headless em Firefox real para a suíte de testes do X-BubbleFilter."""
import http.server
import json
import mimetypes
import shutil
import subprocess
import sys
import tempfile
import threading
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

        print(f"\n=== X-BubbleFilter Test Report: {TEST_REPORT['passed']}/{TEST_REPORT['total']} passed ===")
        for item in TEST_REPORT["results"]:
            status = "PASS" if item["ok"] else "FAIL"
            line = f"  [{status}] {item['name']}"
            if not item["ok"]:
                line += f" -> {item.get('error', '')}"
            print(line)

        return 0 if TEST_REPORT["failed"] == 0 else 1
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
