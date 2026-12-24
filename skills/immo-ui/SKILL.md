---
name: immo-ui
description: Startet die lokale Oberfläche von Immo Bilder Studio im Browser (Fotos hochladen, begradigen, Perspektive korrigieren, KI aufräumen, Punkt-Edit). Verwenden, wenn jemand die UI, Oberfläche oder das Studio öffnen will oder viele Fotos visuell bearbeiten möchte.
---

# Immo Bilder: UI

Die gleiche Oberfläche wie beim bisherigen gehosteten Tool, aber lokal. Kein Login, kein Hosting. Die Fotos gehen nur von deinem Rechner direkt an die xAI-API.

## Starten

1. Schlüssel prüfen:

```bash
python3 "${CLAUDE_PLUGIN_ROOT}/scripts/immo.py" check
```

2. Server im Hintergrund starten (Port 8766, nur `127.0.0.1`):

```bash
python3 "${CLAUDE_PLUGIN_ROOT}/scripts/immo.py" ui
```

3. Dem Nutzer sagen: **http://127.0.0.1:8766/** im Browser öffnen. Den Server mit Strg+C beenden, sobald er fertig ist.

## Wichtig

- Läuft nur lokal. In einer Cloud-Sandbox kann der Nutzer die Adresse nicht öffnen und `api.x.ai` ist meist gesperrt. In dem Fall offen sagen und stattdessen den Skill `immo-bilder` (Kommandozeile) vorschlagen.
- Fehlt `Pillow`: `pip install pillow`.
- Port belegt: `immo.py ui --port 8800`.
- Jede KI-Bearbeitung in der UI kostet eine xAI-Anfrage auf dem eigenen Konto des Nutzers.
