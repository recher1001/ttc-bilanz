import json, re, sys
sys.path.insert(0, "updater")
import update as U
cfg = json.load(open("updater/config.json"))
f = U.Fetcher(U.CT, cfg.get("userAgent", "ttc-bilanz/1.0"), 2)
s = f.get(U.CT + "tournamentCalendar?federation=ByTTV&date=2027-01-01")
for t in U.read_tables(s):
    if "Turnier" in t["headers"]:
        print("HEADERS", t["headers"])
        for r in t["rows"][:3]:
            print("ROW", [c["plain"][:60] for c in r])
rows = U.parse_tournament_rows(s)
row = next(r for r in rows if "Oberbayern" in r["region"])
print("PARSED", row)
d = f.get(f.absolute(row["url"]))
for a in d.find_all("a", href=True):
    print("LINK", a.get_text(" ", strip=True)[:50], "|", a["href"][:160])
print("TEXT", U.norm(d.get_text(" ", strip=True))[:2500])
