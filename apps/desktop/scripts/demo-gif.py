"""Turns the frames of the capture `demo` scenario into docs/demo.gif.

Usage: python scripts/demo-gif.py <capture folder> <out.gif> [width]
"""
import json
import sys
from pathlib import Path

from PIL import Image

src, out = Path(sys.argv[1]), Path(sys.argv[2])
width = int(sys.argv[3]) if len(sys.argv) > 3 else 960
frames = json.loads((src / "frames.json").read_text())
images, durations = [], []
for f in frames:
    im = Image.open(src / "frames" / f["file"]).convert("RGB")
    im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    # One adaptive palette per frame: the UI has few colours, so 128 keep text crisp.
    images.append(im.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE))
    durations.append(f["ms"])
images[0].save(out, save_all=True, append_images=images[1:], duration=durations, loop=0, optimize=True, disposal=1)
print(f"{out}: {len(images)} frames, {out.stat().st_size / 1e6:.1f} MB")
