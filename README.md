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
- **Termine** nach Monat, filterbar nach Mannschaft (auch „Meine Mannschaft“) und anstehend/gespielt/Heimspiele.
  Jede Mannschaft hat im Spielplan dieselbe Auswahl. Pokalspiele sind mit 🏆 markiert.
- **Hallenbelegung**: wann bei uns ein Heimspiel ist und welche Mannschaft spielt.
- **Turniere** aus dem öffentlichen click-TT-Turnierkalender (Oberbayern und Landesverband): wer von uns gemeldet
  ist, alle Spiele mit Gegner, Q-TTR, Sätzen und Platzierung. Während eines Turniers aktualisiert es sich laufend.
- **Spielorte**: bei jedem anstehenden Spiel die Halle mit Adresse und kleiner Karte (OpenStreetMap). Antippen öffnet
  Google Maps. Im Kalender-Export steht der Ort mit. Die Hallen kommen aus den Vereinsseiten von click-TT.
- **Alle Gegner**: jede Mannschaft aus unseren Ligen mit allen Ergebnissen der Saison (auch gegen andere Teams) und
  dem Vergleich über **gemeinsame Gegner**: „Die haben gegen X verloren, wir haben gegen X gewonnen“.
- **Kommende Turniere** mit Altersklasse, Ausschreibung (PDF) und Anmeldelink.
- **TTR-Rechner**: Q-TTR-Änderung für beliebige Gegner und Ergebnisse ausrechnen.
- **Kalender-Export** (.ics): alle kommenden Spiele der eigenen Mannschaft mit einem Knopf, ein einzelnes Spiel
  oder die Hallenbelegung.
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
Daten bezieht. Es braucht keinen Zugang:

1. Die Mannschaften des Vereins mit ihren Gruppen-IDs kommen von der öffentlichen BTTV-Vereinsseite
   (`bttv.de/ligen/vereine/verein/mannschaften/v/311049`).
2. Die Spielrunde (z. B. `B011 2026/27` für den Bezirk Oberbayern-Mitte) findet das Skript über die
   click-TT-Vereinssuche.
3. Dann liest es die öffentlichen click-TT-Gruppenseiten, Mannschaftsporträts und Spielberichte.

`.github/workflows/update.yml` macht das **alle 15 Minuten** von allein. Weil GitHub Zeitpläne oft verspätet oder
gar nicht startet, stößt jeder Lauf nach einer Pause den nächsten selbst an. Fertige Spielberichte werden nur einmal
geladen, die Aufstellungen der Gegner einmal am Tag. Zur neuen Saison muss nichts angepasst werden, solange der
BTTV die Mannschaften auf seiner Vereinsseite listet.

Vom eigenen PC geht es auch:

```sh
pip install -r updater/requirements.txt
python updater/update.py
```

Optional kann ein eigener click-TT-Zugang hinterlegt werden (Secrets `CLICKTT_USER` und `CLICKTT_PASSWORD`).
Nötig ist er nicht.

### Hinweis zu den Daten

- Gezeigt werden die **Q-TTR-Werte** aus den Mannschaftsmeldungen. Steht dort keiner (z. B. bei der Meldung noch
  kein Wert), nimmt das Skript den Q-TTR aus der neuesten Turnier-Teilnehmerliste, sonst schätzt die Seite ihn aus
  den Ergebnissen („geschätzt“, bei Gegnern „~“). Feste Werte lassen sich in `updater/config.json` unter
  `ttrOverrides` eintragen (`{"Julian Gulden": 850}`). Die tagesaktuellen TTR-Werte sind nur bei
  mytischtennis.de mit Anmeldung sichtbar. Der Verlauf entsteht, weil das Skript jede Änderung in `data/history.json` speichert.
- Die Seite zeigt Namen und Ergebnisse von Spielern. GitHub-Pages-Seiten kann jeder mit dem Link öffnen. Damit sie
  nicht bei Google auftaucht, sperrt sie Suchmaschinen aus (`robots.txt` und `noindex`).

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
