// TTC Bilanz – reine Browser-App ohne Build-Schritt. Liest data/*.json und
// aktualisiert sich selbst, sobald neue Daten veröffentlicht werden.

import { enhance, confetti, embers, spotlight, ripples, wipe, bootDone, scramble, parallax } from "./fx.js?v=17";
embers(); spotlight(); ripples(); parallax();

const REFRESH_MS = 60_000;
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const S = { club: null, reports: {}, history: {}, tourn: [], me: localStorage.getItem("ttc.me"), stamp: null };

// ------------------------------------------------------------------ Hilfen
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function nameKey(name) {
  let n = String(name || "").normalize("NFC").replace(/\s*\([A-ZÄÖÜ]{2,6}\)\s*/g, " ").replace(/\s+/g, " ").trim();
  if (n.includes(",")) { const [last, first] = n.split(/,(.*)/s).map((s) => s.trim()); n = `${first} ${last}`; }
  n = n.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
  return n.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const parseDate = (d, t) => (d ? new Date(`${d}T${t || "12:00"}:00`) : null);
const fmtDate = (d, withYear = false) => {
  if (!d) return "offen";
  const x = new Date(`${d}T12:00:00`);
  return `${WD[x.getDay()]}. ${String(x.getDate()).padStart(2, "0")}.${String(x.getMonth() + 1).padStart(2, "0")}.${withYear ? x.getFullYear() : ""}`;
};
const pct = (w, l) => (w + l ? Math.round((100 * w) / (w + l)) : null);
const winProb = (a, b) => 1 / (1 + 10 ** ((b - a) / 150));
const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return "gerade eben"; if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60); if (h < 24) return `vor ${h} Std.`;
  return `am ${new Date(iso).toLocaleDateString("de-DE")}`;
};
const today = () => new Date().toISOString().slice(0, 10);

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 4500);
}

// ------------------------------------------------------------------ Datenmodell
const teams = () => S.club?.teams || [];
const team = (id) => teams().find((t) => t.id === id);
const allMatches = () => teams().flatMap((t) => t.matches);
const isOwnSide = (m, side) => (m.own ? m.own === side : false) || m[side] === m.team.fullName || (m.team.table || []).some((r) => r.own && r.team === m[side]);
function ownResult(m) {
  if (!m.result) return null;
  const home = isOwnSide(m, "home");
  const [a, b] = home ? m.result : [m.result[1], m.result[0]];
  return { own: a, opp: b, kind: a > b ? "win" : a < b ? "loss" : "draw" };
}
const opponentOf = (m) => (isOwnSide(m, "home") ? m.away : m.home);

function clubPlayer(id) {
  const p = S.club?.players?.[id];
  if (!p) return null;
  const entries = teams().flatMap((t) => t.players.filter((x) => x.id === id).map((x) => ({ ...x, team: t })));
  return { ...p, entries };
}

// ------------------------------------------------------------------ Aktueller TTR
// Q-TTR wird nur zu Stichtagen festgelegt. Der aktuelle TTR ändert sich nach jedem Spieltag.
// Liegt kein echter aktueller Wert vor (ttrCurrent), wird er aus Q-TTR + allen Einzeln seit dem
// letzten Stichtag mit der offiziellen Formel berechnet: Δ = round((Siege − erwartete Siege) × 16).
const QTTR_DAYS = ["02-11", "05-11", "08-11", "12-11"];
function lastStichtag() {
  const d = today(), y = +d.slice(0, 4);
  const all = [y - 1, y].flatMap((yy) => QTTR_DAYS.map((md) => `${yy}-${md}`)).filter((x) => x <= d).sort();
  return all.at(-1);
}
function computeLive() {
  const since = lastStichtag();
  const qIdx = ttrIndex(true);
  for (const p of Object.values(S.club.players || {})) {
    if (p.ttrCurrent) { p.live = { value: p.ttrCurrent, estimated: false, since: null, steps: [] }; continue; }
    if (!p.ttr) { p.live = guessTtr(p, qIdx); continue; }
    let v = p.ttr; const steps = [];
    const byMatch = new Map();
    for (const g of gamesOf(p.id).filter((g) => !g.double && g.match.date && g.match.date >= since).reverse()) {
      const o = qIdx[nameKey(g.opponents[0])]; if (!o) continue;
      (byMatch.get(g.match.id) || byMatch.set(g.match.id, { m: g.match, list: [] }).get(g.match.id)).list.push({ o, won: g.won });
    }
    for (const g of tournGamesOf(p.id).filter((g) => !g.double && g.date && g.date >= since && g.oppTtr)) {
      const k = "t:" + g.t.id;
      (byMatch.get(k) || byMatch.set(k, { m: { date: g.date, id: k, tournament: g.t }, list: [] }).get(k)).list.push({ o: g.oppTtr, won: g.won });
    }
    for (const { m, list } of [...byMatch.values()].sort((a, b) => (a.m.date || "").localeCompare(b.m.date || ""))) {
      const exp = list.reduce((a, x) => a + winProb(v, x.o), 0), won = list.filter((x) => x.won).length;
      const d = Math.round((won - exp) * 16);
      v += d; steps.push({ date: m.date, match: m, delta: d, value: v });
    }
    p.live = { value: v, estimated: true, since, steps };
  }
}
// Ohne Q-TTR (z. B. neu im Verein): Leistungswert aus den Einzeln gegen Gegner mit bekanntem TTR schätzen
function guessTtr(p, qIdx) {
  const list = [...gamesOf(p.id).filter((g) => !g.double).map((g) => ({ o: qIdx[nameKey(g.opponents[0])], won: g.won })),
    ...tournGamesOf(p.id).filter((g) => !g.double).map((g) => ({ o: g.oppTtr, won: g.won }))].filter((x) => x.o);
  const v = perfRating(list);
  return v ? { value: v, estimated: true, guess: true, n: list.length, since: null, steps: [] } : null;
}
const liveOf = (pid) => S.club?.players?.[pid]?.live?.value ?? S.club?.players?.[pid]?.ttr ?? null;
const ttrLabel = (pid) => { const l = S.club?.players?.[pid]?.live; return l?.guess ? "TTR (geschätzt)" : l?.estimated ? "TTR (berechnet)" : "TTR"; };

// Gegner-Aufstellungen sind pro eigener Mannschaft abgelegt: opponents[teamId][Gegnername]
const rosterOf = (teamId, name) => S.club?.opponents?.[teamId]?.[name] || [];
const opponentPlayers = () => Object.values(S.club?.opponents || {}).flatMap((g) => Object.values(g).flat());

// Index: Spielername → bekannte Q-TTR (eigene Spieler + Gegner)
// Ohne echten Wert (kein Q-TTR in click-TT) wird ein Schätzwert aus den Einzeln gegen uns ergänzt (GUESSED).
const GUESSED = new Set();
function ttrIndex(realOnly = false) {
  if (ttrIndex.c && ttrIndex.s === S.stamp) return realOnly ? ttrIndex.r : ttrIndex.c;
  const real = {};
  for (const p of opponentPlayers()) if (p.ttr) real[nameKey(p.name)] = p.ttr;
  for (const p of Object.values(S.club?.players || {})) if (p.ttr) real[p.id] = p.ttr;
  const idx = { ...real }, games = {};
  GUESSED.clear();
  for (const m of allMatches()) {
    const r = m.reportId && S.reports[m.reportId];
    for (const g of r?.games || []) {
      if (g.home.length !== 1) continue;
      const [h, a] = [nameKey(g.home[0]), nameKey(g.away[0])];
      if (!real[h] && real[a]) (games[h] ??= []).push({ o: real[a], won: g.winner === "home" });
      if (!real[a] && real[h]) (games[a] ??= []).push({ o: real[h], won: g.winner === "away" });
    }
  }
  for (const [k, list] of Object.entries(games)) { const v = perfRating(list); if (v) { idx[k] = v; GUESSED.add(k); } }
  ttrIndex.c = idx; ttrIndex.r = real; ttrIndex.s = S.stamp; return realOnly ? real : idx;
}
// Leistungswert: der TTR, bei dem die erwarteten Siege den echten Siegen entsprechen (+1 virtueller Sieg und Niederlage)
function perfRating(list) {
  if (list.length < 2) return null;
  const avg = list.reduce((a, x) => a + x.o, 0) / list.length;
  const all = [...list, { o: avg, won: true }, { o: avg, won: false }];
  const won = all.filter((x) => x.won).length;
  let lo = 300, hi = 2800;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; all.reduce((a, x) => a + winProb(mid, x.o), 0) < won ? (lo = mid) : (hi = mid); }
  return Math.round(lo);
}
const ttrText = (name, v) => (v == null ? "–" : GUESSED.has(nameKey(name)) ? `~${v}` : `${v}`);

// Alle Einzel- und Doppelspiele eines Spielers aus den Spielberichten
function gamesOf(pid) {
  const out = [];
  for (const m of allMatches()) {
    const r = m.reportId && S.reports[m.reportId];
    if (!r) continue;
    for (const g of r.games || []) {
      const side = g.home.some((n) => nameKey(n) === pid) ? "home" : g.away.some((n) => nameKey(n) === pid) ? "away" : null;
      if (!side) continue;
      const other = side === "home" ? "away" : "home";
      const won = g.winner === side;
      const sets = g.sets.map((s) => { const [a, b] = s.split(":").map(Number); return side === "home" ? [a, b] : [b, a]; });
      out.push({ match: m, game: g, side, won, double: g.home.length > 1, partner: g[side].filter((n) => nameKey(n) !== pid),
        opponents: g[other], sets, res: side === "home" ? g.result : [...g.result].reverse() });
    }
  }
  return out.sort((a, b) => (b.match.date || "").localeCompare(a.match.date || ""));
}

// Turnierspiele eines Vereinsspielers (aus dem öffentlichen Turnierkalender)
function tournGamesOf(pid) {
  const out = [];
  for (const t of S.tourn || []) for (const c of t.competitions || []) for (const m of c.matches || []) {
    const side = m.a.some((n) => nameKey(n) === pid) ? "a" : m.b.some((n) => nameKey(n) === pid) ? "b" : null;
    if (!side) continue;
    const o = side === "a" ? "b" : "a";
    const res = side === "a" ? m.result : [...m.result].reverse();
    const sets = m.sets.map((x) => { const [p, q] = x.split(":").map(Number); return side === "a" ? [p, q] : [q, p]; });
    out.push({ t, c, m, won: m.winner === side, double: m.a.length > 1, opponents: m[o], oppTtr: (m["ttr" + o.toUpperCase()] || [])[0] ?? null,
      partner: m[side].filter((n) => nameKey(n) !== pid), res, sets, date: m.date || t.date });
  }
  return out.sort((a, b) => (b.date || "").localeCompare(a.date || "") || 0);
}

// ------------------------------------------------------------------ Laden + Live-Update
async function getJSON(path) {
  const r = await fetch(`${path}?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}
async function load(initial = false) {
  try {
    const club = await getJSON("data/club.json");
    if (!initial && club.generated === S.club?.generated) return updateStatus();
    const [reports, history, status, tourn] = await Promise.all([getJSON("data/reports.json").catch(() => ({})), getJSON("data/history.json").catch(() => ({})), getJSON("data/status.json").catch(() => null), getJSON("data/tournaments.json").catch(() => null)]);
    S.tourn = Object.values(tourn?.tournaments || {}).filter((t) => t.competitions?.some((c) => c.ours?.length) || (t.dateTo || t.date) >= today()).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const sb = $("#status-banner");
    sb.hidden = !status || status.ok;
    if (status && !status.ok) sb.innerHTML = status.login === "rejected"
      ? `<strong>click-TT hat die Anmeldung abgelehnt</strong> (seit ${new Date(status.since).toLocaleString("de-DE")}). Benutzername und Passwort in den GitHub-Secrets prüfen. Angezeigt werden die letzten geladenen Daten.`
      : `<strong>Automatischer Abruf klappt gerade nicht</strong> (seit ${new Date(status.since).toLocaleString("de-DE")}). Angezeigt werden die letzten erfolgreich geladenen Daten.`;
    const before = S.club ? new Set(allMatches().filter((m) => m.result).map((m) => m.id)) : null;
    for (const t of club.teams || []) for (const m of t.matches) m.team = t;
    Object.assign(S, { club, reports, history, stamp: club.generated });
    computeLive();
    if (before) {
      const fresh = allMatches().filter((m) => m.result && !before.has(m.id));
      if (fresh.some((m) => ownResult(m).kind === "win")) confetti();
      toast(fresh.length ? `Neue Ergebnisse: ${fresh.map((m) => `${m.team.name} ${m.result.join(":")}`).join(", ")}` : "Daten aktualisiert");
    }
    $("#club-name").textContent = club.club?.name || "TTC Bilanz";
    document.title = `${club.club?.name || "TTC"} – Bilanzen`;
    $("#demo-banner").hidden = !club.demo;
    if (club.club?.url) $("#source-link").href = club.club.url;
    updateMeButton(); updateStatus(); render(); bootDone();
  } catch (e) {
    console.error(e); bootDone();
    if (initial) app.innerHTML = `<div class="card empty">Daten konnten nicht geladen werden (${esc(e.message)}).</div>`;
    $("#status .dot")?.classList.add("stale");
  }
}
function updateStatus() {
  if (!S.club) return;
  $("#updated").textContent = `Aktualisiert ${ago(S.club.generated)}`;
  $("#status .dot").classList.toggle("stale", Date.now() - new Date(S.club.generated) > 6 * 3600e3);
}
setInterval(() => document.visibilityState === "visible" && load(), REFRESH_MS);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && load());

// ------------------------------------------------------------------ Bausteine
const pill = (res, kind) => `<span class="pill ${kind || "open"}">${res ? esc(res.join(":")) : "–:–"}</span>`;
function matchRow(m, { showTeam = false } = {}) {
  const r = ownResult(m);
  const home = isOwnSide(m, "home");
  const v = !r && placeOf(m);
  return `<li><a class="match ${v ? "has-map" : ""}" href="#/spiel/${encodeURIComponent(m.id)}">
    <div class="when">${fmtDate(m.date)}<br>${esc(m.time || "")}</div>
    <div class="teams">
      ${showTeam || m.cup ? `<div class="meta">${m.cup ? `<span class="tag cup">🏆 Pokal</span> ` : ""}${showTeam ? `${esc(m.team.name)} · ${esc(m.cup ? m.competition || "Pokal" : m.team.league)}` : esc(m.competition || "")}</div>` : ""}
      <div class="${home ? "own" : ""}">${esc(m.home)}</div>
      <div class="${home ? "" : "own"}">${esc(m.away)}</div>
      ${m.status ? `<div class="meta">${esc(m.status)}</div>` : ""}
      ${!r && v ? `<div class="meta place">📍 ${esc(placeShort(v))}</div>` : ""}
    </div>
    ${!r && v ? miniMap(v) : ""}
    ${r ? pill(m.result, r.kind) : `<div style="text-align:right"><span class="pill open upcoming">${esc(untilText(m))}</span><div style="margin-top:.25rem">${favTag(m)}</div></div>`}
  </a></li>`;
}
function formStrip(matches) {
  return `<span class="form">${matches.filter((m) => m.result && !m.cup).slice(-5).map((m) => {
    const k = ownResult(m).kind; return `<span class="${k[0]}" title="${esc(opponentOf(m))} ${m.result.join(":")}">${{ win: "S", loss: "N", draw: "U" }[k]}</span>`;
  }).join("")}</span>`;
}
function leagueTable(t, compact = false) {
  if (!t.table?.length) return `<div class="empty">Keine Tabelle verfügbar.</div>`;
  return `<div class="table-wrap"><table>
    <thead><tr><th class="c">#</th><th>Mannschaft</th><th class="r">Sp</th>${compact ? "" : `<th class="r hide-sm">S</th><th class="r hide-sm">U</th><th class="r hide-sm">N</th>`}<th class="r">Spiele</th><th class="r hide-sm">+/-</th><th class="r">Punkte</th></tr></thead>
    <tbody>${t.table.map((r) => `<tr class="${r.own ? "own" : "clickable"}" ${r.own ? "" : `data-href="#/gegner/${t.id}/${encodeURIComponent(r.team)}"`}>
      <td class="c"><span class="rank ${r.rank <= 3 ? "r" + r.rank : ""}">${r.rank ?? ""}</span></td><td>${esc(r.team)}</td><td class="r">${r.matches ?? ""}</td>
      ${compact ? "" : `<td class="r hide-sm">${r.won ?? ""}</td><td class="r hide-sm">${r.drawn ?? ""}</td><td class="r hide-sm">${r.lost ?? ""}</td>`}
      <td class="r">${esc(r.games || "")}</td><td class="r hide-sm">${r.diff > 0 ? "+" : ""}${r.diff ?? ""}</td><td class="r"><strong>${esc(r.points)}</strong></td></tr>`).join("")}
    </tbody></table></div>`;
}
function sparkline(points) {
  if (!points || points.length < 2) return `<div class="muted small">Verlauf erscheint nach mehreren Aktualisierungen.</div>`;
  const W = 600, H = 150, P = 24;
  const ys = points.map((p) => p[1]); const min = Math.min(...ys) - 5, max = Math.max(...ys) + 5;
  const t0 = new Date(points[0][0]).getTime(), t1 = new Date(points.at(-1)[0]).getTime() || t0 + 1;
  const X = (d) => P + ((new Date(d).getTime() - t0) / (t1 - t0 || 1)) * (W - 2 * P);
  const Y = (v) => H - P - ((v - min) / (max - min || 1)) * (H - 2 * P);
  // weiche Kurve (Catmull-Rom → Bézier)
  const pts = points.map((p) => [X(p[0]), Y(p[1])]);
  let path = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    path += `C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]},${p2[1]}`;
  }
  const last = points.at(-1);
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Q-TTR-Verlauf">
    <defs><linearGradient id="sparkfill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--club-accent)" stop-opacity=".35"/><stop offset="1" stop-color="var(--club-accent)" stop-opacity="0"/></linearGradient></defs>
    <path class="area" d="${path}L${X(last[0])},${H - P}L${X(points[0][0])},${H - P}Z"/><path class="line" d="${path}"/>
    ${points.map((p) => `<circle class="dotp" cx="${X(p[0])}" cy="${Y(p[1])}" r="4"><title>${fmtDate(p[0], true)}: ${p[1]}</title></circle>`).join("")}
    <text x="${P}" y="${H - 4}">${fmtDate(points[0][0], true)}</text><text x="${W - P}" y="${H - 4}" text-anchor="end">${fmtDate(last[0], true)}</text>
    <text x="2" y="${Y(Math.max(...ys)) + 4}">${Math.max(...ys)}</text><text x="2" y="${Y(Math.min(...ys)) + 4}">${Math.min(...ys)}</text>
  </svg>`;
}
const ttrDelta = (pid) => {
  const h = S.history[pid]; if (!h || h.length < 2) return null;
  return h.at(-1)[1] - h[0][1];
};
const deltaHtml = (d) => (d == null ? "" : `<span class="${d >= 0 ? "delta-up" : "delta-down"}">${d >= 0 ? "▲ +" : "▼ "}${d}</span>`);
// TTR-Anzeige: aktueller Wert groß, Q-TTR und Veränderung klein
function ttrBox(pid) {
  const p = S.club.players[pid]; if (!p) return "";
  const live = liveOf(pid), d = p.live && p.ttr ? live - p.ttr : null;
  return `<div class="eyebrow">${ttrLabel(pid)}</div><div class="countdown grad" data-count="${live ?? ""}">${live ?? "–"}</div>
    <div class="small"><span class="muted">Q-TTR ${p.ttr ?? "–"}</span> ${d ? deltaHtml(d) : ""}</div>
    ${p.ttrSource ? `<div class="small muted" style="max-width:15rem">Q-TTR aus ${esc(p.ttrSource)} – in der Mannschaftsmeldung steht noch keiner.</div>` : ""}
    ${p.live?.guess ? `<div class="small muted" style="max-width:15rem">In click-TT ist noch kein Q-TTR veröffentlicht (bei der Meldung gab es noch keinen) – geschätzt aus ${p.live.n} Einzeln gegen Gegner mit bekanntem TTR. Der echte Wert kommt automatisch, sobald click-TT ihn zeigt.</div>` : !p.ttr ? `<div class="small muted" style="max-width:15rem">Noch kein Q-TTR in click-TT (z. B. neu gemeldet).</div>` : ""}`;
}
const liveDelta = (pid) => { const p = S.club.players[pid]; const d = p?.live && p.ttr ? p.live.value - p.ttr : 0; return d ? ` <span class="small ${d > 0 ? "delta-up" : "delta-down"}">${d > 0 ? "+" : ""}${d}</span>` : ""; };
// Verlauf: gespeicherte Werte + berechnete Schritte seit dem Stichtag
function ttrSeries(pid) {
  const h = [...(S.history[pid] || [])];
  for (const st of S.club.players[pid]?.live?.steps || []) h.push([st.date, st.value]);
  return h.sort((a, b) => a[0].localeCompare(b[0]));
}
function ttrSteps(pid) {
  const l = S.club.players[pid]?.live; if (!l?.estimated || !l.steps.length) return "";
  return `<p class="small muted" style="margin:.5rem 0 0">Seit dem Q-TTR-Stichtag ${fmtDate(l.since, true)}: ${l.steps.map((s) => `${fmtDate(s.date)} <span class="${s.delta >= 0 ? "delta-up" : "delta-down"}">${s.delta >= 0 ? "+" : ""}${s.delta}</span>`).join(" · ")}. Berechnet mit der offiziellen Formel (Faktor 16) – der Wert auf mytischtennis kann leicht abweichen.</p>`;
}
const ring = (p, label, size = 120) => `<div class="ring" style="--p:${p ?? 0};--size:${size}px"><div><b data-count="${p ?? 0}" data-suffix="%">${p ?? "–"}%</b><span>${label}</span></div></div>`;

// Alle Kennzahlen eines Vereinsspielers an einer Stelle
function playerStats(id) {
  const p = clubPlayer(id);
  if (!p) return null;
  const games = gamesOf(id), idx = ttrIndex();
  const singles = games.filter((g) => !g.double), doubles = games.filter((g) => g.double);
  const sw = singles.filter((g) => g.won).length;
  const tot = p.entries.reduce((a, e) => [a[0] + (e.total?.[0] || 0), a[1] + (e.total?.[1] || 0)], [0, 0]);
  const bil = singles.length ? [sw, singles.length - sw] : tot;
  const sets = singles.reduce((a, g) => [a[0] + g.res[0], a[1] + g.res[1]], [0, 0]);
  const five = singles.filter((g) => g.sets.length === 5);
  let upsets = 0; const stronger = [0, 0];
  for (const g of singles) { const o = idx[nameKey(g.opponents[0])]; if (o && p.ttr && o > p.ttr) { stronger[g.won ? 0 : 1]++; if (g.won) upsets++; } }
  let streak = 0; for (const g of singles) { if (g.won) streak++; else break; }
  const positions = {};
  for (const e of p.entries) for (const [k, v] of Object.entries(e.positions || {})) { positions[k] ??= [0, 0]; positions[k][0] += v[0]; positions[k][1] += v[1]; }
  return { p, games, singles, doubles, bil, quote: pct(...bil), dbl: [doubles.filter((g) => g.won).length, doubles.filter((g) => !g.won).length],
    sets, five: [five.filter((g) => g.won).length, five.filter((g) => !g.won).length], stronger, upsets, streak, positions, idx };
}
const tierOf = (ttr) => (!ttr ? "bronze" : ttr >= 1800 ? "elite" : ttr >= 1600 ? "gold" : ttr >= 1400 ? "silver" : "bronze");
const tierName = { elite: "Elite", gold: "Gold", silver: "Silber", bronze: "Bronze" };
const initials = (n) => n.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();

// Level-Balken: Fortschritt bis zur nächsten Stufe (Bronze → Silber 1400 → Gold 1600 → Elite 1800)
function xpBar(ttr) {
  if (!ttr) return "";
  const steps = [[0, 1400, "Silber"], [1400, 1600, "Gold"], [1600, 1800, "Elite"]];
  const s = steps.find(([a, b]) => ttr < b);
  if (!s) return `<div class="xp max"><i style="width:100%"></i></div><div class="xp-l">MAX LEVEL · Elite</div>`;
  const lo = Math.max(s[0], s[1] - 400), p = Math.max(4, Math.min(100, ((ttr - lo) / (s[1] - lo)) * 100));
  return `<div class="xp"><i style="width:${p.toFixed(0)}%"></i></div><div class="xp-l">Noch ${s[1] - ttr} bis ${s[2]}</div>`;
}
// Abzeichen wie in einem Spiel – werden durch echte Ergebnisse freigeschaltet
function badges(st, pid) {
  const tg = tournGamesOf(pid), all = [...st.singles.map((g) => g.won), ...tg.filter((g) => !g.double).map((g) => g.won)];
  let best = 0, run = 0; for (const w of [...all].reverse()) { run = w ? run + 1 : 0; best = Math.max(best, run); }
  const list = [
    ["🔥", "Siegesserie", `${best} Einzel in Folge gewonnen`, best >= 3],
    ["⚡", "Riesentöter", `${st.upsets} Sieg${st.upsets === 1 ? "" : "e"} gegen Stärkere`, st.upsets >= 1],
    ["🎯", "Nervenstark", `5-Satz-Bilanz ${st.five.join(":")}`, st.five[0] >= 2 && st.five[0] > st.five[1]],
    ["🤝", "Doppel-Ass", `Doppel ${st.dbl.join(":")}`, st.dbl[0] >= 3 && st.dbl[0] > st.dbl[1]],
    ["🏅", "Turnierspieler", `${new Set(tg.map((g) => g.t.id)).size} Turnier(e)`, tg.length > 0],
    ["💯", "Dauerbrenner", `${st.singles.length} Einzel gespielt`, st.singles.length >= 15],
    ["🛡️", "Unbesiegt", `Noch kein Einzel verloren`, st.singles.length >= 3 && st.bil[1] === 0],
  ];
  return `<div class="badges">${list.map(([i, n, d, on]) => `<div class="badge-x ${on ? "on" : ""}" title="${esc(d)}"><span class="bi">${on ? i : "🔒"}</span><b>${esc(n)}</b><small>${on ? esc(d) : "noch gesperrt"}</small></div>`).join("")}</div>`;
}
function playerCard(st) {
  const { p } = st, e = p.entries[0];
  const live = liveOf(p.id), t = tierOf(live);
  return `<div class="pcard-wrap"><div class="pcard tilt ${t}" data-max="16">
    <div class="pcard-top"><div class="rating"><span data-count="${live ?? ""}">${live ?? "–"}</span><small>${p.live?.guess ? "TTR geschätzt" : "TTR"} · Q-TTR ${p.ttr ?? "–"}</small></div>
      <div style="text-align:right"><span class="badge">${tierName[t]}</span><div class="small" style="margin-top:.4rem;font-weight:800">POS ${esc(e?.rank || "–")}</div></div></div>
    ${xpBar(live)}
    <div class="avatar">${esc(initials(p.name))}</div>
    <div class="pname">${esc(p.name)}</div>
    <div class="pteam">${esc(e?.team.name || "")} · ${esc(S.club.club?.name || "")}</div>
    <div class="pstats">
      <div><b>${st.bil.join(":")}</b><span>EINZEL</span></div><div><b>${st.quote ?? "–"}${st.quote != null ? "%" : ""}</b><span>QUOTE</span></div><div><b>${st.dbl.join(":")}</b><span>DOPPEL</span></div>
      <div><b>${st.sets.join(":")}</b><span>SÄTZE</span></div><div><b>${st.five.join(":")}</b><span>5-SATZ</span></div><div><b>${st.streak}</b><span>SERIE</span></div>
    </div></div></div>`;
}

// ------------------------------------------------------------------ Seiten
function viewHome() {
  const matches = allMatches();
  const upcoming = matches.filter((m) => !m.result && m.date && m.date >= today()).sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
  const recent = matches.filter((m) => m.result).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const st = S.me && playerStats(S.me);
  const wins = recent.filter((m) => ownResult(m).kind === "win").length;
  const ticker = recent.slice(0, 12).map((m) => `<a href="#/spiel/${encodeURIComponent(m.id)}"><span class="tag">${esc(m.team.name)}</span> ${esc(m.home)} ${pill(m.result, ownResult(m).kind)} ${esc(m.away)}</a>`).join("");
  let html = `<section class="hero reveal ${st ? "compact" : ""}"><div class="streaks"></div>
      <div class="hero-text">
        <div class="live"><span class="dot"></span>Live · Saison ${esc(S.club.season || "")}</div>
        <h1 class="grad">${esc(S.club.club?.name || "TTC")}</h1>
        <p>${st ? `Servus ${esc(st.p.name.split(" ")[0])}! Deine Bilanz, deine Gegner und dein TTR – alles auf einen Blick.` : "Alle Bilanzen, Ergebnisse, TTR-Werte und Prognosen – schneller und übersichtlicher als irgendwo sonst."}</p>
        ${st ? `<div class="row"><a class="btn primary" href="#/spieler/${st.p.id}">Mein Profil</a><a class="btn" href="#/termine?f=mine-open">⭐ Meine Termine</a></div>` : `<button class="btn primary" data-action="pick-me">Wer bist du? →</button>`}
        <div class="hud-line"><span class="blink">Live-Sync aktiv</span><span>Update alle 15 Min.</span><span>${allMatches().filter((m) => m.result).length} Spiele · ${Object.keys(S.reports || {}).length} Berichte</span></div>
        ${st ? "" : `<div class="hero-stats">
          <div><b data-count="${teams().length}">${teams().length}</b><span>Mannschaften</span></div>
          <div><b data-count="${Object.keys(S.club.players || {}).length}">${Object.keys(S.club.players || {}).length}</b><span>Spieler</span></div>
          <div><b data-count="${wins}">${wins}</b><span>Siege</span></div>
          <div><b data-count="${recent.length}">${recent.length}</b><span>Spiele gespielt</span></div>
        </div>`}
      </div>
      <canvas class="rally" aria-hidden="true"></canvas>
    </section>
    ${ticker ? `<div class="ticker reveal"><div class="ticker-track">${ticker}${ticker}</div></div>` : ""}`;
  if (st) html += viewMeDashboard(st, upcoming);
  const myTeams = st ? st.p.teams : null;
  const myUpcoming = myTeams ? upcoming.filter((m) => myTeams.includes(m.team.id)) : upcoming;
  const myTitle = myTeams ? myTeams.map((id) => team(id)?.name).filter(Boolean).join(" & ") : "";
  html += `<div class="grid">
    <section class="card reveal"><h2>${myTeams ? `Nächste Spiele <span class="muted small">${esc(myTitle)}</span>` : "Nächste Spiele"} <a href="#/termine?f=${myTeams ? "mine-open" : "open&t=all"}">alle</a></h2>${myUpcoming.length || !myTeams ? `<ul class="match-list">${myUpcoming.slice(0, 6).map((m) => matchRow(m, { showTeam: !myTeams || myTeams.length > 1 })).join("") || `<li class="empty">Keine anstehenden Spiele.</li>`}</ul>`
      : `<p class="small muted" style="margin:.2rem 0 .4rem">Für ${esc(myTitle)} ist gerade kein Spiel angesetzt – das sind die nächsten Spiele des Vereins:</p><ul class="match-list">${upcoming.slice(0, 6).map((m) => matchRow(m, { showTeam: true })).join("") || `<li class="empty">Keine anstehenden Spiele.</li>`}</ul>`}</section>
    <section class="card reveal"><h2>Letzte Ergebnisse <a href="#/termine?f=done&t=all">alle</a></h2><ul class="match-list">${recent.slice(0, 6).map((m) => matchRow(m, { showTeam: true })).join("") || `<li class="empty">Noch keine Ergebnisse.</li>`}</ul></section>
  </div>
  ${(() => { const tl = (S.tourn || []).filter((t) => hasOurs(t) && (tournState(t) !== "past" || t.date >= new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10))).slice(0, 3);
    return tl.length ? `<h2 class="section-title">🏅 Turniere <a class="small" href="#/turniere" style="margin-left:.5rem">alle</a></h2><div class="grid">${tl.map(tournCard).join("")}</div>` : ""; })()}
  <h2 class="section-title">Mannschaften</h2>${teamCards()}`;
  return html;
}

function teamCards() {
  return `<div class="grid">${teams().map((t) => {
    const own = t.table?.find((r) => r.own);
    return `<a class="card reveal" href="#/mannschaft/${t.id}">
      <div class="spread"><div><div class="eyebrow">${esc(t.league)}</div><h3 style="margin:.2rem 0 0;font-size:1.2rem">${esc(t.name)}</h3></div>${own ? `<span class="rank ${own.rank <= 3 ? "r" + own.rank : ""}" style="width:2.4rem;height:2.4rem;font-size:1.05rem">${own.rank}</span>` : ""}</div>
      <div class="spread" style="margin-top:.9rem"><span>${own ? `<strong style="font-size:1.15rem">${esc(own.points)}</strong> <span class="muted small">Punkte · ${esc(own.games || "")}</span>` : ""}</span>${formStrip(t.matches)}</div>
    </a>`;
  }).join("")}</div>`;
}

function viewMeDashboard(st, upcoming) {
  const me = st.p, mainTeam = me.entries[0]?.team;
  const next = upcoming.find((m) => me.teams.includes(m.team.id));
  let nextHtml = `<div class="muted">Kein anstehendes Spiel.</div>`;
  if (next) {
    const days = Math.ceil((parseDate(next.date) - parseDate(today())) / 864e5);
    const roster = rosterOf(next.team.id, opponentOf(next)).filter((p) => p.ttr);
    const myT = liveOf(me.id);
    const chances = myT ? roster.map((p) => winProb(myT, p.ttr)) : [];
    const avg = chances.length ? Math.round(100 * chances.reduce((a, b) => a + b, 0) / chances.length) : null;
    nextHtml = `<div class="eyebrow">${esc(next.team.name)} · ${fmtDate(next.date, true)} ${esc(next.time || "")} · ${isOwnSide(next, "home") ? "Heimspiel" : "Auswärts"}</div>
      <div class="versus"><div class="side">${esc(next.home)}</div><div class="vs">VS</div><div class="side">${esc(next.away)}</div></div>
      <div class="next"><div><div class="countdown grad">${days <= 0 ? "Heute" : days === 1 ? "Morgen" : `${days} Tage`}</div><div class="muted small">bis zum Spiel</div></div>
      ${avg != null ? ring(avg, "🔮 Ø Chance", 96) : ""}</div>
      ${placeOf(next) ? `<div class="next-place">${miniMap(placeOf(next))}<div><div class="small"><strong>📍 ${esc(placeShort(placeOf(next)))}</strong></div>${placeOf(next).name && placeOf(next).addr ? `<div class="small muted">${esc(placeOf(next).addr)}</div>` : ""}<a class="small" href="${esc(mapsHref(placeOf(next)))}" target="_blank" rel="noopener">In Google Maps öffnen ↗</a></div></div>` : ""}
      <div class="row" style="margin-top:.9rem"><a class="btn" href="#/spiel/${encodeURIComponent(next.id)}">Gegner-Check →</a><button class="btn" data-action="ics-mine">📅 Alle meine Spiele in Kalender</button></div>`;
  }
  return `<div class="bento" style="margin-bottom:1rem">
    <section class="span-4 reveal">${playerCard(st)}</section>
    <section class="card span-8 reveal me-card" data-href="#/spieler/${me.id}" title="Zu deinem Profil"><div class="spread"><div><div class="eyebrow">Dein Bereich</div><h2 style="font-size:1.5rem;margin:.2rem 0">${esc(me.name)}</h2><a class="btn primary small-btn" href="#/spieler/${me.id}">👤 Mein Profil öffnen →</a></div>
        <div class="center">${ttrBox(me.id)}</div></div>
      <div class="row" style="gap:1.25rem;margin:.75rem 0 1rem;align-items:center">${ring(st.quote, "Siegquote")}
        <div class="kpis" style="flex:1;min-width:240px">
          <div class="kpi"><div class="label">Einzel</div><div class="value">${st.bil.join(":")}</div></div>
          <div class="kpi"><div class="label">Doppel</div><div class="value">${st.dbl.join(":")}</div></div>
          <div class="kpi"><div class="label">Siegesserie</div><div class="value">${st.streak}${st.streak >= 3 ? " 🔥" : ""}</div></div>
          <div class="kpi"><div class="label">Form</div><div class="value"><span class="form">${st.singles.slice(0, 5).reverse().map((g) => `<span class="${g.won ? "w" : "l"}" title="${esc(g.opponents.join(" / "))}">${g.won ? "S" : "N"}</span>`).join("") || "–"}</span></div></div>
        </div></div>
      ${sparkline(ttrSeries(me.id))}
    </section>
    <div class="span-5 stack">
      <section class="card reveal"><h2>Nächstes Spiel</h2>${nextHtml}</section>
      ${(() => { const g = st.singles.slice(0, 5); if (!g.length) return "";
        return `<section class="card reveal"><h2>Deine letzten Einzel <a href="#/spieler/${me.id}">alle</a></h2><ul class="mini-games">${g.map((x) => { const o = x.opponents[0]; const ot = st.idx[nameKey(o)];
          return `<li><span class="wl ${x.won ? "w" : "l"}">${x.won ? "S" : "N"}</span><a class="who" href="#/spiel/${encodeURIComponent(x.match.id)}" style="color:inherit">${esc(o)}${ot ? ` <span class="muted small">${ttrText(o, ot)}</span>` : ""}<small>${fmtDate(x.match.date)} · ${esc(opponentOf(x.match))}</small></a>${pill(x.res, x.won ? "win" : "loss")}</li>`; }).join("")}</ul></section>`; })()}
      ${(() => { const t = (S.tourn || []).find((t) => tournState(t) !== "past" && t.competitions.some((c) => c.ours.some((p) => nameKey(p.name) === me.id)))
          || (S.tourn || []).filter((t) => tournState(t) === "soon" && /Nachwuchs|Damen\/Herren/.test(t.ages || "") && /Oberbayern/.test(t.region || "")).slice(-1)[0];
        return t ? `<section class="card reveal"><h2>🏅 ${tournState(t) === "live" ? "Turnier läuft" : "Nächstes Turnier"} <a href="#/turniere">alle</a></h2>
          <div class="eyebrow">${tournDates(t)} · ${esc(t.region || "")}</div><div style="font-weight:700;margin:.3rem 0 .7rem">${esc(t.name)}</div>
          <a class="btn" href="${t.competitions.some((c) => c.ours.length) && tournState(t) !== "soon" ? `#/turnier/${esc(t.id)}` : esc(t.signup || t.url)}" ${tournState(t) === "soon" ? 'target="_blank" rel="noopener"' : ""}>${tournState(t) === "soon" ? "📝 Infos & Anmeldung" : "Ergebnisse ansehen →"}</a></section>` : ""; })()}
    </div>
    ${mainTeam ? `<section class="card span-7 reveal"><h2>${esc(mainTeam.name)} · ${esc(mainTeam.league)} <a href="#/mannschaft/${mainTeam.id}">Mannschaft →</a></h2>${leagueTable(mainTeam, true)}</section>` : ""}
  </div>`;
}

function viewTeams() {
  return `<h1>Mannschaften</h1>${teamCards()}
    <a class="card all-opp reveal" href="#/gegner" style="margin-top:1rem"><div class="spread"><div><div class="eyebrow">Scouting</div><h3 style="margin:.2rem 0 0">⚔️ Alle Gegner ansehen</h3><div class="muted small">${teams().reduce((a, t) => a + (t.table || []).filter((r) => !r.own).length, 0)} Mannschaften · Ergebnisse, Bilanzen, gemeinsame Gegner</div></div><span class="btn primary">Öffnen →</span></div></a>`;
}

let teamTab = "tabelle";
const planFilter = {};
function viewTeam(id, tab) {
  const t = team(id);
  if (!t) return notFound();
  if (tab && viewTeam.q !== location.hash) { viewTeam.q = location.hash; teamTab = tab; }
  const own = t.table?.find((r) => r.own);
  const played = t.matches.filter((m) => m.result && !m.cup);
  const w = played.filter((m) => ownResult(m).kind === "win").length, l = played.filter((m) => ownResult(m).kind === "loss").length;
  const tabs = [["tabelle", "Tabelle"], ["spielplan", "Spielplan"], ["bilanzen", "Bilanzen"], ["gegner", "Gegner"]];
  let body = "";
  if (teamTab === "tabelle") body = leagueTable(t);
  if (teamTab === "spielplan") {
    const open = t.matches.filter((m) => !m.result), done = t.matches.filter((m) => m.result);
    const pf = planFilter[t.id] || (open.length ? "open" : "done");
    const shown = pf === "open" ? open : pf === "done" ? [...done].reverse() : t.matches;
    body = `<div class="term-controls"><div class="seg sub">${[["open", "Anstehend", open.length], ["done", "Gespielt", done.length], ["all", "Alle", t.matches.length]].map(([k, v, n]) =>
        `<button data-plan="${k}" data-team="${t.id}" class="${k === pf ? "active" : ""}">${v} <span class="cnt">${n}</span></button>`).join("")}</div>
      ${open.some((m) => m.date >= today()) ? `<button class="btn primary" data-action="ics" data-team="${t.id}">📅 Kommende Spiele in den Kalender</button>` : ""}</div>
    <ul class="match-list">${shown.map((m) => matchRow(m)).join("") || `<li class="empty">${pf === "open" ? "Keine anstehenden Spiele." : "Noch keine Spiele."}</li>`}</ul>
    ${t.matches.some((m) => m.cup) ? `<p class="small muted" style="margin-top:.6rem">🏆 = Pokalspiel (zählt nicht für die Tabelle)</p>` : ""}`;
  }
  if (teamTab === "bilanzen") body = bilanzTable(t);
  if (teamTab === "gegner") body = opponentsView(t);
  return `<div class="spread"><div><h1 style="margin:0">${esc(t.name)}</h1><div class="muted">${esc(t.league)}</div></div>
      <div class="row">${own ? `<span class="tag">Platz ${own.rank}</span><span class="tag">${esc(own.points)} Punkte</span>` : ""}<span class="tag">${w} S · ${played.length - w - l} U · ${l} N</span>${formStrip(t.matches)}</div></div>
    <div class="card reveal" style="margin-top:1rem">
      <div class="seg">${tabs.map(([k, v]) => `<button data-tab="${k}" class="${k === teamTab ? "active" : ""}">${v}</button>`).join("")}</div>
      ${body}
    </div>`;
}

let bilanzSort = { key: "rank", dir: 1 };
function bilanzTable(t) {
  const positions = [...new Set(t.players.flatMap((p) => Object.keys(p.positions || {})))].sort();
  const rows = t.players.map((p) => {
    const singles = gamesOf(p.id).filter((g) => !g.double && g.match.team.id === t.id);
    const dbl = gamesOf(p.id).filter((g) => g.double && g.match.team.id === t.id);
    return { ...p, live: liveOf(p.id), w: p.total?.[0] || 0, l: p.total?.[1] || 0, q: pct(p.total?.[0] || 0, p.total?.[1] || 0) ?? -1,
      dw: dbl.filter((g) => g.won).length, dl: dbl.filter((g) => !g.won).length, singles };
  });
  const k = bilanzSort.key;
  rows.sort((a, b) => {
    const va = k === "rank" ? parseFloat(String(a.rank).replace(/^\d+\./, "")) || 0 : a[k] ?? -1;
    const vb = k === "rank" ? parseFloat(String(b.rank).replace(/^\d+\./, "")) || 0 : b[k] ?? -1;
    return (va > vb ? 1 : va < vb ? -1 : 0) * bilanzSort.dir;
  });
  const th = (key, label, cls = "r") => `<th class="${cls} sortable" data-sort="${key}">${label}${bilanzSort.key === key ? (bilanzSort.dir > 0 ? " ▲" : " ▼") : ""}</th>`;
  return `<div class="table-wrap"><table>
    <thead><tr>${th("rank", "Pos", "c")}${th("name", "Spieler", "")}${th("live", "TTR")}${th("ttr", "Q-TTR", "r hide-sm")}${th("appearances", "Eins.", "r hide-sm")}
      ${positions.map((p) => `<th class="r hide-sm">${esc(p)}</th>`).join("")}${th("w", "Bilanz")}${th("q", "%")}<th class="r hide-sm">Doppel</th></tr></thead>
    <tbody>${rows.map((p) => `<tr class="clickable ${p.id === S.me ? "me" : ""}" data-href="#/spieler/${p.id}">
      <td class="c">${esc(p.rank || "")}</td><td><a href="#/spieler/${p.id}">${esc(p.name)}</a></td><td class="r"><strong>${p.live ?? "–"}</strong>${liveDelta(p.id)}</td><td class="r hide-sm muted">${p.ttr ?? "–"}</td>
      <td class="r hide-sm">${p.appearances ?? ""}</td>
      ${positions.map((pos) => `<td class="r hide-sm">${p.positions?.[pos] ? p.positions[pos].join(":") : ""}</td>`).join("")}
      <td class="r"><strong>${p.w}:${p.l}</strong></td><td class="r">${p.q >= 0 ? p.q + "%" : "–"}</td><td class="r hide-sm">${p.dw + p.dl ? `${p.dw}:${p.dl}` : ""}</td></tr>`).join("")}
    </tbody></table></div>`;
}

function viewPlayer(id) {
  const st = playerStats(id);
  if (!st) return notFound();
  const { p, games, idx, positions } = st;
  const isMe = S.me === id;
  return `<div class="bento" style="margin-bottom:1rem">
    <section class="span-4 reveal">${playerCard(st)}
      <div class="center" style="margin-top:1rem">${isMe ? `<span class="tag hot">Das bist du</span>` : `<button class="btn primary" data-action="set-me" data-id="${id}">Das bin ich</button>`}</div></section>
    <section class="card span-8 reveal">
      <div class="spread"><div><div class="eyebrow">${p.entries.map((e) => `<a href="#/mannschaft/${e.team.id}">${esc(e.team.name)}</a> · Pos. ${esc(e.rank || "?")}`).join("  ·  ")}</div>
        <h1 style="margin:.2rem 0 0">${esc(p.name)}</h1></div><div class="center">${ttrBox(id)}</div></div>
      <div class="row" style="gap:1.25rem;margin:1rem 0;align-items:center">${ring(st.quote, "Siegquote")}
      <div class="kpis" style="flex:1;min-width:240px">
        <div class="kpi"><div class="label">Einzel</div><div class="value">${st.bil.join(":")}</div></div>
        <div class="kpi"><div class="label">Doppel</div><div class="value">${st.dbl.join(":")}</div></div>
        <div class="kpi"><div class="label">Sätze</div><div class="value">${st.sets.join(":")}</div></div>
        <div class="kpi"><div class="label">5-Satz</div><div class="value">${st.five.join(":")}</div></div>
        <div class="kpi"><div class="label">vs. Stärkere</div><div class="value">${st.stronger.join(":")}</div></div>
        <div class="kpi"><div class="label">Serie</div><div class="value">${st.streak}${st.streak >= 3 ? " 🔥" : ""}</div></div>
      </div></div>
      <h2>Abzeichen</h2>${badges(st, id)}
      <h2 style="margin-top:1rem">TTR-Verlauf</h2>${sparkline(ttrSeries(id))}${ttrSteps(id)}
    </section>
  </div>
  <div class="grid two" style="margin-bottom:1rem">
    <section class="card reveal"><h2>Bilanz nach Position</h2>${Object.keys(positions).length ? `<table><tbody>${Object.entries(positions).sort().map(([k, v]) =>
      `<tr><td>Position ${esc(k)}</td><td class="r"><strong>${v.join(":")}</strong></td><td style="width:50%"><div class="bar"><span style="width:${pct(v[0], v[1]) ?? 0}%"></span></div></td></tr>`).join("")}</tbody></table>` : `<div class="muted">Noch keine Daten.</div>`}
      ${st.upsets ? `<p class="small" style="margin-top:.75rem"><span class="tag upset">🔥 ${st.upsets} Sieg${st.upsets > 1 ? "e" : ""} gegen höher bewertete Gegner</span></p>` : ""}</section>
    <section class="card reveal"><h2>Gegen wen am häufigsten?</h2>${rivals(st)}</section>
  </div>
  ${(() => { const tg = tournGamesOf(id); if (!tg.length) return ""; const w = tg.filter((g) => g.won).length;
    return `<section class="card reveal" style="margin-bottom:1rem"><h2>🏅 Turniere <span class="muted small">${tg.length} Spiele · ${w}:${tg.length - w}</span> <a href="#/turniere">alle Turniere</a></h2>
    ${tg.map((g) => { const exp = !g.double && g.oppTtr && liveOf(id) ? winProb(liveOf(id), g.oppTtr) : null;
      return `<a class="match" href="#/turnier/${encodeURIComponent(g.t.id)}"><div class="when">${fmtDate(g.date)}<br>${esc(g.c.class || "")}</div>
      <div class="teams"><div>${g.double ? `<strong>Doppel</strong> mit ${esc(g.partner.join(", "))} gegen ` : "gegen "}${esc(g.opponents.join(" / "))}${g.oppTtr ? ` <span class="muted">(${g.oppTtr})</span>` : ""}</div>
        <div class="meta">${esc(g.t.name)} · ${g.sets.map((x) => x.join(":")).join(", ")}${exp != null ? ` · Chance ${Math.round(exp * 100)}%` : ""} ${exp != null && g.won && exp < .4 ? `<span class="tag upset">Überraschung</span>` : ""}</div></div>
      ${pill(g.res, g.won ? "win" : "loss")}</a>`; }).join("")}</section>`; })()}
  <section class="card reveal"><h2>Alle Spiele <span class="muted small">${games.length} Spiele</span></h2>
    ${games.length ? games.map((g) => {
      const o = !g.double && idx[nameKey(g.opponents[0])];
      const exp = o && liveOf(id) ? winProb(liveOf(id), o) : null;
      const upset = exp != null && g.won && exp < 0.4;
      return `<a class="match" href="#/spiel/${encodeURIComponent(g.match.id)}">
        <div class="when">${fmtDate(g.match.date)}<br>${esc(g.game.label)}</div>
        <div class="teams"><div>${g.double ? `<strong>Doppel</strong> mit ${esc(g.partner.join(", "))} gegen ` : "gegen "}${esc(g.opponents.join(" / "))}${o ? ` <span class="muted">(${ttrText(g.opponents[0], o)})</span>` : ""}</div>
          <div class="meta">${g.match.cup ? "🏆 Pokal · " : ""}${esc(opponentOf(g.match))} · ${g.sets.map((s) => s.join(":")).join(", ")}${exp != null ? ` · Chance ${Math.round(exp * 100)}%` : ""} ${upset ? `<span class="tag upset">Überraschung</span>` : ""}</div></div>
        ${pill(g.res, g.won ? "win" : "loss")}</a>`;
    }).join("") : `<div class="empty">Noch keine Spielberichte mit diesem Spieler.</div>`}
  </section>`;
}
function rivals(st) {
  const by = {};
  for (const g of st.singles) { const n = g.opponents[0]; (by[n] ??= [0, 0])[g.won ? 0 : 1]++; }
  const list = Object.entries(by).sort((a, b) => b[1][0] + b[1][1] - (a[1][0] + a[1][1]) || b[1][0] - a[1][0]).slice(0, 6);
  if (!list.length) return `<div class="muted">Noch keine Einzel.</div>`;
  return `<table><tbody>${list.map(([n, v]) => `<tr><td>${esc(n)}</td><td class="r muted small">${st.idx[nameKey(n)] ?? ""}</td><td class="r">${pill(v, v[0] > v[1] ? "win" : v[0] < v[1] ? "loss" : "draw")}</td></tr>`).join("")}</tbody></table>`;
}

function viewMatch(id) {
  const m = allMatches().find((x) => x.id === id);
  if (!m) return notFound();
  const r = m.reportId && S.reports[m.reportId];
  const ownHome = isOwnSide(m, "home");
  const teamLink = (name, own) => (own ? `<a href="#/mannschaft/${m.team.id}" style="color:inherit">${esc(name)}</a>` : m.cup ? esc(name) : `<a href="${oppHref(m)}" style="color:inherit">${esc(name)} ↗</a>`);
  const head = `<div class="card hero-mini reveal" style="margin-bottom:1rem;padding:1.5rem"><div class="streaks"></div><div class="muted small center">${m.cup ? `<span class="tag cup">🏆 Pokal</span> ` : ""}${esc(m.team.name)} · ${esc(m.cup ? m.competition || "Pokal" : m.team.league)} · ${fmtDate(m.date, true)} ${esc(m.time || "")}</div>
    <div class="scoreline" style="margin-top:.6rem"><div class="team">${teamLink(m.home, ownHome)}</div>${m.result ? `<div class="score">${m.result.join(" : ")}</div>` : `<div class="score upcoming"><span>VS</span><small>${untilText(m)}</small></div>`}<div class="team">${teamLink(m.away, !ownHome)}</div></div>
    ${m.status ? `<div class="center muted">${esc(m.status)}</div>` : ""}
    ${placeOf(m) ? `<div class="center" style="margin-top:.7rem"><span class="place-chip" data-maps="${esc(mapsHref(placeOf(m)))}" role="link">📍 ${esc(placeShort(placeOf(m)))}${placeOf(m).name && placeOf(m).addr ? ` <span class="muted">· ${esc(placeOf(m).addr)}</span>` : ""} <b>↗</b></span></div>` : ""}</div>`;
  if (r?.games?.length) {
    const link = (n) => (S.club.players[nameKey(n)] ? `<a href="#/spieler/${nameKey(n)}">${esc(n)}</a>` : esc(n));
    const idx = ttrIndex();
    const tt = (n) => (idx[nameKey(n)] ? ` <span class="muted small">${ttrText(n, idx[nameKey(n)])}</span>` : "");
    let run = [0, 0];
    return head + `<div class="grid two"><section class="card reveal"><h2>Spielbericht</h2>${r.games.map((g) => {
      run[g.winner === "home" ? 0 : 1]++;
      return `<div class="game"><div class="label">${esc(g.label)}</div>
        <div class="side ${g.winner === "home" ? "won" : ""}">${g.home.map((n) => link(n) + tt(n)).join(" / ")}</div>
        <div class="mid">${pill(g.result, (g.winner === "home") === ownHome ? "win" : "loss")}<div class="sets">${g.sets.join(" ")}</div><div class="sets">${run.join(":")}</div></div>
        <div class="side away ${g.winner === "away" ? "won" : ""}">${g.away.map((n) => tt(n) + " " + link(n)).join(" / ")}</div></div>`;
    }).join("")}</section>${predictionCard(m)}</div>${m.cup ? "" : `<div class="grid two" style="margin-top:1rem">${commonCard(m.team.id, opponentOf(m), true)}${placeCard(m)}</div>`}`;
  }
  if (m.result) return head + `<div class="grid two"><div class="card empty">Für dieses Spiel liegt kein Spielbericht vor.</div>${predictionCard(m)}</div>${placeCard(m)}`;
  if (m.cup) return head + `<div class="grid two">${placeCard(m)}<section class="card spec reveal"><h2>🏆 Pokalspiel</h2><p class="muted">Im Pokal wird mit anderer Aufstellung und anderem Spielsystem gespielt, deshalb gibt es hier keine Prognose. Das Ergebnis und die Einzel erscheinen automatisch, sobald gespielt wurde.</p>
      <div class="row" style="margin-top:.9rem"><button class="btn" data-action="ics-one" data-id="${esc(m.id)}">📅 Termin in Kalender</button></div></section></div>`;
  return head + `<div class="grid two">${upcomingCard(m)}
    <section class="card reveal"><h2>Gegner-Check <a href="${oppHref(m)}">Mannschaft ansehen →</a></h2>${rosterTable(rosterOf(m.team.id, opponentOf(m)))}
      <div class="row" style="margin-top:.9rem"><button class="btn" data-action="ics-one" data-id="${esc(m.id)}">📅 Termin in Kalender</button></div></section></div>
    <div class="grid two" style="margin-top:1rem">${placeCard(m)}${commonCard(m.team.id, opponentOf(m), true)}</div>`;
}

function rosterTable(roster) {
  const me = S.me && { ttr: liveOf(S.me) };
  if (!roster.length) return `<div class="muted">Keine Aufstellung verfügbar.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Pos</th><th>Spieler</th><th class="r">Q-TTR</th><th class="r hide-sm">Eins.</th><th class="r">Bilanz</th><th class="r">%</th>${me?.ttr ? `<th>Deine Chance</th>` : ""}</tr></thead><tbody>
    ${roster.map((p) => { const pt = p.ttr ?? ttrIndex()[nameKey(p.name)]; const pr = me?.ttr && pt ? winProb(me.ttr, pt) : null; const q = p.total ? pct(...p.total) : null;
      return `<tr><td>${esc(p.rank || "")}</td><td>${esc(p.name)}</td><td class="r">${p.ttr ?? (ttrIndex()[nameKey(p.name)] ? `<span class="muted" title="geschätzt – kein Q-TTR in click-TT">~${ttrIndex()[nameKey(p.name)]}</span>` : "–")}</td><td class="r hide-sm">${p.appearances ?? ""}</td><td class="r"><strong>${p.total?.join(":") ?? ""}</strong></td><td class="r">${q != null ? q + "%" : ""}</td>
      ${me?.ttr ? `<td>${pr != null ? `<div class="prob"><div class="bar"><span style="width:${Math.round(pr * 100)}%"></span></div><span class="num small">${Math.round(pr * 100)}%</span></div>` : "–"}</td>` : ""}</tr>`; }).join("")}
  </tbody></table></div>`;
}

function opponentsView(t) {
  const others = (t.table || []).filter((r) => !r.own);
  if (!others.length) return `<div class="empty">Keine Gegner bekannt.</div>`;
  const ownRow = t.table.find((r) => r.own);
  return `<div class="grid">${others.map((r) => {
    const roster = rosterOf(t.id, r.team).filter((p) => p.ttr).sort((a, b) => b.ttr - a.ttr);
    const avg = roster.length ? Math.round(roster.slice(0, 4).reduce((a, p) => a + p.ttr, 0) / Math.min(4, roster.length)) : null;
    const games = t.matches.filter((m) => opponentOf(m) === r.team);
    return `<a class="card" href="#/gegner/${t.id}/${encodeURIComponent(r.team)}" style="padding:1rem">
      <div class="spread"><div class="row"><span class="rank ${r.rank <= 3 ? "r" + r.rank : ""}">${r.rank}</span><strong>${esc(r.team)}</strong></div><span class="muted small">${esc(r.points)}</span></div>
      <div class="spread" style="margin-top:.6rem"><span class="small muted">${avg ? `Ø Q-TTR ${avg}` : ""}${ownRow && r.rank < ownRow.rank ? " · steht vor uns" : ""}</span>
        <span class="row">${games.map((m) => (m.result ? pill(m.result, ownResult(m).kind) : favTag(m) || `<span class="tag">${fmtDate(m.date)}</span>`)).join("")}</span></div></a>`;
  }).join("")}</div>`;
}

function viewOpponent(teamId, name) {
  const t = team(teamId);
  if (!t) return notFound();
  const row = (t.table || []).find((r) => r.team === name);
  const roster = rosterOf(teamId, name);
  const games = t.matches.filter((m) => opponentOf(m) === name);
  const known = roster.filter((p) => p.ttr).sort((a, b) => b.ttr - a.ttr);
  const top = known.slice(0, 4), ownTop = t.players.filter((p) => p.ttr).sort((a, b) => b.ttr - a.ttr).slice(0, 4);
  const avg = (l) => (l.length ? Math.round(l.reduce((a, p) => a + p.ttr, 0) / l.length) : null);
  const tw = roster.reduce((a, p) => [a[0] + (p.total?.[0] || 0), a[1] + (p.total?.[1] || 0)], [0, 0]);
  // direkte Duelle: Einzel unserer Spieler gegen diese Mannschaft
  const duels = [];
  for (const m of games) { const r = m.reportId && S.reports[m.reportId]; if (!r) continue;
    const ownHome = isOwnSide(m, "home");
    for (const g of r.games || []) if (g.home.length === 1) duels.push({ m, g, ours: ownHome ? g.home[0] : g.away[0], theirs: ownHome ? g.away[0] : g.home[0], won: (g.winner === "home") === ownHome, res: ownHome ? g.result : [...g.result].reverse() }); }
  const best = [...roster].filter((p) => p.total && p.total[0] + p.total[1] >= 3).sort((a, b) => pct(...b.total) - pct(...a.total))[0];
  return `<section class="hero reveal" style="min-height:0;grid-template-columns:1fr"><div class="streaks"></div><div class="hero-text">
      <div class="eyebrow">Gegner · ${esc(t.league)} · <a href="#/mannschaft/${t.id}?tab=gegner">${esc(t.name)}</a></div>
      <h1 class="grad" style="margin-top:.4rem">${esc(name)}</h1>
      <div class="hero-stats">
        <div><b>${row?.rank ?? "–"}.</b><span>Platz</span></div><div><b>${esc(row?.points ?? "–")}</b><span>Punkte</span></div>
        <div><b>${esc(row?.games ?? "–")}</b><span>Spiele</span></div><div><b data-count="${avg(top) ?? ""}">${avg(top) ?? "–"}</b><span>Ø Q-TTR (Top 4)</span></div>
        <div><b>${tw.join(":")}</b><span>Einzel gesamt</span></div></div></div></section>
  <div class="grid two" style="margin-bottom:1rem">
    <section class="card reveal"><h2>Wer ist stärker?</h2>
      <div class="kpis"><div class="kpi"><div class="label">Ø Q-TTR ${esc(t.name)}</div><div class="value">${avg(ownTop) ?? "–"}</div></div><div class="kpi"><div class="label">Ø Q-TTR Gegner</div><div class="value">${avg(top) ?? "–"}</div></div></div>
      ${avg(ownTop) && avg(top) ? `<p>Chance pro Einzel für uns: <strong>${Math.round(winProb(avg(ownTop), avg(top)) * 100)}%</strong> – ${avg(ownTop) >= avg(top) ? "wir sind auf dem Papier stärker." : "der Gegner ist auf dem Papier stärker."}</p>` : ""}
      ${best ? `<p class="small">Gefährlichster Spieler nach Bilanz: <strong>${esc(best.name)}</strong> (${best.total.join(":")}, ${pct(...best.total)}%)</p>` : ""}
      <h3 style="margin-top:1rem">Spiele gegen uns</h3><ul class="match-list">${games.map((m) => matchRow(m)).join("") || `<li class="empty">Keine.</li>`}</ul></section>
    <section class="card reveal"><h2>Direkte Duelle <span class="muted small">${duels.filter((d) => d.won).length}:${duels.filter((d) => !d.won).length}</span></h2>
      ${duels.length ? duels.map((d) => `<div class="spread" style="padding:.45rem 0;border-bottom:1px solid var(--line)"><span>${S.club.players[nameKey(d.ours)] ? `<a href="#/spieler/${nameKey(d.ours)}">${esc(d.ours)}</a>` : esc(d.ours)} <span class="muted">vs</span> ${esc(d.theirs)}</span>${pill(d.res, d.won ? "win" : "loss")}</div>`).join("") : `<div class="muted">Noch keine Einzel gegen diese Mannschaft.</div>`}</section>
  </div>
  <div class="grid two" style="margin-bottom:1rem">${commonCard(teamId, name)}${seasonCard(teamId, name)}</div>
  ${(() => { const hv = resultsOf(teamId, name).find((x) => x.atHome && x.venue && S.club.venues?.[x.venue]); const v = hv && S.club.venues[hv.venue];
    return v ? `<section class="card place-card reveal" style="margin-bottom:1rem"><h2>📍 Heimhalle von ${esc(name)}</h2><div class="place-row">${miniMap(v, true)}<div><div class="place-text"><strong>${esc(v.name || v.addr)}</strong>${v.name && v.addr ? `<span>${esc(v.addr)}</span>` : ""}${v.info ? `<span class="muted small">${esc(v.info)}</span>` : ""}</div><div class="row"><a class="btn" href="${esc(mapsHref(v))}" target="_blank" rel="noopener">🗺️ Google Maps</a>${v.maps ? `<a class="btn" href="${esc(v.maps)}" target="_blank" rel="noopener">🚗 Route</a>` : ""}</div></div></div></section>` : ""; })()}
  <section class="card reveal"><h2>Bilanzen von ${esc(name)}</h2>${rosterTable(roster)}</section>`;
}

let termFilter = "open", termTeam = null;
function viewDates(params) {
  // Parameter aus der Adresse nur einmal übernehmen, danach gelten die Knöpfe
  if (viewDates.q !== location.hash) {
    viewDates.q = location.hash;
    const f = params.get("f");
    if (f === "mine" || f === "mine-open") { termTeam = "mine"; termFilter = f === "mine" ? "all" : "open"; }
    else if (f) termFilter = f;
    if (params.get("t")) termTeam = params.get("t");
  }
  if (termTeam == null) termTeam = S.me ? "mine" : "all";
  if (termTeam === "mine" && !S.me) termTeam = "all";
  const myIds = S.me ? S.club.players[S.me]?.teams || [] : [];
  let list = allMatches().sort((a, b) => ((a.date || "9") + (a.time || "")).localeCompare((b.date || "9") + (b.time || "")));
  if (termTeam === "mine") list = list.filter((m) => myIds.includes(m.team.id));
  else if (termTeam !== "all") list = list.filter((m) => m.team.id === termTeam);
  const counts = { open: list.filter((m) => !m.result).length, done: list.filter((m) => m.result).length, all: list.length, home: list.filter((m) => isOwnSide(m, "home")).length };
  if (termFilter === "open") list = list.filter((m) => !m.result);
  if (termFilter === "done") list = list.filter((m) => m.result).reverse();
  if (termFilter === "home") list = list.filter((m) => isOwnSide(m, "home"));
  const byMonth = {};
  for (const m of list) (byMonth[m.date ? m.date.slice(0, 7) : "offen"] ??= []).push(m);
  const filters = [["open", "Anstehend"], ["done", "Gespielt"], ["home", "Heimspiele"], ["all", "Alle"]];
  viewDates.list = list;
  const future = list.filter((m) => !m.result && m.date && m.date >= today()).length;
  const teamName = termTeam === "mine" ? "meiner Mannschaft" : termTeam === "all" ? "" : team(termTeam)?.name || "";
  const opts = [["all", "Alle Mannschaften"], ...(S.me ? [["mine", `⭐ Meine Mannschaft (${myIds.map((id) => team(id)?.name).filter(Boolean).join(", ")})`]] : []), ...teams().map((t) => [t.id, t.name])];
  const showTeam = !(termTeam !== "all" && (termTeam !== "mine" || myIds.length === 1));
  return `<h1>Termine & Ergebnisse</h1>
    <div class="term-controls">
      <label class="team-pick"><span class="eyebrow">Mannschaft</span><select data-term-team>${opts.map(([k, v]) => `<option value="${esc(k)}" ${k === termTeam ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
      <div class="seg">${filters.map(([k, v]) => `<button data-filter="${k}" class="${k === termFilter ? "active" : ""}">${v} <span class="cnt">${counts[k]}</span></button>`).join("")}</div>
    </div>
    ${future ? `<div class="term-bar"><button class="btn primary" data-action="ics-list">📅 ${future > 1 ? `Alle ${future} kommenden Spiele` : "Das kommende Spiel"}${teamName ? " " + esc(teamName) : ""} in den Kalender</button></div>` : ""}
    ${Object.entries(byMonth).map(([mo, ms]) => `<section class="card" style="margin-bottom:1rem"><h2>${mo === "offen" ? "Ohne Termin" : new Date(mo + "-01T12:00").toLocaleDateString("de-DE", { month: "long", year: "numeric" })}</h2>
      <ul class="match-list">${ms.map((m) => matchRow(m, { showTeam })).join("")}</ul></section>`).join("") || `<div class="card empty">${termFilter === "open" ? "Keine anstehenden Spiele." : "Keine Spiele."}</div>`}`;
}

// ------------------------------------------------------------------ Turniere
const tournDates = (t) => (t.dateTo && t.dateTo !== t.date ? `${fmtDate(t.date)} – ${fmtDate(t.dateTo, true)}` : fmtDate(t.date, true));
const tournState = (t) => { const d = today(); return t.date > d ? "soon" : (t.dateTo || t.date) >= d ? "live" : "past"; };
function ourStats(c, p) {
  const ms = (c.matches || []).filter((m) => m.a.length === 1 && [m.a[0], m.b[0]].some((n) => nameKey(n) === nameKey(p.name)));
  const w = ms.filter((m) => (nameKey(m.a[0]) === nameKey(p.name)) === (m.winner === "a")).length;
  return { w, l: ms.length - w, n: ms.length };
}
function tournCard(t) {
  const st = tournState(t);
  const people = t.competitions.flatMap((c) => c.ours.map((p) => ({ p, c, s: ourStats(c, p) })));
  return `<a class="card tourn reveal ${st}" href="#/turnier/${encodeURIComponent(t.id)}">
    <div class="spread"><div class="eyebrow">${tournDates(t)} · ${esc(t.region || "")}</div>${st === "live" ? `<span class="tag hot"><span class="dot"></span> Läuft</span>` : st === "soon" ? `<span class="tag spec">angemeldet</span>` : ""}</div>
    <h3>${esc(t.name)}</h3>
    <div class="tourn-people">${people.map(({ p, c, s }) => `<span class="tp"><strong>${esc(p.name)}</strong> <span class="muted small">${esc(c.class || c.name)}</span>${s.n ? ` <span class="pill ${s.w >= s.l ? "win" : "loss"}">${s.w}:${s.l}</span>` : ""}${p.place ? ` <span class="tag ${/^[123]$/.test(p.place) ? "upset" : ""}">${/^1$/.test(p.place) ? "🥇" : /^2$/.test(p.place) ? "🥈" : /^3$/.test(p.place) ? "🥉" : ""} Platz ${esc(p.place)}</span>` : ""}</span>`).join("")}</div>
  </a>`;
}
let tournAge = "all";
const hasOurs = (t) => t.competitions.some((c) => c.ours?.length);
function tournSoonCard(t) {
  const ours = t.competitions.flatMap((c) => c.ours.map((p) => p.name));
  const uniq = [...new Set(ours)];
  const days = Math.round((parseDate(t.date) - parseDate(today())) / 864e5);
  const classes = t.competitions.map((c) => `<span class="tc"><b>${esc(c.class || c.name)}</b><small>${esc(c.name.replace(/ Einzel| Doppel/, (x) => x))} · ${esc(c.when)}</small></span>`).join("");
  return `<article class="card tourn soon reveal ${uniq.length ? "ours" : ""}">
    <div class="spread"><div class="eyebrow">${tournDates(t)} · ${esc(t.region || "")}</div><span class="tag spec">${days <= 0 ? "heute" : days === 1 ? "morgen" : `in ${days} Tagen`}</span></div>
    <h3>${esc(t.name)}</h3>
    <div class="row small muted" style="gap:.3rem .9rem;margin-bottom:.6rem">${t.ages ? `<span>👥 ${esc(t.ages)}</span>` : ""}${t.open ? `<span>🌍 offen für: ${esc(t.open)}</span>` : ""}${t.place ? `<span>📍 ${esc(t.place)}</span>` : ""}${t.deadline ? `<span>⏰ Meldeschluss ${esc(t.deadline)}</span>` : ""}</div>
    ${uniq.length ? `<div class="tourn-people" style="margin-bottom:.6rem">${uniq.map((n) => `<span class="tp"><strong>✅ ${esc(n)}</strong> <span class="muted small">gemeldet</span></span>`).join("")}</div>` : ""}
    ${classes ? `<details class="tclasses"><summary class="small">${t.competitions.length} Konkurrenz${t.competitions.length === 1 ? "" : "en"} anzeigen</summary><div class="tc-list">${classes}</div></details>` : ""}
    <div class="row" style="margin-top:.8rem">
      <a class="btn primary" href="${esc(t.signup || t.url)}" target="_blank" rel="noopener">📝 ${t.signup ? "Anmelden" : "Infos & Anmeldung"}</a>
      ${t.pdf ? `<a class="btn" href="${esc(t.pdf)}" target="_blank" rel="noopener">📄 Ausschreibung</a>` : ""}
      <button class="btn" data-action="ics-tourn" data-id="${esc(t.id)}">📅 Kalender</button>
      ${t.web ? `<a class="btn ghost" href="${esc(t.web)}" target="_blank" rel="noopener">🌐 Webseite</a>` : ""}
    </div>
  </article>`;
}
function viewTournaments() {
  const list = S.tourn || [];
  const live = list.filter((t) => tournState(t) === "live" && hasOurs(t)), past = list.filter((t) => tournState(t) === "past" && hasOurs(t));
  const ageOk = (t) => tournAge === "all" || (tournAge === "mine" ? hasOurs(t) : (t.ages || "").includes(tournAge));
  const soon = list.filter((t) => tournState(t) === "soon").reverse();
  const soonShown = soon.filter(ageOk);
  const sec = (title, l, card = tournCard) => (l.length ? `<h2 class="section-title">${title}</h2><div class="grid">${l.map(card).join("")}</div>` : "");
  const ages = [["all", "Alle"], ["Nachwuchs", "Nachwuchs"], ["Damen/Herren", "Damen/Herren"], ["Senioren", "Senioren"], ["mine", "✅ Mit uns"]];
  return `<h1>Turniere</h1>
    <p class="muted" style="margin-top:-.4rem">Aus dem click-TT-Turnierkalender (Oberbayern und Landesverband): kommende Turniere zum Anmelden und alle Turniere mit Spielern von uns – mit Gegnern, Sätzen und Platzierung. Läuft ein Turnier gerade, aktualisiert es sich automatisch.</p>
    ${sec("🔴 Gerade", live)}
    <h2 class="section-title">📅 Kommende Turniere</h2>
    <div class="seg scroll">${ages.map(([k, v]) => `<button data-tage="${k}" class="${k === tournAge ? "active" : ""}">${v} <span class="cnt">${k === "all" ? soon.length : soon.filter((t) => (k === "mine" ? hasOurs(t) : (t.ages || "").includes(k))).length}</span></button>`).join("")}</div>
    ${soonShown.length ? `<div class="grid">${soonShown.map(tournSoonCard).join("")}</div>` : `<div class="card empty">Keine kommenden Turniere in dieser Auswahl.</div>`}
    ${sec("Vergangen", past)}`;
}
function viewTournament(id) {
  const t = (S.tourn || []).find((x) => x.id === id);
  if (!t) return notFound();
  const link = (n) => (S.club.players[nameKey(n)] ? `<a href="#/spieler/${nameKey(n)}">${esc(n)}</a>` : esc(n));
  const comps = t.competitions.map((c) => {
    const row = (m, key) => {
      const side = m.a.some((n) => nameKey(n) === key) ? "a" : "b", o = side === "a" ? "b" : "a";
      const won = m.winner === side, res = side === "a" ? m.result : [...m.result].reverse();
      const my = (m["ttr" + side.toUpperCase()] || [])[0], their = (m["ttr" + o.toUpperCase()] || [])[0];
      const exp = my && their && m.a.length === 1 ? winProb(my, their) : null;
      const sets = m.sets.map((x) => { const [p, q] = x.split(":"); return side === "a" ? `${p}:${q}` : `${q}:${p}`; });
      return `<div class="tmatch"><div class="when small muted">${esc((m.round || "").replace(/^Endrunde\s*/, ""))}${m.time ? ` · ${esc(m.time)}` : ""}</div>
        <div class="teams"><div>gegen <strong>${m[o].map(esc).join(" / ")}</strong>${their ? ` <span class="muted small">(${their})</span>` : ""}${m.a.length > 1 ? ` <span class="muted small">Doppel mit ${esc(m[side].filter((n) => nameKey(n) !== key).join(", "))}</span>` : ""}</div>
          <div class="meta">${sets.join(", ")}${exp != null ? ` · Chance vorher ${Math.round(exp * 100)}%` : ""} ${exp != null && won && exp < .4 ? `<span class="tag upset">Überraschung</span>` : ""}</div></div>
        ${pill(res, won ? "win" : "loss")}</div>`;
    };
    const people = c.ours.map((p) => {
      const key = nameKey(p.name), s = ourStats(c, p);
      const ko = (m) => (/KO|Finale|Endrunde/i.test(m.round || "") && !/Vorrunde|Gruppe/i.test(m.round || "") ? 1 : 0);
      const ms = (c.matches || []).filter((m) => [...m.a, ...m.b].some((n) => nameKey(n) === key)).map((m, i) => [m, i]).sort((x, y) => ko(x[0]) - ko(y[0]) || x[1] - y[1]).map((x) => x[0]);
      const open = key === S.me || c.ours.length <= 2;
      return `<details class="tplayer" ${open ? "open" : ""}><summary>
          <span class="tpn"><strong>${esc(p.name)}</strong> <span class="muted small">Q-TTR ${p.ttr ?? "–"}</span></span>
          <span class="tps">${s.n ? `<span class="pill ${s.w >= s.l ? "win" : "loss"}">${s.w}:${s.l}</span>` : ""}${p.place ? ` <span class="tag upset">Platz ${esc(p.place)}</span>` : ""}<span class="chev">▾</span></span></summary>
        ${ms.map((m) => row(m, key)).join("") || `<div class="muted small" style="padding:.5rem 0">${c.hasResults ? "Noch keine Spiele eingetragen." : "Ergebnisse noch nicht veröffentlicht – kommen automatisch."}</div>`}
        ${S.club.players[key] ? `<a class="small" href="#/spieler/${key}">Profil von ${esc(p.name.split(" ")[0])} →</a>` : ""}</details>`;
    }).join("");
    return `<section class="card reveal" style="margin-bottom:1rem"><div class="spread"><h2 style="margin:0">${esc(c.name)} <span class="muted small">${esc(c.class)}</span></h2><span class="muted small">${esc(c.when)} · ${c.field} Teilnehmer</span></div>
      <div style="margin-top:.6rem">${people}</div></section>`;
  }).join("");
  return `<div class="card hero-mini reveal" style="margin-bottom:1rem;padding:1.5rem"><div class="streaks"></div>
      <div class="eyebrow">${tournDates(t)} · ${esc(t.region || "")}</div><h1 style="margin:.3rem 0">${esc(t.name)}</h1>
      <div class="row">${tournState(t) === "live" ? `<span class="tag hot"><span class="dot"></span> Läuft – aktualisiert sich automatisch</span>` : ""}<a class="btn ghost" href="${esc(t.url)}" target="_blank" rel="noopener">In click-TT ansehen ↗</a></div></div>
    ${comps}`;
}

// ------------------------------------------------------------------ Halle: wann ist bei uns ein Heimspiel?
let hallPast = false;
const HALL_HOURS = 3; // ungefähre Dauer eines Punktspiels
function hallSlot(m) {
  const s = parseDate(m.date, m.time || "19:30"), e = new Date(s.getTime() + HALL_HOURS * 3600e3);
  const hm = (d) => d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  return { s, e, text: m.time ? `${hm(s)} – ca. ${hm(e)} Uhr` : "Uhrzeit offen" };
}
function viewHall() {
  const now = today();
  const seenHall = new Set();
  const home = allMatches().filter((m) => isOwnSide(m, "home") && m.date)
    .filter((m) => { const k = `${m.date}|${m.time}|${m.home}|${m.away}`; return !seenHall.has(k) && seenHall.add(k); })
    .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
  const list = hallPast ? home.filter((m) => m.date < now).reverse() : home.filter((m) => m.date >= now);
  const byDay = {};
  for (const m of list) (byDay[m.date] ??= []).push(m);
  const next = home.find((m) => m.date >= now);
  const rel = (d) => { const n = Math.round((parseDate(d) - parseDate(now)) / 864e5); return n === 0 ? "Heute" : n === 1 ? "Morgen" : n > 1 && n < 7 ? `in ${n} Tagen` : ""; };
  const dayCard = ([day, ms]) => {
    const slots = ms.map(hallSlot);
    const clash = slots.some((a, i) => slots.some((b, j) => i < j && a.s < b.e && b.s < a.e));
    const d = parseDate(day);
    return `<section class="card hall-day ${rel(day) === "Heute" ? "today" : ""}">
      <div class="hall-date"><div class="wd">${d.toLocaleDateString("de-DE", { weekday: "long" })}</div><div class="dm">${d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" })}</div>
        ${rel(day) ? `<span class="tag hot">${rel(day)}</span>` : ""}${clash ? `<span class="tag">⚠ ${ms.length} Spiele gleichzeitig</span>` : ms.length > 1 ? `<span class="tag">${ms.length} Spiele</span>` : ""}</div>
      <div class="hall-slots">${ms.map((m, i) => `<a class="hall-slot" href="#/spiel/${encodeURIComponent(m.id)}">
          <div class="time">${slots[i].text}</div>
          <div class="who"><strong>${esc(m.team.name)}${m.cup ? ` <span class="tag cup">🏆 Pokal</span>` : ""}</strong><span class="muted small">gegen ${esc(m.away)}</span></div>
          ${m.result ? pill(m.result, ownResult(m).kind) : `<span class="more">Details →</span>`}</a>`).join("")}</div>
    </section>`;
  };
  return `<h1>Hallenbelegung</h1>
    <p class="muted" style="margin-top:-.4rem">Wann bei uns in der Halle (Hanselmannstraße 45) ein Heimspiel ist – dann besser nicht zum Training planen. Antippen für Details.</p>
    ${next ? `<section class="card hall-next reveal"><div class="eyebrow">Nächstes Mal belegt</div>
      <div class="big">${parseDate(next.date).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" })} · ${hallSlot(next).text}</div>
      <div>${esc(next.team.name)}${next.cup ? " (🏆 Pokal)" : ""} gegen ${esc(next.away)}${rel(next.date) ? ` · <strong>${rel(next.date)}</strong>` : ""}</div></section>` : ""}
    <div class="row" style="justify-content:space-between;margin:1rem 0">
      <div class="seg"><button data-action="hall-future" class="${hallPast ? "" : "active"}">Kommend</button><button data-action="hall-past" class="${hallPast ? "active" : ""}">Vergangen</button></div>
      ${!hallPast && list.length ? `<button class="btn" data-action="ics-hall">📅 In Kalender übernehmen</button>` : ""}</div>
    ${Object.entries(byDay).map(dayCard).join("") || `<div class="card empty">${hallPast ? "Noch keine Heimspiele." : "Gerade keine Heimspiele eingetragen – die Halle ist frei."}</div>`}`;
}

function viewCalc() {
  const me = S.me && S.club.players[S.me];
  return `<h1>TTR-Rechner</h1><p class="muted">Berechnet Gewinnwahrscheinlichkeit und ungefähre Q-TTR-Änderung nach der offiziellen Formel (Änderungskonstante 16 + Zuschläge).</p>
  <div class="grid two"><section class="card">
    <div class="row" style="margin-bottom:.75rem"><label>Dein TTR <input id="c-me" type="number" value="${(S.me && liveOf(S.me)) || 1500}"></label></div>
    <div class="row small" style="margin-bottom:.75rem">
      <label><input type="checkbox" id="c-new"> weniger als 30 Spiele (+4)</label>
      <label><input type="checkbox" id="c-u21"> unter 21 Jahre (+4)</label>
      <label><input type="checkbox" id="c-u16"> unter 16 Jahre (+4)</label>
      <label><input type="checkbox" id="c-inact"> &gt;1 Jahr ohne Spiel (+4)</label></div>
    <table><thead><tr><th>Gegner Q-TTR</th><th>Ergebnis</th><th class="r">Chance</th><th></th></tr></thead><tbody id="c-rows"></tbody></table>
    <div class="row" style="margin-top:.75rem"><button class="btn" data-action="c-add">+ Gegner</button></div>
  </section><section class="card"><h2>Ergebnis</h2><div id="c-out"></div></section></div>`;
}
function calcRow(ttr = 1500, won = true) {
  return `<tr><td><input type="number" class="c-opp" value="${ttr}"></td><td><select class="c-res"><option value="1" ${won ? "selected" : ""}>Sieg</option><option value="0" ${won ? "" : "selected"}>Niederlage</option></select></td><td class="r c-p">–</td><td><button class="btn ghost" data-action="c-del" aria-label="Entfernen">✕</button></td></tr>`;
}
function calcUpdate() {
  const me = +$("#c-me").value || 0;
  const k = 16 + ["#c-new", "#c-u21", "#c-u16", "#c-inact"].filter((s) => $(s).checked).length * 4;
  let exp = 0, got = 0;
  for (const tr of app.querySelectorAll("#c-rows tr")) {
    const o = +$(".c-opp", tr).value || 0, p = winProb(me, o);
    $(".c-p", tr).textContent = `${Math.round(p * 100)}%`;
    exp += p; got += +$(".c-res", tr).value;
  }
  const delta = Math.round((got - exp) * k);
  $("#c-out").innerHTML = `<div class="kpis"><div class="kpi"><div class="label">Änderung</div><div class="value ${delta >= 0 ? "delta-up" : "delta-down"}">${delta >= 0 ? "+" : ""}${delta}</div></div>
    <div class="kpi"><div class="label">Neue Q-TTR ca.</div><div class="value">${me + delta}</div></div>
    <div class="kpi"><div class="label">Erwartete Siege</div><div class="value">${exp.toFixed(2)}</div></div>
    <div class="kpi"><div class="label">Faktor</div><div class="value">${k}</div></div></div>
    <p class="small muted">Formel: Änderung = (Siege − erwartete Siege) × Faktor; Gewinnchance = 1 / (1 + 10^((Gegner − Du)/150)). Der offizielle Wert kann durch Rundung leicht abweichen.</p>`;
}

// ------------------------------------------------------------------ Prognose
// Spielsystem aus dem letzten Spielbericht der Mannschaft ableiten (z. B. D1, D2, 1-2, 2-1 …).
const DEFAULT_SCHEME = ["D1", "D2", "1-2", "2-1", "3-4", "4-3", "1-1", "2-2", "3-3", "4-4"];
function schemeOf(t) {
  const r = t.matches.filter((m) => m.reportId && S.reports[m.reportId]?.games?.length).map((m) => S.reports[m.reportId]).at(-1);
  const labels = r ? r.games.map((g) => g.label) : [];
  const ok = labels.filter((l) => /^D\d$/i.test(l) || /^\d-\d$/.test(l));
  return ok.length >= 4 ? ok : DEFAULT_SCHEME;
}
// Position "1.2" = Mannschaft 1, Platz 2 → 102; Ersatz aus "2.2" kommt erst nach allen Stammspielern
const rankNum = (r) => { const t = String(r || ""); const m = t.match(/(\d+)\.(\d+)/); if (m) return +m[1] * 100 + +m[2]; const n = t.match(/(\d+)\s*$/); return n ? +n[1] : 9999; };
// wahrscheinliche Aufstellung: nach Position, bevorzugt Spieler mit Einsätzen
function likelyLineup(players, size) {
  const sorted = [...players].sort((a, b) => rankNum(a.rank) - rankNum(b.rank));
  const active = sorted.filter((p) => (p.appearances ?? 1) > 0);
  return (active.length >= size ? active : sorted).slice(0, size).map((p) => ({ name: p.name, ttr: (S.club.players[p.id] && liveOf(p.id)) ?? p.ttr ?? ttrIndex()[nameKey(p.name)] ?? null }));
}
// exakte Verteilung der gewonnenen Spiele (Faltung der Einzelwahrscheinlichkeiten)
function outcome(probs) {
  let dist = [1];
  for (const p of probs) {
    const next = new Array(dist.length + 1).fill(0);
    dist.forEach((v, k) => { next[k] += v * (1 - p); next[k + 1] += v * p; });
    dist = next;
  }
  const n = probs.length; let win = 0, draw = 0, loss = 0;
  dist.forEach((v, k) => { if (2 * k > n) win += v; else if (2 * k === n) draw += v; else loss += v; });
  const exp = probs.reduce((a, b) => a + b, 0);
  return { win, draw, loss, exp: [exp, n - exp], n };
}
const avgTtr = (l) => { const k = l.filter((p) => p.ttr); return k.length ? k.reduce((a, p) => a + p.ttr, 0) / k.length : null; };
const fill = (l) => { const a = avgTtr(l); return a == null ? null : l.map((p) => ({ ...p, est: p.ttr == null, ttr: p.ttr ?? a })); };

// ------------------------------------------------------------------ Spekulieren (kommende Spiele)
let spec = { id: null, own: null, opp: null, edit: false };
const playerTtr = (p) => (S.club.players[p.id || nameKey(p.name)] && liveOf(p.id || nameKey(p.name))) ?? p.ttr ?? ttrIndex()[nameKey(p.name)] ?? null;
function lineupPool(m, side) {
  const list = side === "own" ? m.team.players : rosterOf(m.team.id, opponentOf(m));
  return [...list].sort((a, b) => rankNum(a.rank) - rankNum(b.rank)).map((p) => ({ name: p.name, ttr: playerTtr(p) }));
}
// wahrscheinliche (oder selbst gewählte) Aufstellung → Paarungen mit Gewinnchancen
function upcomingPlan(m, useSpec = true) {
  if (m.cup) return null;
  const scheme = schemeOf(m.team);
  const size = Math.max(...scheme.flatMap((l) => (/^\d-\d$/.test(l) ? l.split("-").map(Number) : [2 * +l.slice(1)])));
  let own = likelyLineup(m.team.players, size), opp = likelyLineup(rosterOf(m.team.id, opponentOf(m)), size);
  if (useSpec && spec.id === m.id) {
    const pick = (names, pool) => names.map((n) => pool.find((x) => x.name === n)).filter(Boolean);
    if (spec.own) own = pick(spec.own, lineupPool(m, "own"));
    if (spec.opp) opp = pick(spec.opp, lineupPool(m, "opp"));
  }
  const ownHome = isOwnSide(m, "home");
  const fo = fill(own), fp = fill(opp);
  if (!fo?.length || !fp?.length) return null;
  const home = ownHome ? fo : fp, away = ownHome ? fp : fo;
  const at = (l, i) => l[Math.min(i, l.length - 1)];
  const mean = (l) => l.reduce((a, x) => a + x.ttr, 0) / l.length;
  const games = scheme.map((label) => {
    let h, a;
    if (/^\d-\d$/.test(label)) { const [x, y] = label.split("-").map((v) => +v - 1); h = [at(home, x)]; a = [at(away, y)]; }
    else { const d = 2 * (+label.slice(1) - 1); h = [at(home, d), at(home, d + 1)]; a = [at(away, d), at(away, d + 1)]; }
    return { label, h, a, p: winProb(mean(h), mean(a)) };
  });
  return { scheme, size, own, opp, ownHome, home, away, games, ...outcome(games.map((g) => g.p)) };
}
function upcomingCard(m) {
  const plan = upcomingPlan(m);
  if (!plan) return `<section class="card spec reveal"><h2>🔮 Prognose <span class="tag spec">Spekulation</span></h2><div class="muted">Für eine Prognose fehlen noch TTR-Werte der Spieler.</div></section>`;
  const pc = (x) => Math.round(x * 100);
  const ownHome = plan.ownHome;
  const own = ownHome ? plan.win : plan.loss, opp = ownHome ? plan.loss : plan.win;
  const ownName = ownHome ? m.home : m.away, oppName = opponentOf(m);
  const expOwn = ownHome ? plan.exp[0] : plan.exp[1];
  const editing = spec.id === m.id && spec.edit;
  const edited = spec.id === m.id && (spec.own || spec.opp);
  const nm = (x) => `${esc(x.name)} <span class="muted small num">${x.est ? "?" : ttrText(x.name, Math.round(x.ttr))}</span>`;
  const rows = plan.games.map((g) => {
    const ch = ownHome ? g.p : 1 - g.p;
    const mine = ownHome ? g.h : g.a, theirs = ownHome ? g.a : g.h;
    return `<div class="sgame"><div class="label">${esc(g.label)}</div><div class="side">${mine.map(nm).join(" / ")}</div>
      <div class="mid"><div class="sbar"><span style="width:${pc(ch)}%"></span></div><div class="small num ${ch >= .5 ? "fav" : ""}">${pc(ch)}%</div></div>
      <div class="side away">${theirs.map(nm).join(" / ")}</div></div>`;
  }).join("");
  let editor = "";
  if (editing) {
    const pool = { own: lineupPool(m, "own"), opp: lineupPool(m, "opp") };
    const sel = (side, i, cur) => `<select data-spec="${side}" data-pos="${i}">${pool[side].map((x) => `<option value="${esc(x.name)}" ${x.name === cur ? "selected" : ""}>${esc(x.name)}${x.ttr ? " · " + Math.round(x.ttr) : ""}</option>`).join("")}</select>`;
    const col = (side, list, title) => `<div><div class="eyebrow">${esc(title)}</div>${list.map((x, i) => `<label class="spec-pos"><span>${i + 1}</span>${sel(side, i, x.name)}</label>`).join("")}</div>`;
    editor = `<div class="grid two spec-edit">${col("own", plan.own, ownName)}${col("opp", plan.opp, oppName)}</div>`;
  }
  return `<section class="card spec reveal">
    <h2>🔮 Prognose <span class="tag spec">nur Spekulation</span></h2>
    <p class="small muted" style="margin:.1rem 0 .9rem">Noch nicht gespielt. So <em>könnte</em> es ausgehen – berechnet aus den TTR-Werten der ${edited ? "<strong>von dir gewählten</strong>" : "wahrscheinlichen"} Aufstellung.</p>
    <div class="spec-top"><div><div class="eyebrow">${esc(ownName)}</div><div class="spec-num">${pc(own)}%</div></div>
      <div class="center"><div class="eyebrow">Unentsch.</div><div class="spec-num small-num">${pc(plan.draw)}%</div></div>
      <div style="text-align:right"><div class="eyebrow">${esc(oppName)}</div><div class="spec-num">${pc(opp)}%</div></div></div>
    <div class="tri spec"><span style="width:${pc(own)}%" class="w"></span><span style="width:${pc(plan.draw)}%" class="d"></span><span style="width:${pc(opp)}%" class="l"></span></div>
    <p class="small muted" style="margin:.6rem 0 0">Am wahrscheinlichsten: etwa <strong>${Math.round(expOwn)} : ${plan.n - Math.round(expOwn)}</strong> Spiele${Math.abs(own - opp) < .12 ? " – sehr knapp!" : ""}</p>
    <h3 class="spec-h">Wer spielt wahrscheinlich gegen wen?</h3>
    <div class="sgame head"><div></div><div class="side">${esc(ownName)}</div><div class="mid small">Chance</div><div class="side away">${esc(oppName)}</div></div>
    ${rows}
    <p class="small muted">„?“ = kein TTR bekannt, dafür wird der Durchschnitt der Mannschaft genommen. „~“ = kein Q-TTR in click-TT, aus den bisherigen Ergebnissen geschätzt.</p>
    <div class="row" style="margin-top:.6rem"><button class="btn primary" data-action="spec-toggle" data-id="${esc(m.id)}">${editing ? "✓ Fertig" : "✏️ Selbst spekulieren"}</button>
      ${edited ? `<button class="btn ghost" data-action="spec-reset" data-id="${esc(m.id)}">↺ Wahrscheinliche Aufstellung</button>` : ""}</div>
    ${editing ? `<p class="small muted" style="margin-top:.8rem">Wähle für jede Position aus, wer spielt – die Chancen rechnen sich sofort neu.</p>` : ""}
    ${editor}
  </section>`;
}

// Prognose aus Sicht der Heimmannschaft. Gespielt: mit den Spielern aus dem Spielbericht.
function predict(m) {
  const key = `${S.stamp}|${m.id}`;
  predict.c ??= new Map();
  if (predict.c.has(key)) return predict.c.get(key);
  let res = null;
  const r = m.reportId && S.reports[m.reportId];
  const idx = ttrIndex();
  const look = (n) => ({ name: n, ttr: (S.club.players[nameKey(n)] && liveOf(nameKey(n))) ?? idx[nameKey(n)] ?? null });
  let pairs = [];
  let home, away;
  if (r?.games?.length) {
    const hs = r.games.flatMap((g) => g.home.map(look)), as = r.games.flatMap((g) => g.away.map(look));
    if (avgTtr(hs) && avgTtr(as)) {
      const ha = avgTtr(hs), aa = avgTtr(as);
      pairs = r.games.map((g) => [g.home.map((n) => look(n).ttr ?? ha), g.away.map((n) => look(n).ttr ?? aa)]);
      const uniq = (l) => [...new Map(l.map((p) => [p.name, p])).values()];
      home = uniq(r.games.filter((g) => g.home.length === 1).flatMap((g) => g.home.map(look)));
      away = uniq(r.games.filter((g) => g.away.length === 1).flatMap((g) => g.away.map(look)));
    }
  } else if (!m.result) {
    const plan = upcomingPlan(m, false);
    if (plan) { home = plan.home; away = plan.away; pairs = plan.games.map((g) => [g.h.map((x) => x.ttr), g.a.map((x) => x.ttr)]); }
  }
  if (pairs.length) {
    const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
    const probs = pairs.map(([h, a]) => winProb(mean(h), mean(a)));
    res = { ...outcome(probs), home, away, homeAvg: Math.round(avgTtr(home || [])), awayAvg: Math.round(avgTtr(away || [])), basedOn: r?.games?.length ? "report" : "lineup" };
  }
  predict.c.set(key, res);
  return res;
}
// Aus Sicht unseres Vereins
function ownPrediction(m) {
  const p = predict(m); if (!p) return null;
  const home = isOwnSide(m, "home");
  return { ...p, own: home ? p.win : p.loss, opp: home ? p.loss : p.win, draw: p.draw, expOwn: home ? p.exp[0] : p.exp[1], expOpp: home ? p.exp[1] : p.exp[0],
    ownAvg: home ? p.homeAvg : p.awayAvg, oppAvg: home ? p.awayAvg : p.homeAvg, ownLineup: home ? p.home : p.away, oppLineup: home ? p.away : p.home };
}
function predictionCard(m) {
  const p = ownPrediction(m);
  if (!p) return `<section class="card reveal"><h2>Prognose</h2><div class="muted">Für eine Prognose fehlen Q-TTR-Werte der Spieler.</div></section>`;
  const pc = (x) => Math.round(x * 100);
  const fav = p.own > p.opp ? S.club.club?.name && m.team.name : opponentOf(m);
  const ownName = isOwnSide(m, "home") ? m.home : m.away;
  let verdict;
  if (m.result) {
    const r = ownResult(m);
    const expected = (p.own > p.opp && r.kind === "win") || (p.opp > p.own && r.kind === "loss") || r.kind === "draw";
    verdict = `<p style="margin:.9rem 0 0">Mit den Spielern, die wirklich gespielt haben, war <strong>${esc(p.own >= p.opp ? ownName : opponentOf(m))}</strong> Favorit (${pc(Math.max(p.own, p.opp))}%).
      Ergebnis ${m.result.join(":")} – ${expected ? `<span class="tag">wie erwartet</span>` : `<span class="tag upset">Überraschung!</span>`}</p>`;
  } else {
    verdict = `<p style="margin:.9rem 0 0">Favorit: <strong>${esc(p.own >= p.opp ? ownName : opponentOf(m))}</strong>${Math.abs(p.own - p.opp) < .12 ? " – aber sehr knapp!" : ""}</p>`;
  }
  const lineup = (l) => (l || []).map((x) => `<div class="spread small"><span>${esc(x.name)}</span><span class="muted num">${x.ttr ? Math.round(x.ttr) : "–"}</span></div>`).join("");
  return `<section class="card reveal"><h2>${m.result ? "Theorie gegen Realität" : "🔮 Prognose"} <span class="muted small">${p.basedOn === "report" ? "Rückblick mit echter Aufstellung" : "Spekulation"}</span></h2>
    <div class="spread"><div><div class="eyebrow">${esc(ownName)}</div><div class="countdown grad" data-count="${pc(p.own)}" data-suffix="%">${pc(p.own)}%</div></div>
      <div class="center"><div class="eyebrow">Unentschieden</div><div style="font-size:1.4rem;font-weight:800">${pc(p.draw)}%</div></div>
      <div style="text-align:right"><div class="eyebrow">${esc(opponentOf(m))}</div><div class="countdown" data-count="${pc(p.opp)}" data-suffix="%">${pc(p.opp)}%</div></div></div>
    <div class="tri"><span style="width:${pc(p.own)}%" class="w"></span><span style="width:${pc(p.draw)}%" class="d"></span><span style="width:${pc(p.opp)}%" class="l"></span></div>
    <div class="kpis" style="margin-top:.9rem">
      <div class="kpi"><div class="label">Erwartete Spiele</div><div class="value">${p.expOwn.toFixed(1)} : ${p.expOpp.toFixed(1)}</div></div>
      <div class="kpi"><div class="label">Ø Q-TTR wir</div><div class="value">${p.ownAvg || "–"}</div></div>
      <div class="kpi"><div class="label">Ø Q-TTR Gegner</div><div class="value">${p.oppAvg || "–"}</div></div></div>
    ${verdict}
    <details style="margin-top:.75rem"><summary class="small" style="cursor:pointer;color:var(--brand)">Aufstellungen anzeigen</summary>
      <div class="grid two" style="margin-top:.5rem;gap:1.5rem"><div><div class="eyebrow">${esc(ownName)}</div>${lineup(p.ownLineup)}</div><div><div class="eyebrow">${esc(opponentOf(m))}</div>${lineup(p.oppLineup)}</div></div></details>
  </section>`;
}
const favTag = (m) => { const p = !m.result && ownPrediction(m); return p ? `<span class="tag spec ${p.own > p.opp ? "good" : ""}" title="Prognose – noch nicht gespielt">🔮 ${Math.round(p.own * 100)}%</span>` : ""; };
function untilText(m) {
  if (!m.date) return "noch nicht gespielt";
  const d = Math.round((parseDate(m.date) - parseDate(today())) / 864e5);
  return d < 0 ? "Ergebnis fehlt noch" : d === 0 ? "heute" : d === 1 ? "morgen" : `in ${d} Tagen`;
}
const oppHref = (m) => `#/gegner/${m.team.id}/${encodeURIComponent(opponentOf(m))}`;

// ------------------------------------------------------------------ Spielorte & Mini-Karten
const OWN_VENUE = { name: "Grundschule an der Hanselmannstraße", addr: "Hanselmannstraße 45, 80809 München" };
const ownClubId = () => (S.club?.club?.url || "").match(/club=(\d+)/)?.[1] || "14365";
function placeOf(m) {
  const v = m.venue && S.club?.venues?.[m.venue];
  if (v && (v.addr || v.name)) return v;
  if (m.team && isOwnSide(m, "home")) return S.club?.venues?.[ownClubId() + ":1"] || OWN_VENUE;
  return null;
}
const placeLabel = (v) => [v.name, v.addr].filter(Boolean).join(", ");
const placeShort = (v) => v.name || v.addr;
const mapsHref = (v) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(placeLabel(v))}`;
// Kartenkacheln von OpenStreetMap (ohne Schlüssel) – im Dunkelmodus per Farbfilter abgedunkelt
function miniMap(v, big = false) {
  const lbl = esc(placeLabel(v));
  if (v?.lat == null) return `<span class="minimap nomap ${big ? "big" : ""}" data-maps="${esc(mapsHref(v))}" role="link" aria-label="Karte: ${lbl}"><span class="mm-grid"></span><span class="mm-pin"></span></span>`;
  const z = big ? 15 : 14, n = 2 ** z, rad = (v.lat * Math.PI) / 180;
  const x = ((v.lon + 180) / 360) * n, y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
  const tx = Math.floor(x), ty = Math.floor(y), fx = x - tx, fy = y - ty;
  const xs = big ? [-2, -1, 0, 1, 2] : [0, fx < 0.5 ? -1 : 1], ys = big ? [-1, 0, 1] : [0, fy < 0.5 ? -1 : 1];
  const tiles = xs.flatMap((dx) => ys.map((dy) => `<img alt="" loading="lazy" decoding="async" draggable="false" onerror="this.remove()" src="https://tile.openstreetmap.org/${z}/${tx + dx}/${ty + dy}.png" style="left:calc(50% + ${Math.round((dx - fx) * 256)}px);top:calc(50% + ${Math.round((dy - fy) * 256)}px)">`)).join("");
  return `<span class="minimap ${big ? "big" : ""}" data-maps="${esc(mapsHref(v))}" role="link" aria-label="Karte: ${lbl} – in Google Maps öffnen"><span class="mm-tiles">${tiles}</span><span class="mm-pin"></span>${big ? `<span class="mm-attr">© OpenStreetMap</span>` : ""}</span>`;
}
function placeCard(m, title = "📍 Spielort") {
  const v = placeOf(m);
  if (!v) return "";
  return `<section class="card place-card reveal"><h2>${title} <span class="tag">${isOwnSide(m, "home") ? "Heimspiel" : "Auswärts"}</span></h2>
    ${miniMap(v, true)}
    <div class="place-text"><strong>${esc(v.name || v.addr)}</strong>${v.name && v.addr ? `<span>${esc(v.addr)}</span>` : ""}${v.info ? `<span class="muted small">${esc(v.info)}</span>` : ""}</div>
    <div class="row"><a class="btn primary" href="${esc(mapsHref(v))}" target="_blank" rel="noopener">🗺️ In Google Maps öffnen</a>${v.maps ? `<a class="btn" href="${esc(v.maps)}" target="_blank" rel="noopener">🚗 Route</a>` : ""}${!m.result && m.date >= today() ? `<button class="btn" data-action="ics-one" data-id="${esc(m.id)}">📅 Kalender</button>` : ""}</div></section>`;
}

// ------------------------------------------------------------------ Liga: alle Begegnungen (auch ohne uns)
const kindOf = (r, home) => (!r ? null : r[0] === r[1] ? "draw" : (r[0] > r[1]) === home ? "win" : "loss");
function resultsOf(teamId, name) {
  return (team(teamId)?.group || []).filter((g) => g.home === name || g.away === name).map((g) => {
    const home = g.home === name;
    return { ...g, opp: home ? g.away : g.home, atHome: home, res: g.result ? (home ? g.result : [g.result[1], g.result[0]]) : null, kind: kindOf(g.result, home) };
  });
}
function commonOpps(teamId, name) {
  const t = team(teamId); if (!t) return [];
  const ours = resultsOf(teamId, t.fullName).filter((x) => x.res), theirs = resultsOf(teamId, name).filter((x) => x.res);
  const opps = [...new Set(ours.map((x) => x.opp))].filter((o) => o !== name && theirs.some((y) => y.opp === o));
  const diff = (l) => l.reduce((a, x) => a + x.res[0] - x.res[1], 0) / l.length;
  return opps.map((o) => { const a = ours.filter((x) => x.opp === o), b = theirs.filter((y) => y.opp === o); return { opp: o, ours: a, theirs: b, delta: diff(a) - diff(b) }; });
}
function commonSummary(list) {
  if (!list.length) return null;
  const d = list.reduce((a, x) => a + x.delta, 0) / list.length;
  const better = list.filter((x) => x.delta > 0.5).length, worse = list.filter((x) => x.delta < -0.5).length;
  return { d, better, worse, n: list.length, verdict: d > 1 ? "good" : d < -1 ? "bad" : "even" };
}
const teamLinkIn = (teamId, name) => { const t = team(teamId); return name === t?.fullName ? `<a href="#/mannschaft/${teamId}"><strong>${esc(name)}</strong></a>` : `<a href="#/gegner/${teamId}/${encodeURIComponent(name)}">${esc(name)}</a>`; };
function commonCard(teamId, name, compact = false) {
  const t = team(teamId), list = commonOpps(teamId, name), sum = commonSummary(list);
  if (!sum) return `<section class="card reveal"><h2>🔗 Gemeinsame Gegner</h2><div class="muted">Noch keine Mannschaft, gegen die beide schon gespielt haben.</div></section>`;
  const sgn = (x) => (x > 0 ? "+" : "") + (Math.round(x * 10) / 10).toString().replace(".", ",");
  const txt = sum.verdict === "good" ? `Gegen gemeinsame Gegner sind <strong>wir</strong> im Schnitt <strong>${sgn(sum.d)} Spiele</strong> besser.` : sum.verdict === "bad" ? `Gegen gemeinsame Gegner ist <strong>${esc(name)}</strong> im Schnitt <strong>${sgn(-sum.d)} Spiele</strong> besser.` : "Gegen gemeinsame Gegner sind beide ungefähr gleich stark.";
  const res = (l) => l.map((x) => `<a class="pill ${x.kind}" ${x.report ? `href="${esc(x.report)}" target="_blank" rel="noopener"` : ""} title="${x.atHome ? "Heim" : "Auswärts"}">${x.res.join(":")}</a>`).join(" ");
  const rows = list.sort((a, b) => b.delta - a.delta).slice(0, compact ? 5 : 99).map((x) => `<tr><td>${teamLinkIn(teamId, x.opp)}</td><td class="c">${res(x.ours)}</td><td class="c">${res(x.theirs)}</td><td class="r"><span class="${x.delta > 0.5 ? "delta-up" : x.delta < -0.5 ? "delta-down" : "muted"}">${x.delta > 0.5 ? "▲" : x.delta < -0.5 ? "▼" : "="} ${sgn(x.delta)}</span></td></tr>`).join("");
  return `<section class="card reveal common ${sum.verdict}"><h2>🔗 Gemeinsame Gegner <span class="muted small">${sum.n}</span></h2>
    <div class="common-meter"><span class="cm-bar"><span style="--v:${Math.max(-1, Math.min(1, sum.d / 6))}"></span></span><span class="small muted">${esc(name)}</span><span class="small muted" style="text-align:right">wir</span></div>
    <p style="margin:.4rem 0 .8rem">${txt} <span class="muted small">(${sum.better}× besser, ${sum.worse}× schlechter)</span></p>
    <div class="table-wrap"><table class="common-t"><thead><tr><th>Gegner</th><th class="c">${esc(t.name)}</th><th class="c">${esc(name.length > 18 ? name.slice(0, 17) + "…" : name)}</th><th class="r">Δ</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="small muted" style="margin-top:.6rem">Ergebnis antippen = Spielbericht bei click-TT. Δ = wie viele Spiele wir gegen diesen Gegner besser (▲) oder schlechter (▼) abgeschnitten haben als ${esc(name)}.</p></section>`;
}
function seasonCard(teamId, name) {
  const l = resultsOf(teamId, name);
  if (!l.length) return "";
  const done = l.filter((x) => x.res), open = l.filter((x) => !x.res);
  const c = (k) => done.filter((x) => x.kind === k).length;
  const row = (x) => `<li><div class="match gm"><div class="when">${fmtDate(x.date)}<br>${esc(x.time || "")}</div>
      <div class="teams"><div class="meta">${x.atHome ? "Heim" : "Auswärts"} gegen</div><div>${teamLinkIn(teamId, x.opp)}</div></div>
      ${x.res ? (x.report ? `<a class="pill ${x.kind}" href="${esc(x.report)}" target="_blank" rel="noopener" title="Spielbericht bei click-TT">${x.res.join(":")} ↗</a>` : pill(x.res, x.kind)) : `<span class="pill open upcoming">${esc(untilText(x))}</span>`}</div></li>`;
  return `<section class="card reveal"><h2>📊 Saison von ${esc(name)} <span class="muted small">${c("win")} S · ${c("draw")} U · ${c("loss")} N</span></h2>
    <div class="form" style="margin-bottom:.6rem">${done.slice(-8).map((x) => `<span class="${x.kind === "win" ? "w" : x.kind === "loss" ? "l" : "d"}" title="${esc(x.opp)} ${x.res.join(":")}">${x.kind === "win" ? "S" : x.kind === "loss" ? "N" : "U"}</span>`).join("")}</div>
    <ul class="match-list">${done.slice().reverse().map(row).join("")}</ul>
    ${open.length ? `<details style="margin-top:.6rem"><summary class="small">Noch ${open.length} Spiele offen</summary><ul class="match-list">${open.map(row).join("")}</ul></details>` : ""}</section>`;
}
function viewAllOpponents() {
  return `<h1>Alle Gegner</h1><p class="muted" style="margin-top:-.4rem">Jede Mannschaft aus unseren Ligen – mit allen Ergebnissen, Bilanzen und dem Vergleich über gemeinsame Gegner. Aktualisiert sich alle 15 Minuten.</p>
    ${teams().map((t) => `<h2 class="section-title">${esc(t.name)} <span class="muted small" style="text-transform:none;letter-spacing:0">${esc(t.league)}</span></h2>
      <div class="grid opp-grid">${(t.table || []).filter((r) => !r.own).map((r) => { const l = resultsOf(t.id, r.team).filter((x) => x.res).slice(-5);
        return `<a class="card opp-mini reveal" href="#/gegner/${t.id}/${encodeURIComponent(r.team)}"><span class="rank ${r.rank <= 3 ? "r" + r.rank : ""}">${r.rank}</span><span class="om-name">${esc(r.team)}<small>${esc(r.points)} Punkte</small></span><span class="form">${l.map((x) => `<span class="${x.kind === "win" ? "w" : x.kind === "loss" ? "l" : "d"}">${x.kind === "win" ? "S" : x.kind === "loss" ? "N" : "U"}</span>`).join("")}</span></a>`; }).join("")}</div>`).join("")}`;
}

const notFound = () => `<div class="card empty">Nicht gefunden. <a href="#/">Zur Startseite</a></div>`;

// ------------------------------------------------------------------ Kalender (.ics)
function tournIcs(t) {
  const d = (x) => x.replace(/-/g, ""), next = (x) => { const z = new Date(x + "T12:00:00"); z.setDate(z.getDate() + 1); return z.toISOString().slice(0, 10).replace(/-/g, ""); };
  const q = (v) => String(v).replace(/[\\,;]/g, "\\$&");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//TTC Bilanz//DE", "BEGIN:VEVENT", `UID:turnier-${t.id}@ttc-bilanz`, `DTSTART;VALUE=DATE:${d(t.date)}`, `DTEND;VALUE=DATE:${next(t.dateTo || t.date)}`,
    `SUMMARY:${q("🏅 " + t.name)}`, `DESCRIPTION:${q([t.ages, t.deadline ? "Meldeschluss " + t.deadline : "", t.signup || t.url].filter(Boolean).join(" · "))}`, ...(t.place ? [`LOCATION:${q(t.place)}`] : []), "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([ics], { type: "text/calendar" })), download: "Turnier.ics" });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); toast("📅 Turnier – Datei öffnen, um es in den Kalender zu übernehmen.");
}
function downloadIcs(matches, name) {
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = (d) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
  const q = (v) => String(v).replace(/[\\,;]/g, "\\$&");
  const ev = matches.filter((m) => m.date && !m.result && m.date >= today()).map((m) => {
    const s = parseDate(m.date, m.time || "19:30"), e = new Date(s.getTime() + 3 * 3600e3);
    const home = isOwnSide(m, "home");
    return ["BEGIN:VEVENT", `UID:${m.id}@ttc-bilanz`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(s)}`, `DTEND:${stamp(e)}`,
      `SUMMARY:${q(`${m.cup ? "🏆" : "🏓"} ${m.team.name}: ${m.home} – ${m.away}`)}`,
      `DESCRIPTION:${q(`${m.cup ? "Pokal · " + (m.competition || "") : m.team.league} · ${home ? "Heimspiel" : "Auswärtsspiel"}${m.time ? "" : " · Uhrzeit noch offen"}`)}`,
      ...(() => { const v = placeOf(m); return v ? [`LOCATION:${q(placeLabel(v))}`, ...(v.lat != null ? [`GEO:${v.lat};${v.lon}`] : [])] : []; })(), "END:VEVENT"].join("\r\n");
  });
  if (!ev.length) return toast("Keine anstehenden Termine.");
  toast(`📅 ${ev.length} Termin${ev.length > 1 ? "e" : ""} – Datei öffnen, um sie in den Kalender zu übernehmen.`);
  const blob = new Blob([["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//TTC Bilanz//DE", ...ev, "END:VCALENDAR"].join("\r\n")], { type: "text/calendar" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${name}.ics` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ------------------------------------------------------------------ Router
function render() {
  if (!S.club) return;
  const [path, query] = (location.hash.slice(1) || "/").split("?");
  const params = new URLSearchParams(query);
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  const view = {
    "": () => viewHome(), mannschaften: viewTeams, mannschaft: () => viewTeam(parts[1], params.get("tab")),
    spieler: () => viewPlayer(parts[1]), spiel: () => viewMatch(parts[1]), gegner: () => (parts[1] ? viewOpponent(parts[1], parts[2]) : viewAllOpponents()), termine: () => viewDates(params), halle: viewHall, turniere: viewTournaments, turnier: () => viewTournament(parts[1]), rechner: viewCalc,
  }[parts[0] || ""] || notFound;
  const y = render.lastPath === path ? scrollY : 0;
  const changed = render.lastPath !== path;
  const swap = () => {
    app.innerHTML = view();
    if (parts[0] === "rechner") {
      const me = S.me && { ttr: liveOf(S.me) };
      const idx = opponentPlayers().filter((p) => p.ttr);
      const sample = me?.ttr ? idx.sort((a, b) => Math.abs(a.ttr - me.ttr) - Math.abs(b.ttr - me.ttr)).slice(0, 2).map((p) => p.ttr) : [1520, 1480];
      $("#c-rows").innerHTML = calcRow(sample[0] || 1500, true) + calcRow(sample[1] || 1500, false);
      calcUpdate();
    }
    enhance(app, { instant: !changed });
    if (changed) { app.classList.remove("enter"); void app.offsetWidth; app.classList.add("enter"); clearTimeout(render.et); render.et = setTimeout(() => app.classList.remove("enter"), 1800); }
    scrollTo(0, changed ? 0 : y);
  };
  if (render.lastPath !== undefined && changed && document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(swap);
  else swap();
  render.lastPath = path;
  for (const a of document.querySelectorAll("#nav a")) {
    const target = a.getAttribute("href").slice(2).split("/")[0];
    a.classList.toggle("active", target === (["mannschaft", "gegner"].includes(parts[0]) ? "mannschaften" : parts[0] === "turnier" ? "turniere" : parts[0] || ""));
  }
}
window.addEventListener("hashchange", render);

app.addEventListener("input", (e) => { if (location.hash.startsWith("#/rechner")) calcUpdate(); });
app.addEventListener("change", (e) => {
  if (location.hash.startsWith("#/rechner")) calcUpdate();
  if (e.target.matches("select[data-term-team]")) { termTeam = e.target.value; return render(); }
  const sel = e.target.closest("select[data-spec]");
  if (sel) {
    const side = sel.dataset.spec;
    spec[side] = [...app.querySelectorAll(`select[data-spec="${side}"]`)].map((x) => x.value);
    render();
  }
});
app.addEventListener("click", (e) => {
  const t = e.target.closest("[data-action],[data-tab],[data-sort],[data-filter],[data-plan],[data-tage],tr[data-href],.card[data-href]");
  if (!t) return;
  if (t.dataset.tab) { teamTab = t.dataset.tab; return render(); }
  if (t.dataset.filter) { termFilter = t.dataset.filter; return render(); }
  if (t.dataset.plan) { planFilter[t.dataset.team] = t.dataset.plan; return render(); }
  if (t.dataset.tage) { tournAge = t.dataset.tage; return render(); }
  if (t.dataset.sort) { const k = t.dataset.sort; bilanzSort = { key: k, dir: bilanzSort.key === k ? -bilanzSort.dir : k === "rank" || k === "name" ? 1 : -1 }; return render(); }
  if (t.dataset.href && !e.target.closest("a")) { location.hash = t.dataset.href; return; }
  const a = t.dataset.action;
  if (a === "pick-me") openMe();
  if (a === "set-me") setMe(t.dataset.id);
  if (a === "ics") { const tm = team(t.dataset.team); downloadIcs(tm.matches, tm.name); }
  if (a === "ics-tourn") { const tt = S.tourn.find((x) => x.id === t.dataset.id); if (tt) tournIcs(tt); }
  if (a === "ics-mine" && S.me) { const ids = S.club.players[S.me]?.teams || []; downloadIcs(allMatches().filter((m) => ids.includes(m.team.id)), "Meine Spiele"); }
  if (a === "ics-list") downloadIcs(viewDates.list || [], "Termine");
  if (a === "ics-one") downloadIcs(allMatches().filter((m) => m.id === t.dataset.id), "Spiel");
  if (a === "hall-future" || a === "hall-past") { hallPast = a === "hall-past"; return render(); }
  if (a === "ics-hall") return downloadIcs(allMatches().filter((m) => isOwnSide(m, "home") && m.date >= today()), "Hallenbelegung");
  if (a === "spec-toggle") { if (spec.id !== t.dataset.id) spec = { id: t.dataset.id, own: null, opp: null, edit: false }; spec.edit = !spec.edit; return render(); }
  if (a === "spec-reset") { spec.own = spec.opp = null; return render(); }
  if (a === "c-add") { $("#c-rows").insertAdjacentHTML("beforeend", calcRow()); calcUpdate(); }
  if (a === "c-del") { t.closest("tr").remove(); calcUpdate(); }
});

// ------------------------------------------------------------------ „Wer bist du?“
function setMe(id) {
  S.me = id || null;
  id ? localStorage.setItem("ttc.me", id) : localStorage.removeItem("ttc.me");
  updateMeButton(); render();
  if (id) toast(`Hallo ${S.club.players[id]?.name.split(" ")[0]}! Dein Bereich ist jetzt auf der Startseite.`);
}
function updateMeButton() {
  const p = S.me && S.club?.players?.[S.me];
  $("#me-button").textContent = p ? `👤 ${p.name.split(" ")[0]}` : "Wer bist du?";
}
function renderMeList() {
  const f = nameKey($("#me-filter").value);
  $("#me-list").innerHTML = teams().map((t) => {
    const ps = t.players.filter((p) => !f || p.id.includes(f));
    return ps.length ? `<h3>${esc(t.name)}</h3>${ps.map((p) => `<button type="button" data-id="${p.id}" class="${p.id === S.me ? "selected" : ""}"><span>${esc(p.name)}</span><span class="muted">${liveOf(p.id) ?? ""}</span></button>`).join("")}` : "";
  }).join("") || `<div class="empty">Kein Spieler gefunden.</div>`;
}
function openMe() { $("#me-filter").value = ""; renderMeList(); $("#me-dialog").showModal(); $("#me-filter").focus(); }
$("#me-button").addEventListener("click", openMe);
$("#me-filter").addEventListener("input", renderMeList);
$("#me-list").addEventListener("click", (e) => { const b = e.target.closest("button[data-id]"); if (b) { setMe(b.dataset.id); $("#me-dialog").close(); } });
$("#me-clear").addEventListener("click", () => setMe(null));
$("#theme-button").addEventListener("click", () => {
  const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = t; localStorage.setItem("ttc.theme", t);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#060609" : "#f5f3f6");
  $("#theme-button").textContent = t === "dark" ? "☀" : "☾";
});

// ------------------------------------------------------------------ Suche
const search = $("#search"), results = $("#search-results");
// kurzer Platzhalter auf dem Handy, damit nichts abgeschnitten wird
const setPlaceholder = () => { search.placeholder = innerWidth < 600 ? "Suchen …" : "Spieler oder Mannschaft suchen"; };
setPlaceholder(); addEventListener("resize", setPlaceholder);
search.addEventListener("input", () => {
  const q = nameKey(search.value);
  if (!q) return (results.hidden = true);
  const hits = [
    ...Object.values(S.club?.players || {}).filter((p) => p.id.includes(q)).map((p) => ({ href: `#/spieler/${p.id}`, label: p.name, meta: `TTR ${liveOf(p.id) ?? "–"} · ${p.teams.map((t) => team(t)?.name).join(", ")}` })),
    ...teams().filter((t) => nameKey(t.name + " " + t.league).includes(q)).map((t) => ({ href: `#/mannschaft/${t.id}`, label: t.name, meta: t.league })),
    ...teams().flatMap((t) => (t.table || []).filter((r) => !r.own && nameKey(r.team).includes(q)).map((r) => ({ href: `#/gegner/${t.id}/${encodeURIComponent(r.team)}`, label: r.team, meta: `Gegner · ${t.name}` }))),
  ].slice(0, 10);
  results.innerHTML = hits.map((h, i) => `<a href="${h.href}" class="${i ? "" : "active"}"><span>${esc(h.label)}</span><span class="muted small">${esc(h.meta)}</span></a>`).join("") || `<div class="empty">Nichts gefunden</div>`;
  results.hidden = false;
});
search.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { const a = $("a", results); if (a) { location.hash = a.getAttribute("href"); search.value = ""; results.hidden = true; search.blur(); } }
  if (e.key === "Escape") { search.value = ""; results.hidden = true; }
});
document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); search.focus(); search.select(); } });
results.addEventListener("click", () => { search.value = ""; results.hidden = true; });
document.addEventListener("click", (e) => { if (!e.target.closest(".search")) results.hidden = true; });

document.addEventListener("click", (e) => {
  const mm = e.target.closest("[data-maps]");
  if (!mm) return;
  e.preventDefault(); e.stopPropagation();
  window.open(mm.dataset.maps, "_blank", "noopener");
}, true);

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
load(true);
