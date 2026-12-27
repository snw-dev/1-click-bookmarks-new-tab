"""Regenerate extension toolbar/store icons from the 1024px source artwork.

Usage: python scripts/make-icons.py path\\to\\source.webp
The source is cropped to its visible alpha bounds and centred in a transparent
square with a small margin, then resized to each Chrome icon size.
"""
from pathlib import Path
import sys

from PIL import Image
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SIZES = (16, 32, 48, 128)


def main(source_path: str) -> None:
    image = Image.open(source_path).convert("RGBA")
    alpha = np.array(image)[:, :, 3]
    ys, xs = np.where(alpha > 8)
    if len(xs) == 0:
        raise SystemExit("Source image has no visible pixels")
    box = (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)
    content = image.crop(box)

    side = int(round(max(content.size) * 1.10))
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    offset = ((side - content.width) // 2, (side - content.height) // 2)
    canvas.alpha_composite(content, offset)

    out_dir = ROOT / "icons"
    for size in SIZES:
        target = out_dir / f"icon-{size}.png"
        canvas.resize((size, size), Image.Resampling.LANCZOS).save(target, optimize=True)
        print(f"wrote {target}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python scripts/make-icons.py <source-image>")
    main(sys.argv[1])
