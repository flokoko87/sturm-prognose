# Sturm-Prognose

Monte-Carlo-Saisonprognose für die Bundesliga 2026/27 mit Fokus auf Sturm Graz. Die Seite ist statisch und wird über GitHub Pages ausgeliefert. Eine GitHub Action holt einmal täglich neue Ergebnisse und rechnet die Prognose neu.

## Einrichten (einmalig, am besten am PC)

1. Lege auf github.com ein Konto an, falls du noch keines hast.
2. Erstelle ein neues Repository, z. B. `sturm-prognose`, und wähle **Public** (GitHub Pages ist für private Repos nur im Bezahl-Abo verfügbar).
3. Klicke auf **Add file → Upload files** und ziehe den gesamten Inhalt dieses Ordners hinein, auch den Ordner `.github`. Er ist eventuell ausgeblendet: unter Windows im Explorer „Ansicht → Ausgeblendete Elemente“ einschalten. Danach **Commit changes**.
4. Öffne **Settings → Pages**, wähle bei „Source“ den Eintrag **Deploy from a branch**, dann Branch `main` und Ordner `/ (root)`, und speichere.
5. Öffne **Settings → Actions → General**, setze ganz unten bei „Workflow permissions“ die Option **Read and write permissions** und speichere.
6. Öffne den Tab **Actions**, wähle „Prognose aktualisieren“ und klicke auf **Run workflow**. Nach etwa einer Minute ist er grün.
7. Nach ein bis zwei Minuten ist die Seite erreichbar unter `https://DEIN-NAME.github.io/sturm-prognose/`.

## Auf das iPhone

Öffne die Adresse in **Safari** und tippe auf **Teilen → Zum Home-Bildschirm**. Die App startet dann im Vollbild mit eigenem Symbol. Neue Daten lädt sie bei jedem Start. Bleibt sie länger im Hintergrund, lädt sie sich nach einer Stunde selbst neu, ansonsten hilft der ↻-Knopf.

## Wie die Aktualisierung funktioniert

- Die Action läuft täglich gegen 6 Uhr. Manuell startest du sie unter **Actions → Run workflow**.
- Sie führt diese Quellen zusammen:
  1. `results-2026-27.csv` hier im Repo. Diese Datei hat Vorrang.
  2. football-data.co.uk (`AUT.csv`)
  3. openfootball (GitHub)
- Danach schätzt sie die Teamstärken neu, berechnet den Verlauf Runde für Runde und schreibt `data.json`. GitHub Pages veröffentlicht die neue Version automatisch.
- Das Protokoll des letzten Laufs steht in der App unter **So rechnet das Modell → Datenquellen**. Dort siehst du auch, ob eine Quelle ausgefallen ist oder Teamnamen nicht erkannt wurden.

## Ergebnis manuell nachtragen oder korrigieren

Bearbeite `results-2026-27.csv` direkt auf github.com: Datei öffnen, auf den Stift tippen, Zeile ergänzen, **Commit changes**. Das geht auch am iPhone im Browser. Das Format ist:

```
2026-12-13;Grazer AK;Sturm Graz;0;2
```

Verwende die Teamnamen genau so, wie sie in der Datei schon stehen. Nach dem Speichern startet die Action automatisch.

## Falls football-data neue Teamnamen verwendet

Steht im Protokoll „Unbekannte Teamnamen“, trage den Namen in `update.mjs` in der Liste `ALIAS` ein, kleingeschrieben, mit der Nummer des Teams. Bis dahin fängt die eigene CSV-Datei das ab.

## Nächste Saison

Für die nächste Saison sind anzupassen: die Konstanten oben in `update.mjs` (Saison, Start, Teams), `data/fixtures-…json` (neuer Spielplan), die Datei der Vorsaison in `data/history-…json` sowie die Quell-URL von openfootball.

## Dateien

| Datei | Inhalt |
|---|---|
| `index.html` | die App |
| `engine.js` | Dixon-Coles-Schätzung und Simulation (Browser und Node) |
| `data.json` | aktuelle Daten, wird von der Action geschrieben |
| `update.mjs` | Update-Skript |
| `data/` | Vorsaison, Spielplan, eigene Ergebnisdatei |
| `.github/workflows/update.yml` | tägliche Action |
