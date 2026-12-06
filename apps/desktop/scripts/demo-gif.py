"""Turns the frames of the capture `demo` scenario into docs/demo.gif, framed as a window on a backdrop.

Usage: python scripts/demo-gif.py <capture folder> <out.gif> [width] [win|mac]
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

src, out = Path(sys.argv[1]), Path(sys.argv[2])
width = int(sys.argv[3]) if len(sys.argv) > 3 else 960
frames = json.loads((src / "frames.json").read_text())

first = Image.open(src / "frames" / frames[0]["file"])
W, H = first.size
look = sys.argv[4] if len(sys.argv) > 4 else "win"
# Windows 11 rounds a window by 8 px, macOS by about 12.
PAD, RADIUS = 64, 8 if look == "win" else 12


def backdrop(size):
    """A quiet diagonal gradient, the window's shadow on it."""
    w, h = size
    top, bottom = (226, 232, 244), (204, 214, 234)
    grad = Image.linear_gradient("L").resize((w, h)).rotate(0)
    bg = Image.composite(Image.new("RGB", size, bottom), Image.new("RGB", size, top), grad)
    shadow = Image.new("L", size, 0)
    ImageDraw.Draw(shadow).rounded_rectangle((PAD, PAD + 14, PAD + W, PAD + H + 14), RADIUS, fill=110)
    shadow = shadow.filter(ImageFilter.GaussianBlur(22))
    return Image.composite(Image.new("RGB", size, (40, 48, 70)), bg, shadow)


size = (W + 2 * PAD, H + 2 * PAD)
base = backdrop(size)
mask = Image.new("L", (W, H), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, W - 1, H - 1), RADIUS, fill=255)
edge = Image.new("L", (W, H), 0)
ImageDraw.Draw(edge).rounded_rectangle((0, 0, W - 1, H - 1), RADIUS, outline=255, width=1)
scale = (width, round(size[1] * width / size[0]))


def framed(path):
    shot = Image.open(path).convert("RGB")
    # A hairline edge, as both systems draw around a window.
    shot = Image.composite(Image.new("RGB", (W, H), (178, 182, 192)), shot, edge)
    canvas = base.copy()
    canvas.paste(shot, (PAD, PAD), mask)
    return canvas.resize(scale, Image.LANCZOS)


images = [framed(src / "frames" / f["file"]) for f in frames]
# One palette for every frame, so unchanged parts stay identical and only what moves is stored.
# Built from every few frames plus blocks of the small but telling colours (traffic lights, the
# Claude mark, risk and diff tints), which a median cut over whole frames would drop.
KEEP = ["#ff5f57", "#febc2e", "#28c840", "#d97757", "#e8845f", "#c15f3c", "#0a66d8", "#2563eb", "#16a34a",
        "#dcfce7", "#fde8e8", "#b42318", "#fef3e2", "#b54708", "#e6f4ea", "#fff4e5", "#111111", "#ffffff"]
picks = images[:: max(1, len(images) // 12)]
small = [im.resize((scale[0] // 2, scale[1] // 2)) for im in picks]
sample = Image.new("RGB", (scale[0] // 2, scale[1] // 2 * len(small) + 80))
for i, im in enumerate(small):
    sample.paste(im, (0, scale[1] // 2 * i))
sw = sample.width // len(KEEP)
for i, c in enumerate(KEEP):
    ImageDraw.Draw(sample).rectangle((i * sw, sample.height - 80, (i + 1) * sw, sample.height), fill=c)
# A median cut for the rest, then the kept colours and a grey ramp (text and borders) added as they are.
cut = sample.quantize(colors=200, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).getpalette()[: 200 * 3]
extra = [c for h in KEEP for c in (int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16))]
greys = [v for g in range(0, 256, 7) for v in (g, g, g)]
palette = Image.new("P", (1, 1))
palette.putpalette((cut + extra + greys)[: 256 * 3])
gif = [im.quantize(palette=palette, dither=Image.Dither.NONE) for im in images]
gif[0].save(out, save_all=True, append_images=gif[1:], duration=[f["ms"] for f in frames], loop=0, optimize=False, disposal=1)
print(f"{out}: {len(gif)} frames, {out.stat().st_size / 1e6:.1f} MB")
