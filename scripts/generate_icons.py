#!/usr/bin/env python3
"""Gera ícones PNG (16, 32, 48, 128) para a extensão X-BubbleFilter usando Pillow."""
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

    # Fundo squircle escuro estilo X com borda sutil azul
    pad = int(s * 0.06)
    radius = int(s * 0.24)
    draw.rounded_rectangle(
        [pad, pad, s - pad, s - pad],
        radius=radius,
        fill=(15, 20, 25, 255),
        outline=(29, 155, 240, 140),
        width=max(2, int(s * 0.035)),
    )

    # Escudo estilizado (bolha de proteção)
    cx = s / 2
    top = s * 0.19
    mid_y = s * 0.50
    bottom = s * 0.83
    half_w = s * 0.29

    shield_points = [
        (cx, top),
        (cx + half_w, s * 0.30),
        (cx + half_w * 0.96, mid_y),
        (cx + half_w * 0.55, s * 0.70),
        (cx, bottom),
        (cx - half_w * 0.55, s * 0.70),
        (cx - half_w * 0.96, mid_y),
        (cx - half_w, s * 0.30),
    ]
    draw.polygon(shield_points, fill=(29, 155, 240, 255))

    # Camada interna do escudo para profundidade
    inner_scale = 0.76
    inner_points = [
        (cx + (px - cx) * inner_scale, s * 0.50 + (py - s * 0.50) * inner_scale)
        for px, py in shield_points
    ]
    draw.polygon(inner_points, fill=(18, 28, 38, 255))

    # Símbolo de funil / filtro dentro do escudo (3 barras horizontais decrescentes)
    bar_color = (231, 233, 234, 255)
    accent_color = (29, 155, 240, 255)
    stroke_h = max(3, int(s * 0.068))
    bar_specs = [
        (0.41, 0.31, bar_color),
        (0.51, 0.20, accent_color),
        (0.61, 0.095, bar_color),
    ]
    for y_ratio, hw_ratio, color in bar_specs:
        y = s * y_ratio
        hw = s * hw_ratio
        draw.rounded_rectangle(
            [cx - hw, y - stroke_h / 2, cx + hw, y + stroke_h / 2],
            radius=stroke_h // 2,
            fill=color,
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
