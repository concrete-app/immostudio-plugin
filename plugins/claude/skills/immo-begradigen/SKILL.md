---
name: immo-begradigen
description: Begradigt schiefe Wohnungs- und Immobilienfotos für ein Exposé. Verwenden, wenn jemand Fotos begradigen oder gerade richten will.
---

# Immo: Begradigen

Nur Begradigen. Aufräumen, Ausräumen und Retuschieren gibt es hier nicht; dafür das ChatGPT/Codex-Plugin aus demselben Repo nennen. Keine Objekte entfernen und keine Bilder erzeugen.

1. Foto ansehen und die Neigung an Türrahmen, Fensterkanten und Wandecken schätzen. Nur bei klar sichtbarer Neigung korrigieren (meist unter 3°).
2. Ausführen (braucht Pillow: `pip install pillow`):

```bash
python3 "${CLAUDE_PLUGIN_ROOT}/scripts/straighten.py" foto.jpg --angle -1.2
```

Positiv dreht gegen den Uhrzeigersinn. Die Ränder werden leicht beschnitten.
3. Ergebnis ansehen und bei Bedarf mit angepasstem Winkel neu vom Original rechnen.

Ergebnisse liegen in `./immo-out/`, Originale bleiben unverändert. Stürzende Linien (Perspektive) korrigiert dieses Skript nicht.
