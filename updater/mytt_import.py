#!/usr/bin/env python3
"""Macht aus den Seiten, die der Lesezeichen-Knopf auf mytischtennis.de gesammelt hat
(data/inbox/latest.json.gz), die Daten der Webseite (data/club.json, reports.json, history.json).

Läuft automatisch in GitHub Actions (.github/workflows/import.yml), sobald neue Seiten hochgeladen wurden.
Zusätzlich entsteht data/inbox/summary.json: eine Übersicht, welche Seiten angekommen sind und was
darin erkannt wurde (zur Fehlersuche).
"""
from __future__ import annotations

import datetime as dt
import gzip
import hashlib
import json
import re
import sys
import urllib.parse
from collections import defaultdict
from pathlib import Path

from bs4 import BeautifulSoup

sys.path.insert(0, str(Path(__file__).resolve().parent))
import update as U  # noqa: E402

INBOX = U.DATA / "inbox"


def norm_url(u: str) -> str:
    p = urllib.parse.urlsplit(u)
    return urllib.parse.urlunsplit((p.scheme, p.netloc, p.path.rstrip("/"), p.query, ""))


def gid(u: str):
    m = re.search(r"/gruppe/(\d+)", u or "")
    return m.group(1) if m else None


def tid(u: str):
    m = re.search(r"/mannschaft/(\d+)", u or "")
    return m.group(1) if m else None


def roman(s: str):
    found = re.findall(r"\b([IVX]{1,4})\b", U.norm(re.sub(r"\(.*?\)", "", s or "")))
    return found[-1] if found else None


class Page:
    def __init__(self, raw):
        self.url = norm_url(raw["url"])
        self.final = norm_url(raw.get("final") or raw["url"])
        self.title = raw.get("title", "")
        self.size = len(raw.get("html", ""))
        self.soup = BeautifulSoup(raw.get("html", ""), "html.parser")
        self.g, self.t = gid(self.url), tid(self.url)
        self._cache = {}

    def get(self, name, fn):
        if name not in self._cache:
            try:
                self._cache[name] = fn(self.soup)
            except Exception as e:  # eine unbekannte Seite soll den Import nicht abbrechen
                print("  Auswertung fehlgeschlagen:", name, self.url, e)
                self._cache[name] = [] if name != "ttr" else {}
        return self._cache[name]


def summarize(pages):
    out = []
    for p in pages:
        tables = []
        for t in U.read_tables(p.soup)[:8]:
            sample = [c["plain"][:40] for c in t["rows"][0]][:12] if t["rows"] else []
            tables.append({"headers": t["headers"][:14], "rows": len(t["rows"]), "sample": sample})
        scripts = []
        for sc in p.soup.find_all("script"):
            txt = sc.string or sc.get_text() or ""
            if len(txt) > 200:
                scripts.append({"type": sc.get("type", ""), "len": len(txt), "start": txt[:160]})
        out.append({
            "url": p.url, "title": p.title, "size": p.size,
            "tables": tables, "scripts": scripts[:4],
            "found": {
                "tabelle": len(p.get("table", U.parse_group_table)),
                "spiele": len(p.get("meetings", U.parse_meetings)),
                "bilanz": len(p.get("bilanz", U.parse_bilanz)),
                "bericht": len(p.get("report", U.parse_report)),
                "ttr": len(p.get("ttr", U.parse_ttr_lists)),
            },
        })
    return out


def build(raw, cfg):
    pages = [Page(p) for p in raw.get("pages", [])]
    by_g = defaultdict(list)
    for p in pages:
        if p.g:
            by_g[p.g].append(p)
    summary = summarize(pages)

    own_club = cfg.get("clubName", "TTC 1992 München")
    own_tokens = [t for t in U.slug(own_club).split("-") if t not in ("e", "v", "ev")]

    def is_own(name: str) -> bool:
        n = U.slug(name)
        return bool(own_tokens) and all(t in n for t in own_tokens)

    # Mannschaften des Vereins
    club_page = next((p for p in pages if "/verein/" in p.url and p.url.endswith("/mannschaften")), None)
    teams, seen = [], set()
    if club_page:
        for a in club_page.soup.find_all("a", href=True):
            href = urllib.parse.urljoin(club_page.url, a["href"])
            g, t = gid(href), tid(href)
            if not g or not t or "pokal" in href.lower() or (g, t) in seen:
                continue
            seen.add((g, t))
            tr = a.find_parent("tr")
            cells = [U.norm(td.get_text(" ", strip=True)) for td in tr.find_all(["td", "th"])] if tr else []
            name = cells[0] if cells and cells[0] else U.norm(a.get_text(" ", strip=True))
            name = U.norm(re.sub(r"\(\s*\d+er\s*\)", "", name))
            league = next((c for c in cells if re.search(r"liga|klasse|gruppe", c, re.I) and c != name), "")
            teams.append({"name": name, "league": league, "g": g, "t": t})

    # TTR aus der Mannschaftsmeldung
    ttr = {}
    for p in pages:
        if "/verein/" in p.url and "meldung" in p.url:
            for k, v in p.get("ttr", U.parse_ttr_lists).items():
                ttr.setdefault(k, {}).update(v)

    # Spielberichte nach Adresse
    report_pages = {}
    for p in pages:
        games = p.get("report", U.parse_report)
        if games:
            report_pages[p.url] = games
            report_pages[p.final] = games

    old_reports = U.load_json(U.DATA / "reports.json", {})
    old_known = U.load_json(INBOX / "known.json", [])
    history = U.load_json(U.DATA / "history.json", {})
    reports, known, out_teams, opponents = {}, set(old_known), [], {}

    for team in teams:
        group_pages = by_g.get(team["g"], [])
        table = []
        for p in sorted(group_pages, key=lambda p: "tabelle" not in p.url):
            table = p.get("table", U.parse_group_table)
            if table:
                break
        table = [dict(r) for r in table]
        own_rows = [r for r in table if is_own(r["team"])]
        num = roman(team["name"])
        full = next((r["team"] for r in own_rows if roman(r["team"]) == num), None) or \
            (own_rows[0]["team"] if len(own_rows) == 1 else f"{own_club} {num}".strip() if num else own_club)
        for r in table:
            r["own"] = r["team"] == full
            r.pop("url", None)

        matches, mseen = [], set()
        for p in group_pages:
            for m in p.get("meetings", U.parse_meetings):
                if full not in (m["home"], m["away"]):
                    continue
                key = (m["date"], m["home"], m["away"])
                if key in mseen:
                    continue
                mseen.add(key)
                m = dict(m)
                rhref = m.pop("reportUrl", None)
                rurl = norm_url(urllib.parse.urljoin(p.url, rhref)) if rhref else None
                rid = hashlib.md5(rurl.encode()).hexdigest()[:12] if rurl else None
                m["id"] = rid or U.slug(f"{m['date']}-{m['home']}-{m['away']}")
                m["reportId"] = None
                if rid and rurl in report_pages:
                    reports[rid] = {"home": m["home"], "away": m["away"], "date": m["date"], "result": m["result"], "games": report_pages[rurl]}
                elif rid and rid in old_reports:
                    reports[rid] = old_reports[rid]
                if rid in reports:
                    m["reportId"] = rid
                    if m["result"] and reports[rid].get("games"):
                        known.add(rurl)  # fertiger Bericht: beim nächsten Mal nicht neu laden
                matches.append(m)

        players = []
        for p in sorted(group_pages, key=lambda p: "bilanz" not in p.url):
            if p.t == team["t"]:
                players = p.get("bilanz", U.parse_bilanz)
                if players:
                    break
        players = [dict(x) for x in players]
        for x in players:
            x["id"] = U.name_key(x["name"])
            x["ttr"] = x["ttr"] or ttr.get(x["id"], {}).get("q") or ttr.get(x["id"], {}).get("now")
            if ttr.get(x["id"], {}).get("now"):
                x["ttrCurrent"] = ttr[x["id"]]["now"]

        team_id = U.slug(team["name"]) or team["t"]
        # Gegner-Bilanzen, falls der Knopf sie mitgebracht hat
        for p in group_pages:
            if p.t and p.t != team["t"]:
                roster = p.get("bilanz", U.parse_bilanz)
                name = next((U.norm(h.get_text(" ", strip=True)) for h in p.soup.find_all(["h1", "h2"]) if h.get_text(strip=True)), "")
                row = next((r["team"] for r in table if r["team"] and r["team"] in name), None)
                if roster and row:
                    opponents.setdefault(team_id, {})[row] = [dict(x, id=U.name_key(x["name"])) for x in roster]

        out_teams.append({
            "id": team_id, "name": team["name"], "fullName": full, "league": team["league"],
            "table": table,
            "matches": sorted(matches, key=lambda m: (m["date"] or "9999", m["time"] or "")),
            "players": players,
        })

    usable = [t for t in out_teams if t["table"] or t["players"] or t["matches"]]
    return pages, summary, out_teams if usable else [], reports, history, opponents, sorted(known), club_page


def main():
    cfg = json.loads((Path(__file__).with_name("config.json")).read_text("utf-8"))
    src = INBOX / "latest.json.gz"
    raw = json.loads(gzip.decompress(src.read_bytes()).decode("utf-8"))
    pages, summary, teams, reports, history, opponents, known, club_page = build(raw, cfg)
    INBOX.mkdir(parents=True, exist_ok=True)
    (INBOX / "summary.json").write_text(json.dumps({"created": raw.get("created"), "stopped": raw.get("stopped"),
                                                    "pages": summary}, ensure_ascii=False, indent=1), "utf-8")
    if not teams:
        U.write_status(False, f"Import: {len(pages)} Seiten von mytischtennis angekommen, aber noch nicht auswertbar.")
        print("Keine auswertbaren Mannschaften – Daten bleiben unverändert. Siehe data/inbox/summary.json")
        return

    today = dt.date.today().isoformat()
    club_players = {}
    for t in teams:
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
        "source": "mytischtennis (Lesezeichen-Knopf)",
        "season": cfg.get("season"),
        "club": {"name": cfg.get("clubName"), "url": club_page.url if club_page else cfg.get("clubUrl")},
        "teams": teams,
        "players": club_players,
        "opponents": opponents,
    }
    for name, obj in (("club.json", club_json), ("reports.json", reports), ("history.json", history)):
        (U.DATA / name).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), "utf-8")
    (INBOX / "known.json").write_text(json.dumps(known), "utf-8")
    U.write_status(True, "ok")
    print(f"Import fertig: {len(teams)} Mannschaften, {len(club_players)} Spieler, {len(reports)} Spielberichte.")


if __name__ == "__main__":
    main()
