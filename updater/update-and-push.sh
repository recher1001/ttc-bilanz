#!/bin/sh
# Für cron (Mac/Linux): Daten holen und auf GitHub hochladen.
cd "$(dirname "$0")/.." || exit 1
python3 updater/update.py || exit 1
git add data
git diff --cached --quiet || { git commit -m "Daten aktualisiert" && git push; }
