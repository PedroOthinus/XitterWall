#!/usr/bin/env python3
"""Gera assets visuais limpos (banner + screenshots sintéticas) em docs/images/."""
import http.server
import mimetypes
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
DOCS_IMG = ROOT / "docs" / "images"
ICON_PATH = ROOT / "src" / "icons" / "icon-128.png"


def pick_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in candidates:
        p = Path(path)
        if p.is_file():
            try:
                return ImageFont.truetype(str(p), size)
            except OSError:
                continue
    return ImageFont.load_default()


def generate_hero_banner() -> Path:
    W, H = 1280, 380
    img = Image.new("RGBA", (W, H), (9, 11, 16, 255))

    # Glow radial azul elétrico sutil atrás do ícone e no canto superior direito
    glow_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow_layer)
    gd.ellipse([40, 20, 480, 380], fill=(29, 155, 240, 52))
    gd.ellipse([860, -140, 1420, 320], fill=(56, 189, 248, 30))
    glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(70))
    img = Image.alpha_composite(img, glow_layer)

    # Grade geométrica super discreta
    grid = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    grd = ImageDraw.Draw(grid)
    step = 44
    for x in range(0, W, step):
        grd.line([(x, 0), (x, H)], fill=(255, 255, 255, 9), width=1)
    for y in range(0, H, step):
        grd.line([(0, y), (W, y)], fill=(255, 255, 255, 9), width=1)
    img = Image.alpha_composite(img, grid)

    draw = ImageDraw.Draw(img)

    # Borda externa fina de acabamento
    draw.rounded_rectangle([12, 12, W - 12, H - 12], radius=22, outline=(255, 255, 255, 22), width=1)

    # Ícone XitterWall à esquerda com moldura
    if ICON_PATH.is_file():
        icon = Image.open(ICON_PATH).convert("RGBA").resize((148, 148), Image.Resampling.LANCZOS)
        card_x, card_y = 84, 108
        draw.rounded_rectangle(
            [card_x - 16, card_y - 16, card_x + 164, card_y + 164],
            radius=36,
            fill=(17, 21, 30, 235),
            outline=(29, 155, 240, 95),
            width=2,
        )
        img.alpha_composite(icon, (card_x, card_y))

    bold_candidates = [
        "/usr/share/fonts/noto/NotoSans-Bold.ttf",
        "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
    ]
    reg_candidates = [
        "/usr/share/fonts/noto/NotoSans-Regular.ttf",
        "/usr/share/fonts/noto/NotoSans-Medium.ttf",
        "/usr/share/fonts/TTF/DejaVuSans.ttf",
    ]

    font_tag = pick_font(bold_candidates, 16)
    font_title = pick_font(bold_candidates, 74)
    font_sub = pick_font(reg_candidates, 22)
    font_pill = pick_font(bold_candidates, 16)

    tx = 304

    # Eyebrow tag (largura dinâmica para não cortar o texto)
    tag_text = "EXTENSÃO GRATUITA  •  v1.2.2"
    tag_bbox = draw.textbbox((0, 0), tag_text, font=font_tag)
    tag_w = (tag_bbox[2] - tag_bbox[0]) + 36
    draw.rounded_rectangle([tx, 76, tx + tag_w, 108], radius=16, fill=(29, 155, 240, 36), outline=(56, 189, 248, 90), width=1)
    draw.text((tx + 18, 83), tag_text, font=font_tag, fill=(125, 211, 252, 255))

    # Título principal
    draw.text((tx, 118), "XitterWall", font=font_title, fill=(241, 245, 249, 255))

    # Subtítulo
    draw.text(
        (tx, 210),
        "Limpe clickbait e tretas do X sem esconder posts de amigos ou do que você gosta.",
        font=font_sub,
        fill=(182, 194, 210, 255),
    )

    # 4 Pílulas de destaque
    pills = [
        ("Sem Clickbait", (16, 185, 129)),
        ("Protege sua Bolha", (56, 189, 248)),
        ("Rápido e Invisível", (167, 139, 250)),
        ("100% Privado", (245, 158, 11)),
    ]
    px = tx
    py = 266
    for label, rgb in pills:
        bbox = draw.textbbox((0, 0), label, font=font_pill)
        tw = bbox[2] - bbox[0]
        pw = tw + 40
        draw.rounded_rectangle(
            [px, py, px + pw, py + 40],
            radius=20,
            fill=(17, 21, 30, 235),
            outline=(rgb[0], rgb[1], rgb[2], 125),
            width=1,
        )
        draw.ellipse([px + 14, py + 15, px + 24, py + 25], fill=(rgb[0], rgb[1], rgb[2], 255))
        draw.text((px + 30, py + 10), label, font=font_pill, fill=(226, 232, 240, 255))
        px += pw + 14

    out_path = DOCS_IMG / "hero-banner.png"
    img.convert("RGB").save(out_path, format="PNG", optimize=True)
    return out_path


def generate_firefox_screenshots() -> list[Path]:
    popup_html = (ROOT / "src/popup/popup.html").read_text(encoding="utf-8")

    # Mock limpo de browser.runtime.sendMessage carregado antes de popup.js
    mock_api_js = """
    (() => {
      const mockConfig = {
        schemaVersion: 1,
        enabled: true,
        debugMode: false,
        activePacks: {
          clickbait: true,
          genderWar: true,
          gamblingScam: true,
          gossipBbb: false,
          politicalRage: false
        },
        disabledPackRules: {
          clickbait: ["curta se voce"]
        },
        flaggedTerms: ["curso gratis + pix"],
        interestWhitelist: ["linux", "programacao", "games", "open source"],
        trustedAuthors: ["amigo_dev", "linus_fans"],
        blockedAuthors: [],
        minMutuals: 1,
        trustFollowing: true,
        trustFollowers: false,
        useNativeSocialContext: true,
        enableActiveLookup: true,
        checkQuoteAuthor: true,
        checkRetweetOriginalAuthor: true,
        surfaces: {
          HomeTimeline: true,
          HomeLatestTimeline: true,
          SearchTimeline: true,
          TweetDetail: true,
          ListLatestTweetsTimeline: true,
          UserTweets: false
        }
      };

      const fakeApi = {
        permissions: {
          contains: (_p, cb) => { if (cb) cb(true); return Promise.resolve(true); },
          request: (_p, cb) => { if (cb) cb(true); return Promise.resolve(true); },
          onAdded: { addListener: () => {} }
        },
        runtime: {
          sendMessage: (msg) => {
            if (msg?.type === "XBF_BG_GET_STATUS") {
              return Promise.resolve({
                ok: true,
                config: mockConfig,
                stats: { totalFiltered: 128 },
                recent: [
                  {
                    tweetId: "1",
                    authorHandle: "guru_clicks",
                    ruleRaw: "voce nao vai acreditar",
                    targetRole: "main",
                    snippet: "Você não vai acreditar no segredo que ninguém te conta..."
                  },
                  {
                    tweetId: "2",
                    authorHandle: "conta_dunk",
                    ruleRaw: "redpill",
                    targetRole: "quote",
                    snippet: "Olha esse absurdo falando de valor de mercado sexual..."
                  }
                ],
                sessionFiltered: 14,
                graphStats: { total: 164, degree1: 112, degree2: 52 },
                lookupStatus: { state: "ready" }
              });
            }
            if (msg?.type === "XBF_BG_SAVE_CONFIG") {
              return Promise.resolve({ ok: true, config: msg.config });
            }
            return Promise.resolve({ ok: true });
          }
        }
      };
      globalThis.chrome = fakeApi;
      globalThis.browser = fakeApi;
    })();
    """.encode("utf-8")

    # Script síncrono pós-load que clica no pack / aba antes do Firefox pintar a screenshot
    base_popup = (
        popup_html
        .replace('<link rel="stylesheet" href="popup.css" />', '<link rel="stylesheet" href="/src/popup/popup.css" /><style>*,*::before,*::after{transition:none!important;}</style>')
        .replace('src="../', 'src="/src/')
        .replace('<script src="popup.js"></script>', '<script src="/__mock_api.js"></script><script src="/src/popup/popup.js"></script>')
    )

    filters_html = base_popup.replace(
        "</body>",
        """<script>
        const _orig = setTimeout;
        window.addEventListener("load", () => {
          const btn = document.querySelector('[data-expand-pack="clickbait"]');
          if (btn) btn.click();
          const inp = document.getElementById("input-flagged");
          if (inp) {
            inp.value = "(homem|cara) + conta";
            inp.dispatchEvent(new Event("input", { bubbles: true }));
          }
        });
        </script></body>""",
    )

    bubble_html = base_popup.replace(
        "</body>",
        """<script>
        window.addEventListener("load", () => {
          const tab = document.querySelector('[data-tab="bubble"]');
          if (tab) tab.click();
        });
        </script></body>""",
    )

    mock_bar_html = """<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><link rel="stylesheet" href="/src/content/styles.css"></head>
<body style="margin:0;background:#000000;color:#e7e9ea;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:24px;">
<div style="max-width:600px;margin:0 auto;border:1px solid #2f3336;border-radius:14px;overflow:hidden;background:#000;">
  <div data-testid="cellInnerDiv" style="padding:14px 16px;border-bottom:1px solid #2f3336;">
    <div style="display:flex;gap:8px;align-items:center;">
      <div style="width:36px;height:36px;border-radius:50%;background:linear-gradient(135deg,#1d9bf0,#10b981);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;">AD</div>
      <div>
        <strong style="font-size:14px;">Amigo Dev</strong>
        <span style="color:#71767b;font-size:13px;"> @amigo_dev · 12m</span>
      </div>
    </div>
    <p style="margin:8px 0 0 44px;font-size:14.5px;line-height:1.42;color:#e7e9ea;">Atualizei o kernel no CachyOS e a fluidez no Wayland ficou absurdamente boa em 2026.</p>
  </div>

  <div data-testid="cellInnerDiv">
    <div class="xbf-debug-bar" data-xbf-theme="lights-out">
      <div class="xbf-debug-info">
        <span class="xbf-debug-icon"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></span>
        <div class="xbf-debug-text">
          <span class="xbf-debug-brand">XitterWall</span><span class="xbf-debug-sep">·</span>
          <span>Regra: <span class="xbf-debug-rule">"homem de alto valor"</span></span>
          <span class="xbf-debug-tag">QT</span>
        </div>
      </div>
      <div class="xbf-debug-actions">
        <button class="xbf-btn xbf-btn-reveal">Ver</button>
        <button class="xbf-btn xbf-btn-trust">Confiar @conta_rage</button>
      </div>
    </div>
  </div>

  <div data-testid="cellInnerDiv" style="padding:14px 16px;">
    <div style="display:flex;gap:8px;align-items:center;">
      <div style="width:36px;height:36px;border-radius:50%;background:linear-gradient(135deg,#6366f1,#38bdf8);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;">OS</div>
      <div>
        <strong style="font-size:14px;">Open Source Brasil</strong>
        <span style="color:#71767b;font-size:13px;"> @os_br · 34m</span>
      </div>
    </div>
    <p style="margin:8px 0 0 44px;font-size:14.5px;line-height:1.42;color:#e7e9ea;">Dica rápida de Linux: use <code>rg --hidden</code> para encontrar arquivos de configuração em segundos.</p>
  </div>
</div>
</body></html>"""

    routes = {
        "/__mock_api.js": ("application/javascript; charset=utf-8", mock_api_js),
        "/__filters.html": ("text/html; charset=utf-8", filters_html.encode("utf-8")),
        "/__bubble.html": ("text/html; charset=utf-8", bubble_html.encode("utf-8")),
        "/__debug_bar.html": ("text/html; charset=utf-8", mock_bar_html.encode("utf-8")),
    }

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            return

        def do_GET(self):
            path = self.path.split("?")[0]
            if path in routes:
                ctype, body = routes[path]
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            target = (ROOT / path.lstrip("/")).resolve()
            if not str(target).startswith(str(ROOT.resolve())) or not target.is_file():
                self.send_response(404)
                self.end_headers()
                return
            mime, _ = mimetypes.guess_type(str(target))
            data = target.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", f"{mime or 'application/octet-stream'}; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    prof = tempfile.mkdtemp(prefix="xtw_docs_")
    outputs = []
    try:
        specs = [
            ("popup-filters-expanded.png", "/__filters.html", "412,580"),
            ("popup-bubble.png", "/__bubble.html", "412,580"),
            ("debug-bar-preview.png", "/__debug_bar.html", "660,305"),
        ]
        for filename, route, size in specs:
            out = DOCS_IMG / filename
            subprocess.run(
                [
                    "firefox",
                    "--headless",
                    "--no-remote",
                    "--profile",
                    prof,
                    f"--window-size={size}",
                    f"--screenshot={out}",
                    f"http://127.0.0.1:{port}{route}",
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=30,
            )
            outputs.append(out)
    finally:
        srv.shutdown()
        shutil.rmtree(prof, ignore_errors=True)
    return outputs


def main() -> None:
    DOCS_IMG.mkdir(parents=True, exist_ok=True)
    hero = generate_hero_banner()
    print(f"Generated {hero} ({hero.stat().st_size} bytes)")
    for p in generate_firefox_screenshots():
        print(f"Generated {p} ({p.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
