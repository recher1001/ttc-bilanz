// Import-Seite: nimmt die Seiten vom Lesezeichen-Knopf entgegen und lädt sie gepackt ins Repository.
// GitHub Actions (.github/workflows/import.yml) macht daraus dann die Daten der Webseite.
const REPO = "recher1001/ttc-bilanz";
const PATH = "data/inbox/latest.json.gz";
const MYTT = "https://www.mytischtennis.de";
const TOKEN_KEY = "ttc.ghtoken";

const $ = (s) => document.querySelector(s);
const state = (text, cls = "", detail = "") => {
  $("#state").textContent = text;
  $("#state").className = cls;
  $("#detail").textContent = detail;
};
let pending = null;

// ---------------------------------------------------------------- Knopf erzeugen
async function buildBookmarklet() {
  const src = await (await fetch("import/grab.js", { cache: "no-store" })).text();
  const code = src.split("\n").filter((l) => !/^\s*\/\//.test(l)).map((l) => l.trim()).join(" ");
  const url = "javascript:" + encodeURIComponent(code);
  $("#bm").href = url;
  $("#bm-code").value = url;
}
$("#bm").addEventListener("click", (e) => {
  e.preventDefault();
  alert("Diesen Knopf nicht hier antippen, sondern als Lesezeichen speichern und auf mytischtennis.de benutzen.");
});
$("#copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("#bm-code").value); $("#copy").textContent = "Kopiert ✓"; }
  catch { $("#bm-code").select(); document.execCommand("copy"); $("#copy").textContent = "Kopiert ✓"; }
});

// ---------------------------------------------------------------- Schlüssel
const token = () => localStorage.getItem(TOKEN_KEY) || "";
function showToken() {
  $("#token-state").textContent = token() ? "Schlüssel gespeichert ✓" : "noch kein Schlüssel";
}
$("#save").addEventListener("click", () => {
  const t = $("#token").value.trim();
  if (!/^(github_pat_|ghp_)/.test(t)) { alert("Das sieht nicht wie ein GitHub-Schlüssel aus (beginnt mit github_pat_)."); return; }
  localStorage.setItem(TOKEN_KEY, t);
  $("#token").value = "";
  showToken();
  if (pending) upload(pending);
});
$("#forget").addEventListener("click", () => { localStorage.removeItem(TOKEN_KEY); showToken(); });

// ---------------------------------------------------------------- Hochladen
async function gzipBase64(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return [btoa(bin), bytes.length];
}

async function gh(method, path, body) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token()}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return r;
}

async function upload(payload) {
  const pages = payload.pages || [];
  if (!pages.length) { state("In den Daten sind keine Seiten.", "bad"); return; }
  if (!token()) {
    pending = payload;
    state(`${pages.length} Seiten empfangen – jetzt unten den GitHub-Schlüssel eintragen.`, "bad",
      "Danach geht der Upload von allein weiter. Dieses Fenster bitte offen lassen.");
    return;
  }
  try {
    state(`${pages.length} Seiten empfangen – packe sie …`);
    const [content, size] = await gzipBase64(JSON.stringify({ created: payload.created, stopped: payload.stopped || "", pages }));
    state(`Lade ${(size / 1024 / 1024).toFixed(1)} MB hoch …`);
    const old = await gh("GET", `contents/${PATH}?ref=main`);
    if (old.status === 401) throw new Error("GitHub lehnt den Schlüssel ab (abgelaufen oder falsch kopiert).");
    const sha = old.ok ? (await old.json()).sha : undefined;
    const r = await gh("PUT", `contents/${PATH}`, {
      message: `mytischtennis-Daten (${pages.length} Seiten)`,
      content, sha, branch: "main",
    });
    if (!r.ok) {
      const msg = (await r.json().catch(() => ({}))).message || r.status;
      throw new Error(r.status === 403 || r.status === 404
        ? `Der Schlüssel darf nicht ins Repository schreiben (${msg}). Beim Schlüssel „Contents: Read and write“ und das Repository ttc-bilanz auswählen.`
        : `GitHub-Fehler: ${msg}`);
    }
    pending = null;
    state("Hochgeladen ✓", "ok",
      `${pages.length} Seiten${payload.stopped ? " – " + payload.stopped : ""}. GitHub baut jetzt die Daten, in 1–2 Minuten zeigt die Webseite die neuen Ergebnisse.`);
  } catch (e) {
    pending = payload;
    state("Hochladen hat nicht geklappt", "bad", String(e.message || e));
  }
}

// ---------------------------------------------------------------- Empfang vom Knopf
window.addEventListener("message", (e) => {
  if (e.origin !== MYTT || !e.data) return;
  if (e.data.type === "ttc-ping") { e.source.postMessage({ type: "ttc-ack" }, MYTT); return; }
  if (e.data.type === "ttc-pages") {
    e.source.postMessage({ type: "ttc-got" }, MYTT);
    upload(e.data);
  }
});

$("#file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try { upload(JSON.parse(await f.text())); }
  catch { state("Die Datei ist keine gültige ttc-daten.json.", "bad"); }
});

if (location.hash === "#warte") state("Warte auf die Seiten von mytischtennis …", "", "Der Knopf liest gerade die Vereinsseiten. Dieses Fenster offen lassen.");
showToken();
buildBookmarklet().catch((e) => state("Knopf konnte nicht erzeugt werden", "bad", String(e)));
