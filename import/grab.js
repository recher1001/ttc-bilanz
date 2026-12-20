// Lesezeichen-Knopf für mytischtennis.de
// Läuft in deinem eigenen Browser, auf einer mytischtennis-Seite, mit deiner Anmeldung.
// Er liest die Seiten eures Vereins (Mannschaften, Tabellen, Spielpläne, Bilanzen, Spielberichte)
// so, als würdest du dich selbst durchklicken – eine Seite pro Sekunde, höchstens 150 Seiten –
// und schickt sie an die Import-Seite der Bilanz-Webseite.
(async () => {
  const SITE_ORIGIN = "https://recher1001.github.io";
  const SITE = SITE_ORIGIN + "/ttc-bilanz/import.html";
  const CLUB = "verein/311049/TTC%201992%20M%C3%BCnchen%20e.V./";
  const MAX_PAGES = 150;
  const DELAY = 1000;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  if (!/(^|\.)mytischtennis\.de$/.test(location.hostname)) {
    alert("Bitte zuerst eine Seite auf mytischtennis.de öffnen und dann den Knopf drücken.");
    return;
  }
  if (window.__ttcRunning) return;
  window.__ttcRunning = true;

  // Fenster sofort öffnen (später würde der Browser es als Werbefenster blockieren)
  const win = window.open(SITE + "#warte", "ttc-import");

  const box = document.createElement("div");
  box.style.cssText = "position:fixed;z-index:2147483647;left:50%;top:16px;transform:translateX(-50%);" +
    "background:#141219;color:#fff;font:15px/1.45 system-ui,sans-serif;padding:14px 18px;border-radius:14px;" +
    "border:2px solid #d34144;box-shadow:0 10px 40px rgba(0,0,0,.5);max-width:90vw;text-align:center";
  document.body.appendChild(box);
  const say = (t) => { box.textContent = "🏓 TTC Bilanzen: " + t; };
  say("geht los …");

  const now = new Date();
  const y = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  const two = (n) => String(n % 100).padStart(2, "0");
  const base = `${location.origin}/click-tt/ByTTV/${two(y)}--${two(y + 1)}/${CLUB}`;

  const norm = (u) => { const x = new URL(u, location.href); x.hash = ""; return x.href.replace(/\/$/, ""); };

  // Spielberichte, die die Webseite schon hat, nicht noch einmal laden
  let known = new Set();
  try {
    const r = await fetch(SITE_ORIGIN + "/ttc-bilanz/data/inbox/known.json?" + Date.now());
    if (r.ok) known = new Set(await r.json());
  } catch (e) { /* egal, dann eben alles laden */ }

  const clean = (doc) => {
    const root = doc.documentElement.cloneNode(true);
    root.querySelectorAll("script[src], style, link, svg, noscript, iframe, img, picture, video, source").forEach((n) => n.remove());
    return root.outerHTML.replace(/<!--[\s\S]*?-->/g, "");
  };

  const ownG = new Set(), ownT = new Set();
  const allowed = (u) => {
    const x = new URL(u);
    if (x.origin !== location.origin || !x.pathname.startsWith("/click-tt/")) return false;
    if (/pokal|\.pdf$|login|logout|registr|\/verify/i.test(x.pathname)) return false;
    const g = x.pathname.match(/\/gruppe\/(\d+)/), t = x.pathname.match(/\/mannschaft\/(\d+)/);
    if (!g || !ownG.has(g[1])) return false;
    if (t && !ownT.has(t[1])) return false;
    return true;
  };

  const pages = [], seen = new Set(), queue = [];
  const push = (u, depth) => { const n = norm(u); if (!seen.has(n)) { seen.add(n); queue.push([n, depth]); } };
  push(base + "mannschaften", 0);
  push(base + "meldungen", 0);

  let stopped = "";
  while (queue.length && pages.length < MAX_PAGES) {
    const [url, depth] = queue.shift();
    if (known.has(url)) continue;
    say(`lese Seite ${pages.length + 1} … (bitte diesen Tab offen lassen)`);
    let html = "", final = url, ok = false;
    try {
      const r = await fetch(url, { credentials: "include" });
      final = r.url; ok = r.ok; html = await r.text();
    } catch (e) { /* Seite überspringen */ }
    if (/\/verify/i.test(final) || (html.length < 40000 && /captcha/i.test(html))) {
      stopped = "mytischtennis möchte eine Bestätigung (Captcha) – abgebrochen";
      break;
    }
    if (ok && html) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const links = [...doc.querySelectorAll("a[href]")].map((a) => { try { return new URL(a.getAttribute("href"), url).href; } catch (e) { return null; } }).filter(Boolean);
      if (depth === 0) {
        for (const h of links) {
          const m = h.match(/\/gruppe\/(\d+)\/mannschaft\/(\d+)/);
          if (m && !/pokal/i.test(h)) { ownG.add(m[1]); ownT.add(m[2]); }
        }
      }
      pages.push({ url, final, title: doc.title, html: clean(doc) });
      if (depth < 3) for (const h of links) if (allowed(h)) push(h, depth + 1);
    }
    await sleep(DELAY);
  }

  if (!pages.length) {
    say(stopped || "keine Seiten gefunden – bist du bei mytischtennis angemeldet?");
    window.__ttcRunning = false;
    return;
  }
  say(`${pages.length} Seiten gelesen – schicke sie an die Webseite …`);
  const payload = { type: "ttc-pages", created: new Date().toISOString(), stopped, pages };

  // Erst prüfen, ob das Import-Fenster bereit ist, dann die Daten einmal schicken
  let ready = false, got = false;
  window.addEventListener("message", (e) => {
    if (e.origin !== SITE_ORIGIN || !e.data) return;
    if (e.data.type === "ttc-ack") ready = true;
    if (e.data.type === "ttc-got") got = true;
  });
  for (let i = 0; i < 30 && !ready && win && !win.closed; i++) { try { win.postMessage({ type: "ttc-ping" }, SITE_ORIGIN); } catch (e) {} await sleep(1000); }
  if (ready) {
    win.postMessage(payload, SITE_ORIGIN);
    for (let i = 0; i < 20 && !got; i++) await sleep(500);
  }
  if (got) {
    say(`fertig! ${pages.length} Seiten übergeben${stopped ? " (" + stopped + ")" : ""}. Schau ins andere Fenster.`);
  } else {
    // Ersatzweg: als Datei speichern und auf der Import-Seite auswählen
    const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "ttc-daten.json" });
    document.body.appendChild(a); a.click(); a.remove();
    say("Datei „ttc-daten.json“ gespeichert. Öffne die Import-Seite der Bilanz-Webseite und wähle die Datei dort aus.");
  }
  setTimeout(() => box.remove(), 15000);
  window.__ttcRunning = false;
})();
