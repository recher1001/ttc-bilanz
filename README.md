# TTC Bilanz – Tischtennis-Bilanzen für den TTC München 1992

Eine schnelle, übersichtliche Webseite für die Mannschaften des TTC 1992 München (Milbertshofen):
Tabellen, Spielpläne, Spielberichte, Spielerbilanzen, TTR/Q-TTR, Gegner-Analysen und Prognosen. Läuft komplett auf GitHub Pages,
ohne Server und ohne Anmeldung.

> Im Ordner `data/` liegen gerade **erfundene Beispieldaten**, damit man die Seite sofort ausprobieren kann.
> Die Seite zeigt dann oben ein gelbes Banner. Echte Daten kommen per Update-Skript (siehe unten).

## Funktionen

- **„Wer bist du?“** – du wählst einmal deinen Namen aus (gespeichert nur in deinem Browser) und hast auf der
  Startseite deinen eigenen Bereich: Q-TTR mit Veränderung, Einzel- und Doppelbilanz, Siegquote, letzte Spiele,
  Countdown zum nächsten Spiel und die Tabelle deiner Mannschaft mit deinem Team markiert.
- **Mannschaft**: Tabelle, Spielplan, sortierbare Bilanzen (nach Position, Q-TTR, Bilanz, Quote, Doppel)
  und Gegner-Übersicht mit deren Aufstellung.
- **Spielbericht** jedes Spiels mit allen Einzeln, Doppeln, Satzergebnissen und laufendem Spielstand.
- **Gegner-Check** vor einem Spiel: Q-TTR und Bilanz jedes Gegners und **deine Gewinnchance** gegen jeden
  (offizielle TTR-Formel), dazu der Kräftevergleich der Mannschaften.
- **Spielerseite**: Q-TTR-Verlauf als Diagramm, Bilanz pro Position, Satzbilanz, 5-Satz-Bilanz,
  Bilanz gegen Stärkere, alle Spiele mit Gegner-TTR, erwarteter Chance und markierten Überraschungssiegen.
- **Termine** aller Mannschaften nach Monat, filterbar (anstehend, gespielt, Heimspiele, meine Mannschaft).
- **TTR-Rechner**: Q-TTR-Änderung für beliebige Gegner und Ergebnisse ausrechnen.
- **Kalender-Export** (.ics) für den Spielplan oder ein einzelnes Spiel.
- **Live-Aktualisierung**: die Seite prüft jede Minute, ob neue Daten veröffentlicht wurden, lädt sie ohne
  Neuladen nach und meldet neue Ergebnisse („Neue Ergebnisse: Herren 9:5“).
- Suche, Dunkelmodus, fürs Handy optimiert, als App installierbar und offline nutzbar.

## Design

Die Seite trägt fest die Farben des TTC 1992 München: Schwarz wie das Trikot, Rot wie im Vereinslogo und die
schrägen Lichtstreifen vom Trikot. Dazu kommen ein animierter Ballwechsel auf der Startseite, Holo-Spielerkarten,
die sich mit der Maus neigen, animierte Zahlen und Diagramme und auf dem Handy eine Tab-Leiste wie in einer App.
Die Seite ist für Handy, iPad und Computer angepasst.

## TTR und Q-TTR

- **Q-TTR**: der offizielle Wert für die Mannschaftsaufstellung, wird nur zu Stichtagen festgelegt.
- **TTR (aktuell)**: ändert sich nach jedem Spieltag. Liefern die Daten einen aktuellen Wert, zeigt die Seite ihn an.
  Sonst rechnet sie ihn selbst aus: Q-TTR plus alle Einzel seit dem letzten Stichtag, mit der offiziellen Formel
  (Änderung = (Siege − erwartete Siege) × 16). Die Seite markiert ihn dann als „berechnet“.

## Prognosen

- **Anstehende Spiele**: Siegchance, Unentschieden-Chance und erwartetes Ergebnis, berechnet aus der wahrscheinlichen
  Aufstellung beider Mannschaften und dem Spielsystem aus den letzten Spielberichten.
- **Gespielte Spiele** („Theorie gegen Realität“): Die gleiche Rechnung mit den Spielern, die wirklich gespielt haben.
  So sieht man, wer Favorit war und ob das Ergebnis eine Überraschung war.
- **Gegner-Seite** (Klick auf einen Gegner in der Tabelle): Platz, Punkte, Bilanzen und Q-TTR aller Gegner-Spieler,
  wer auf dem Papier stärker ist, der gefährlichste Spieler und alle direkten Duelle mit uns.

## Seite veröffentlichen (GitHub Pages)

1. Auf GitHub ein neues Repository anlegen (z. B. `ttc-bilanz`) und den **Inhalt dieses Ordners** hineinkopieren,
   sodass `index.html` im Hauptverzeichnis liegt.
2. Im Repository unter **Settings → Pages** bei *Source* „Deploy from a branch“, Branch `main`, Ordner `/ (root)` wählen.
3. Nach ein bis zwei Minuten ist die Seite unter `https://<dein-name>.github.io/ttc-bilanz/` erreichbar.

GitHub Pages ist mit einem kostenlosen GitHub-Konto nur für **öffentliche** Repositorys verfügbar.

## Echte Daten holen

Die Daten stammen aus click-TT, der offiziellen Ergebnisdatenbank der Verbände, aus der auch mytischtennis.de seine
Daten bezieht. Das Skript liest die öffentlichen Seiten des Vereins: Mannschaften, Tabellen, Spielpläne,
Spielberichte, Spielerbilanzen und Mannschaftsmeldungen (Q-TTR).

1. Die Vereinsseite des TTC 1992 München auf `bttv.click-tt.de` **oder** auf `mytischtennis.de` öffnen und die
   Adresse aus der Adresszeile in `updater/config.json` bei `clubUrl` eintragen.
2. Python 3 installieren, dann im Ordner:

   ```sh
   pip install -r updater/requirements.txt
   python updater/update.py
   ```

3. Die erzeugten Dateien in `data/` hochladen (committen und pushen), dann zeigt die Seite die echten Daten.

**Automatisch aktualisieren** – zwei Wege:

- **Über GitHub** (`.github/workflows/update.yml`, alle 30 Minuten): läuft von allein, sobald der Ordner ein eigenes
  Repository ist. Die Seiten von click-TT und mytischtennis sperren aber oft Zugriffe von Rechenzentren. Das Skript
  bricht dann mit einer klaren Meldung ab und lässt die vorhandenen Daten unverändert.
- **Vom eigenen PC**: `updater/update-and-push.bat` (Windows, über die Aufgabenplanung z. B. alle 30 Minuten) oder
  `updater/update-and-push.sh` (Mac/Linux über cron) holen die Daten und laden sie hoch.

Das Skript wartet zwischen zwei Abrufen 2 Sekunden, lädt fertige Spielberichte nur einmal und versucht nicht,
Captchas oder Zugriffssperren zu umgehen.

### Hinweis zu den Daten

- Gezeigt werden die **Q-TTR-Werte** aus den Mannschaftsmeldungen. Die tagesaktuellen TTR-Werte sind nur bei
  mytischtennis.de mit Anmeldung sichtbar. Der Verlauf entsteht, weil das Skript jede Änderung in `data/history.json` speichert.
- Die Seite zeigt Namen und Ergebnisse von Spielern. Wenn sie öffentlich ist, sollte der Verein damit
  einverstanden sein.

## Aufbau

| Datei | Inhalt |
|---|---|
| `index.html`, `style.css`, `app.js` | die Webseite (ohne Build-Schritt, reines HTML/CSS/JS) |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | Offline-Modus und App-Installation |
| `data/club.json` | Mannschaften, Tabellen, Spielpläne, Bilanzen, Spieler, Gegner-Aufstellungen |
| `data/reports.json` | Spielberichte (Einzelergebnisse mit Sätzen) |
| `data/history.json` | Q-TTR-Verlauf je Spieler |
| `updater/update.py` | holt die Daten von click-TT |
| `updater/demo_data.py` | erzeugt die erfundenen Beispieldaten |

Lokal ansehen: `python -m http.server` im Ordner starten und `http://localhost:8000` öffnen.
