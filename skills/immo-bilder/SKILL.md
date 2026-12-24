---
name: immo-bilder
description: Bereitet Wohnungs- und Immobilienfotos für ein Exposé auf (aufräumen, ausräumen, Neigung korrigieren, einzelne Objekte entfernen). Verwenden, wenn jemand Fotos für Immobilien, Exposé, Inserat oder Verkauf bearbeiten will.
---

# Immo Bilder

Fotos aufbereiten mit `scripts/immo.py`. Alles läuft lokal mit dem eigenen xAI-Schlüssel des Nutzers, es gibt keinen Server und keinen Login.

Skript: `${CLAUDE_PLUGIN_ROOT}/scripts/immo.py` (Python 3, nur Pillow nötig: `pip install pillow`).

## Zuerst prüfen

```bash
python3 "${CLAUDE_PLUGIN_ROOT}/scripts/immo.py" check
```

- «XAI_API_KEY FEHLT»: Dem Nutzer sagen, er soll den Schlüssel von console.x.ai holen und `export XAI_API_KEY=xai-...` setzen. Den Schlüssel nie in Dateien schreiben, die ins Repo gehören.
- Erreicht das Skript `api.x.ai` nicht (Netzwerk gesperrt, z. B. in einer Cloud-Sandbox), das offen sagen: Das Plugin muss lokal laufen (Claude Code oder Desktop-App auf dem eigenen Rechner).

## Ablauf pro Foto

1. **Begradigen (kostenlos, ohne KI):** Foto ansehen, schiefe Linien (Türrahmen, Fensterkanten) schätzen und mit `straighten --angle GRAD` korrigieren. Positiv dreht gegen den Uhrzeigersinn. Nur korrigieren, wenn die Neigung klar sichtbar ist (meist unter 3°). Für Perspektive (stürzende Linien) die UI verwenden (Skill `immo-ui`).
2. **Aufräumen (KI, kostet):** `stage FOTO... --mode standard` entfernt nur loses Chaos und hellt auf. `--mode ausgeraeumt` räumt lose Möbel und Gegenstände weg (leere Wohnung), fest Eingebautes bleibt.
3. **Gezielt ändern (KI, kostet):** `edit FOTO "entferne die Lampe auf dem Boden" --x 0.4 --y 0.6`. Koordinaten sind Anteile von 0 bis 1 (links/oben).

```bash
python3 "${CLAUDE_PLUGIN_ROOT}/scripts/immo.py" straighten foto.jpg --angle -1.2
python3 "${CLAUDE_PLUGIN_ROOT}/scripts/immo.py" stage "immo-out/foto - begradigt.jpg" --mode standard
```

Ergebnisse landen standardmässig in `./immo-out/`. Originale bleiben unverändert.

## Regeln

- **Kosten:** Jedes `stage` und `edit` ist eine bezahlte API-Anfrage. Bei mehr als etwa 10 Fotos vorher die Anzahl nennen und bestätigen lassen.
- **Ergebnis prüfen:** Jedes Resultat mit dem Original vergleichen. Besonders achten auf: erfundene oder fehlende Steckdosen und Schalter, verschwundene Armaturen oder Handtuchhalter, veränderte Böden, Türen, Spiegel, Vorhänge. Abweichungen dem Nutzer melden und das Foto neu rechnen oder das Original empfehlen.
- **Ehrlichkeit im Inserat:** Die Bilder dürfen nur Unordnung und Licht verändern, nie den Zustand der Wohnung. Wenn ein Resultat den Raum besser aussehen lässt, als er ist (Mängel wegretuschiert), nicht liefern und den Nutzer darauf hinweisen.
- Dateinamen der Ergebnisse nicht umbenennen, das Skript hängt « - bearbeitet», « - ausgeräumt» oder « - begradigt» an.
