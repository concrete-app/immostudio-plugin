#!/usr/bin/env python3
"""
Immo Bilder Studio — lokale Mehrfach-Aufbereitung von Wohnungsfotos.

Usage:
  1. Codex CLI installieren und mit ChatGPT anmelden:  codex login
  2. python3 server.py
  3. http://127.0.0.1:8766/ öffnen
"""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
import tempfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

from PIL import Image, ImageOps

from prompts import (
    IMMO_STAGING_MODE_AUSGERAEUMT,
    IMMO_STAGING_MODE_STANDARD,
    edited_filename,
    prompt_for_mode,
)

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"

MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB raw base64 payload budget
CODEX_TIMEOUT = max(60, int(os.environ.get("IMMO_CODEX_TIMEOUT", "600")))

PORT = int(os.environ.get("PORT", "8766"))
# Bildgenerierung: das eingebaute image_gen von Codex (ChatGPT-Login, kein API-Key).
IMAGE_MODEL = "codex-image_gen"
# Longest-side cap before edits. Vision/name uses its own lower cap.
COMPRESS_MAX_PX = max(512, int(os.environ.get("IMMO_COMPRESS_MAX_PX", "2560")))
# JPEG encode quality for model input / downloadable output (1–95+ typical).
JPEG_QUALITY_IN = max(70, min(98, int(os.environ.get("IMMO_JPEG_QUALITY_IN", "95"))))
JPEG_QUALITY_OUT = max(70, min(98, int(os.environ.get("IMMO_JPEG_QUALITY_OUT", "97"))))

# Room keys for auto-rename of uploads (exposé-style filenames)
ROOM_LABELS: dict[str, str] = {
    "wohnzimmer": "Wohnzimmer",
    "esszimmer": "Esszimmer",
    "kueche": "Küche",
    "badzimmer": "Badzimmer",
    "wc": "WC",
    "schlafzimmer": "Schlafzimmer",
    "kinderzimmer": "Kinderzimmer",
    "buero": "Büro",
    "arbeitszimmer": "Arbeitszimmer",
    "flur": "Flur",
    "diele": "Diele",
    "eingang": "Eingang",
    "garderobe": "Garderobe",
    "balkon": "Balkon",
    "terrasse": "Terrasse",
    "garten": "Garten",
    "aussenansicht": "Aussenansicht",
    "fassade": "Fassade",
    "treppenhaus": "Treppenhaus",
    "keller": "Keller",
    "garage": "Garage",
    "abstellraum": "Abstellraum",
    "waschraum": "Waschraum",
    "hobbyraum": "Hobbyraum",
    "dachboden": "Dachboden",
    "speisekammer": "Speisekammer",
    "hauswirtschaftsraum": "Hauswirtschaftsraum",
    "fitness": "Fitness",
    "pool": "Pool",
    "sonstiges": "Sonstiges",
}

ROOM_ALIASES: dict[str, str] = {
    "wohnzimmer": "wohnzimmer",
    "wohnraum": "wohnzimmer",
    "stube": "wohnzimmer",
    "living": "wohnzimmer",
    "livingroom": "wohnzimmer",
    "esszimmer": "esszimmer",
    "essen": "esszimmer",
    "dining": "esszimmer",
    "kueche": "kueche",
    "küche": "kueche",
    "kitchen": "kueche",
    "kochbereich": "kueche",
    "badzimmer": "badzimmer",
    "badezimmer": "badzimmer",
    "bad": "badzimmer",
    "bathroom": "badzimmer",
    "dusche": "badzimmer",
    "duschbad": "badzimmer",
    "badewanne": "badzimmer",
    "wc": "wc",
    "toilette": "wc",
    "gaeste-wc": "wc",
    "gastewc": "wc",
    "schlafzimmer": "schlafzimmer",
    "schlaf": "schlafzimmer",
    "bedroom": "schlafzimmer",
    "elternschlafzimmer": "schlafzimmer",
    "kinderzimmer": "kinderzimmer",
    "kinder": "kinderzimmer",
    "kids": "kinderzimmer",
    "buero": "buero",
    "büro": "buero",
    "office": "buero",
    "homeoffice": "buero",
    "arbeitszimmer": "arbeitszimmer",
    "arbeitsraum": "arbeitszimmer",
    "flur": "flur",
    "gang": "flur",
    "korridor": "flur",
    "diele": "diele",
    "eingang": "eingang",
    "eingangsbereich": "eingang",
    "hausflur": "eingang",
    "garderobe": "garderobe",
    "balkon": "balkon",
    "loggia": "balkon",
    "terrasse": "terrasse",
    "garten": "garten",
    "aussenansicht": "aussenansicht",
    "aussen": "aussenansicht",
    "aussenaufnahme": "aussenansicht",
    "haus": "aussenansicht",
    "fassade": "fassade",
    "front": "fassade",
    "treppenhaus": "treppenhaus",
    "treppe": "treppenhaus",
    "keller": "keller",
    "garage": "garage",
    "tiefgarage": "garage",
    "parkplatz": "garage",
    "abstellraum": "abstellraum",
    "lager": "abstellraum",
    "waschraum": "waschraum",
    "waschküche": "waschraum",
    "hobbyraum": "hobbyraum",
    "dachboden": "dachboden",
    "estrich": "dachboden",
    "speisekammer": "speisekammer",
    "pantry": "speisekammer",
    "hauswirtschaftsraum": "hauswirtschaftsraum",
    "hwr": "hauswirtschaftsraum",
    "fitness": "fitness",
    "gym": "fitness",
    "pool": "pool",
    "schwimmbad": "pool",
    "sonstiges": "sonstiges",
    "andere": "sonstiges",
    "unbekannt": "sonstiges",
}

ROOM_KEYS_LIST = ", ".join(sorted(ROOM_LABELS.keys()))

NAME_ANALYSIS_PROMPT = (
    "Du klassifizierst Schweizer Immobilien-Exposé-Fotos nach RAUMTYP.\n"
    "Antworte NUR mit genau EINEM Raum-Schlüssel aus dieser Liste "
    f"(kleingeschrieben, ein Wort):\n{ROOM_KEYS_LIST}\n\n"
    "Regeln:\n"
    "- Nur der Schlüssel, kein anderer Text, keine Nummer, keine Endung\n"
    "- Wähle den Haupt-Raum (nicht Möbel-Details)\n"
    "- Bad / Dusche / Wanne → badzimmer\n"
    "- Toilette allein → wc\n"
    "- Aussenansicht des Hauses → aussenansicht\n"
    "- Unklar → sonstiges"
)


def codex_bin() -> str | None:
    return shutil.which(os.environ.get("CODEX_BIN", "codex"))


def codex_logged_in() -> bool:
    exe = codex_bin()
    if not exe:
        return False
    try:
        return subprocess.run(
            [exe, "login", "status"], env=codex_env(), capture_output=True,
            stdin=subprocess.DEVNULL, timeout=30,
        ).returncode == 0
    except Exception:
        return False


def codex_env() -> dict[str, str]:
    """Ohne API-Keys, damit immer über das ChatGPT-Login abgerechnet wird."""
    env = dict(os.environ)
    for key in ("OPENAI_API_KEY", "CODEX_API_KEY"):
        env.pop(key, None)
    return env


def run_codex(prompt: str, image_bytes: bytes, workdir: str) -> tuple[str, str, str | None]:
    """Startet `codex exec` mit einem Bild. Gibt (thread_id, antwort, fehler) zurück."""
    exe = codex_bin()
    if not exe:
        return "", "", "Codex CLI nicht gefunden. Installieren und «codex login» ausführen."
    source = Path(workdir) / "input.jpg"
    source.write_bytes(image_bytes)
    cmd = [
        exe, "exec", "--json", "--skip-git-repo-check", "--ignore-user-config",
        "--sandbox", "read-only", "--disable", "shell_tool",
        "-C", workdir, f"--image={source}", "-",
    ]
    try:
        proc = subprocess.run(
            cmd, input=prompt, env=codex_env(), capture_output=True,
            text=True, encoding="utf-8", errors="replace", timeout=CODEX_TIMEOUT,
        )
    except subprocess.TimeoutExpired:
        return "", "", f"Codex hat nach {CODEX_TIMEOUT} s nicht geantwortet."
    except OSError as exc:
        return "", "", f"Codex liess sich nicht starten: {exc}"

    thread_id, answer, error = "", "", ""
    for line in proc.stdout.splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        kind = event.get("type")
        if kind == "thread.started":
            thread_id = str(event.get("thread_id") or "")
        elif kind == "item.completed":
            item = event.get("item") or {}
            if item.get("type") == "agent_message":
                answer = str(item.get("text") or "")
        elif kind in ("error", "turn.failed"):
            error = str(event.get("message") or (event.get("error") or {}).get("message") or "")
    if proc.returncode != 0:
        detail = error or proc.stderr.strip()[-500:] or f"Exit-Code {proc.returncode}"
        return thread_id, answer, f"Codex-Fehler: {detail}"
    return thread_id, answer, None


def normalize_room_key(raw: str) -> str:
    """Map free model text → canonical room key."""
    s = (raw or "").strip().lower()
    s = s.strip("`\"' \t\n\r.,;:")
    s = s.splitlines()[0] if s else ""
    s = re.sub(r"\.(jpe?g|png|webp|heic|heif)$", "", s, flags=re.I)
    for a, b in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        s = s.replace(a, b)
    s = re.sub(r"[^a-z0-9]+", "", s)
    if s in ROOM_LABELS:
        return s
    if s in ROOM_ALIASES:
        return ROOM_ALIASES[s]
    for alias, key in sorted(ROOM_ALIASES.items(), key=lambda x: -len(x[0])):
        if alias and alias in s:
            return key
    return "sonstiges"


def call_vision_room(
    image_bytes: bytes,
    mime_type: str,
) -> tuple[str | None, str | None]:
    """Analyze image → room key. Returns (room_key, error)."""
    try:
        compressed, _ = compress_for_model(image_bytes, max_px=1280, quality=88)
    except Exception:
        compressed = image_bytes

    with tempfile.TemporaryDirectory(prefix="immo-") as workdir:
        _, answer, err = run_codex(NAME_ANALYSIS_PROMPT, compressed, workdir)
    if err:
        return None, err
    if not answer.strip():
        return None, "Codex lieferte keinen Raumnamen."
    return normalize_room_key(answer), None


def analyze_image_name(
    image_bytes: bytes,
    mime_type: str,
    original_filename: str = "",
) -> dict[str, Any]:
    """Classify room; client assigns Badzimmer / Badzimmer 2 numbering."""
    room_key, err = call_vision_room(image_bytes, mime_type)
    if err or not room_key:
        return {"ok": False, "error": err or "Kein Raum"}
    room_key = room_key if room_key in ROOM_LABELS else "sonstiges"
    label = ROOM_LABELS[room_key]
    ext = ".jpg"
    orig = (original_filename or "").strip()
    if orig:
        _, oext = os.path.splitext(orig)
        if oext.lower() in (".jpg", ".jpeg", ".png", ".webp"):
            ext = oext.lower() if oext.lower() != ".jpeg" else ".jpg"
    return {
        "ok": True,
        "room_key": room_key,
        "room_label": label,
        "stem": label,
        "filename": f"{label}{ext}",
        "original_filename": orig or None,
        "model": "codex",
    }




def compress_for_model(
    img_bytes: bytes,
    max_px: int | None = None,
    quality: int | None = None,
) -> tuple[bytes, str]:
    """Downscale + EXIF orientation (critical for phone photos)."""
    if max_px is None:
        max_px = COMPRESS_MAX_PX
    if quality is None:
        quality = JPEG_QUALITY_IN
    try:
        img = Image.open(BytesIO(img_bytes))
        img = ImageOps.exif_transpose(img)
        img = img.convert("RGB")
        img.thumbnail((max_px, max_px), Image.LANCZOS)
        buf = BytesIO()
        img.save(buf, format="JPEG", quality=quality, optimize=True)
        return buf.getvalue(), "image/jpeg"
    except Exception:
        try:
            img = Image.open(BytesIO(img_bytes))
            img = ImageOps.exif_transpose(img)
            buf = BytesIO()
            img.save(buf, format="JPEG", quality=min(88, quality), optimize=True)
            return buf.getvalue(), "image/jpeg"
        except Exception:
            return img_bytes, "image/jpeg"


def image_data_uri(image_bytes: bytes, mime_type: str) -> str:
    b64 = base64.b64encode(image_bytes).decode("utf-8")
    return f"data:{mime_type};base64,{b64}"


def call_codex_image(
    image_bytes: bytes,
    instructions: str,
) -> tuple[bytes | None, str | None]:
    """Bearbeitet ein Foto mit dem eingebauten image_gen von Codex."""
    prompt = (
        "$imagegen Edit the attached photograph with the built-in image_gen tool. "
        "Use the attached image as the edit target and keep its aspect ratio and framing. "
        "Make exactly one image. Never use an API key or a CLI fallback, do not write or "
        "copy any files. Editing instructions:\n\n" + instructions
    )
    codex_home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    with tempfile.TemporaryDirectory(prefix="immo-") as workdir:
        thread_id, answer, err = run_codex(prompt, image_bytes, workdir)
    if err:
        return None, err
    # image_gen legt das Ergebnis unter generated_images/<thread_id>/ ab
    if re.fullmatch(r"[A-Za-z0-9_-]+", thread_id):
        folder = codex_home / "generated_images" / thread_id
        images = [
            f for f in folder.glob("*")
            if f.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp")
        ]
        if images:
            return max(images, key=lambda f: f.stat().st_mtime).read_bytes(), None
    return None, "Codex hat kein Bild erzeugt. " + answer.strip()[:300]


def normalize_to_jpeg(out_bytes: bytes) -> tuple[bytes, str]:
    try:
        img = Image.open(BytesIO(out_bytes))
        img = ImageOps.exif_transpose(img)
        if img.mode not in ("RGB", "L"):
            img = img.convert("RGB")
        elif img.mode == "L":
            img = img.convert("RGB")
        buf = BytesIO()
        img.save(buf, format="JPEG", quality=JPEG_QUALITY_OUT, optimize=True)
        return buf.getvalue(), "image/jpeg"
    except Exception:
        return out_bytes, "image/jpeg"


def draw_click_marker(
    image_bytes: bytes,
    mime_type: str,
    x_norm: float,
    y_norm: float,
) -> tuple[bytes, str]:
    """Draw a bright red target at normalized click (0–1) so the model sees the point."""
    try:
        img = Image.open(BytesIO(image_bytes))
        img = ImageOps.exif_transpose(img)
        img = img.convert("RGB")
        from PIL import ImageDraw

        draw = ImageDraw.Draw(img)
        w, h = img.size
        cx = int(max(0.0, min(1.0, float(x_norm))) * (w - 1))
        cy = int(max(0.0, min(1.0, float(y_norm))) * (h - 1))
        r = max(10, int(min(w, h) * 0.028))
        # Outer ring + crosshair (high contrast)
        for expand, width in ((0, 4), (4, 2)):
            rr = r + expand
            draw.ellipse(
                [cx - rr, cy - rr, cx + rr, cy + rr],
                outline=(255, 30, 30),
                width=width,
            )
        arm = int(r * 1.6)
        draw.line([(cx - arm, cy), (cx + arm, cy)], fill=(255, 30, 30), width=3)
        draw.line([(cx, cy - arm), (cx, cy + arm)], fill=(255, 30, 30), width=3)
        draw.ellipse([cx - 3, cy - 3, cx + 3, cy + 3], fill=(255, 255, 0))
        buf = BytesIO()
        img.save(buf, format="JPEG", quality=JPEG_QUALITY_IN, optimize=True)
        return buf.getvalue(), "image/jpeg"
    except Exception:
        return image_bytes, mime_type


def build_point_edit_prompt(
    user_prompt: str,
    x_norm: float | None,
    y_norm: float | None,
) -> str:
    instruction = (user_prompt or "").strip()
    if not instruction:
        instruction = "Remove the object under the red marker."

    loc = ""
    if x_norm is not None and y_norm is not None:
        pct_x = max(0.0, min(1.0, float(x_norm))) * 100.0
        pct_y = max(0.0, min(1.0, float(y_norm))) * 100.0
        loc = (
            f"The user clicked at about {pct_x:.0f}% from the left and "
            f"{pct_y:.0f}% from the top of the image. "
            "A bright red circle/crosshair marks that exact spot. "
        )

    return (
        "You are editing a professional real-estate photograph. "
        + loc
        + f"USER REQUEST: {instruction} "
        "Apply ONLY this change at or around the marked location. "
        "Completely remove any red circle, crosshair, yellow dot or edit marker from the output — "
        "they are not part of the room. "
        "Keep everything else photorealistic and unchanged: room geometry, perspective, "
        "camera angle, lighting, materials, colors, floors, walls, and all other objects. "
        "Do not redesign the room. No watermarks, no text overlays, no new furniture unless asked."
    )


def stage_image(
    image_bytes: bytes,
    mime_type: str,
    filename: str,
    mode: str,
) -> dict[str, Any]:
    mode_norm = (mode or IMMO_STAGING_MODE_STANDARD).strip().lower()
    if mode_norm in ("ausgeraeumt", "ausgeräumt", "leer", "empty"):
        mode_norm = IMMO_STAGING_MODE_AUSGERAEUMT
    else:
        mode_norm = IMMO_STAGING_MODE_STANDARD

    try:
        compressed, c_mime = compress_for_model(image_bytes)
    except Exception as exc:
        return {"ok": False, "error": f"Vorbereitung fehlgeschlagen: {exc}"}

    prompt = prompt_for_mode(mode_norm)
    out_bytes, err = call_codex_image(compressed, prompt)
    if err or not out_bytes:
        return {"ok": False, "error": err or "Unbekannter Fehler"}

    out_bytes, out_mime = normalize_to_jpeg(out_bytes)

    out_name = edited_filename(filename or "bild.jpg", mode_norm)
    if not out_name.lower().endswith((".jpg", ".jpeg")):
        stem, _ = os.path.splitext(out_name)
        out_name = f"{stem}.jpg"

    return {
        "ok": True,
        "filename": out_name,
        "mime_type": out_mime,
        "image_base64": base64.b64encode(out_bytes).decode("utf-8"),
        "mode": mode_norm,
    }


def edit_image_point(
    image_bytes: bytes,
    mime_type: str,
    filename: str,
    user_prompt: str,
    x_norm: float | None,
    y_norm: float | None,
) -> dict[str, Any]:
    """Point-and-edit: optional click marker + free-text delete/change request."""
    instruction = (user_prompt or "").strip()
    if not instruction:
        return {"ok": False, "error": "Bitte eine Anweisung eingeben (z.B. «entferne die Lampe»)."}
    if len(instruction) > 800:
        return {"ok": False, "error": "Anweisung zu lang (max. 800 Zeichen)."}

    try:
        compressed, c_mime = compress_for_model(image_bytes)
    except Exception as exc:
        return {"ok": False, "error": f"Vorbereitung fehlgeschlagen: {exc}"}

    marked = compressed
    if x_norm is not None and y_norm is not None:
        marked, _ = draw_click_marker(compressed, c_mime, x_norm, y_norm)

    prompt = build_point_edit_prompt(instruction, x_norm, y_norm)
    out_bytes, err = call_codex_image(marked, prompt)
    if err or not out_bytes:
        return {"ok": False, "error": err or "Unbekannter Fehler"}

    out_bytes, out_mime = normalize_to_jpeg(out_bytes)
    stem, ext = os.path.splitext(os.path.basename(filename or "bild.jpg"))
    stem = stem or "bild"
    if not ext.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
        ext = ".jpg"
    out_name = f"{stem} - edit.jpg"

    return {
        "ok": True,
        "filename": out_name,
        "mime_type": out_mime,
        "image_base64": base64.b64encode(out_bytes).decode("utf-8"),
        "mode": "point-edit",
        "prompt": instruction,
    }


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(STATIC), **kwargs)

    def log_message(self, fmt: str, *args: Any) -> None:
        sys_stderr = __import__("sys").stderr
        print(f"[immo] {self.address_string()} {fmt % args}", file=sys_stderr)

    def _local_request(self) -> bool:
        """Weist fremde Webseiten ab (CSRF, DNS-Rebinding)."""
        host = self.headers.get("Host") or ""
        name = host.rsplit(":", 1)[0]
        allowed = {"127.0.0.1", "localhost", os.environ.get("HOST", "127.0.0.1")}
        origin = self.headers.get("Origin")
        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        return (
            name in allowed
            and origin in (None, f"http://{host}")
            and ctype == "application/json"
        )

    def _json(self, code: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = unquote(parsed.path or "/")

        if path in ("/", "/index.html"):
            index = STATIC / "index.html"
            if not index.is_file():
                self.send_error(404, "index.html missing")
                return
            data = index.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(data)
            return

        if path == "/api/health":
            self._json(
                200,
                {
                    "ok": True,
                    "model": IMAGE_MODEL,
                    "compress_max_px": COMPRESS_MAX_PX,
                    "jpeg_quality_in": JPEG_QUALITY_IN,
                    "jpeg_quality_out": JPEG_QUALITY_OUT,
                    "codex_ready": codex_logged_in(),
                },
            )
            return

        # Strip leading slash for SimpleHTTPRequestHandler static files
        if path.startswith("/static/"):
            self.path = path[len("/static") :] or "/"
        super().do_GET()

    def _read_json_body(self) -> tuple[dict[str, Any] | None, str | None]:
        length = int(self.headers.get("Content-Length") or "0")
        if length <= 0:
            return None, "Leerer Body"
        if length > MAX_UPLOAD_BYTES:
            return None, "Bild zu gross (max ~25 MB)"
        try:
            body = self.rfile.read(length)
            payload = json.loads(body.decode("utf-8"))
        except Exception as exc:
            return None, f"JSON ungültig: {exc}"
        if not isinstance(payload, dict):
            return None, "JSON-Objekt erwartet"
        return payload, None

    def _decode_image_payload(
        self, payload: dict[str, Any]
    ) -> tuple[bytes | None, str, str | None]:
        b64 = payload.get("image_base64") or payload.get("image") or ""
        if not isinstance(b64, str) or not b64.strip():
            return None, "image/jpeg", "image_base64 fehlt"

        raw_b64 = b64.strip()
        mime_from_data = None
        if raw_b64.startswith("data:") and "," in raw_b64:
            header, raw_b64 = raw_b64.split(",", 1)
            mime_from_data = "image/jpeg"
            if ";base64" in header and header.startswith("data:"):
                mime_from_data = header[5:].split(";")[0] or "image/jpeg"

        try:
            image_bytes = base64.b64decode(raw_b64)
        except Exception as exc:
            return None, "image/jpeg", f"Base64 ungültig: {exc}"
        if not image_bytes:
            return None, "image/jpeg", "Leeres Bild"

        mime = (
            payload.get("mime_type")
            or payload.get("mimeType")
            or mime_from_data
            or "image/jpeg"
        )
        return image_bytes, str(mime), None

    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")

        if path not in ("/api/stage", "/api/edit", "/api/analyze-name"):
            self._json(404, {"ok": False, "error": "Not found"})
            return
        if not self._local_request():
            self._json(403, {"ok": False, "error": "Anfrage nicht erlaubt"})
            return

        payload, err = self._read_json_body()
        if err or payload is None:
            code = 413 if err and "gross" in err else 400
            self._json(code, {"ok": False, "error": err or "Bad request"})
            return

        image_bytes, mime, img_err = self._decode_image_payload(payload)
        if img_err or not image_bytes:
            self._json(400, {"ok": False, "error": img_err or "Bild fehlt"})
            return

        filename = str(payload.get("filename") or payload.get("name") or "bild.jpg")

        if path == "/api/stage":
            mode = str(payload.get("mode") or IMMO_STAGING_MODE_STANDARD)
            result = stage_image(image_bytes, mime, filename, mode)
            self._json(200 if result.get("ok") else 502, result)
            return

        if path == "/api/analyze-name":
            result = analyze_image_name(image_bytes, mime, filename)
            self._json(200 if result.get("ok") else 502, result)
            return

        # /api/edit — point-and-edit with free-text instruction
        user_prompt = str(payload.get("prompt") or payload.get("instruction") or "")
        x_norm = payload.get("x")
        y_norm = payload.get("y")
        try:
            x_val = float(x_norm) if x_norm is not None else None
            y_val = float(y_norm) if y_norm is not None else None
        except (TypeError, ValueError):
            x_val, y_val = None, None

        result = edit_image_point(
            image_bytes, mime, filename, user_prompt, x_val, y_val
        )
        self._json(200 if result.get("ok") else 502, result)


def main() -> None:
    if not codex_logged_in():
        print(
            "WARNUNG: Codex CLI fehlt oder ist nicht angemeldet (codex login).",
            flush=True,
        )

    # Plugin: immer nur lokal (127.0.0.1), ausser HOST ist ausdrücklich gesetzt
    host = os.environ.get("HOST", "127.0.0.1")

    httpd = ThreadingHTTPServer((host, PORT), Handler)
    print(f"Immo Bilder Studio → http://{host}:{PORT}/", flush=True)
    print(f"Modell: {IMAGE_MODEL}", flush=True)
    print(
        f"Qualität: max_px={COMPRESS_MAX_PX} jpeg_in={JPEG_QUALITY_IN} jpeg_out={JPEG_QUALITY_OUT}",
        flush=True,
    )
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.", flush=True)
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
