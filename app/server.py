#!/usr/bin/env python3
"""
Immo Bilder Studio — lokale Mehrfach-Aufbereitung von Wohnungsfotos.

Usage:
  1. Schlüssel als Umgebungsvariable XAI_API_KEY=xai-... (oder in .env)
  2. python3 server.py
  3. http://127.0.0.1:8766/ öffnen
"""

from __future__ import annotations

import base64
import json
import os
import re
import time
import urllib.error
import urllib.request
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
ENV_FILE = ROOT / ".env"

XAI_EDITS_URL = "https://api.x.ai/v1/images/edits"
RETRY_ATTEMPTS = max(1, int(os.environ.get("IMMO_GROK_RETRY_ATTEMPTS", "4")))
RETRY_BASE_DELAY = max(0.5, float(os.environ.get("IMMO_GROK_RETRY_BASE_DELAY", "2.0")))
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB raw base64 payload budget


def load_dotenv(path: Path = ENV_FILE) -> None:
    if not path.is_file():
        return
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        key = key.strip()
        val = val.strip().strip("'").strip('"')
        if key and key not in os.environ:
            os.environ[key] = val


load_dotenv()

PORT = int(os.environ.get("PORT", "8766"))
IMAGE_MODEL = os.environ.get("XAI_IMAGE_MODEL", "grok-imagine-image-quality").strip()
# API output resolution: "1k" | "2k" (xAI Imagine). Local default: max quality.
_raw_res = os.environ.get("XAI_IMAGE_RESOLUTION", "2k").strip().lower()
IMAGE_RESOLUTION = _raw_res if _raw_res in ("1k", "2k") else "2k"
# Longest-side cap before edits (higher helps 2k). Vision/name uses its own lower cap.
COMPRESS_MAX_PX = max(512, int(os.environ.get("IMMO_COMPRESS_MAX_PX", "2560")))
# JPEG encode quality for API input / downloadable output (1–95+ typical).
JPEG_QUALITY_IN = max(70, min(98, int(os.environ.get("IMMO_JPEG_QUALITY_IN", "95"))))
JPEG_QUALITY_OUT = max(70, min(98, int(os.environ.get("IMMO_JPEG_QUALITY_OUT", "97"))))

XAI_RESPONSES_URL = "https://api.x.ai/v1/responses"
VISION_MODEL = os.environ.get("XAI_VISION_MODEL", "grok-4.5").strip() or "grok-4.5"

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


def extract_response_text(payload: dict[str, Any]) -> str | None:
    """Pull plain text from an xAI Responses API JSON body."""
    if not isinstance(payload, dict):
        return None
    out = payload.get("output")
    if isinstance(out, list):
        chunks: list[str] = []
        for item in out:
            if not isinstance(item, dict):
                continue
            content = item.get("content")
            if isinstance(content, list):
                for part in content:
                    if not isinstance(part, dict):
                        continue
                    t = part.get("text") or part.get("output_text")
                    if isinstance(t, str) and t.strip():
                        chunks.append(t.strip())
            t = item.get("text")
            if isinstance(t, str) and t.strip():
                chunks.append(t.strip())
        if chunks:
            return "\n".join(chunks).strip()
    for key in ("output_text", "text"):
        v = payload.get(key)
        if isinstance(v, str) and v.strip():
            return v.strip()
    return None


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
    api_key = os.environ.get("XAI_API_KEY", "").strip()
    if not api_key:
        return None, "XAI_API_KEY ist nicht gesetzt."

    try:
        compressed, c_mime = compress_for_grok(image_bytes, max_px=1280, quality=88)
    except Exception:
        compressed, c_mime = image_bytes, mime_type or "image/jpeg"

    body = {
        "model": VISION_MODEL,
        "input": [
            {
                "role": "user",
                "content": [
                    {
                        "type": "input_image",
                        "image_url": image_data_uri(compressed, c_mime),
                        "detail": "low",
                    },
                    {"type": "input_text", "text": NAME_ANALYSIS_PROMPT},
                ],
            }
        ],
        "reasoning": {"effort": "low"},
    }
    raw_body = json.dumps(body).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    last_error: str | None = None
    for attempt in range(RETRY_ATTEMPTS):
        try:
            req = urllib.request.Request(
                XAI_RESPONSES_URL,
                data=raw_body,
                headers=headers,
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=120) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            text = extract_response_text(payload)
            if text:
                return normalize_room_key(text), None
            last_error = "Vision lieferte keinen Raumnamen."
            return None, last_error
        except urllib.error.HTTPError as exc:
            try:
                detail = exc.read().decode("utf-8", errors="replace")
            except Exception:
                detail = str(exc)
            last_error = f"HTTP {exc.code}: {detail[:500]}"
            if not is_rate_limit_error(last_error) and exc.code != 429:
                return None, last_error
        except Exception as exc:
            last_error = str(exc)
            if not is_rate_limit_error(last_error):
                return None, last_error
        if attempt < RETRY_ATTEMPTS - 1:
            time.sleep(RETRY_BASE_DELAY * (2**attempt))

    return None, last_error or "Raumanalyse fehlgeschlagen."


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
        "model": VISION_MODEL,
    }




def compress_for_grok(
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


def is_rate_limit_error(message: str) -> bool:
    lowered = message.lower()
    markers = (
        "rate limit",
        "rate_limit",
        "too many requests",
        "quota exceeded",
        "resource exhausted",
        "429",
    )
    return any(m in lowered for m in markers)


def parse_edits_response(payload: dict[str, Any]) -> tuple[bytes | None, str | None]:
    """Extract image bytes from xAI images/edits JSON."""
    if not isinstance(payload, dict):
        return None, "Unerwartete API-Antwort."

    data = payload.get("data")
    if isinstance(data, list) and data:
        item = data[0] if isinstance(data[0], dict) else {}
    elif isinstance(payload.get("url"), str):
        item = payload
    else:
        item = payload

    b64 = item.get("b64_json") or item.get("base64") or payload.get("b64_json")
    if isinstance(b64, str) and b64.strip():
        raw = b64.strip()
        if raw.startswith("data:") and "," in raw:
            raw = raw.split(",", 1)[1]
        try:
            return base64.b64decode(raw), None
        except Exception as exc:
            return None, f"Base64-Decode fehlgeschlagen: {exc}"

    url = item.get("url") or payload.get("url")
    if isinstance(url, str) and url.startswith(("http://", "https://", "data:")):
        if url.startswith("data:") and "," in url:
            try:
                return base64.b64decode(url.split(",", 1)[1]), None
            except Exception as exc:
                return None, f"Data-URI Decode fehlgeschlagen: {exc}"
        try:
            req = urllib.request.Request(url, method="GET")
            with urllib.request.urlopen(req, timeout=120) as resp:
                return resp.read(), None
        except Exception as exc:
            return None, f"Bild-Download fehlgeschlagen: {exc}"

    err = payload.get("error")
    if isinstance(err, dict) and err.get("message"):
        return None, str(err["message"])
    if isinstance(err, str):
        return None, err
    return None, "Bildbearbeitung lieferte kein Bild."


def call_grok_imagine(
    image_bytes: bytes,
    mime_type: str,
    staging_prompt: str,
) -> tuple[bytes | None, str | None]:
    api_key = os.environ.get("XAI_API_KEY", "").strip()
    if not api_key:
        return None, "XAI_API_KEY ist nicht gesetzt."

    body = {
        "model": IMAGE_MODEL,
        "prompt": staging_prompt,
        "image": {
            "url": image_data_uri(image_bytes, mime_type),
            "type": "image_url",
        },
        "resolution": IMAGE_RESOLUTION,
        "response_format": "b64_json",
    }
    raw_body = json.dumps(body).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    last_error: str | None = None
    for attempt in range(RETRY_ATTEMPTS):
        try:
            req = urllib.request.Request(
                XAI_EDITS_URL,
                data=raw_body,
                headers=headers,
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=180) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            out, parse_err = parse_edits_response(payload)
            if out is not None:
                return out, None
            if parse_err and is_rate_limit_error(parse_err):
                last_error = parse_err
            else:
                return None, parse_err
        except urllib.error.HTTPError as exc:
            try:
                detail = exc.read().decode("utf-8", errors="replace")
            except Exception:
                detail = str(exc)
            last_error = f"HTTP {exc.code}: {detail[:500]}"
            if not is_rate_limit_error(last_error) and exc.code != 429:
                return None, last_error
        except Exception as exc:
            last_error = str(exc)
            if not is_rate_limit_error(last_error):
                return None, last_error

        if attempt < RETRY_ATTEMPTS - 1:
            time.sleep(RETRY_BASE_DELAY * (2**attempt))

    return None, last_error or "Zu viele Anfragen — bitte kurz warten und erneut versuchen."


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
        compressed, c_mime = compress_for_grok(image_bytes)
    except Exception as exc:
        return {"ok": False, "error": f"Vorbereitung fehlgeschlagen: {exc}"}

    prompt = prompt_for_mode(mode_norm)
    out_bytes, err = call_grok_imagine(compressed, c_mime, prompt)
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
        compressed, c_mime = compress_for_grok(image_bytes)
    except Exception as exc:
        return {"ok": False, "error": f"Vorbereitung fehlgeschlagen: {exc}"}

    marked = compressed
    marked_mime = c_mime
    if x_norm is not None and y_norm is not None:
        marked, marked_mime = draw_click_marker(compressed, c_mime, x_norm, y_norm)

    prompt = build_point_edit_prompt(instruction, x_norm, y_norm)
    out_bytes, err = call_grok_imagine(marked, marked_mime, prompt)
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

    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _json(self, code: int, payload: dict[str, Any]) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self._cors()
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self._cors()
        self.end_headers()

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
                    "resolution": IMAGE_RESOLUTION,
                    "compress_max_px": COMPRESS_MAX_PX,
                    "jpeg_quality_in": JPEG_QUALITY_IN,
                    "jpeg_quality_out": JPEG_QUALITY_OUT,
                    "has_key": bool(os.environ.get("XAI_API_KEY")),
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
    if not os.environ.get("XAI_API_KEY"):
        print(
            "WARNING: XAI_API_KEY not set. Put it in .env next to server.py.",
            flush=True,
        )

    # Plugin: immer nur lokal (127.0.0.1), ausser HOST ist ausdrücklich gesetzt
    host = os.environ.get("HOST", "127.0.0.1")

    httpd = ThreadingHTTPServer((host, PORT), Handler)
    print(f"Immo Bilder Studio → http://{host}:{PORT}/", flush=True)
    print(f"Modell: {IMAGE_MODEL}", flush=True)
    print(
        f"Qualität: resolution={IMAGE_RESOLUTION} "
        f"max_px={COMPRESS_MAX_PX} jpeg_in={JPEG_QUALITY_IN} jpeg_out={JPEG_QUALITY_OUT}",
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
