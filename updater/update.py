#!/usr/bin/env python3
"""Holt die öffentlichen Daten eines Vereins von click-TT und schreibt sie als JSON
für die Webseite (data/club.json, data/reports.json, data/history.json).

Benutzung:
    pip install -r updater/requirements.txt
    python updater/update.py            # nutzt updater/config.json
    python updater/update.py --dry-run  # nur abrufen und anzeigen, nichts schreiben

Gelesen werden nur öffentliche click-TT-Seiten (Vereinsseite, Mannschaftsporträts,
Gruppentabellen, Spielberichte, Mannschaftsmeldungen). Fertige Spielberichte werden
nur einmal geladen und danach aus data/reports.json wiederverwendet.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"


class Blocked(Exception):
    """click-TT verweigert den Zugriff (z. B. Bot-Schutz für Rechenzentrums-IPs)."""


# ---------------------------------------------------------------- Hilfsfunktionen

def norm(text: str) -> str:
    text = unicodedata.normalize("NFC", text or "")
    return re.sub(r"\s+", " ", text.replace("\xa0", " ")).strip()


def slug(text: str) -> str:
    t = norm(text).lower()
    for a, b in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        t = t.replace(a, b)
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", t).strip("-")


def name_key(name: str) -> str:
    """'Mustermann, Max' und 'Max Mustermann' ergeben denselben Schlüssel."""
    n = norm(name)
    if "," in n:
        last, first = [p.strip() for p in n.split(",", 1)]
        n = f"{first} {last}"
    return slug(n)


def display_name(name: str) -> str:
    n = norm(name)
    if "," in n:
        last, first = [p.strip() for p in n.split(",", 1)]
        return f"{first} {last}".strip()
    return n


def pair(text: str):
    m = re.search(r"(\d+)\s*:\s*(\d+)", text or "")
    return [int(m.group(1)), int(m.group(2))] if m else None


def to_int(text: str):
    m = re.search(r"-?\d+", (text or "").replace("\u2212", "-"))
    return int(m.group()) if m else None


def query_param(url: str, key: str):
    vals = urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get(key)
    return vals[0] if vals else None


# ---------------------------------------------------------------- Abruf

class Fetcher:
    def __init__(self, base: str, user_agent: str, delay: float):
        self.base, self.ua, self.delay = base, user_agent, delay
        self.count = 0
        self._last = 0.0

    def absolute(self, href: str) -> str:
        return urllib.parse.urljoin(self.base, href)

    def get(self, url: str) -> BeautifulSoup:
        url = self.absolute(url)
        wait = self.delay - (time.time() - self._last)
        if wait > 0:
            time.sleep(wait)
        req = urllib.request.Request(url, headers={
            "User-Agent": self.ua,
            "Accept": "text/html,application/xhtml+xml",
            "Accept-Language": "de-DE,de;q=0.9",
        })
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=40) as r:
                    self.final_url = r.geturl()
                    raw = r.read()
                    charset = r.headers.get_content_charset() or "utf-8"
                break
            except urllib.error.HTTPError as e:
                if e.code in (401, 403, 429):
                    raise Blocked(f"HTTP {e.code} für {url}") from e
                if e.code == 404 or attempt == 2:
                    raise RuntimeError(f"HTTP {e.code} für {url} (gelandet auf {e.geturl()})") from e
            except urllib.error.URLError:
                if attempt == 2:
                    raise
            time.sleep(3 * (attempt + 1))
        self._last = time.time()
        self.count += 1
        html = raw.decode(charset, "replace")
        if "Access Denied" in html[:500] or "/verify?" in html[:2000]:
            raise Blocked(f"Zugriff verweigert für {url}")
        return BeautifulSoup(html, "html.parser")


# ---------------------------------------------------------------- Tabellen lesen

def cell_info(cell):
    links = [a.get("href") for a in cell.find_all("a") if a.get("href")]
    return {"text": norm(cell.get_text(" / ", strip=True)), "plain": norm(cell.get_text(" ", strip=True)), "links": links}


def read_tables(soup: BeautifulSoup):
    """Alle Tabellen als {headers, rows} – Zeilen sind Listen von Zellen."""
    tables = []
    for table in soup.find_all("table"):
        if table.find("table"):  # Layout-Tabelle mit verschachtelten Tabellen
            continue
        rows = table.find_all("tr")
        if not rows:
            continue
        headers, body = None, []
        for tr in rows:
            cells = tr.find_all(["th", "td"])
            if not cells:
                continue
            if headers is None and tr.find("th"):
                headers = []
                for c in cells:
                    span = int(c.get("colspan", 1) or 1)
                    headers += [norm(c.get_text(" ", strip=True))] * span
                continue
            row = []
            for c in cells:
                info = cell_info(c)
                row += [info] * int(c.get("colspan", 1) or 1)
            body.append(row)
        if headers is None and body:
            headers = [c["plain"] for c in body.pop(0)]
        tables.append({"headers": headers or [], "rows": body})
    return tables


def find_col(headers, *patterns):
    for i, h in enumerate(headers):
        for p in patterns:
            if re.search(p, h, re.I):
                return i
    return None


def cell(row, i):
    return row[i] if i is not None and i < len(row) else {"text": "", "plain": "", "links": []}


def links_with(soup, action: str):
    seen, out = set(), []
    for a in soup.find_all("a", href=True):
        href = a["href"]
        if f"/{action}?" in href or href.startswith(f"{action}?"):
            if href not in seen:
                seen.add(href)
                out.append((href, norm(a.get_text(" ", strip=True)), a))
    return out


# ---------------------------------------------------------------- Seiten auswerten

def parse_group_table(soup):
    for t in read_tables(soup):
        h = t["headers"]
        team_c, pts_c = find_col(h, r"^Mannschaft"), find_col(h, r"^Punkte")
        if team_c is None or pts_c is None:
            continue
        rank_c = find_col(h, r"^Rang|^Platz")
        games_c = find_col(h, r"^Spiele$")
        diff_c = find_col(h, r"^\+/?-|^Diff")
        matches_c = find_col(h, r"^Begegnungen|^Beg")
        s_c, u_c, n_c = find_col(h, r"^S$"), find_col(h, r"^U$"), find_col(h, r"^N$")
        rows, last_rank = [], None
        for r in t["rows"]:
            name = cell(r, team_c)["plain"]
            if not name:
                continue
            rank = to_int(cell(r, rank_c)["plain"]) or last_rank
            last_rank = rank
            rows.append({
                "rank": rank,
                "team": name,
                "matches": to_int(cell(r, matches_c)["plain"]),
                "won": to_int(cell(r, s_c)["plain"]),
                "drawn": to_int(cell(r, u_c)["plain"]),
                "lost": to_int(cell(r, n_c)["plain"]),
                "games": cell(r, games_c)["plain"] or None,
                "diff": to_int(cell(r, diff_c)["plain"]),
                "points": cell(r, pts_c)["plain"],
                "url": next((l for l in cell(r, team_c)["links"] if "teamPortrait" in l), None),
            })
        if rows:
            return rows
    return []


DATE_RE = re.compile(r"(\d{1,2})\.(\d{1,2})\.(\d{2,4})")
TIME_RE = re.compile(r"\b(\d{1,2}):(\d{2})\b")


def parse_meetings(soup):
    """Spielplan-Tabelle (Heim-/Gastmannschaft, Datum, Ergebnis, Bericht)."""
    for t in read_tables(soup):
        h = t["headers"]
        home_c, away_c = find_col(h, r"^Heim"), find_col(h, r"^Gast")
        if home_c is None or away_c is None:
            continue
        date_c = find_col(h, r"^Datum")
        time_c = find_col(h, r"^Zeit")
        res_c = find_col(h, r"^Spiele$|^Erg")
        out, last_date = [], None
        for r in t["rows"]:
            home, away = cell(r, home_c)["plain"], cell(r, away_c)["plain"]
            if not home or not away:
                continue
            row_text = " ".join(c["plain"] for c in r)
            dm = DATE_RE.search(cell(r, date_c)["plain"]) or DATE_RE.search(row_text)
            if dm:
                y = int(dm.group(3)); y += 2000 if y < 100 else 0
                last_date = f"{y:04d}-{int(dm.group(2)):02d}-{int(dm.group(1)):02d}"
            tm = TIME_RE.search(cell(r, time_c)["plain"]) or TIME_RE.search(cell(r, date_c)["plain"])
            report = None
            for c in r:
                for l in c["links"]:
                    if "groupMeetingReport" in l:
                        report = l
            result = pair(cell(r, res_c)["plain"]) if res_c is not None else None
            status = None
            if re.search(r"verlegt|abgesetzt|kampflos|n\.?\s*an", row_text, re.I):
                status = norm(re.search(r"verlegt|abgesetzt|kampflos|n\.?\s*an\.?", row_text, re.I).group())
            out.append({
                "date": last_date,
                "time": f"{int(tm.group(1)):02d}:{tm.group(2)}" if tm else None,
                "home": home,
                "away": away,
                "result": result,
                "status": status,
                "reportUrl": report,
            })
        if out:
            return out
    return []


def parse_bilanz(soup):
    """Spielerbilanzen aus dem Mannschaftsporträt."""
    for t in read_tables(soup):
        h = t["headers"]
        name_c = find_col(h, r"Name|Spieler")
        total_c = find_col(h, r"^Gesamt|^Bilanz")
        if name_c is None or total_c is None:
            continue
        if find_col(h, r"Doppel") is not None and find_col(h, r"Einsatz|Einsätze") is None:
            continue
        rank_c = find_col(h, r"^Rang|^Pos|^Nr")
        eins_c = find_col(h, r"Eins")
        ttr_c = find_col(h, r"TTR")
        pos_cols = [(i, hh) for i, hh in enumerate(h) if re.fullmatch(r"\d\.?", hh)]
        players = []
        for r in t["rows"]:
            name = cell(r, name_c)["plain"]
            if not name or not re.search(r"[A-Za-zÄÖÜäöü]", name):
                continue
            players.append({
                "name": display_name(name),
                "rank": cell(r, rank_c)["plain"] or None,
                "appearances": to_int(cell(r, eins_c)["plain"]),
                "positions": {hh.strip("."): pair(cell(r, i)["plain"]) for i, hh in pos_cols if pair(cell(r, i)["plain"])},
                "total": pair(cell(r, total_c)["plain"]) or [0, 0],
                "ttr": to_int(cell(r, ttr_c)["plain"]) if ttr_c is not None else None,
            })
        if players:
            return players
    return []


def parse_report(soup):
    """Einzelergebnisse eines Spielberichts."""
    for t in read_tables(soup):
        h = t["headers"]
        set_cols = [i for i, hh in enumerate(h) if re.fullmatch(r"\d\.?", hh)]
        sets_c = find_col(h, r"^Sätze|^Saetze")
        if not set_cols or sets_c is None:
            continue
        first_set = set_cols[0]
        player_cols = [i for i in range(1, first_set)]
        if len(player_cols) < 2:
            continue
        home_c, away_c = player_cols[-2], player_cols[-1]
        games = []
        for r in t["rows"]:
            label = cell(r, 0)["plain"]
            res = pair(cell(r, sets_c)["plain"])
            if not res:
                continue
            def players(i):
                txt = cell(r, i)["text"]
                return [display_name(p) for p in re.split(r"\s+/\s+", txt) if p.strip()]
            sets = [cell(r, i)["plain"] for i in set_cols if pair(cell(r, i)["plain"])]
            games.append({
                "label": label,
                "home": players(home_c),
                "away": players(away_c),
                "sets": sets,
                "result": res,
                "winner": "home" if res[0] > res[1] else "away" if res[1] > res[0] else None,
            })
        if games:
            return games
    return []


def parse_ttr_lists(soup):
    """Mannschaftsmeldung: Name → {"q": Q-TTR, "now": aktueller TTR (falls angezeigt)}."""
    out = {}
    for t in read_tables(soup):
        h = t["headers"]
        q_c, name_c = find_col(h, r"Q-?TTR"), find_col(h, r"Name|Spieler")
        now_c = next((i for i, hh in enumerate(h) if re.fullmatch(r"TTR(-Wert)?", hh, re.I)), None)
        if name_c is None or (q_c is None and now_c is None):
            continue
        for r in t["rows"]:
            name = cell(r, name_c)["plain"]
            if not name:
                continue
            e = out.setdefault(name_key(name), {})
            if q_c is not None and to_int(cell(r, q_c)["plain"]):
                e["q"] = to_int(cell(r, q_c)["plain"])
            if now_c is not None and to_int(cell(r, now_c)["plain"]):
                e["now"] = to_int(cell(r, now_c)["plain"])
    return out


def diagnose(f: Fetcher) -> str:
    """Kurzer Blick auf die Startseite von click-TT: wohin leitet sie weiter, welche Links gibt es?"""
    out = []
    for url in ("https://bttv.click-tt.de/", "https://bttv.click-tt.de/cgi-bin/WebObjects/nuLigaTTDE.woa/"):
        try:
            soup = f.get(url)
            links = [h for h, _, _ in [(a["href"], "", None) for a in soup.find_all("a", href=True)]
                     if re.search(r"club|verein|WebObjects|wa/", h, re.I)][:12]
            out.append(f"{url} -> {getattr(f, 'final_url', '?')} '{norm(soup.title.get_text()) if soup.title else ''}' links={links}")
        except Exception as e:
            out.append(f"{url} -> {e}")
    return " || ".join(out)[:1500]


# ---------------------------------------------------------------- Hauptablauf

def load_json(path: Path, default):
    try:
        return json.loads(path.read_text("utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def run(cfg, dry_run=False):
    club_url = cfg["clubUrl"]
    if "HIER_VEREINSNUMMER" in club_url:
        notice("Noch keine Vereinsadresse in updater/config.json (clubUrl) – es bleiben die Beispieldaten.")
        return
    # Ein mytischtennis-Vereinslink enthält dieselbe Vereinsnummer wie click-TT.
    m = re.search(r"mytischtennis\.de/.*/verein/(\d+)", club_url)
    if m:
        club_url = f"https://bttv.click-tt.de/cgi-bin/WebObjects/nuLigaTTDE.woa/wa/clubInfoDisplay?club={m.group(1)}"
    f = Fetcher(club_url, cfg.get("userAgent", "ttc-bilanz/1.0"), float(cfg.get("delaySeconds", 2)))
    own_club = cfg.get("clubName", "")
    own_tokens = [t for t in slug(own_club).split("-") if t not in ("e", "v", "ev")]

    def is_own(name: str) -> bool:
        n = slug(name)
        return bool(own_tokens) and all(t in n for t in own_tokens)
    old_reports = load_json(DATA / "reports.json", {})
    history = load_json(DATA / "history.json", {})

    try:
        club = f.get(club_url)
    except RuntimeError as e:
        raise RuntimeError(f"{e} | Diagnose: {diagnose(f)}") from e
    pages = [club]
    for href, _, _ in links_with(club, "clubTeams")[:1]:
        pages.append(f.get(href))

    # Mannschaften des Vereins finden
    teams, seen = [], set()
    for page in pages:
        for href, text, a in links_with(page, "teamPortrait"):
            key = (query_param(href, "teamtable"), query_param(href, "championship"))
            if key in seen:
                continue
            seen.add(key)
            tr = a.find_parent("tr")
            row = [norm(td.get_text(" ", strip=True)) for td in tr.find_all("td")] if tr else []
            league = next((c for c in row if c and c != text and not re.fullmatch(r"[\d\s:./-]*", c)), "")
            teams.append({"name": text, "league": league, "url": href})
    if not teams:
        raise RuntimeError(f"Keine Mannschaften auf {club_url} gefunden (Seitentitel: {norm(club.title.get_text()) if club.title else '-'})")
    print(f"{len(teams)} Mannschaften gefunden", flush=True)

    # Mannschaftsmeldungen mit TTR-Werten
    ttr = {}
    pool_links = []
    for page in pages:
        pool_links += [h for h, _, _ in links_with(page, "clubPools")]
    for href in dict.fromkeys(pool_links):
        try:
            for k, v in parse_ttr_lists(f.get(href)).items():
                ttr.setdefault(k, {}).update(v)
        except Blocked:
            raise
        except Exception as e:  # eine fehlende Meldung soll den Lauf nicht abbrechen
            print("  Mannschaftsmeldung übersprungen:", e)

    reports = {}
    opponents = {}
    out_teams = []
    for team in teams:
        print("•", team["name"], team["league"], flush=True)
        portrait = f.get(team["url"])
        group_href = next((h for h, _, _ in links_with(portrait, "groupPage")), None)
        group = f.get(group_href) if group_href else None
        table = parse_group_table(group) if group else []
        own_names = {r["team"] for r in table if is_own(r["team"])}
        team_full = next(iter(own_names), team["name"]) if len(own_names) <= 1 else team["name"]
        for r in table:
            r["own"] = r["team"] == team_full
        if group_href and not team["league"]:
            team["league"] = norm((group.find("h1") or group.find("h2") or group).get_text(" ", strip=True))[:80]

        matches = parse_meetings(portrait)
        if not matches and group:
            matches = [m for m in parse_meetings(group) if team_full in (m["home"], m["away"])]
        for m in matches:
            rid = query_param(m["reportUrl"], "meeting") if m["reportUrl"] else None
            m["id"] = rid or slug(f"{m['date']}-{m['home']}-{m['away']}")
            m["reportId"] = rid
            if rid:
                if rid in old_reports and old_reports[rid].get("games") and m["result"]:
                    reports[rid] = old_reports[rid]
                else:
                    try:
                        games = parse_report(f.get(m["reportUrl"]))
                        reports[rid] = {"home": m["home"], "away": m["away"], "date": m["date"], "result": m["result"], "games": games}
                    except Blocked:
                        raise
                    except Exception as e:
                        print("  Spielbericht übersprungen:", rid, e)
            m.pop("reportUrl", None)

        players = parse_bilanz(portrait)
        for p in players:
            p["id"] = name_key(p["name"])
            p["ttr"] = p["ttr"] or ttr.get(p["id"], {}).get("q") or ttr.get(p["id"], {}).get("now")
            if ttr.get(p["id"], {}).get("now"):
                p["ttrCurrent"] = ttr[p["id"]]["now"]

        team_id = slug(team["name"]) or slug(team_full)
        if cfg.get("fetchOpponentRosters", True):
            for r in table:
                if r.get("own") or not r.get("url") or r["team"] in opponents.get(team_id, {}):
                    continue
                try:
                    roster = parse_bilanz(f.get(r["url"]))
                    for p in roster:
                        p["id"] = name_key(p["name"])
                    opponents.setdefault(team_id, {})[r["team"]] = roster
                except Blocked:
                    raise
                except Exception as e:
                    print("  Gegner übersprungen:", r["team"], e)
        for r in table:
            r.pop("url", None)

        out_teams.append({
            "id": team_id,
            "name": team["name"],
            "fullName": team_full,
            "league": team["league"],
            "table": table,
            "matches": sorted(matches, key=lambda m: (m["date"] or "9999", m["time"] or "")),
            "players": players,
        })

    # Spieler des Vereins zusammenführen + TTR-Verlauf
    today = dt.date.today().isoformat()
    club_players = {}
    for t in out_teams:
        for p in t["players"]:
            cp = club_players.setdefault(p["id"], {"id": p["id"], "name": p["name"], "ttr": None, "teams": []})
            cp["teams"].append(t["id"])
            cp["ttr"] = cp["ttr"] or p["ttr"]
            if p.get("ttrCurrent"):
                cp["ttrCurrent"] = p["ttrCurrent"]
    for pid, cp in club_players.items():
        if cp["ttr"]:
            h = history.setdefault(pid, [])
            if not h or h[-1][1] != cp["ttr"]:
                h.append([today, cp["ttr"]])

    club_json = {
        "generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "demo": False,
        "season": cfg.get("season"),
        "club": {"name": own_club, "url": f.absolute(club_url)},
        "teams": out_teams,
        "players": club_players,
        "opponents": opponents,
    }
    print(f"Fertig: {f.count} Seiten abgerufen, {len(reports)} Spielberichte, {len(club_players)} Spieler.")
    if dry_run:
        print(json.dumps(club_json, ensure_ascii=False, indent=1)[:4000])
        return
    DATA.mkdir(exist_ok=True)
    for name, obj in (("club.json", club_json), ("reports.json", reports), ("history.json", history)):
        tmp = DATA / (name + ".tmp")
        tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), "utf-8")
        tmp.replace(DATA / name)


def notice(msg: str, level: str = "notice"):
    """Meldung ausgeben – in GitHub Actions als Hinweis in der Übersicht des Laufs."""
    print(f"::{level}::{msg}" if os.environ.get("GITHUB_ACTIONS") else msg, flush=True)


def write_status(ok: bool, message: str):
    """data/status.json nur bei Änderung neu schreiben, damit nicht jeder Lauf einen Commit erzeugt."""
    path = DATA / "status.json"
    old = load_json(path, {})
    if old.get("ok") == ok and old.get("message") == message:
        return
    DATA.mkdir(exist_ok=True)
    path.write_text(json.dumps({"ok": ok, "message": message,
                                "since": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")},
                               ensure_ascii=False), "utf-8")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", default=str(Path(__file__).with_name("config.json")))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    cfg = json.loads(Path(args.config).read_text("utf-8"))
    try:
        run(cfg, args.dry_run)
        if not args.dry_run and "HIER_VEREINSNUMMER" not in cfg["clubUrl"]:
            write_status(True, "ok")
    except Blocked as e:
        write_status(False, f"gesperrt: {e}")
        # Bestehende Daten bleiben unverändert; kein Umgehen des Schutzes.
        msg = (f"click-TT hat den Abruf abgelehnt ({e}). Die vorhandenen Daten bleiben unverändert. "
               "Das Skript von einem normalen Internetanschluss (z. B. zu Hause) ausführen.")
        if os.environ.get("GITHUB_ACTIONS"):
            notice(msg, "warning")  # kein Fehler, damit nicht alle 30 Minuten eine Fehler-Mail kommt
        else:
            sys.exit(msg)
    except SystemExit as e:
        if e.code not in (0, None):
            write_status(False, str(e.code)[:300])
        raise
    except Exception as e:  # unerwarteter Fehler beim Auslesen: festhalten, alte Daten behalten
        import traceback
        write_status(False, f"Fehler: {type(e).__name__}: {e}"[:1800])
        traceback.print_exc()
        if not os.environ.get("GITHUB_ACTIONS"):
            raise


if __name__ == "__main__":
    main()
