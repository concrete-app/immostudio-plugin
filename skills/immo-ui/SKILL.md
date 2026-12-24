---
name: immo-ui
description: Startet die lokale Oberfläche von Immo Bilder Studio im Browser (Fotos hochladen, begradigen, Perspektive korrigieren, KI aufräumen, Punkt-Edit). Verwenden, wenn jemand die UI, Oberfläche oder das Studio öffnen will oder viele Fotos visuell bearbeiten möchte.
---

# Immo Bilder: UI

Lokale Oberfläche ohne Hosting und ohne API-Key. Die KI-Bearbeitung läuft über das Codex CLI mit dem ChatGPT-Login des Nutzers.

Skript: `../../scripts/immo.py` von diesem Skill aus (in Claude Code `${CLAUDE_PLUGIN_ROOT}/scripts/immo.py`).

## Starten

1. `python3 ../../scripts/immo.py check`. Fehlt etwas: `npm install -g @openai/codex`, dann `codex login`.
2. `python3 ../../scripts/immo.py ui` im Hintergrund starten (Port 8766, nur `127.0.0.1`).
3. Dem Nutzer sagen: **http://127.0.0.1:8766/** öffnen.

## Wichtig

- Läuft nur lokal. Startest du aus Codex heraus, braucht der Server Netzwerkzugriff. Sonst den Befehl im eigenen Terminal ausführen lassen.
- Ein Bild kann ein bis mehrere Minuten dauern und zählt gegen das Kontingent des ChatGPT-Kontos.
- Fehlt `Pillow`: `pip install pillow`. Port belegt: `ui --port 8800`.
