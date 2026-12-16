"""Regenerate the toolbar icons (icon16/32/48/128.png).

The PNGs ship in the release zip; they are not in git because the
push tooling here only handles UTF-8 files. Run this after cloning:
    python3 extension/icons/generate.py   (needs Pillow)
"""
from PIL import Image, ImageDraw
import pathlib

out = pathlib.Path(__file__).parent
for size in (16, 32, 48, 128):
    scale = 4
    s = size * scale
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    u = s / 128
    d.rounded_rectangle([4 * u, 4 * u, 124 * u, 124 * u], radius=24 * u,
                        fill=(79, 70, 229, 255))
    for y, x2 in [(44, 94), (66, 94), (88, 70)]:
        d.line([34 * u, y * u, x2 * u, y * u], fill=(255, 255, 255, 255),
               width=int(9 * u))
        for x in (34, x2):
            r = 4.5 * u
            d.ellipse([x * u - r, y * u - r, x * u + r, y * u + r],
                      fill=(255, 255, 255, 255))
    img.resize((size, size), Image.LANCZOS).save(out / f'icon{size}.png')
print('icons written to', out)
