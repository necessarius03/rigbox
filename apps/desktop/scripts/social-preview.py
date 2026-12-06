"""Makes docs/social/preview.png, the 1280x640 image GitHub shows when the repository is shared.

Usage: python scripts/social-preview.py   (from apps/desktop; Windows fonts)
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[3]
W, H = 1280, 640
FONTS = Path("C:/Windows/Fonts")
bold = lambda s: ImageFont.truetype(str(FONTS / "segoeuib.ttf"), s)
semi = lambda s: ImageFont.truetype(str(FONTS / "seguisb.ttf"), s)
regular = lambda s: ImageFont.truetype(str(FONTS / "segoeui.ttf"), s)

# The same quiet backdrop as the demo.
grad = Image.linear_gradient("L").resize((W, H))
img = Image.composite(Image.new("RGB", (W, H), (204, 214, 234)), Image.new("RGB", (W, H), (232, 237, 247)), grad)

# The Library, as a window running off the right and bottom edges.
shot = Image.open(ROOT / "docs/screenshots/library.png").convert("RGB")
sw = 820
shot = shot.resize((sw, round(shot.height * sw / shot.width)), Image.LANCZOS)
x, y, r = 560, 150, 12
shadow = Image.new("L", (W, H), 0)
ImageDraw.Draw(shadow).rounded_rectangle((x, y + 14, x + sw + 40, y + shot.height + 40), r, fill=120)
img = Image.composite(Image.new("RGB", (W, H), (40, 48, 70)), img, shadow.filter(ImageFilter.GaussianBlur(26)))
mask = Image.new("L", shot.size, 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, shot.width - 1, shot.height + r), r, fill=255)
edge = Image.new("L", shot.size, 0)
ImageDraw.Draw(edge).rounded_rectangle((0, 0, shot.width - 1, shot.height + r), r, outline=255, width=1)
shot = Image.composite(Image.new("RGB", shot.size, (178, 182, 192)), shot, edge)
img.paste(shot, (x, y), mask)

d = ImageDraw.Draw(img)
icon = Image.open(ROOT / "apps/desktop/build/icons/256.png").convert("RGBA").resize((104, 104), Image.LANCZOS)
img.paste(icon, (72, 96), icon)
ink, muted = (29, 29, 31), (72, 78, 94)
d.text((72, 222), "Rigbox", font=bold(76), fill=ink)
lines = ["See, review and manage the", "skills and plugins of", "Claude Code and Codex."]
for i, line in enumerate(lines):
    d.text((74, 330 + i * 44), line, font=semi(32), fill=ink)
d.text((74, 486), "Review every file before you install.", font=regular(24), fill=muted)
d.text((74, 548), "Free and open source  ·  Windows, macOS, Linux", font=regular(21), fill=muted)

out = ROOT / "docs/social/preview.png"
img.save(out, optimize=True)
print(out, out.stat().st_size // 1024, "KB")
