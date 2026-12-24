---
name: immo-bilder
description: Bereitet Wohnungs- und Immobilienfotos für ein Exposé auf (aufräumen, ausräumen, Neigung korrigieren, einzelne Objekte entfernen). Verwenden, wenn jemand Fotos für Immobilien, Exposé, Inserat oder Verkauf bearbeiten will.
---

# Immo Bilder

Fotos aufbereiten, ohne API-Key: Die KI-Bearbeitung nutzt die eingebaute Bildgenerierung von Codex/ChatGPT.

Skript: `scripts/immo.py` im Plugin-Ordner, von diesem Skill aus `../../scripts/immo.py` (in Claude Code `${CLAUDE_PLUGIN_ROOT}/scripts/immo.py`). Python 3 und Pillow: `pip install pillow`.

## Welcher Weg

- **Du hast selbst ein Bildwerkzeug** (`image_gen` in Codex oder ChatGPT): direkt benutzen. Prompt holen mit `python3 ../../scripts/immo.py prompt --mode standard` (oder `ausgeraeumt`), Foto als Bearbeitungsziel anhängen, Seitenverhältnis und Ausschnitt beibehalten. Kein zweites Codex starten, keine API oder CLI-Fallbacks. Ergebnis als `immo-out/<Name> - bearbeitet.png` bzw. `- ausgeräumt.png` speichern.
- **Du hast keines** (z. B. Claude Code): `check` ausführen, dann `stage` oder `edit`. Das Skript ruft das lokale Codex CLI auf. Fehlt es: `npm install -g @openai/codex` und `codex login`.

## Ablauf pro Foto

1. **Begradigen (ohne KI):** Neigung schätzen und mit `straighten --angle GRAD` korrigieren. Positiv dreht gegen den Uhrzeigersinn. Nur bei klar sichtbarer Neigung (meist unter 3°). Für stürzende Linien die UI verwenden (Skill `immo-ui`).
2. **Aufräumen:** `standard` entfernt nur loses Chaos und hellt auf, `ausgeraeumt` räumt lose Möbel und Gegenstände weg.
3. **Gezielt ändern:** nur das Gewünschte ändern, alles andere unverändert lassen.

```bash
python3 ../../scripts/immo.py check
python3 ../../scripts/immo.py straighten foto.jpg --angle -1.2
python3 ../../scripts/immo.py stage "immo-out/foto - begradigt.jpg" --mode standard
python3 ../../scripts/immo.py edit foto.jpg "entferne die Lampe" --x 0.4 --y 0.6
```

Ergebnisse landen in `./immo-out/`. Originale bleiben unverändert.

## Regeln

- **Kosten:** Jedes KI-Bild zählt gegen das Bildkontingent des ChatGPT-Kontos. Bei mehr als etwa 10 Fotos vorher die Anzahl nennen und bestätigen lassen.
- **Ergebnis prüfen:** Jedes Resultat mit dem Original vergleichen. Besonders achten auf: erfundene oder fehlende Steckdosen und Schalter, verschwundene Armaturen oder Handtuchhalter, veränderte Böden, Türen, Spiegel, Vorhänge. Abweichungen dem Nutzer melden und das Foto neu rechnen oder das Original empfehlen.
- **Ehrlichkeit im Inserat:** Die Bilder dürfen nur Unordnung und Licht verändern, nie den Zustand der Wohnung. Wenn ein Resultat den Raum besser aussehen lässt, als er ist (Mängel wegretuschiert), nicht liefern und den Nutzer darauf hinweisen.
- Dateinamen der Ergebnisse nicht umbenennen, das Skript hängt « - bearbeitet», « - ausgeräumt» oder « - begradigt» an.
