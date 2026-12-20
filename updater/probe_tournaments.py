"""Einmaliger Test: Welche Turnierseiten zeigt click-TT öffentlich? Gibt nur die Struktur ins Protokoll aus."""
import re, sys
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from update import Fetcher, CT, norm, read_tables

f = Fetcher(CT, "ttc-bilanz/1.0 (private Vereinsseite; einmaliger Test)", 2.0)

def rows(url):
    s = f.get(url)
    out = []
    for t in read_tables(s):
        if "Turnier" in t["headers"]:
            for r in t["rows"]:
                link = next((l for c in r for l in c["links"] if "tournamentCalendarDetail" in l), None)
                out.append(([c["plain"] for c in r], link))
    pages = [a["href"] for a in s.find_all("a", href=True) if re.search(r"tournamentCalendar\?.*(page|startIndex|offset|navigation)", a["href"], re.I)]
    return s, out, pages

s, dec, pages = rows(CT + "tournamentCalendar?federation=ByTTV&date=2026-12-20")
print("Dezember Zeilen:", len(dec), "Seitenlinks:", pages[:5])
print("Formulare:", [(fm.get("action"), [i.get("name") for i in fm.find_all(["input", "select"])]) for fm in s.find_all("form")][:3])
for sel in s.find_all("select"):
    print("select", sel.get("name"), [o.get_text(strip=True) for o in sel.find_all("option")][:30])
for r, l in dec:
    print("  ", " | ".join(r)[:150], "->", (l or "")[-60:])
today = [(r, l) for r, l in dec if r[0].startswith(("19.12", "20.12"))]
print("Heute/gestern:", len(today))
detail = [l for r, l in today if l][:3] or [l for r, l in dec if l and "Oberbayern" in r[2]][:2]
for l in detail:
    d = f.get(f.absolute(l))
    print("\n=== DETAIL", norm((d.find("h1") or d).get_text(" ", strip=True))[:120])
    comps = []
    for t in read_tables(d):
        for r in t["rows"]:
            res = next((x for c in r for x in c["links"] if "tournamentMatchesReport" in x), None)
            pl = next((x for c in r for x in c["links"] if "tournamentPlayerList" in x), None)
            print("   ", " | ".join(c["plain"] for c in r)[:140], "Erg" if res else "-")
            comps.append((pl, res))
    for pl, res in comps[:2]:
        if pl:
            p = f.get(f.absolute(pl))
            for t in read_tables(p):
                print("   Teilnehmer Kopf", t["headers"], len(t["rows"]), "TTC 1992:", [" | ".join(c["plain"] for c in r) for r in t["rows"] if "311049" in " ".join(c["plain"] for c in r)][:5])
        if res:
            m = f.get(f.absolute(res))
            print("   ERGEBNISSE h1:", norm((m.find("h1") or m).get_text(" ", strip=True))[:100])
            for t in read_tables(m)[:6]:
                print("     Kopf", t["headers"][:12], "Zeilen", len(t["rows"]))
                for r in t["rows"][:5]:
                    print("       ", " | ".join(c["plain"] for c in r)[:220])
            txt = norm(m.get_text(" ", strip=True))
            print("     Text:", txt[:900])
print("\nSeiten abgerufen:", f.count)
