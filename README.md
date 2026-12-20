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
Daten bezieht. Das Skript liest die Seiten des Vereins: Mannschaften, Tabellen, Spielpläne, Spielberichte,
Spielerbilanzen und Mannschaftsmeldungen (Q-TTR).

In Bayern ist click-TT nur noch **mit Anmeldung** lesbar. Das Skript meldet sich deshalb mit einem eigenen
click-TT-Zugang an, über das ganz normale Anmeldeformular.

**Zugang hinterlegen (einmalig):**

1. Im Repository auf GitHub: **Settings → Secrets and variables → Actions → New repository secret**.
2. Secret `CLICKTT_USER` mit dem click-TT-Benutzernamen (bzw. der E-Mail-Adresse) anlegen.
3. Secret `CLICKTT_PASSWORD` mit dem Passwort anlegen.
4. Unter **Actions → Daten aktualisieren → Run workflow** einmal von Hand starten.

Secrets sind verschlüsselt, niemand kann sie auf GitHub wieder ansehen, auch nicht in den Protokollen. Sie stehen
in keiner Datei des Repositorys.

**Automatisch aktualisieren:** Danach läuft `.github/workflows/update.yml` **jede Stunde** von allein. Fertige
Spielberichte werden nur einmal geladen, die Aufstellungen der Gegner einmal am Tag. Wird die Anmeldung abgelehnt
(z. B. nach einer Passwortänderung), versucht das Skript es nur noch einmal am Tag, damit das Konto nicht gesperrt
wird. Auf der Seite erscheint dann ein Hinweis. Ein Captcha auf der Anmeldeseite umgeht das Skript nicht.

**Vom eigenen PC** geht es auch: `CLICKTT_USER` und `CLICKTT_PASSWORD` als Umgebungsvariablen setzen, dann

```sh
pip install -r updater/requirements.txt
python updater/update.py
```

oder `updater/update-and-push.bat` / `updater/update-and-push.sh` (holen die Daten und laden sie hoch).

## Daten mit dem Lesezeichen-Knopf holen (ohne click-TT-Zugang)

Solange kein click-TT-Zugang da ist, kommen die Daten über einen Knopf in deinem eigenen Browser:

1. Auf der Webseite unten auf **Daten holen** gehen (`import.html`). Dort einmalig einen GitHub-Schlüssel
   (Fine-grained token, nur Repository `ttc-bilanz`, „Contents: Read and write“) eintragen und den Knopf
   „TTC Daten holen“ als Lesezeichen speichern.
2. Nach einem Spieltag auf mytischtennis.de (angemeldet) das Lesezeichen antippen. Es liest die Seiten des Vereins
   (Mannschaften, Tabellen, Spielpläne, Bilanzen, neue Spielberichte) eine pro Sekunde, höchstens 150, und
   schickt sie an die Import-Seite.
3. Die Import-Seite lädt sie gepackt nach `data/inbox/latest.json.gz`. Daraus macht
   `.github/workflows/import.yml` mit `updater/mytt_import.py` die Daten der Webseite.

Was angekommen ist und was erkannt wurde, steht in `data/inbox/summary.json`. Zeigt mytischtennis eine
Sicherheitsabfrage, bricht der Knopf ab.

### Hinweis zu den Daten

- Gezeigt werden die **Q-TTR-Werte** aus den Mannschaftsmeldungen. Die tagesaktuellen TTR-Werte sind nur bei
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
