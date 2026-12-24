# Immo Bilder Studio (Plugin)

Wohnungsfotos für das Exposé aufbereiten: **begradigen, aufräumen, ausräumen, gezielt retuschieren**.
**Kein API-Key.** Die Bilder erzeugt die eingebaute Bildgenerierung von Codex über dein ChatGPT-Login. Kein Hosting, keine eigenen Konten.

## Voraussetzungen (ChatGPT/Codex)

```bash
npm install -g @openai/codex
codex login                      # mit ChatGPT anmelden
pip install pillow
```

## Installieren

In Codex:

```bash
codex plugin marketplace add concrete-app/immostudio-plugin
codex plugin add immo-bilder-studio@immo-bilder-studio
```

In Claude Code (**nur Begradigen**, ohne KI; braucht weder Codex noch ChatGPT, nur Pillow):

```
/plugin marketplace add concrete-app/immostudio-plugin
/plugin install immo-begradigen@immo-bilder-studio
```

## Benutzen

- **Im Chat:** «Räum diese Wohnungsfotos auf» oder «leere Wohnung daraus machen». Skill `immo-bilder`.
- **Mit Oberfläche:** «Öffne das Immo Studio». Skill `immo-ui`, startet http://127.0.0.1:8766/.
- **Direkt:** `python3 plugins/chatgpt/scripts/immo.py --help`

## Ohne Installation: ChatGPT

Im Browser lassen sich dieselben Prompts auch direkt in ChatGPT nutzen (eigener GPT oder einfach einfügen). Siehe [`chatgpt/README.md`](chatgpt/README.md).

## Kosten und Datenschutz

Jedes KI-Bild zählt gegen das Kontingent deines ChatGPT-Abos. Die Fotos werden zur Bearbeitung an OpenAI übertragen. Wer Kundenfotos bearbeitet, sollte das in der Datenschutzerklärung erwähnen.

## Wichtig für Inserate

Das Tool verändert nur Licht und lose Gegenstände, nie die Bausubstanz. Retuschierte Bilder sollten den Zustand der Wohnung nicht schöner darstellen, als er ist.

## Aufbau

```
plugins/chatgpt/   Plugin für ChatGPT/Codex: alle Funktionen und lokale UI
plugins/claude/    Plugin für Claude: nur Begradigen
chatgpt/           Prompts zum Einfügen in ChatGPT
```

## Lizenz

MIT, siehe LICENSE.
