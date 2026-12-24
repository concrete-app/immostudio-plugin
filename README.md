# Immo Bilder Studio (Plugin)

Wohnungsfotos für das Exposé aufbereiten: **begradigen, aufräumen, ausräumen, gezielt retuschieren**.
**Kein API-Key.** Die Bilder erzeugt die eingebaute Bildgenerierung von Codex über dein ChatGPT-Login. Kein Hosting, keine eigenen Konten.

## Voraussetzungen

```bash
npm install -g @openai/codex
codex login                      # mit ChatGPT anmelden
pip install pillow
```

## Installieren

In Codex:

```bash
codex plugin marketplace add MarcoFurrer/immostudio-plugin
codex plugin add immo-bilder-studio@immo-bilder-studio
```

In Claude Code (Claude erzeugt selbst keine Bilder und ruft dafür das Codex CLI auf):

```
/plugin marketplace add MarcoFurrer/immostudio-plugin
/plugin install immo-bilder-studio@immo-bilder-studio
```

## Benutzen

- **Im Chat:** «Räum diese Wohnungsfotos auf» oder «leere Wohnung daraus machen». Skill `immo-bilder`.
- **Mit Oberfläche:** «Öffne das Immo Studio». Skill `immo-ui`, startet http://127.0.0.1:8766/.
- **Direkt:** `python3 scripts/immo.py --help`

## Ohne Installation: ChatGPT

Im Browser lassen sich dieselben Prompts auch direkt in ChatGPT nutzen (eigener GPT oder einfach einfügen). Siehe [`chatgpt/README.md`](chatgpt/README.md).

## Kosten und Datenschutz

Jedes KI-Bild zählt gegen das Kontingent deines ChatGPT-Abos. Die Fotos werden zur Bearbeitung an OpenAI übertragen. Wer Kundenfotos bearbeitet, sollte das in der Datenschutzerklärung erwähnen.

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
