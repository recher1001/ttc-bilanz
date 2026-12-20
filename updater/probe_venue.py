import json, re, sys
sys.path.insert(0, "updater")
import update as U
cfg = json.load(open("updater/config.json"))
f = U.Fetcher(U.CT, cfg.get("userAgent", "ttc-bilanz/1.0"), 2)
for cid in ["14365", "24134"]:
    s = f.get(U.CT + f"clubInfoDisplay?club={cid}")
    txt = s.get_text("\n", strip=True)
    i = txt.find("Spiellokal")
    print("=== club", cid, "pos", i); print(txt[max(0, i - 200): i + 1500])
    for a in s.find_all("a", href=True):
        if re.search(r"maps|lokal|halle|geo", a["href"] + a.get_text(), re.I):
            print("LINK", a.get_text(" ", strip=True)[:60], a["href"][:200])
# Spielplan-Zeile mit Rohdaten
ct = f.get(U.CT + "clubTeams?club=14365")
g = next(a["href"] for a in ct.find_all("a", href=True) if "groupPage" in a["href"])
g = f.absolute(g); print("group", g)
u = g + "&displayTyp=gesamt&displayDetail=meetings"
s = f.get(u)
tab = max(s.find_all("table"), key=lambda x: len(x.find_all("tr")))
rows = tab.find_all("tr")
for r in rows[:3]: print(r)
# Mannschaftsportrait einer Mannschaft
tp = next((a["href"] for a in s.find_all("a", href=True) if "teamPortrait" in a["href"]), None)
if tp:
    s2 = f.get(tp); t2 = s2.get_text("\n", strip=True); i = t2.find("Spiellokal"); print("=== portrait", i, t2[max(0,i-300):i+800])
