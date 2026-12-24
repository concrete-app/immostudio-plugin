#!/usr/bin/env python3
"""Begradigt Fotos: python3 straighten.py FOTO --angle -1.2 [--out ORDNER]"""

from __future__ import annotations

import argparse
import math
from pathlib import Path

from PIL import Image, ImageOps


def straighten(img: Image.Image, angle_deg: float) -> Image.Image:
    """Dreht um angle_deg (positiv = gegen den Uhrzeigersinn) und beschneidet die Ecken."""
    w, h = img.size
    rot = img.rotate(angle_deg, resample=Image.BICUBIC, expand=False)
    t = math.radians(abs(angle_deg))
    s = math.cos(t) + math.sin(t) * max(w / h, h / w)
    cw, ch = w / s, h / s
    box = ((w - cw) / 2, (h - ch) / 2, (w + cw) / 2, (h + ch) / 2)
    return rot.crop(tuple(round(v) for v in box)).resize((w, h), Image.LANCZOS)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("file")
    ap.add_argument("--angle", type=float, required=True, help="Grad, positiv = gegen den Uhrzeigersinn")
    ap.add_argument("--out", default="immo-out")
    a = ap.parse_args()

    src = Path(a.file).expanduser()
    out = Path(a.out).expanduser()
    out.mkdir(parents=True, exist_ok=True)
    img = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
    target = out / f"{src.stem} - begradigt.jpg"
    straighten(img, a.angle).save(target, format="JPEG", quality=97)
    print(f"OK  {src.name} ({a.angle:+.2f}°) -> {target}")


if __name__ == "__main__":
    main()
