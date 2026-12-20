@echo off
REM Fuer die Windows-Aufgabenplanung: Daten holen und auf GitHub hochladen.
cd /d "%~dp0.."
python updater\update.py || exit /b 1
git add data
git diff --cached --quiet || (git commit -m "Daten aktualisiert" && git push)
