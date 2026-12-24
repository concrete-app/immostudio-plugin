#!/usr/bin/env python3
"""Immo Bilder Studio — Kommandozeile für das Plugin.

Nutzt denselben Code wie die lokale UI (app/server.py), es gibt keine Kopie der Logik.

  python3 immo.py check
  python3 immo.py prompt [--mode standard|ausgeraeumt]
  python3 immo.py stage  FOTO... [--mode standard|ausgeraeumt] [--out ORDNER]
  python3 immo.py edit   FOTO "entferne die Lampe" [--x 0.4 --y 0.3] [--out ORDNER]
  python3 immo.py straighten FOTO --angle -1.5 [--out ORDNER]
  python3 immo.py ui     [--port 8766]

Die KI-Bearbeitung läuft über das Codex CLI (codex login), ohne API-Key.
"""

from __future__ import annotations

import argparse
import base64
import math
import os
import sys
from io import BytesIO
from pathlib import Path

APP = Path(__file__).resolve().parent.parent / "app"
sys.path.insert(0, str(APP))

from PIL import Image, ImageOps  # noqa: E402

EXTS = {".jpg", ".jpeg", ".png", ".webp"}


def _server():
    import server  # app/server.py

    return server


def _outdir(arg: str | None) -> Path:
    d = Path(arg or "immo-out").expanduser()
    d.mkdir(parents=True, exist_ok=True)
    return d


def _save(result: dict, out: Path) -> Path:
    target = out / Path(result["filename"]).name
    n = 2
    while target.exists():
        target = out / f"{target.stem} ({n}){target.suffix}"
        n += 1
    target.write_bytes(base64.b64decode(result["image_base64"]))
    return target


def cmd_check(_: argparse.Namespace) -> int:
    s = _server()
    exe = s.codex_bin()
    ready = s.codex_logged_in()
    print(f"Codex CLI:   {exe or 'FEHLT'}")
    print(f"Anmeldung:   {'ok' if ready else 'FEHLT'}")
    if not ready:
        print("\nEinrichten:  npm install -g @openai/codex  &&  codex login")
        return 1
    return 0


def cmd_prompt(a: argparse.Namespace) -> int:
    from prompts import prompt_for_mode

    print(prompt_for_mode(a.mode))
    return 0


def cmd_stage(a: argparse.Namespace) -> int:
    s = _server()
    out = _outdir(a.out)
    failed = 0
    for f in a.files:
        p = Path(f).expanduser()
        if not p.is_file() or p.suffix.lower() not in EXTS:
            print(f"ÜBERSPRUNGEN (kein Bild): {p}", file=sys.stderr)
            failed += 1
            continue
        res = s.stage_image(p.read_bytes(), "image/jpeg", p.name, a.mode)
        if res.get("ok"):
            print(f"OK  {p.name} -> {_save(res, out)}")
        else:
            print(f"FEHLER {p.name}: {res.get('error')}", file=sys.stderr)
            failed += 1
    return 1 if failed else 0


def cmd_edit(a: argparse.Namespace) -> int:
    s = _server()
    p = Path(a.file).expanduser()
    if not p.is_file():
        print(f"Datei fehlt: {p}", file=sys.stderr)
        return 1
    res = s.edit_image_point(p.read_bytes(), "image/jpeg", p.name, a.prompt, a.x, a.y)
    if not res.get("ok"):
        print(f"FEHLER: {res.get('error')}", file=sys.stderr)
        return 1
    print(f"OK  {p.name} -> {_save(res, _outdir(a.out))}")
    return 0


def straighten(img: Image.Image, angle_deg: float) -> Image.Image:
    """Dreht um angle_deg (positiv = gegen den Uhrzeigersinn) und beschneidet die Ecken."""
    w, h = img.size
    rot = img.rotate(angle_deg, resample=Image.BICUBIC, expand=False)
    t = math.radians(abs(angle_deg))
    s = math.cos(t) + math.sin(t) * max(w / h, h / w)
    cw, ch = w / s, h / s
    box = ((w - cw) / 2, (h - ch) / 2, (w + cw) / 2, (h + ch) / 2)
    return rot.crop(tuple(round(v) for v in box)).resize((w, h), Image.LANCZOS)


def cmd_straighten(a: argparse.Namespace) -> int:
    p = Path(a.file).expanduser()
    if not p.is_file():
        print(f"Datei fehlt: {p}", file=sys.stderr)
        return 1
    img = ImageOps.exif_transpose(Image.open(p)).convert("RGB")
    out = straighten(img, a.angle)
    target = _outdir(a.out) / f"{p.stem} - begradigt.jpg"
    buf = BytesIO()
    out.save(buf, format="JPEG", quality=97)
    target.write_bytes(buf.getvalue())
    print(f"OK  {p.name} ({a.angle:+.2f}°) -> {target}")
    return 0


def cmd_ui(a: argparse.Namespace) -> int:
    os.environ["PORT"] = str(a.port)
    s = _server()
    s.PORT = a.port
    s.main()
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("check", help="Codex und Anmeldung prüfen").set_defaults(fn=cmd_check)

    pr = sub.add_parser("prompt", help="Bearbeitungs-Prompt ausgeben (für eingebautes image_gen)")
    pr.add_argument("--mode", default="standard", choices=["standard", "ausgeraeumt"])
    pr.set_defaults(fn=cmd_prompt)

    st = sub.add_parser("stage", help="Fotos aufräumen (KI)")
    st.add_argument("files", nargs="+")
    st.add_argument("--mode", default="standard", choices=["standard", "ausgeraeumt"])
    st.add_argument("--out")
    st.set_defaults(fn=cmd_stage)

    ed = sub.add_parser("edit", help="Eine gezielte Änderung (z. B. Lampe entfernen)")
    ed.add_argument("file")
    ed.add_argument("prompt")
    ed.add_argument("--x", type=float, help="Klickposition 0–1 von links")
    ed.add_argument("--y", type=float, help="Klickposition 0–1 von oben")
    ed.add_argument("--out")
    ed.set_defaults(fn=cmd_edit)

    sg = sub.add_parser("straighten", help="Neigung korrigieren (ohne KI, kostenlos)")
    sg.add_argument("file")
    sg.add_argument("--angle", type=float, required=True, help="Grad, positiv = gegen den Uhrzeigersinn")
    sg.add_argument("--out")
    sg.set_defaults(fn=cmd_straighten)

    ui = sub.add_parser("ui", help="Lokale UI starten")
    ui.add_argument("--port", type=int, default=8766)
    ui.set_defaults(fn=cmd_ui)

    a = ap.parse_args()
    return a.fn(a)


if __name__ == "__main__":
    raise SystemExit(main())
