"""Einmaliger Test: Welche Turnierseiten zeigt click-TT öffentlich? Gibt nur die Struktur ins Protokoll aus."""
import re, sys, urllib.parse
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from update import Fetcher, CT, links_with, norm, read_tables

f = Fetcher(CT, "ttc-bilanz/1.0 (private Vereinsseite; einmaliger Test)", 2.0)

def show(url, depth=0, seen=set()):
    if url in seen or len(seen) > 14:
        return None
    seen.add(url)
    try:
        s = f.get(url)
    except Exception as e:
        print("FEHLER", url, e); return None
    print("\n=== SEITE", url)
    print("Titel:", norm(s.title.get_text()) if s.title else "-", "| h1:", norm((s.find("h1") or s.find("h2") or s).get_text(" ", strip=True))[:120])
    for t in read_tables(s)[:4]:
        print("  Tabelle Kopf:", t["headers"][:10], "Zeilen:", len(t["rows"]))
        for r in t["rows"][:6]:
            print("    ", " | ".join(c["plain"] for c in r)[:200])
    links = [(a["href"], norm(a.get_text(" ", strip=True))) for a in s.find_all("a", href=True)]
    tl = [(h, x) for h, x in links if re.search(r"tournament|turnier", h, re.I)]
    print("  Turnier-Links:", len(tl))
    for h, x in tl[:25]:
        print("    ", x[:60], "->", h[:170])
    return s, tl

r = show(CT + "tournamentCalendar?federation=ByTTV")
r2 = show(CT + "tournamentCalendar?federation=ByTTV&circuit=&ageGroup=Jugend&date=2026-12-20")
cands = []
for res in (r, r2):
    if res:
        cands += [h for h, x in res[1] if re.search(r"Detail|tournament=", h)]
for h in list(dict.fromkeys(cands))[:4]:
    res = show(f.absolute(h))
    if res:
        for hh, x in res[1][:6]:
            if re.search(r"competition|result|ergebnis|Erg", hh + x, re.I):
                show(f.absolute(hh))
print("\nSeiten abgerufen:", f.count)
