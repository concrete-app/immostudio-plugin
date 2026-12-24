# Immo Bilder Studio (Plugin)

Wohnungsfotos für das Exposé aufbereiten: **begradigen, aufräumen, ausräumen, gezielt retuschieren**.
Läuft komplett lokal mit deinem eigenen xAI-Schlüssel. Kein Hosting, kein Login, keine Konten.

## Installieren

In Claude Code:

```
/plugin marketplace add MarcoFurrer/immostudio-plugin
/plugin install immo-bilder-studio@immo-bilder-studio
```


## Einrichten

```bash
pip install pillow
export XAI_API_KEY=xai-...      # Schlüssel von console.x.ai
```

## Benutzen

- **Mit Claude:** «Räum diese Wohnungsfotos auf» oder «leere Wohnung daraus machen». Skill `immo-bilder`.
- **Mit Oberfläche:** «Öffne das Immo Studio». Skill `immo-ui`, startet http://127.0.0.1:8766/.
- **Direkt:** `python3 scripts/immo.py --help`

## Ohne Schlüssel: ChatGPT

Wer keinen xAI-Schlüssel will, kann dieselben Prompts mit ChatGPT nutzen (eigener GPT oder einfach einfügen). Siehe [`chatgpt/README.md`](chatgpt/README.md).

## Kosten und Datenschutz

Jede KI-Bearbeitung ist eine bezahlte Anfrage auf deinem xAI-Konto. Die Fotos gehen von deinem Rechner direkt an api.x.ai und nirgendwo sonst hin. Wer fremde Fotos bearbeitet (Kunden), sollte das in der eigenen Datenschutzerklärung erwähnen.

## Wichtig für Inserate

Das Tool verändert nur Licht und lose Gegenstände, nie die Bausubstanz. Retuschierte Bilder sollten den Zustand der Wohnung nicht schöner darstellen, als er ist.

## Aufbau

```
.claude-plugin/   plugin.json, marketplace.json
skills/           immo-bilder (Kommandozeile), immo-ui (lokale UI)
scripts/immo.py   Kommandozeile
app/              lokale UI (server.py, prompts.py, static/)
chatgpt/          Prompts und Anleitung für ChatGPT (ohne Schlüssel)
```

## Lizenz

MIT, siehe LICENSE.
