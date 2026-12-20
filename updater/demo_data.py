#!/usr/bin/env python3
"""Erzeugt FIKTIVE Beispieldaten (alle Namen erfunden), damit die Seite ohne echten
Abruf getestet werden kann. Wird von update.py überschrieben, sobald echte Daten da sind."""
import datetime as dt, json, random, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from update import name_key, slug

random.seed(7)
DATA = Path(__file__).resolve().parent.parent / "data"
FIRST = ["Max", "Lukas", "Jonas", "Felix", "Paul", "Leon", "Elias", "Noah", "Tim", "Ben", "Finn", "Moritz",
         "Anna", "Lea", "Mia", "Sophie", "Emil", "Theo", "David", "Simon", "Julian", "Niklas", "Jan", "Erik"]
LAST = ["Mustermann", "Beispiel", "Probst", "Lehmann", "Krause", "Vogel", "Sommer", "Winter", "Brandt", "Kaiser",
        "Fuchs", "Berger", "Roth", "Graf", "Hahn", "Lang", "Seidel", "Engel", "Busch", "Horn", "Thiel", "Kern"]
CLUBS = ["SV Musterdorf", "TSV Beispielstadt", "TTF Fantasia", "DJK Nirgendwo", "SC Phantasien", "TV Irgendwo",
         "FC Erfunden", "TTC Kleinwald", "SpVgg Seehausen-Demo"]
used = set()
def person():
    while True:
        n = f"{random.choice(FIRST)} {random.choice(LAST)}"
        if n not in used:
            used.add(n); return n
def sets(home_wins):
    """Satzergebnisse aus Sicht der Heimseite, passend zum Sieger."""
    lost = random.choice([0, 0, 1, 1, 1, 2, 2])
    order = ["w"] * 2 + ["l"] * lost
    random.shuffle(order); order.append("w")
    out = []
    for o in order:
        lo = random.choice([3, 5, 6, 7, 8, 9, 9, 10])
        a, b = (11, lo) if lo < 10 else (12, 10)
        if (o == "w") != home_wins: a, b = b, a
        out.append(f"{a}:{b}")
    return out, ([3, lost] if home_wins else [lost, 3])

today = dt.date.today()
_y = today.year if today.month >= 8 else today.year - 1
season_start = dt.date(_y, 9, 12)
SEASON = f"{_y}/{str(_y + 1)[2:]}"
club = "TTC München 1992"
teams, reports, players, opponents, history = [], {}, {}, {}, {}
for ti, (tname, league, base) in enumerate([("Herren", "Bezirksliga Süd", 1720), ("Herren II", "Bezirksklasse A Gr. 2", 1560),
                                           ("Herren III", "Kreisliga Gr. 3", 1420), ("Jugend 19", "Bezirksliga Jugend", 1300)]):
    full = f"{club} {tname.split()[-1] if ' ' in tname else ''}".strip() if tname != "Herren" else club
    if tname == "Jugend 19": full = club
    roster = [{"name": person(), "ttr": base + 120 - i * 35 + random.randint(-25, 25)} for i in range(6)]
    others = random.sample(CLUBS, 7)
    opp = {o: [{"name": person(), "ttr": base + 100 - i * 35 + random.randint(-60, 60)} for i in range(6)] for o in others}
    field = [full] + others
    stats = {t: {"m": 0, "w": 0, "d": 0, "l": 0, "g": [0, 0], "pts": [0, 0]} for t in field}
    bil = {p["name"]: {"pos": {}, "tot": [0, 0], "app": 0} for p in roster}
    matches = []
    for r, o in enumerate(others + others[:3]):
        date = season_start + dt.timedelta(days=14 * r + ti)
        home = r % 2 == 0
        h, a = (full, o) if home else (o, full)
        m = {"id": f"demo{ti}{r}", "date": date.isoformat(), "time": "19:30" if home else "18:00", "home": h, "away": a,
             "result": None, "status": None, "reportId": None}
        if date < today:
            rid = m["id"]; m["reportId"] = rid
            own = random.sample(roster, 4); own.sort(key=lambda p: -p["ttr"])
            them = sorted(random.sample(opp[o], 4), key=lambda p: -p["ttr"])
            hp, ap = (own, them) if home else (them, own)
            games, score = [], [0, 0]
            order = [("D1", [0, 1], [0, 1]), ("D2", [2, 3], [2, 3])] + [(f"{i+1}-{j+1}", [i], [j]) for i, j in
                     [(0,1),(1,0),(2,3),(3,2),(0,0),(1,1),(2,2),(3,3)]]
            for label, hi, ai in order:
                if max(score) >= 6: break
                ht = sum(hp[i]["ttr"] for i in hi) / len(hi); at = sum(ap[i]["ttr"] for i in ai) / len(ai)
                hw = random.random() < 1 / (1 + 10 ** ((at - ht) / 150))
                s, res = sets(hw)
                winner = "home" if hw else "away"
                score[0 if winner == "home" else 1] += 1
                games.append({"label": label, "home": [hp[i]["name"] for i in hi], "away": [ap[i]["name"] for i in ai],
                              "sets": s, "result": res, "winner": winner})
                if len(hi) == 1:
                    ownp = (hp[hi[0]] if home else ap[ai[0]])["name"]
                    won = (winner == "home") == home
                    pos = str((own.index(next(p for p in own if p["name"] == ownp))) + 1)
                    b = bil[ownp]; b["pos"].setdefault(pos, [0, 0])[0 if won else 1] += 1; b["tot"][0 if won else 1] += 1
            for p in own: bil[p["name"]]["app"] += 1
            m["result"] = score
            reports[rid] = {"home": h, "away": a, "date": m["date"], "result": score, "games": games}
            for t, mine, theirs in ((h, score[0], score[1]), (a, score[1], score[0])):
                st = stats[t]; st["m"] += 1; st["g"][0] += mine; st["g"][1] += theirs
                if mine > theirs: st["w"] += 1; st["pts"][0] += 2
                elif mine < theirs: st["l"] += 1; st["pts"][1] += 2
                else: st["d"] += 1; st["pts"][0] += 1; st["pts"][1] += 1
        matches.append(m)
    for r in range(len(matches)):
        if season_start + dt.timedelta(days=14 * r + ti) >= today: break
        rest = [o for o in others if o != (others + others[:3])[r]]
        random.shuffle(rest)
        for h, a in zip(rest[::2], rest[1::2]):
            x = random.randint(0, 6); score = [6, x] if random.random() < .5 else [x, 6]
            if x == 5 and random.random() < .3: score = [5, 5]
            for t, mine, theirs in ((h, score[0], score[1]), (a, score[1], score[0])):
                st = stats[t]; st["m"] += 1; st["g"][0] += mine; st["g"][1] += theirs
                if mine > theirs: st["w"] += 1; st["pts"][0] += 2
                elif mine < theirs: st["l"] += 1; st["pts"][1] += 2
                else: st["d"] += 1; st["pts"][0] += 1; st["pts"][1] += 1
    table = sorted(field, key=lambda t: (-(stats[t]["pts"][0] - stats[t]["pts"][1]), -(stats[t]["g"][0] - stats[t]["g"][1])))
    tid = slug(tname)
    teams.append({"id": tid, "name": tname, "fullName": full, "league": league, "matches": matches,
                  "table": [{"rank": i + 1, "team": t, "matches": stats[t]["m"], "won": stats[t]["w"], "drawn": stats[t]["d"],
                             "lost": stats[t]["l"], "games": f"{stats[t]['g'][0]}:{stats[t]['g'][1]}",
                             "diff": stats[t]["g"][0] - stats[t]["g"][1], "points": f"{stats[t]['pts'][0]}:{stats[t]['pts'][1]}",
                             "own": t == full} for i, t in enumerate(table)],
                  "players": [{"id": name_key(p["name"]), "name": p["name"], "rank": f"{ti+1}.{i+1}", "appearances": bil[p["name"]]["app"],
                               "positions": bil[p["name"]]["pos"], "total": bil[p["name"]]["tot"], "ttr": p["ttr"]}
                              for i, p in enumerate(roster)]})
    for o, ro in opp.items():
        opponents.setdefault(tid, {})[o] = [{"id": name_key(p["name"]), "name": p["name"], "rank": str(i + 1), "ttr": p["ttr"], "total": [random.randint(0, 12), random.randint(0, 12)],
                         "positions": {}, "appearances": random.randint(2, 9)} for i, p in enumerate(ro)]
    for p in roster:
        pid = name_key(p["name"])
        players[pid] = {"id": pid, "name": p["name"], "ttr": p["ttr"], "teams": [tid]}
        v, h = p["ttr"] - random.randint(-40, 40), []
        for k in range(8):
            d = season_start - dt.timedelta(days=30) + dt.timedelta(days=17 * k)
            if d > today: break
            v += random.randint(-14, 16) if k < 7 else 0
            h.append([d.isoformat(), v])
        h.append([today.isoformat(), p["ttr"]]); history[pid] = h

DATA.mkdir(exist_ok=True)
(DATA / "club.json").write_text(json.dumps({"generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "demo": True,
    "season": SEASON, "club": {"name": club, "url": None},
 "teams": teams, "players": players, "opponents": opponents},
    ensure_ascii=False), "utf-8")
(DATA / "reports.json").write_text(json.dumps(reports, ensure_ascii=False), "utf-8")
(DATA / "history.json").write_text(json.dumps(history, ensure_ascii=False), "utf-8")
print("Beispieldaten geschrieben:", len(teams), "Mannschaften,", len(reports), "Spielberichte")
