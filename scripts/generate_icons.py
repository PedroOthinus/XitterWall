#!/usr/bin/env python3
"""Gera ícones PNG (16, 32, 48, 128) para o XitterWall combinando o 𝕏 com uma muralha/firewall."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "src" / "icons"
SIZES = [16, 32, 48, 128]


def make_vertical_gradient(w: int, h: int, top_rgb: tuple[int, int, int], bot_rgb: tuple[int, int, int]) -> Image.Image:
    grad = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    px = grad.load()
    for y in range(h):
        t = y / max(1, h - 1)
        r = int(top_rgb[0] + (bot_rgb[0] - top_rgb[0]) * t)
        g = int(top_rgb[1] + (bot_rgb[1] - top_rgb[1]) * t)
        b = int(top_rgb[2] + (bot_rgb[2] - top_rgb[2]) * t)
        for x in range(w):
            px[x, y] = (r, g, b, 255)
    return grad


def draw_icon(size: int) -> Image.Image:
    # Supersampling 8x para bordas ultra-nítidas (especialmente em 16px e 32px)
    scale = 8
    s = size * scale
    small = size <= 24
    medium = 24 < size <= 36

    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))

    # 1. Máscara squircle da base
    pad = max(2, int(s * 0.04))
    radius = int(s * 0.23)
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([pad, pad, s - pad, s - pad], radius=radius, fill=255)

    # Gradiente escuro obsidian na base
    bg_grad = make_vertical_gradient(s, s, (20, 27, 41), (7, 10, 17))
    img.paste(bg_grad, (0, 0), mask)

    # Glow radial azul elétrico suave atrás do emblema
    glow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([s * 0.14, s * 0.36, s * 0.86, s * 0.98], fill=(29, 155, 240, 105))
    gd.ellipse([s * 0.24, s * 0.06, s * 0.78, s * 0.56], fill=(56, 189, 248, 38))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=s * 0.12))
    glow_clipped = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    glow_clipped.paste(glow, (0, 0), mask)
    img = Image.alpha_composite(img, glow_clipped)

    draw = ImageDraw.Draw(img)

    # Borda externa sutil luminosa
    border_w = max(2, int(s * (0.026 if small else 0.018)))
    draw.rounded_rectangle(
        [pad, pad, s - pad, s - pad],
        radius=radius,
        outline=(56, 189, 248, 85),
        width=border_w,
    )

    # 2. Símbolo 𝕏 autêntico posicionado acima da muralha (cruzamento + pernas inferiores visíveis!)
    cx = s * 0.50
    x_top = s * (0.14 if small else 0.15)
    x_bot = s * (0.64 if small else 0.65)
    x_left = s * (0.20 if small else 0.21)
    x_right = s * (0.80 if small else 0.79)

    thin_w = s * (0.068 if small else 0.056)
    ribbon_outer_w = s * (0.175 if small else 0.162)
    ribbon_stroke = s * (0.052 if small else 0.044)

    def diag_poly(x1: float, y1: float, x2: float, y2: float, half_w: float) -> list[tuple[float, float]]:
        return [
            (x1 - half_w, y1),
            (x1 + half_w, y1),
            (x2 + half_w, y2),
            (x2 - half_w, y2),
        ]

    # Barra fina sólida (/) — de baixo-esquerda para cima-direita
    draw.polygon(
        diag_poly(x_right - thin_w * 0.7, x_top, x_left + thin_w * 0.7, x_bot, thin_w * 0.85),
        fill=(241, 245, 249, 248),
    )

    # Halo escuro para destacar o cruzamento da fita sobre a barra fina
    halo_pad = s * (0.028 if small else 0.022)
    draw.polygon(
        diag_poly(
            x_left + ribbon_outer_w * 0.52,
            x_top - s * 0.004,
            x_right - ribbon_outer_w * 0.52,
            x_bot + s * 0.004,
            ribbon_outer_w * 0.52 + halo_pad,
        ),
        fill=(11, 15, 24, 255),
    )

    # Fita diagonal grossa vazada (\) — silhueta clássica do X
    outer_pts = diag_poly(
        x_left + ribbon_outer_w * 0.52,
        x_top,
        x_right - ribbon_outer_w * 0.52,
        x_bot,
        ribbon_outer_w * 0.52,
    )
    draw.polygon(outer_pts, fill=(255, 255, 255, 255))

    # Recorte interno escuro da fita (\)
    inner_half = max(ribbon_outer_w * 0.52 - ribbon_stroke, s * 0.025)
    inner_pts = diag_poly(
        x_left + ribbon_outer_w * 0.52,
        x_top + s * 0.022,
        x_right - ribbon_outer_w * 0.52,
        x_bot - s * 0.022,
        inner_half,
    )
    draw.polygon(inner_pts, fill=(10, 14, 23, 255))

    # 3. Muralha / Firewall protetora na base (deixando o 𝕏 inteiro legível acima!)
    wall_top = s * (0.62 if small else 0.635)
    wall_bot = s * (0.875 if small else 0.87)
    wall_half_top = s * (0.37 if small else 0.36)
    wall_half_bot = s * (0.335 if small else 0.325)
    cut_pad = s * (0.036 if small else 0.028)

    # Recorte escuro em volta da muralha para separar nitidamente do 𝕏 atrás
    cut_poly = [
        (cx - wall_half_top - cut_pad, wall_top - cut_pad),
        (cx + wall_half_top + cut_pad, wall_top - cut_pad),
        (cx + wall_half_bot + cut_pad, wall_bot + cut_pad),
        (cx - wall_half_bot - cut_pad, wall_bot + cut_pad),
    ]
    draw.polygon(cut_poly, fill=(9, 13, 21, 255))

    # Função auxiliar para interpolar largura da muralha (leve afunilamento de escudo)
    def wall_span_at(y: float) -> tuple[float, float]:
        t = (y - wall_top) / max(1.0, wall_bot - wall_top)
        hw = wall_half_top + (wall_half_bot - wall_half_top) * t
        return cx - hw, cx + hw

    gap = s * (0.034 if small else (0.028 if medium else 0.024))
    mid_y = (wall_top + wall_bot) / 2.0
    brick_r = max(2, int(s * (0.028 if small else 0.022)))

    # Camada de tijolos para receber gradiente azul elétrico limpo
    bricks_mask = Image.new("L", (s, s), 0)
    bmd = ImageDraw.Draw(bricks_mask)

    # Fiada superior: 2 tijolos largos intercalados
    r1_y0, r1_y1 = wall_top, mid_y - gap * 0.5
    l1, r1 = wall_span_at((r1_y0 + r1_y1) * 0.5)
    mid_x1 = cx + s * 0.035  # leve assimetria clássica de alvenaria
    bmd.rounded_rectangle([l1, r1_y0, mid_x1 - gap * 0.5, r1_y1], radius=brick_r, fill=255)
    bmd.rounded_rectangle([mid_x1 + gap * 0.5, r1_y0, r1, r1_y1], radius=brick_r, fill=255)

    # Fiada inferior: 3 tijolos (em 16px, 2 tijolos para leitura máxima)
    r2_y0, r2_y1 = mid_y + gap * 0.5, wall_bot
    l2, r2 = wall_span_at((r2_y0 + r2_y1) * 0.5)
    if small:
        mid_x2 = cx - s * 0.035
        bmd.rounded_rectangle([l2, r2_y0, mid_x2 - gap * 0.5, r2_y1], radius=brick_r, fill=255)
        bmd.rounded_rectangle([mid_x2 + gap * 0.5, r2_y0, r2, r2_y1], radius=brick_r, fill=255)
    else:
        total_w = r2 - l2
        t1 = l2 + total_w * 0.27
        t2 = l2 + total_w * 0.73
        bmd.rounded_rectangle([l2, r2_y0, t1 - gap * 0.5, r2_y1], radius=brick_r, fill=255)
        bmd.rounded_rectangle([t1 + gap * 0.5, r2_y0, t2 - gap * 0.5, r2_y1], radius=brick_r, fill=255)
        bmd.rounded_rectangle([t2 + gap * 0.5, r2_y0, r2, r2_y1], radius=brick_r, fill=255)

    # Gradiente azul elétrico nos tijolos (#38BDF8 -> #0284C7)
    brick_grad = make_vertical_gradient(s, s, (56, 189, 248), (2, 132, 199))
    img.paste(brick_grad, (0, 0), bricks_mask)

    # Chanfro sutil de brilho na aresta superior da fiada de cima
    highlight = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    hd = ImageDraw.Draw(highlight)
    hd.rounded_rectangle(
        [l1 + s * 0.01, r1_y0 + s * 0.008, mid_x1 - gap * 0.5 - s * 0.01, r1_y0 + s * 0.030],
        radius=max(1, int(s * 0.01)),
        fill=(224, 242, 254, 145),
    )
    hd.rounded_rectangle(
        [mid_x1 + gap * 0.5 + s * 0.01, r1_y0 + s * 0.008, r1 - s * 0.01, r1_y0 + s * 0.030],
        radius=max(1, int(s * 0.01)),
        fill=(224, 242, 254, 145),
    )
    hl_clipped = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    hl_clipped.paste(highlight, (0, 0), bricks_mask)
    img = Image.alpha_composite(img, hl_clipped)

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    for size in SIZES:
        icon = draw_icon(size)
        out_path = ICONS_DIR / f"icon-{size}.png"
        icon.save(out_path, format="PNG")
        print(f"Generated {out_path}")


if __name__ == "__main__":
    main()
