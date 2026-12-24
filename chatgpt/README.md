# Immo Bilder Studio mit ChatGPT

ChatGPT kann Bilder selbst bearbeiten. Du brauchst also **keinen API-Schlüssel**, nur ein ChatGPT-Konto mit Bildfunktion. Der Wert dieses Plugins sind die erprobten Prompts. Sie liegen hier als Textdateien.

## Variante A: Custom GPT (empfohlen)

1. In ChatGPT: **GPTs** → **Erstellen** → **Konfigurieren**.
2. Name: «Immo Bilder Studio».
3. **Anweisungen:** den gesamten Inhalt von `gpt-instruktionen.txt` einfügen (unter 8000 Zeichen).
4. **Wissen:** `prompt-aufraeumen.txt` und `prompt-ausgeraeumt.txt` hochladen.
5. **Fähigkeiten:** «Bilderstellung» einschalten.
6. Speichern. Fotos hochladen und «aufräumen» oder «ausgeräumt» schreiben.

## Variante B: ohne eigenen GPT

Neuen Chat öffnen, Foto anhängen und den kompletten Text aus `prompt-aufraeumen.txt` (oder `prompt-ausgeraeumt.txt`) einfügen und senden. Pro Chat-Nachricht ein Foto.

## Gut zu wissen

- ChatGPT erzeugt das Bild **neu**, statt nur Pixel zu ändern. Prüfe darum jedes Ergebnis gegen das Original, besonders Steckdosen, Schalter, Armaturen, Boden und Türen. Bei Abweichungen neu rechnen lassen.
- Je nach Tarif gibt es Limits für Bilder pro Stunde oder Tag.
- Begradigen ohne KI geht mit `plugins/chatgpt/scripts/immo.py straighten` (siehe Haupt-README).
- Die Prompts sind für Bildmodelle geschrieben, die Bilder bearbeiten. Andere Dienste wie Gemini lassen sich ähnlich einsetzen, sind aber nicht getestet.
