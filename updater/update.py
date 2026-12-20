#!/usr/bin/env python3
"""Holt die Daten eines Vereins von click-TT und schreibt sie als JSON
für die Webseite (data/club.json, data/reports.json, data/history.json).

Benutzung:
    pip install -r updater/requirements.txt
    python updater/update.py            # nutzt updater/config.json
    python updater/update.py --dry-run  # nur abrufen und anzeigen, nichts schreiben

Gelesen werden die click-TT-Seiten (Vereinsseite, Mannschaftsporträts, Gruppentabellen,
Spielberichte, Mannschaftsmeldungen). Die Mannschaften und Gruppen-IDs kommen von der
öffentlichen BTTV-Vereinsseite, die Ligadaten von den öffentlichen click-TT-Gruppenseiten.
Optional kann ein eigener click-TT-Zugang genutzt werden (CLICKTT_USER / CLICKTT_PASSWORD
als Umgebungsvariablen bzw. GitHub-Secrets). Fertige Spielberichte werden
nur einmal geladen und danach aus data/reports.json wiederverwendet.
"""
from __future__ import annotations

import argparse
import datetime as dt
import http.cookiejar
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


class LoginError(Exception):
    """Anmeldung bei click-TT hat nicht geklappt (falsche Zugangsdaten, Captcha, neues Formular)."""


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
    """'Mustermann, Max' und 'Max Mustermann' ergeben denselben Schlüssel. Vermerke wie '(SBEM)' zählen nicht."""
    n = norm(re.sub(r"\s*\([A-ZÄÖÜ]{2,6}\)\s*", " ", name or ""))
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
        self.final_url = base
        self.memo = {}
        # Cookies merken, damit die click-TT-Anmeldung für alle weiteren Seiten gilt
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def absolute(self, href: str) -> str:
        return urllib.parse.urljoin(self.base, href)

    def get(self, url: str) -> BeautifulSoup:
        url = self.absolute(url)
        if url not in self.memo:
            self.memo[url] = (self._open(url), self.final_url)
        soup, self.final_url = self.memo[url]
        return soup

    def post(self, url: str, fields: dict, referer: str) -> BeautifulSoup:
        return self._open(url, urllib.parse.urlencode(fields).encode(), referer)

    def _open(self, url: str, data: bytes | None = None, referer: str | None = None) -> BeautifulSoup:
        wait = self.delay - (time.time() - self._last)
        if wait > 0:
            time.sleep(wait)
        headers = {
            "User-Agent": self.ua,
            "Accept": "text/html,application/xhtml+xml",
            "Accept-Language": "de-DE,de;q=0.9",
        }
        if data is not None:
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        if referer:
            headers["Referer"] = referer
            headers["Origin"] = "{0.scheme}://{0.netloc}".format(urllib.parse.urlparse(referer))
        req = urllib.request.Request(url, data=data, headers=headers)
        for attempt in range(3 if data is None else 1):  # ein Login wird nie wiederholt
            try:
                with self.opener.open(req, timeout=40) as r:
                    self.final_url = r.geturl()
                    raw = r.read()
                    charset = r.headers.get_content_charset() or "utf-8"
                break
            except urllib.error.HTTPError as e:
                if data is not None:
                    self.final_url = e.geturl()
                    raw, charset = e.read(), e.headers.get_content_charset() or "utf-8"
                    break
                if e.code in (401, 403, 429):
                    raise Blocked(f"HTTP {e.code} für {url}") from e
                if e.code == 404 or attempt == 2:
                    raise RuntimeError(f"HTTP {e.code} für {url} (gelandet auf {e.geturl()})") from e
            except urllib.error.URLError:
                if attempt == 2 or data is not None:
                    raise
            time.sleep(3 * (attempt + 1))
        self._last = time.time()
        self.count += 1
        html = raw.decode(charset, "replace")
        self.last_html = html
        if os.environ.get("TTC_DEBUG"):
            dump(url, html)
        if "Access Denied" in html[:500] or "/verify?" in html[:2000]:
            raise Blocked(f"Zugriff verweigert für {url}")
        return BeautifulSoup(html, "html.parser")


_dumped = {}


def dump(url: str, html: str):
    """Zur Fehlersuche: von jeder Seitenart die erste Seite in data/debug speichern."""
    kind = re.search(r"/wa/(\w+)", url)
    kind = kind.group(1) if kind else re.sub(r"\W+", "_", urllib.parse.urlparse(url).path)[-40:]
    n = _dumped.get(kind, 0)
    if n >= 2:
        return
    _dumped[kind] = n + 1
    d = DATA / "debug"
    d.mkdir(parents=True, exist_ok=True)
    (d / f"{kind}-{n}.html").write_text(f"<!-- {url} -->\n" + html, "utf-8")


# ---------------------------------------------------------------- Anmeldung bei click-TT

LOGIN_URL = "https://bttv.click-tt.de/cgi-bin/WebObjects/nuLigaTTDE.woa/wa/login?federation=ByTTV&region=DE"
HOME_HOST = "click-tt.de"
CAPTCHA_RE = re.compile(r"g-recaptcha|recaptcha/api|h-captcha|hcaptcha\.com|cf-turnstile|challenges\.cloudflare|frc-captcha|friendlycaptcha", re.I)


def short_url(url: str) -> str:
    u = urllib.parse.urlparse(url or "")
    return f"{u.netloc}{u.path}"


def describe_page(soup, url: str) -> str:
    """Aufbau einer Seite für die Fehlersuche – nur Struktur, keine Werte."""
    forms = []
    for fm in soup.find_all("form"):
        inputs = [f"{i.get('name') or '?'}:{(i.get('type') or i.name).lower()}" for i in fm.find_all(["input", "button", "select"])]
        forms.append(f"{(fm.get('method') or 'get').upper()} {short_url(urllib.parse.urljoin(url, fm.get('action') or url))} [{', '.join(inputs)}]")
    scripts = sorted({urllib.parse.urlparse(urllib.parse.urljoin(url, sc['src'])).netloc + urllib.parse.urlparse(sc['src']).path
                      for sc in soup.find_all("script", src=True)})[:8]
    title = norm(soup.title.get_text()) if soup.title else ""
    captcha = "ja" if CAPTCHA_RE.search(str(soup)) else "nein"
    return f"Seite {short_url(url)} '{title}' Formulare={forms or '-'} Skripte={scripts or '-'} Captcha={captcha}"


def form_fields(form) -> dict:
    data = {}
    for inp in form.find_all(["input", "select", "textarea"]):
        name, kind = inp.get("name"), (inp.get("type") or "text").lower()
        if not name or kind in ("submit", "button", "image", "reset"):
            continue
        if kind in ("checkbox", "radio") and not inp.has_attr("checked"):
            continue
        if inp.name == "select":
            opt = inp.find("option", selected=True) or inp.find("option")
            data[name] = opt.get("value", "") if opt else ""
        else:
            data[name] = inp.get("value", "")
    button = form.find(lambda t: t.name in ("button", "input") and (t.get("type") or "submit").lower() == "submit" and t.get("name"))
    if button:
        data[button["name"]] = button.get("value", "")
    return data


def user_field(form):
    for inp in form.find_all("input"):
        kind, name = (inp.get("type") or "text").lower(), inp.get("name") or ""
        if kind == "email" or (kind == "text" and re.search(r"user|login|mail|name|benutzer|kennung|account", name + " " + (inp.get("id") or ""), re.I)):
            return name
    texts = [i.get("name") for i in form.find_all("input") if (i.get("type") or "text").lower() == "text" and i.get("name")]
    return texts[0] if texts else None


def login(f: Fetcher, user: str, password: str | None):
    """Mit dem eigenen click-TT-Zugang anmelden (ganz normales Login-Formular).
    Ohne Passwort wird nur das Formular angeschaut (zur Fehlersuche)."""
    soup = f.get(LOGIN_URL)
    url = f.final_url
    for step in range(3):  # manche Anmeldungen fragen erst den Benutzernamen, dann das Passwort
        if CAPTCHA_RE.search(str(soup)):
            raise LoginError("Die Anmeldeseite verlangt ein Captcha – das wird nicht umgangen. " + describe_page(soup, url))
        form = next((fm for fm in soup.find_all("form") if fm.find("input", attrs={"type": "password"})), None)
        two_step = None
        if form is None:
            two_step = next((fm for fm in soup.find_all("form") if user_field(fm)), None)
            if two_step is None:
                if step and HOME_HOST in urllib.parse.urlparse(url).netloc:
                    return  # angemeldet und zurück bei click-TT
                raise LoginError("Kein Anmeldeformular gefunden. " + describe_page(soup, url))
        if password is None:
            raise LoginError("Zugangsdaten fehlen (Secrets CLICKTT_USER / CLICKTT_PASSWORD). " + describe_page(soup, url))
        fm = form or two_step
        fields = form_fields(fm)
        uf = user_field(fm)
        if uf:
            fields[uf] = user
        if form is not None:
            fields[form.find("input", attrs={"type": "password"})["name"]] = password
        action = urllib.parse.urljoin(url, fm.get("action") or url)
        if (fm.get("method") or "get").lower() != "post":
            raise LoginError("Das Anmeldeformular schickt per GET – abgebrochen, damit das Passwort nicht in einer Adresse landet. " + describe_page(soup, url))
        soup = f.post(action, fields, referer=url)
        url = f.final_url
        if form is not None:
            break
    for _ in range(3):  # Weiterleitungs-Formulare (nur versteckte Felder), die sonst JavaScript abschickt
        auto = next((fm for fm in soup.find_all("form") if fm.find("input") and all(
            (i.get("type") or "text").lower() in ("hidden", "submit") for i in fm.find_all("input"))), None)
        if auto is None or soup.find("input", attrs={"type": "password"}):
            break
        action = urllib.parse.urljoin(url, auto.get("action") or url)
        if (auto.get("method") or "get").lower() == "post":
            soup = f.post(action, form_fields(auto), referer=url)
        else:
            soup = f.get(action + ("&" if "?" in action else "?") + urllib.parse.urlencode(form_fields(auto)))
        url = f.final_url
    if soup.find("input", attrs={"type": "password"}):
        hint = soup.find(class_=re.compile(r"error|alert|danger|message|feedback", re.I))
        hint = norm(hint.get_text(" ", strip=True))[:160] if hint else ""
        raise LoginError(f"Anmeldung abgelehnt{': ' + hint if hint else ''} – Benutzername/Passwort in den Secrets prüfen. " + describe_page(soup, url))
    if HOME_HOST not in urllib.parse.urlparse(url).netloc:
        raise LoginError("Nach der Anmeldung nicht zu click-TT zurückgekommen. " + describe_page(soup, url))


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
        ort_c = find_col(h, r"^Ort$")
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
                    if re.search(r"groupMeetingReport|spielbericht|begegnung", l, re.I):
                        report = l
            result = pair(cell(r, res_c)["plain"]) if res_c is not None else None
            venue = None
            vc = cell(r, ort_c)
            for l in vc["links"]:
                if "clubInfoDisplay" in l and query_param(l, "club"):
                    nm = re.search(r"\((\d+)\)", vc["plain"])
                    venue = f"{query_param(l, 'club')}:{nm.group(1) if nm else 1}"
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
                "venue": venue,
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
            if not name or not re.search(r"[A-Za-zÄÖÜäöü]", name) or "/" in name:
                continue  # leer oder ein Doppelpaar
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
        set_cols = [i for i, hh in enumerate(h) if re.fullmatch(r"\d\.?(\s*Satz)?", hh)]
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
            label = re.sub(r"^(D\d)-D\d$", r"\1", cell(r, 0)["plain"])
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


TTR_MISSING: list = []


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
            if not to_int(cell(r, q_c)["plain"] if q_c is not None else "") and len(TTR_MISSING) < 12:
                TTR_MISSING.append(" | ".join(f"{i}:{c['plain']}" for i, c in enumerate(r))[:220] + f"  || q_c={q_c} Kopf: " + " | ".join(f"{i}:{x}" for i, x in enumerate(h))[:200])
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


# ---------------------------------------------------------------- Mannschaften finden

CT = "https://bttv.click-tt.de/cgi-bin/WebObjects/nuLigaTTDE.woa/wa/"


def bttv_teams(f: Fetcher, club_nr: str):
    """Mannschaften mit Gruppen- und Mannschafts-IDs von der öffentlichen BTTV-Vereinsseite."""
    soup = f.get(f"https://www.bttv.de/ligen/vereine/verein/mannschaften/v/{club_nr}")
    out, seen = [], set()
    for tr in soup.find_all("tr"):
        cells = tr.find_all("td")
        if not cells:
            continue
        for a in tr.find_all("a", href=True):
            m = re.search(r"/click-tt/ByTTV/([^/]+)/.*?/gruppe/(\d+)/mannschaft/(\d+)", a["href"])
            if not m or "pokal" in a["href"].lower() or (m.group(2), m.group(3)) in seen:
                continue
            seen.add((m.group(2), m.group(3)))
            name = norm(re.sub(r"\(\s*\d+er\s*\)", "", cells[0].get_text(" ", strip=True)))
            out.append({"name": name, "league": norm(re.sub(r"\(Bayerischer TTV[^)]*\)", "", cells[-1].get_text(" ", strip=True))),
                        "round": m.group(1), "group": m.group(2), "teamtable": m.group(3)})
    return out


def roman(s: str):
    found = re.findall(r"\b([IVX]{1,4})\b", norm(re.sub(r"\(.*?\)", "", s or "")))
    return found[-1] if found else None


def championship_candidates(found, round_):
    """Mögliche click-TT-Spielrunden (z. B. 'B011 2026/27') zu einer mytischtennis-Runde ('26-27', 'JVR-26-27')."""
    m = re.search(r"(\d\d)-+(\d\d)$", round_ or "")
    if not m:
        return list(found)
    season = f"20{m.group(1)}/{m.group(2)}"
    prefix = re.sub(r"[-_]+$", "", round_[:m.start()]).upper()
    same = [c for c in found if season in c]
    if prefix:
        first = [c for c in same if prefix in c.upper()] + [c for c in same if re.search(r"\bJ", c)]
    else:
        first = [c for c in same if re.fullmatch(r"\S+ " + re.escape(season), c)]
    codes = list(dict.fromkeys(c.split()[0] for c in found if " " in c)) or ["B011"]
    guesses = [f"{code} {prefix} {season}" if prefix else f"{code} {season}" for code in codes]
    return list(dict.fromkeys(first + same + guesses))


def discover_teams(f: Fetcher, club_nr: str, own_club: str, is_own, cfg):
    """Mannschaften des Vereins in click-TT finden – nur über öffentliche Seiten."""
    notes, champs, club_link = [], [], None
    if cfg.get("clickttClubId"):
        club_link = CT + f"clubInfoDisplay?club={cfg['clickttClubId']}"
    for q in ([] if club_link else [club_nr, own_club]):
        if not q:
            continue
        try:
            s = f.get(CT + "clubSearch?" + urllib.parse.urlencode({"federation": "ByTTV", "searchFor": q}))
        except RuntimeError as e:
            notes.append(f"Vereinssuche: {e}")
            continue
        for a in s.find_all("a", href=True):
            c = query_param(a["href"], "championship")
            if c and c not in champs:
                champs.append(c)
        if "clubInfoDisplay" in f.final_url:
            club_link = f.final_url
        ids = [query_param(a["href"], "club") for a in s.find_all("a", href=True)
               if re.search(r"/(clubMeetings|clubMemberRoles|clubOffersDisplay|clubTeams|clubPools)\?", a["href"])]
        ids = [i for i in ids if i]
        if ids and not club_link:
            club_link = CT + "clubInfoDisplay?club=" + max(set(ids), key=ids.count)
        for href, text, _ in links_with(s, "clubInfoDisplay"):
            if not club_link and (is_own(text) or not text):
                club_link = f.absolute(href)
        if champs or club_link:
            break
    notes.append(f"Spielrunden: {champs or '-'}")

    def own_portrait(group_page, teamtable, team_name):
        portraits = links_with(group_page, "teamPortrait")
        href = next((h for h, _, _ in portraits if teamtable and query_param(h, "teamtable") == teamtable), None)
        if not href:
            own = [(h, txt) for h, txt, _ in portraits if is_own(txt)]
            href = next((h for h, txt in own if roman(txt) == roman(team_name)), own[0][0] if len(own) == 1 else None)
        return f.absolute(href) if href else None

    # Weg 1: Mannschaftsliste des Vereins in click-TT (öffentlich), Gruppenseite → eigenes Porträt
    if club_link:
        cid = query_param(club_link, "club")
        try:
            club_teams = f.get(CT + f"clubTeams?club={cid}")
            teams, seen, cups = [], set(), []
            for tr in club_teams.find_all("tr"):
                cells = tr.find_all("td")
                link = next((a["href"] for a in tr.find_all("a", href=True) if "groupPage?" in a["href"]), None)
                if not cells or not link:
                    continue
                name = norm(cells[0].get_text(" ", strip=True))
                if "pokal" in (query_param(link, "championship") or "").lower():
                    league = norm(re.sub(r"\(Bayerischer TTV[^)]*\)", "", cells[1].get_text(" ", strip=True))) if len(cells) > 1 else ""
                    cups.append({"name": name, "league": league or "Pokal", "url": f.absolute(link)})
                    continue
                key = (query_param(link, "championship"), query_param(link, "group"), name)
                if key in seen:
                    continue
                seen.add(key)
                league = norm(re.sub(r"\(Bayerischer TTV[^)]*\)", "", cells[1].get_text(" ", strip=True))) if len(cells) > 1 else ""
                try:
                    href = own_portrait(f.get(link), None, name)
                except RuntimeError as e:
                    notes.append(f"{name}: {e}")
                    continue
                if href:
                    teams.append({"name": name, "league": league, "url": href})
                else:
                    notes.append(f"{name}: eigene Mannschaft in der Gruppe nicht erkannt")
            if teams:
                notes.append("über die click-TT-Mannschaftsliste")
                return teams, cups, club_link, notes
            notes.append("Mannschaftsliste leer")
        except (RuntimeError, Blocked) as e:
            notes.append(f"Mannschaftsliste: {e}")

    # Weg 2: Mannschaften von bttv.de, dann die öffentlichen Gruppenseiten von click-TT
    try:
        listed = bttv_teams(f, club_nr)
    except Exception as e:
        notes.append(f"BTTV-Vereinsseite: {e}")
        return [], [], club_link, notes
    teams = []
    for t in listed:
        group_page, used = None, None
        for c in championship_candidates(champs, t["round"])[:6]:
            try:
                gp = f.get(CT + "groupPage?" + urllib.parse.urlencode({"championship": c, "group": t["group"]}))
            except RuntimeError:
                continue
            if links_with(gp, "teamPortrait"):
                group_page, used = gp, c
                break
        if group_page is None:
            notes.append(f"{t['name']}: Gruppe {t['group']} nicht gefunden")
            continue
        href = own_portrait(group_page, t["teamtable"], t["name"])
        if not href:
            notes.append(f"{t['name']}: eigene Mannschaft in Gruppe {t['group']} nicht erkannt")
            continue
        teams.append({"name": t["name"], "league": t["league"], "url": href})
        if used not in champs:
            champs.append(used)
    notes.append("über bttv.de und die Gruppenseiten")
    return teams, [], club_link or f"https://www.bttv.de/ligen/vereine/verein/v/{club_nr}", notes


# ---------------------------------------------------------------- Hauptablauf

def load_json(path: Path, default):
    try:
        return json.loads(path.read_text("utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


# ---------------------------------------------------------------- Turniere (öffentlicher Turnierkalender)

def parse_tournament_rows(soup):
    out = []
    for t in read_tables(soup):
        if "Turnier" not in t["headers"]:
            continue
        for r in t["rows"]:
            link = next((l for c in r for l in c["links"] if "tournamentCalendarDetail" in l), None)
            if not link:
                continue
            dates = DATE_RE.findall(r[0]["plain"])
            iso = [f"{(int(y) + 2000 if int(y) < 100 else int(y)):04d}-{int(m):02d}-{int(d):02d}" for d, m, y in dates]
            name_cell = r[1] if len(r) > 1 else r[0]
            out.append({"id": query_param(link, "tournament"), "url": link, "date": iso[0] if iso else None,
                        "dateTo": iso[-1] if iso else None, "text": name_cell["plain"],
                        "region": r[2]["plain"] if len(r) > 2 else "", "open": r[3]["plain"] if len(r) > 3 else "",
                        "ages": r[4]["plain"] if len(r) > 4 else ""})
    return out


def parse_tournament_matches(soup):
    """Turnier-Spielergebnisse: Runde, Zeit, Spieler, Gegner, Sätze, Ergebnis."""
    out = []
    for t in read_tables(soup):
        h = t["headers"]
        p_c, o_c = find_col(h, r"^Spieler"), find_col(h, r"^Gegner")
        if p_c is None or o_c is None:
            continue
        set_cols = [i for i, x in enumerate(h) if re.fullmatch(r"\d\.", x)]
        res_c = find_col(h, r"^Sätze")
        rnd = None
        for r in t["rows"]:
            texts = [c["plain"] for c in r]
            if len(set(texts)) == 1:
                rnd = texts[0]
                continue
            if texts[0].startswith("Tag") or len(texts) <= max(p_c, o_c):
                continue
            a, b = texts[p_c], texts[o_c]
            if not a or not b:
                continue
            sets = [x for x in (texts[i] for i in set_cols if i < len(texts)) if re.fullmatch(r"\d+:\d+", x)]
            res = pair(texts[res_c]) if res_c is not None and res_c < len(texts) else None
            if not res:
                continue
            tm = DATE_RE.search(texts[0]); tt = TIME_RE.search(texts[0])
            out.append({"round": rnd, "date": f"{tm.group(3)}-{int(tm.group(2)):02d}-{int(tm.group(1)):02d}" if tm else None,
                        "time": f"{int(tt.group(1)):02d}:{tt.group(2)}" if tt else None,
                        "a": [display_name(x) for x in a.split("/")], "b": [display_name(x) for x in b.split("/")],
                        "sets": sets, "result": res, "winner": "a" if res[0] > res[1] else "b"})
    return out


def update_tournaments(f, club_nr, now, own_keys):
    """Turniere der letzten 6 Wochen und der nächsten 4 Wochen, an denen Vereinsspieler teilnehmen."""
    path = DATA / "tournaments.json"
    cache = load_json(path, {"tournaments": {}})
    today = now.date()
    months = {today.replace(day=1)}
    prev = (today.replace(day=1) - dt.timedelta(days=1)).replace(day=1)
    months.add(prev)
    nxt = (today.replace(day=28) + dt.timedelta(days=5)).replace(day=1)
    months.add(nxt)
    months.add((nxt.replace(day=28) + dt.timedelta(days=5)).replace(day=1))
    rows = []
    for mth in sorted(months):
        try:
            rows += parse_tournament_rows(f.get(CT + f"tournamentCalendar?federation=ByTTV&date={mth.isoformat()}"))
        except Blocked:
            raise
        except Exception as e:
            print("  Turnierkalender übersprungen:", mth, e)
    budget = [90]  # höchstens so viele Turnierseiten pro Lauf
    lo, hi = (today - dt.timedelta(days=42)).isoformat(), (today + dt.timedelta(days=70)).isoformat()
    iso_today = today.isoformat()

    def prio(r):  # laufende zuerst, dann kommende ohne Details (nur 1 Seite), dann die jüngsten, übrige kommende zuletzt
        end = r["dateTo"] or r["date"] or ""
        o = cache["tournaments"].get(r["id"]) or {}
        lacks = (r["date"] or "") > iso_today and ("ages" not in o or not o.get("pdf"))
        return (0 if (r["date"] or "") <= iso_today <= end else 1 if lacks else 2 if end < iso_today else 3, "" if end >= iso_today else "~" + str(10**9 - int(end.replace("-", "") or 0)), r["date"] or "")
    for row in sorted({r["id"]: r for r in rows}.values(), key=prio):
        if not row["date"] or not (lo <= (row["dateTo"] or row["date"]) and row["date"] <= hi):
            continue
        # nur Turniere in Oberbayern oder vom Landesverband (Anreise aus München realistisch)
        if not re.search(r"Oberbayern", row["region"]) and "Bayerischer Tischtennis-Verband" not in row["text"]:
            continue
        old = cache["tournaments"].get(row["id"])
        if old and "ages" not in old:  # altes Format ohne Anmeldedaten: neu laden
            old = None
        end = row["dateTo"] or row["date"]
        if old:
            age = now - dt.datetime.fromisoformat(old["fetched"])
            live = row["date"] <= today.isoformat() <= (dt.date.fromisoformat(end) + dt.timedelta(days=2)).isoformat()
            done = old.get("final") and end < today.isoformat()
            if done or (not live and age < dt.timedelta(hours=20)):
                continue
        if budget[0] <= 0:
            continue
        try:
            budget[0] -= 1
            d = f.get(f.absolute(row["url"]))
            title = norm((d.find("h1") or d).get_text(" ", strip=True))
            links = [(f.absolute(a["href"]), norm(a.get_text(" ", strip=True))) for a in d.find_all("a", href=True)]
            pdf = next((h for h, x in links if "TournamentReportFOP" in h and "type=2" not in h), None)
            signup = next((h for h, x in links if re.search(r"anmeld|meldung|registr|nennung", x + " " + h, re.I)
                           and "TournamentReportFOP" not in h and "tournamentPlayerList" not in h), None)
            web = next((h for h, x in links if h.startswith("http") and "click-tt.de" not in h and "bttv.de" not in h
                        and not re.search(r"facebook|instagram|twitter|youtube|nuliga|mytischtennis|datenautomaten", h)), None)
            info_text = norm(d.get_text(" ", strip=True))
            m_dead = re.search(r"Meldeschluss[:\s]*([0-9.]+\s*[0-9:]*\s*(Uhr)?)", info_text)
            m_place = re.search(r"(Austragungsort|Spiellokal|Halle)[:\s]+(.{5,90}?)(?=\s(?:Veranstalter|Ausrichter|Turnierleitung|Meldeschluss|Konkurrenzen|Startgeld|Kontakt)\b|$)", info_text)
            comps = []
            for t in read_tables(d):
                if "Konkurrenzen" not in t["headers"]:
                    continue
                for r in t["rows"]:
                    pl = next((x for c in r for x in c["links"] if "tournamentPlayerList" in x), None)
                    res = next((x for c in r for x in c["links"] if "tournamentMatchesReport" in x), None)
                    if pl:
                        comps.append({"name": r[0]["plain"], "class": r[1]["plain"] if len(r) > 1 else "", "when": r[3]["plain"] if len(r) > 3 else "",
                                      "open": r[2]["plain"] if len(r) > 2 else "", "pl": pl, "res": res, "id": query_param(pl, "competition")})
            out_comps = []
            # Während des Turniers nur die Konkurrenzen mit Vereinsspielern neu laden (spart Seitenabrufe)
            if old and row["date"] <= today.isoformat() and now - dt.datetime.fromisoformat(old["fetched"]) < dt.timedelta(hours=20):
                known = {c["id"] for c in old["competitions"]}
                comps = [c for c in comps if c["id"] in known]
            far = row["date"] > (today + dt.timedelta(days=14)).isoformat()
            old_comps = {c["id"]: c for c in (cache["tournaments"].get(row["id"]) or {}).get("competitions", [])}
            for c in comps:
                if far:  # Teilnehmerlisten erst 2 Wochen vorher laden – bis dahin reichen die Eckdaten
                    oc = old_comps.get(c["id"], {})
                    out_comps.append({"id": c["id"], "name": c["name"], "class": c["class"], "when": c["when"], "hasResults": False,
                                      "field": oc.get("field", 0), "ours": oc.get("ours", []), "matches": [], "open": c.get("open", "")})
                    continue
                if budget[0] <= 0:
                    break
                budget[0] -= 1
                plist = f.get(f.absolute(c["pl"]))
                players, ours = [], []
                for t in read_tables(plist):
                    n_c, v_c = find_col(t["headers"], r"^Name"), find_col(t["headers"], r"^Verein")
                    q_c, pl_c = find_col(t["headers"], r"Q-?TTR"), find_col(t["headers"], r"Platz")
                    if n_c is None or v_c is None:
                        continue
                    for r in t["rows"]:
                        nm = " / ".join(display_name(x) for x in cell(r, n_c)["plain"].split("/"))
                        club = cell(r, v_c)["plain"]
                        e = {"name": nm, "club": re.sub(r"\s*\(\d+\)\s*$", "", club), "ttr": to_int(cell(r, q_c)["plain"]) if q_c is not None else None,
                             "place": cell(r, pl_c)["plain"] if pl_c is not None else None}
                        e["place"] = None if e["place"] in ("", "-") else e["place"]
                        players.append(e)
                        if f"({club_nr})" in club or name_key(nm) in own_keys and "1992" in club:
                            ours.append(e)
                upcoming = row["date"] > today.isoformat()
                if not ours and not upcoming:
                    continue
                matches = []
                if c["res"] and budget[0] > 0:
                    budget[0] -= 1
                    keys = {name_key(p["name"]) for p in ours}
                    matches = [m for m in parse_tournament_matches(f.get(f.absolute(c["res"])))
                               if any(name_key(x) in keys for x in m["a"] + m["b"])]
                    ttr_of = {name_key(p["name"]): p["ttr"] for p in players}
                    for m in matches:
                        m["ttrA"] = [ttr_of.get(name_key(x)) for x in m["a"]]
                        m["ttrB"] = [ttr_of.get(name_key(x)) for x in m["b"]]
                out_comps.append({"id": c["id"], "name": c["name"], "class": c["class"], "when": c["when"], "hasResults": bool(c["res"]),
                                  "field": len(players), "ours": ours, "matches": matches, "open": c.get("open", "")})
            cache["tournaments"][row["id"]] = {
                "id": row["id"], "name": re.sub(r"\s+", " ", title), "date": row["date"], "dateTo": row["dateTo"], "region": row["region"],
                "url": f.absolute(row["url"]), "competitions": out_comps, "fetched": now.isoformat(timespec="seconds"),
                "open": row.get("open", ""), "ages": row.get("ages", ""), "pdf": pdf, "signup": signup, "web": web,
                "deadline": m_dead.group(1).strip() if m_dead else None, "place": m_place.group(2).strip() if m_place else None,
                "final": end < today.isoformat() and all(c["hasResults"] for c in out_comps) and budget[0] > 0}
            if budget[0] <= 0:  # unvollständig: beim nächsten Lauf erneut
                cache["tournaments"][row["id"]]["fetched"] = (now - dt.timedelta(days=2)).isoformat(timespec="seconds")
            print(f"• Turnier {title[:60]}: {sum(len(c['ours']) for c in out_comps)} Vereinsspieler", flush=True)
        except Blocked:
            raise
        except Exception as e:
            print("  Turnier übersprungen:", row["id"], e)
    # alte Turniere (älter als 1 Jahr) entfernen
    cutoff = (today - dt.timedelta(days=365)).isoformat()
    cache["tournaments"] = {k: v for k, v in cache["tournaments"].items() if (v.get("dateTo") or v.get("date") or "") >= cutoff}
    return cache

def parse_club_venues(soup):
    """Spiellokale von clubInfoDisplay: {Nummer: {name, addr, maps, info}}."""
    lines = [norm(x) for x in soup.get_text("\n", strip=True).split("\n") if norm(x)]
    routes = [a["href"] for a in soup.find_all("a", href=True) if a.get_text(strip=True) == "Routenplaner"]
    out, ri = {}, 0
    starts = [(i, re.match(r"^Spiellokal\s*(\d+)$", l).group(1)) for i, l in enumerate(lines) if re.match(r"^Spiellokal\s*(\d+)$", l)]
    for k, (i, n) in enumerate(starts):
        end = starts[k + 1][0] if k + 1 < len(starts) else len(lines)
        block = []
        for l in lines[i + 1:end]:
            if re.match(r"^(Spielbetrieb|Mannschaften und|Für den Inhalt)", l):
                break
            block.append(l)
        if not block:
            continue
        addr = next((l for l in block if re.search(r"\b\d{5}\b", l)), None)
        maps = None
        if "Routenplaner" in block:
            maps = routes[ri] if ri < len(routes) else None
            ri += 1
        extra = [l for l in block[1:] if l not in (addr, "Routenplaner") and not re.search(r"https?://|www\.|^(Mobil|Tel|Telefon|Fax)\b|^[\d /+-]{6,}$", l)]
        out[n] = {"name": block[0] if block[0] != addr else "", "addr": addr or "", "maps": maps, "info": " · ".join(extra)[:120]}
    return out


def update_venues(f, out_teams, now, dry_run):
    path = DATA / "venues.json"
    cache = load_json(path, {})
    need = set()
    for t in out_teams:
        for m in t["matches"] + t.get("group", []):
            if m.get("venue"):
                need.add(m["venue"].split(":")[0])
    budget = 60
    for cid in sorted(need, key=lambda c: cache.get(c, {}).get("fetched", "")):
        e = cache.get(cid)
        if e and now - dt.datetime.fromisoformat(e["fetched"]) < dt.timedelta(days=30 if e.get("list") else 2):
            continue
        if budget <= 0:
            break
        budget -= 1
        try:
            new = parse_club_venues(f.get(CT + f"clubInfoDisplay?club={cid}"))
            for n, v in new.items():  # Koordinaten behalten, wenn die Adresse gleich bleibt
                o = (e or {}).get("list", {}).get(n)
                if o and o.get("addr") == v["addr"] and "lat" in o:
                    v["lat"], v["lon"] = o["lat"], o.get("lon")
            cache[cid] = {"fetched": now.isoformat(timespec="seconds"), "list": new}
        except Blocked:
            raise
        except Exception as ex:
            print("  Spiellokal", cid, ex)
    # Koordinaten für die Mini-Karten (OpenStreetMap Nominatim, höchstens 1 Anfrage pro Sekunde, Ergebnis bleibt gespeichert)
    geo_budget = 40
    for cid in sorted(need):
        for n, v in (cache.get(cid, {}).get("list") or {}).items():
            if geo_budget <= 0 or not v.get("addr"):
                continue
            if "lat" in v and (v["lat"] is not None or (v.get("geoTry") or "") > (now - dt.timedelta(days=14)).isoformat()):
                continue
            geo_budget -= 1
            v["lat"] = v["lon"] = None
            v["geoTry"] = now.isoformat(timespec="seconds")
            for q in (v["addr"], f"{v['name']}, {v['addr']}" if v.get("name") else None):
                if not q:
                    continue
                try:
                    time.sleep(1.2)
                    req = urllib.request.Request("https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
                        {"format": "json", "limit": 1, "countrycodes": "de", "q": q}), headers={"User-Agent": "ttc-bilanz-vereinsseite/1.0", "Accept-Language": "de"})
                    with urllib.request.urlopen(req, timeout=20) as r:
                        hits = json.loads(r.read().decode("utf-8"))
                    if hits:
                        v["lat"], v["lon"] = round(float(hits[0]["lat"]), 6), round(float(hits[0]["lon"]), 6)
                        break
                except Exception as ex:
                    print("  Geocoding", q[:40], ex)
                    break
    if not dry_run:
        path.write_text(json.dumps(cache, ensure_ascii=False, separators=(",", ":")), "utf-8")
    out = {}
    for cid in need:
        for n, v in (cache.get(cid, {}).get("list") or {}).items():
            out[f"{cid}:{n}"] = {k: x for k, x in v.items() if k != "geoTry"}
    print(f"• Spiellokale: {len(out)} Hallen von {len(need)} Vereinen ({60 - budget} neu geladen)", flush=True)
    return out


def run(cfg, dry_run=False):
    club_url = cfg["clubUrl"]
    if "HIER_VEREINSNUMMER" in club_url:
        notice("Noch keine Vereinsadresse in updater/config.json (clubUrl) – es bleiben die Beispieldaten.")
        return
    if cfg.get("season", "auto") == "auto":  # Saison wechselt im Juli
        today = dt.date.today()
        y = today.year if today.month >= 7 else today.year - 1
        cfg["season"] = f"{y}/{(y + 1) % 100:02d}"
    m = re.search(r"/verein/(\d+)", club_url)
    club_nr = str(cfg.get("clubNumber") or (m.group(1) if m else ""))
    f = Fetcher(CT, cfg.get("userAgent", "ttc-bilanz/1.0"), float(cfg.get("delaySeconds", 2)))
    own_club = cfg.get("clubName", "")
    own_tokens = [t for t in slug(own_club).split("-") if t not in ("e", "v", "ev")]

    def is_own(name: str) -> bool:
        n = slug(name)
        return bool(own_tokens) and all(t in n for t in own_tokens)
    old_reports = load_json(DATA / "reports.json", {})
    history = load_json(DATA / "history.json", {})
    for k in [k for k in history if re.search(r"-(sbem|spv|wes|sbe|sbm)-", k)]:
        history.setdefault(re.sub(r"-(sbem|spv|wes|sbe|sbm)-", "-", k), history.pop(k))
    old_club = load_json(DATA / "club.json", {})
    now = dt.datetime.now(dt.timezone.utc)
    # Gegner-Aufstellungen ändern sich selten: höchstens einmal am Tag neu laden
    roster_cache, roster_stamp = {}, now.isoformat(timespec="seconds")
    if not old_club.get("demo") and old_club.get("opponentsFetched"):
        if now - dt.datetime.fromisoformat(old_club["opponentsFetched"]) < dt.timedelta(hours=20):
            roster_cache, roster_stamp = old_club.get("opponents", {}), old_club["opponentsFetched"]

    # Optional: mit eigenem click-TT-Zugang anmelden (nicht nötig, die Ligaseiten sind öffentlich)
    user, password = os.environ.get("CLICKTT_USER", "").strip(), os.environ.get("CLICKTT_PASSWORD") or None
    if user and password:
        login(f, user, password)
        print("Bei click-TT angemeldet.", flush=True)

    teams, cups, club_url, notes = discover_teams(f, club_nr, own_club, is_own, cfg)
    if not teams:
        raise RuntimeError("Keine Mannschaften gefunden. " + " | ".join(notes)[:1500])
    print(f"{len(teams)} Mannschaften gefunden ({'; '.join(notes)})", flush=True)
    notes = RUN_NOTES

    # Mannschaftsmeldungen mit Q-TTR-Werten (eigener Verein täglich, Gegner wöchentlich neu)
    ttr_cache = load_json(DATA / "ttr_clubs.json", {"clubs": {}, "teams": {}})
    refreshed = [0]

    def club_ttr(club_id, max_age_days, page=None):
        entry = ttr_cache["clubs"].get(club_id)
        age = now - dt.datetime.fromisoformat(entry["fetched"]) if entry else None
        if entry and age < (dt.timedelta(days=max_age_days) if entry["ttr"] else dt.timedelta(hours=1)):
            return entry["ttr"]
        if refreshed[0] >= 30 and entry:  # pro Lauf nur einen Teil auffrischen
            return entry["ttr"]
        refreshed[0] += 1
        out = {}
        try:
            page = f.get(CT + "clubPools?club=" + club_id)
            season = cfg.get("season", "")
            links = [h for h, _, _ in links_with(page, "clubPools")
                     if query_param(h, "displayTyp") in ("vorrunde", "rueckrunde") and season in (query_param(h, "seasonName") or season)]
            if not links:  # keine passende Saison gefunden: alle Meldungen der Seite nehmen
                links = [h for h, _, _ in links_with(page, "clubPools") if query_param(h, "displayTyp") in ("vorrunde", "rueckrunde")]
            for href in dict.fromkeys(links):
                for k, v in parse_ttr_lists(f.get(href)).items():
                    out.setdefault(k, {}).update(v)
            print(f"  Q-TTR Verein {club_id}: {len(links)} Meldungen, {sum(1 for v in out.values() if v)} Werte", flush=True)
        except Blocked:
            raise
        except Exception as e:  # eine fehlende Meldung soll den Lauf nicht abbrechen
            print("  Mannschaftsmeldung übersprungen:", club_id, e)
            return entry["ttr"] if entry else {}
        ttr_cache["clubs"][club_id] = {"fetched": now.isoformat(timespec="seconds"), "ttr": out}
        return out

    own_id = query_param(club_url, "club") if "clubInfoDisplay" in club_url else None
    own_entry = ttr_cache["clubs"].get(own_id) if own_id else None
    if own_entry and sum(1 for v in own_entry["ttr"].values() if not v) > 3 \
            and now - dt.datetime.fromisoformat(own_entry["fetched"]) > dt.timedelta(hours=1):
        ttr_cache["clubs"].pop(own_id, None)  # Lücken: Meldung stündlich neu prüfen
    ttr = club_ttr(own_id, 1) if own_id else {}
    for line in TTR_MISSING:
        print("  ohne Q-TTR:", line, flush=True)
    if TTR_MISSING:
        RUN_NOTES.append("ohne Q-TTR: " + " ### ".join(TTR_MISSING[:4])[:1500])

    reports = {}
    opponents = {}
    out_teams = []
    prio = [slug(x) for x in cfg.get("ttrPriority", [])]
    order = {id(t): i for i, t in enumerate(teams)}
    teams = sorted(teams, key=lambda t: (prio.index(slug(t["name"])) if slug(t["name"]) in prio else len(prio), order[id(t)]))

    def add_reports(matches):
        for m in matches:
            rid = query_param(m["reportUrl"], "meeting") if m.get("reportUrl") else None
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
        # Gesamtspielplan der Gruppe: enthält auch die Termine der Rückrunde
        if group_href:
            full_url = CT + "groupPage?" + urllib.parse.urlencode({
                "displayTyp": "gesamt", "displayDetail": "meetings",
                "championship": query_param(f.absolute(group_href), "championship"),
                "group": query_param(f.absolute(group_href), "group")})
            try:
                all_group = parse_meetings(f.get(full_url))
                full = [m for m in all_group if team_full in (m["home"], m["away"])]
            except RuntimeError as e:
                all_group, full = [], []
                print("  Gesamtspielplan übersprungen:", e)
            venue_of = {(m["home"], m["away"]): m["venue"] for m in full if m.get("venue")}
            for m in matches:
                if not m.get("venue"):
                    m["venue"] = venue_of.get((m["home"], m["away"]))
            known_keys = {(m["home"], m["away"], m["date"]) for m in matches}
            pairs = {(m["home"], m["away"]) for m in matches if m["result"]}
            for m in full:
                if (m["home"], m["away"], m["date"]) in known_keys or (m["home"], m["away"]) in pairs:
                    continue
                matches.append(m)
        else:
            all_group = []
        if not matches and group:
            matches = [m for m in parse_meetings(group) if team_full in (m["home"], m["away"])]
        if not all_group and group:
            all_group = parse_meetings(group)
        # alle Begegnungen der Liga (auch ohne uns) – für Gegner-Ansicht und gemeinsame Gegner
        group_matches = [{"date": m["date"], "time": m["time"], "home": m["home"], "away": m["away"], "result": m["result"],
                          "status": m["status"], "venue": m["venue"],
                          "report": f.absolute(m["reportUrl"]) if m.get("reportUrl") else None}
                         for m in all_group if m["home"] and m["away"]]
        add_reports(matches)

        if not table:
            notes.append(f"{team['name']}: keine Tabelle (Porträt {short_url(team['url'])}?{urllib.parse.urlparse(team['url']).query}, Gruppe {group_href or '-'})")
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
                if r["team"] in roster_cache.get(team_id, {}) and r["team"] in ttr_cache["teams"]:
                    roster = [p for p in roster_cache[team_id][r["team"]] if "/" not in p["name"]]
                else:
                    try:
                        page = f.get(r["url"])
                        roster = parse_bilanz(page)
                        info = next((t for t in page.find_all("table") if re.match(r"\s*Verein", t.get_text(" ", strip=True))), None)
                        cid = next((query_param(h, "club") for h, _, _ in links_with(info, "clubInfoDisplay")), None) if info else None
                        if cid:
                            ttr_cache["teams"][r["team"]] = cid
                    except Blocked:
                        raise
                    except Exception as e:
                        print("  Gegner übersprungen:", r["team"], e)
                        continue
                cid = ttr_cache["teams"].get(r["team"])
                opp_ttr = club_ttr(cid, 7) if cid else {}
                try:
                    for p in roster:
                        p["id"] = name_key(p["name"])
                        q = opp_ttr.get(p["id"], {})
                        p["ttr"] = p.get("ttr") or q.get("q") or q.get("now")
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
            "group": sorted(group_matches, key=lambda m: (m["date"] or "9999", m["time"] or "")),
            "players": players,
            "_order": order[id(team)],
        })

    out_teams.sort(key=lambda t: t.pop("_order"))

    # Pokal: Begegnungen an die gleichnamige Mannschaft hängen (zählen nicht für die Tabelle)
    seen_cup = set()
    for cup in cups:
        try:
            u = cup["url"]
            full_url = CT + "groupPage?" + urllib.parse.urlencode({
                "displayTyp": "gesamt", "displayDetail": "meetings",
                "championship": query_param(u, "championship"), "group": query_param(u, "group")})
            cms = parse_meetings(f.get(full_url))
            if not cms:
                cms = parse_meetings(f.get(u))
        except Blocked:
            raise
        except Exception as e:
            notes.append(f"Pokal {cup['name']}: {e}")
            continue
        target = next((t for t in out_teams if t["name"] == cup["name"]), None) \
            or next((t for t in out_teams if slug(t["name"]).split("-")[0] == slug(cup["name"]).split("-")[0] and roman(t["name"]) == roman(cup["name"])), None)
        if not target:
            notes.append(f"Pokal {cup['name']}: keine passende Mannschaft")
            continue
        own_names = {t["fullName"] for t in out_teams}
        mine = []
        for m in cms:
            sides = [s for s in ("home", "away") if is_own(m[s])]
            if not sides:
                continue
            side = next((s for s in sides if m[s] == target["fullName"]), None)
            if not side:
                # eigene Mannschaft unter anderem Namen (z. B. ohne Nummer) – nur wenn eindeutig
                if len(sides) != 1 or (m[sides[0]] in own_names and m[sides[0]] != target["fullName"]):
                    continue
                side = sides[0]
            key = (m["home"], m["away"], m["date"], target["id"])
            if key in seen_cup:
                continue
            seen_cup.add(key)
            mine.append({**m, "cup": True, "competition": cup["league"], "own": side})
        add_reports(mine)
        print(f"• Pokal {cup['name']}: {len(mine)} Begegnungen", flush=True)
        target["matches"] = sorted(target["matches"] + mine, key=lambda m: (m["date"] or "9999", m["time"] or ""))

    # Spiellokale (Halle + Adresse) der Heimvereine
    try:
        venues = update_venues(f, out_teams, now, dry_run)
    except Blocked:
        raise
    except Exception as e:
        print("Spiellokale übersprungen:", e)
        venues = {}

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

    try:
        tourn = update_tournaments(f, club_nr, now, set(club_players))
    except Blocked:
        raise
    except Exception as e:
        print("Turniere übersprungen:", e)
        tourn = None
    if tourn is not None:
        latest = {}
        for t in sorted(tourn["tournaments"].values(), key=lambda t: t.get("date") or ""):
            for c in t["competitions"]:
                for p in c["ours"]:
                    if p.get("ttr") and "/" not in p["name"]:
                        latest[name_key(p["name"])] = (p["ttr"], t["date"], t["name"])
        for pid, cp in club_players.items():
            if not cp["ttr"] and pid in latest:
                cp["ttr"], d, n = latest[pid]
                cp["ttrSource"] = f"Turnier {n[:60]} ({d})"
    for pid, v in (cfg.get("ttrOverrides") or {}).items():
        if name_key(pid) in club_players and v:
            club_players[name_key(pid)]["ttr"] = int(v)
            club_players[name_key(pid)]["ttrSource"] = "von Hand eingetragen"
    for pid, cp in club_players.items():
        if cp.get("ttrSource") and cp["ttr"]:
            h = history.setdefault(pid, [])
            if not h or h[-1][1] != cp["ttr"]:
                h.append([today, cp["ttr"]])
    if not dry_run and tourn is not None:
        (DATA / "tournaments.json").write_text(json.dumps(tourn, ensure_ascii=False, separators=(",", ":")), "utf-8")
    if not dry_run:
        (DATA / "ttr_clubs.json").write_text(json.dumps(ttr_cache, ensure_ascii=False, separators=(",", ":")), "utf-8")
    club_json = {
        "generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "demo": False,
        "season": cfg.get("season"),
        "club": {"name": own_club, "url": f.absolute(club_url)},
        "teams": out_teams,
        "players": club_players,
        "opponents": opponents,
        "opponentsFetched": roster_stamp if roster_cache else now.isoformat(timespec="seconds"),
        "venues": venues,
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


RUN_NOTES: list = []


def write_status(ok: bool, message: str, login: str | None = None, notes=None):
    """data/status.json nur bei Änderung neu schreiben, damit nicht jeder Lauf einen Commit erzeugt."""
    path = DATA / "status.json"
    old = load_json(path, {})
    if old.get("ok") == ok and old.get("message") == message and old.get("login") == login and old.get("notes") == (notes or None):
        return
    DATA.mkdir(exist_ok=True)
    data = {"ok": ok, "message": message, "since": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")}
    if login:
        data["login"] = login
    if notes:
        data["notes"] = notes
    path.write_text(json.dumps(data, ensure_ascii=False), "utf-8")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", default=str(Path(__file__).with_name("config.json")))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    cfg = json.loads(Path(args.config).read_text("utf-8"))
    scheduled = os.environ.get("GITHUB_EVENT_NAME") == "schedule"
    status = load_json(DATA / "status.json", {})
    if scheduled and status.get("login") == "rejected":
        since = dt.datetime.fromisoformat(status["since"])
        if dt.datetime.now(dt.timezone.utc) - since < dt.timedelta(hours=23):
            # Nach einem abgelehnten Login nur einmal am Tag neu versuchen, damit das Konto nicht gesperrt wird
            notice("Letzter Login wurde abgelehnt – neuer Versuch erst morgen oder per Hand gestartet.")
            return
    try:
        run(cfg, args.dry_run)
        if not args.dry_run and "HIER_VEREINSNUMMER" not in cfg["clubUrl"]:
            write_status(True, "ok", notes=RUN_NOTES)
    except LoginError as e:
        rejected = str(e).startswith(("Anmeldung abgelehnt", "Die Anmeldeseite verlangt"))
        write_status(False, f"Login: {e}"[:1800], login="rejected" if rejected else "problem")
        notice(f"click-TT-Login: {e}", "warning")
        if not os.environ.get("GITHUB_ACTIONS"):
            sys.exit(str(e))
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
