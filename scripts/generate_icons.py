#!/usr/bin/env python3
"""Gera ícones PNG (16, 32, 48, 128) para a extensão XitterWall usando Pillow."""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "src" / "icons"
SIZES = [16, 32, 48, 128]


def draw_icon(size: int) -> Image.Image:
    # Render em 4x para anti-aliasing suave
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Fundo squircle obsidian (#0B0F17) com borda sutil azul elétrica
    pad = max(2, int(s * 0.05))
    radius = int(s * 0.24)
    draw.rounded_rectangle(
        [pad, pad, s - pad, s - pad],
        radius=radius,
        fill=(11, 15, 23, 255),
        outline=(29, 155, 240, 115),
        width=max(2, int(s * 0.032)),
    )

    # Aura interna sutil no topo (sensação de profundidade)
    inner_pad = int(s * 0.10)
    draw.rounded_rectangle(
        [inner_pad, inner_pad, s - inner_pad, s - inner_pad],
        radius=int(s * 0.19),
        fill=(16, 22, 34, 255),
    )

    # Emblema muralha/escudo facetado XitterWall
    cx = s / 2
    top = s * 0.17
    mid_y = s * 0.49
    bottom = s * 0.84
    half_w = s * 0.30

    outer_shield = [
        (cx, top),
        (cx + half_w, s * 0.28),
        (cx + half_w * 0.96, mid_y),
        (cx + half_w * 0.56, s * 0.70),
        (cx, bottom),
        (cx - half_w * 0.56, s * 0.70),
        (cx - half_w * 0.96, mid_y),
        (cx - half_w, s * 0.28),
    ]
    draw.polygon(outer_shield, fill=(29, 155, 240, 255))

    # Faceta direita levemente mais brilhante para dar volume geométrico
    right_facet = [
        (cx, top),
        (cx + half_w, s * 0.28),
        (cx + half_w * 0.96, mid_y),
        (cx + half_w * 0.56, s * 0.70),
        (cx, bottom),
    ]
    draw.polygon(right_facet, fill=(56, 189, 248, 255))

    # Núcleo escuro do escudo
    inner_scale = 0.75
    inner_shield = [
        (cx + (px - cx) * inner_scale, s * 0.50 + (py - s * 0.50) * inner_scale)
        for px, py in outer_shield
    ]
    draw.polygon(inner_shield, fill=(11, 15, 23, 255))

    # "X" estilizado no centro (representando o feed) atravessado por uma barra-muralha azul
    x_span = s * 0.145
    x_cy = s * 0.495
    x_thick = max(3, int(s * 0.068))
    draw.line(
        [(cx - x_span, x_cy - x_span), (cx + x_span, x_cy + x_span)],
        fill=(226, 232, 240, 255),
        width=x_thick,
    )
    draw.line(
        [(cx + x_span, x_cy - x_span), (cx - x_span, x_cy + x_span)],
        fill=(226, 232, 240, 255),
        width=x_thick,
    )

    # Muralha horizontal / barreira de proteção na base do X
    wall_h = max(3, int(s * 0.060))
    wall_w = s * 0.22
    draw.rounded_rectangle(
        [cx - wall_w, x_cy - wall_h * 0.55, cx + wall_w, x_cy + wall_h * 0.55],
        radius=wall_h // 2,
        fill=(29, 155, 240, 255),
    )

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
