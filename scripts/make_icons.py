#!/usr/bin/env python3
"""Draw the home-screen icons (site/icon-180.png, site/icon-512.png). Runs during deploy."""
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), "..", "site")
GREEN, CREAM, MINT = (47, 111, 94), (246, 244, 239), (180, 214, 200)

for size in (180, 512):
    W = size * 4
    im = Image.new("RGB", (W, W), GREEN)
    d = ImageDraw.Draw(im)
    for i, y in enumerate((0.30, 0.50, 0.70)):
        cy, r, cx = int(W * y), int(W * 0.07), int(W * 0.28)
        if i < 2:
            d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=CREAM)
            d.line([(cx - r * 0.45, cy), (cx - r * 0.1, cy + r * 0.38), (cx + r * 0.5, cy - r * 0.4)],
                   fill=GREEN, width=max(2, int(W * 0.022)), joint="curve")
        else:
            d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=CREAM, width=max(2, int(W * 0.02)))
        h = int(W * 0.035)
        d.rounded_rectangle([int(W * 0.42), cy - h, int(W * (0.78 if i != 1 else 0.68)), cy + h], radius=h,
                            fill=CREAM if i == 2 else MINT)
    im.resize((size, size), Image.LANCZOS).save(os.path.join(OUT, f"icon-{size}.png"))
print("Icons drawn.")
