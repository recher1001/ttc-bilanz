// Effekte: animierter Ballwechsel, Holo-Karten, hochzählende Zahlen, Konfetti.
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ------------------------------------------------------------------ Ballwechsel auf der Platte
export function rally(canvas) {
  if (!canvas || canvas._rally) return;
  canvas._rally = true;
  const ctx = canvas.getContext("2d");
  const css = getComputedStyle(document.documentElement);
  const accent = css.getPropertyValue("--club").trim() || "#d34144";
  let W = 0, H = 0, dpr = 1, raf = 0, t0 = performance.now();
  const trail = [];
  const shots = [];
  const newShot = (from) => ({ from, x0: (Math.random() - .5) * .8, x1: (Math.random() - .5) * .85, h: .16 + Math.random() * .1, dur: 820 + Math.random() * 380 });
  shots.push(newShot(0));
  const pad = [{ x: 0, swing: 0 }, { x: 0, swing: 0 }];
  let hits = 0;
  const paddle = (end) => {
    const P = pad[end];
    const [px, py, ps] = proj(P.x, end ? 1.1 : -.1, .14);
    const k = ps * (W < 420 ? .85 : 1);
    ctx.save(); ctx.translate(px, py);
    ctx.rotate((end ? .42 : -.42) + (end ? -1 : 1) * P.swing * .9);
    ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = 10 * k; ctx.shadowOffsetY = 4 * k;
    ctx.fillStyle = "#c8915a"; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-3.2 * k, 16 * k, 6.4 * k, 17 * k, 2.5 * k) : ctx.rect(-3.2 * k, 16 * k, 6.4 * k, 17 * k); ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.fillStyle = end ? "#2a2018" : "#8a8494"; ctx.beginPath(); ctx.ellipse(0, 0, 19 * k, 21 * k, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = end ? accent : "#17161d"; ctx.beginPath(); ctx.ellipse(0, 0, 17.5 * k, 19.5 * k, 0, 0, Math.PI * 2); ctx.fill();
    const sh = ctx.createLinearGradient(-15 * k, -18 * k, 12 * k, 16 * k);
    sh.addColorStop(0, "rgba(255,255,255,.28)"); sh.addColorStop(.5, "rgba(255,255,255,0)");
    ctx.fillStyle = sh; ctx.beginPath(); ctx.ellipse(0, 0, 17.5 * k, 19.5 * k, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  };
  const resize = () => {
    dpr = Math.min(devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect(); W = r.width; H = r.height;
    canvas.width = W * dpr; canvas.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  // z: 0 = hinten (weit weg), 1 = vorne
  const proj = (x, z, y = 0) => {
    const s = .42 + z * .58;
    const top = H * .2, bottom = H * .92;
    const sy = top + (bottom - top) * Math.sign(z) * Math.abs(z) ** 1.15;
    const tw = Math.min(W * .78, H * 1.25);
    return [W / 2 + x * tw * s / 2, sy - y * H * 1.1 * s, s];
  };
  const quad = (pts, fill, stroke, lw = 1) => {
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
  };
  const draw = (now) => {
    if (!canvas.isConnected) return;
    if (!(W > 20 && H > 20)) { resize(); if (!(W > 20 && H > 20)) { raf = requestAnimationFrame(draw); return; } }
    ctx.clearRect(0, 0, W, H);
    const c = [proj(-1, 0), proj(1, 0), proj(1, 1), proj(-1, 1)];
    // Tischbeine/Schatten
    const g = ctx.createRadialGradient(W / 2, H * .95, 10, W / 2, H * .95, W * .55);
    g.addColorStop(0, "rgba(0,0,0,.45)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g; ctx.fillRect(0, H * .55, W, H * .45);
    const tg = ctx.createLinearGradient(0, c[0][1], 0, c[3][1]);
    tg.addColorStop(0, "#141320"); tg.addColorStop(1, "#24212e");
    quad(c, tg);
    quad([c[3], c[2], [c[2][0], c[2][1] + 10], [c[3][0], c[3][1] + 10]], accent);
    // Linien
    quad(c, null, "rgba(255,255,255,.85)", 2);
    const m0 = proj(0, 0), m1 = proj(0, 1);
    ctx.beginPath(); ctx.moveTo(m0[0], m0[1]); ctx.lineTo(m1[0], m1[1]); ctx.strokeStyle = "rgba(255,255,255,.5)"; ctx.lineWidth = 1; ctx.stroke();
    // Netz
    const nl = proj(-1.08, .5), nr = proj(1.08, .5), nlt = proj(-1.08, .5, .06), nrt = proj(1.08, .5, .06);
    quad([nl, nr, nrt, nlt], "rgba(255,255,255,.14)", "rgba(255,255,255,.9)", 1.5);

    // Ball
    let s = shots[0];
    let p = Math.max(0, (now - t0) / s.dur);
    if (p >= 1) { t0 = now; shots[0] = s = newShot(1 - s.from); p = 0; pad[s.from].swing = 1; hits++; }
    for (const end of [0, 1]) {
      const incoming = end !== s.from;
      const tx = incoming ? s.x1 * (p > .35 ? 1 : .4) : p < .25 ? s.x0 : 0;
      pad[end].x += (tx - pad[end].x) * (incoming ? .09 : .04);
      pad[end].swing *= .88;
    }
    paddle(0);
    const zA = s.from ? .97 : .03, zB = s.from ? .03 : .97;
    const bounce = .72;
    const z = zA + (zB - zA) * p, x = s.x0 + (s.x1 - s.x0) * p;
    let y;
    if (p < bounce) { const q = p / bounce; y = s.h * 4 * q * (1 - q) * .9 + .05 * (1 - q); }
    else { const q = (p - bounce) / (1 - bounce); y = .13 * Math.sin(q * Math.PI * .5); }
    const [bx, by, bs] = proj(x, z, y);
    const [sx, sy] = proj(x, z, 0);
    trail.push([bx, by, bs]); if (trail.length > 14) trail.shift();
    // Schatten
    ctx.beginPath(); ctx.ellipse(sx, sy, 7 * bs, 2.5 * bs, 0, 0, Math.PI * 2); ctx.fillStyle = `rgba(0,0,0,${.35 - y})`; ctx.fill();
    // Spur
    trail.forEach(([tx, ty, ts], i) => {
      ctx.beginPath(); ctx.arc(tx, ty, 6 * ts * (i / trail.length), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(236,66,71,${.4 * (i / trail.length)})`; ctx.fill();
    });
    // Leuchten + Ball
    const r = 7.5 * bs;
    const glow = ctx.createRadialGradient(bx, by, 0, bx, by, r * 4);
    glow.addColorStop(0, "rgba(236,66,71,.6)"); glow.addColorStop(1, "rgba(236,66,71,0)");
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(bx, by, r * 4, 0, Math.PI * 2); ctx.fill();
    const bg = ctx.createRadialGradient(bx - r * .35, by - r * .35, r * .1, bx, by, r);
    bg.addColorStop(0, "#ffffff"); bg.addColorStop(.55, "#f3eef2"); bg.addColorStop(1, "#b9aebb");
    ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill();
    paddle(1);
    if (hits > 2) { ctx.font = `600 ${W < 420 ? 10 : 11}px "Chakra Petch", system-ui`; ctx.fillStyle = "rgba(255,255,255,.45)"; ctx.textAlign = "right"; ctx.fillText(`BALLWECHSEL ${hits}`, W - 12, H - 10); }
    if (!reduced && canvas.isConnected) raf = requestAnimationFrame(draw);
  };
  resize();
  new ResizeObserver(resize).observe(canvas);
  raf = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(raf);
}

// ------------------------------------------------------------------ Holo-/Kipp-Effekt
export function tilt(root = document) {
  for (const el of root.querySelectorAll(".tilt:not([data-tilt])")) {
    el.dataset.tilt = "1";
    const max = +el.dataset.max || 10;
    const move = (e) => {
      const r = el.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      el.style.setProperty("--rx", `${(0.5 - py) * max}deg`);
      el.style.setProperty("--ry", `${(px - 0.5) * max}deg`);
      el.style.setProperty("--mx", `${px * 100}%`);
      el.style.setProperty("--my", `${py * 100}%`);
      el.classList.add("tilting");
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", () => { el.classList.remove("tilting"); el.style.setProperty("--rx", "0deg"); el.style.setProperty("--ry", "0deg"); });
  }
}

// ------------------------------------------------------------------ Zahlen hochzählen
export function countUp(root = document) {
  for (const el of root.querySelectorAll("[data-count]")) {
    const to = +el.dataset.count;
    if (!Number.isFinite(to) || reduced) { el.textContent = el.dataset.count; continue; }
    const from = Math.max(0, to - Math.max(30, Math.abs(to) * .35)) * (to > 200 ? 1 : 0);
    const suffix = el.dataset.suffix || "";
    const t0 = performance.now(), dur = 1100;
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur), e = 1 - (1 - p) ** 4;
      el.textContent = Math.round(from + (to - from) * e) + suffix;
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}

// ------------------------------------------------------------------ Einblenden beim Scrollen
const io = "IntersectionObserver" in window ? new IntersectionObserver((es) => {
  let k = 0;
  for (const e of es) if (e.isIntersecting) { e.target.style.setProperty("--d", `${Math.min(k++, 5) * 45}ms`); e.target.classList.add("in"); io.unobserve(e.target); }
}, { rootMargin: "0px 0px 12% 0px" }) : null;
export function reveal(root = document, instant = false) {
  let i = 0;
  for (const el of root.querySelectorAll(".reveal")) {
    io && !reduced && !instant ? io.observe(el) : el.classList.add("in");
  }
}

// ------------------------------------------------------------------ Konfetti
export function confetti() {
  if (reduced) return;
  const c = Object.assign(document.createElement("canvas"), { className: "confetti" });
  document.body.append(c);
  const ctx = c.getContext("2d"), dpr = Math.min(devicePixelRatio || 1, 2);
  c.width = innerWidth * dpr; c.height = innerHeight * dpr; ctx.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  const colors = [css.getPropertyValue("--club").trim(), css.getPropertyValue("--club-accent").trim(), "#ffffff", "#45d089", "#ffd166"];
  const parts = Array.from({ length: 160 }, () => ({
    x: innerWidth / 2 + (Math.random() - .5) * 200, y: innerHeight * .35, vx: (Math.random() - .5) * 14, vy: -Math.random() * 14 - 4,
    r: Math.random() * Math.PI, vr: (Math.random() - .5) * .3, w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, c: colors[(Math.random() * colors.length) | 0],
  }));
  const t0 = performance.now();
  const step = (now) => {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += .35; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.cos(p.r * 3)); ctx.restore();
    }
    if (now - t0 < 3200) requestAnimationFrame(step); else c.remove();
  };
  requestAnimationFrame(step);
}

// ------------------------------------------------------------------ Überschriften: Buchstaben fliegen herein
// eigener Beobachter: startet erst, wenn die Überschrift wirklich gut sichtbar ist
const lio = "IntersectionObserver" in window ? new IntersectionObserver((es) => {
  for (const e of es) if (e.isIntersecting) { e.target.classList.add("go"); lio.unobserve(e.target); }
}, { rootMargin: "0px 0px -18% 0px", threshold: .9 }) : null;
// Zeilen in Listen und Karten: Buchstaben rücken zusammen, Zeile für Zeile
const tio = "IntersectionObserver" in window ? new IntersectionObserver((es) => {
  for (const e of es) if (e.isIntersecting) { e.target.classList.add("go"); tio.unobserve(e.target); }
}, { rootMargin: "0px 0px -10% 0px", threshold: .35 }) : null;
const TEXT_TARGETS = ".when, .teams > div, h3, .eyebrow, .om-name, .spread > span > strong, .spread strong, .place-text > *, .tp strong, .who";
export function textIn(root = document) {
  if (reduced || !tio) return;
  for (const box of root.querySelectorAll(".match-list > li, .grid > .card, .grid > a.card, .mini-games li, .tourn-people .tp")) {
    if (box.dataset.tin) continue;
    const ts = [...box.querySelectorAll(TEXT_TARGETS)].filter((t) => !t.closest(".minimap") && t.textContent.trim()).slice(0, 8);
    if (!ts.length) continue;
    box.dataset.tin = "1";
    ts.forEach((t, k) => { t.classList.add("ti"); t.style.setProperty("--k", k); });
    tio.observe(box);
  }
}
export function letters(root = document) {
  if (reduced) return;
  textIn(root);
  for (const el of root.querySelectorAll("h1:not(.grad), .section-title, .card > h2")) {
    if (el.dataset.ltrs) continue;
    el.dataset.ltrs = "1";
    if (!el.closest(".reveal")) el.classList.add("reveal");
    let i = 0;
    for (const node of [...el.childNodes]) {
      if (node.nodeType !== 3 || !node.textContent.trim()) continue;
      const frag = document.createElement("span"); frag.className = "ltxt";
      for (const part of node.textContent.split(/(\s+)/)) {
        if (!part) continue;
        if (/^\s+$/.test(part)) { frag.append(document.createTextNode(part)); continue; }
        const w = document.createElement("span"); w.className = "lw"; w.setAttribute("aria-hidden", "true");
        for (const ch of part) { const l = document.createElement("i"); l.textContent = ch; l.style.setProperty("--i", Math.min(i++, 30)); w.append(l); }
        frag.append(w);
      }
      const label = document.createElement("span"); label.className = "sr-only"; label.textContent = node.textContent;
      frag.append(label);
      node.replaceWith(frag);
    }
    lio ? lio.observe(el) : el.classList.add("go");
  }
}

export function enhance(root = document, { instant = false } = {}) {
  tilt(root); if (!instant) countUp(root); else for (const el of root.querySelectorAll("[data-count]")) el.textContent = el.dataset.count + (el.dataset.suffix || "");
  if (!instant) letters(root);
  reveal(root, instant);
  for (const c of root.querySelectorAll("canvas.rally")) rally(c);
}

// ------------------------------------------------------------------ Game-Look: Glut, Lichtschein, Wellen, Wisch, Start
export function embers() {
  if (reduced || document.querySelector("canvas.embers")) return;
  const c = Object.assign(document.createElement("canvas"), { className: "embers" });
  document.body.prepend(c);
  const ctx = c.getContext("2d");
  let W, H, dpr;
  const size = () => { dpr = Math.min(devicePixelRatio || 1, 1.5); W = innerWidth; H = innerHeight; c.width = W * dpr; c.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
  size(); addEventListener("resize", size);
  const n = innerWidth < 700 ? 22 : 42;
  const ps = Array.from({ length: n }, () => ({ x: Math.random(), y: Math.random(), r: .6 + Math.random() * 1.8, v: .00012 + Math.random() * .00035, w: Math.random() * 6.28, a: .25 + Math.random() * .5 }));
  let last = performance.now();
  const step = (now) => {
    const dt = Math.min(50, now - last); last = now;
    if (!document.hidden) {
      ctx.clearRect(0, 0, W, H);
      for (const p of ps) {
        p.y -= p.v * dt; p.w += dt * .0012; p.x += Math.sin(p.w) * .00012 * dt;
        if (p.y < -.02) { p.y = 1.02; p.x = Math.random(); }
        const x = p.x * W, y = p.y * H;
        const g = ctx.createRadialGradient(x, y, 0, x, y, p.r * 5);
        g.addColorStop(0, `rgba(255,120,110,${p.a})`); g.addColorStop(1, "rgba(211,65,68,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, p.r * 5, 0, 6.29); ctx.fill();
      }
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// Lichtschein auf Karten folgt Maus/Finger
export function spotlight() {
  document.addEventListener("pointermove", (e) => {
    const el = e.target.closest?.(".card"); if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - r.left}px`);
    el.style.setProperty("--my", `${e.clientY - r.top}px`);
  }, { passive: true });
}

// Klick-Welle + kurzes Vibrieren auf dem Handy
export function ripples() {
  document.addEventListener("pointerdown", (e) => {
    const el = e.target.closest?.(".btn, .chip, .seg button, .tabs a, .match, a.card, .hall-slot"); if (!el || reduced) return;
    const r = el.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2.2;
    const s = Object.assign(document.createElement("span"), { className: "ripple" });
    Object.assign(s.style, { width: `${d}px`, height: `${d}px`, left: `${e.clientX - r.left - d / 2}px`, top: `${e.clientY - r.top - d / 2}px` });
    if (getComputedStyle(el).position === "static") el.style.position = "relative";
    el.append(s); setTimeout(() => s.remove(), 600);
    if (e.pointerType === "touch" && navigator.vibrate) navigator.vibrate(8);
  }, { passive: true });
}

// Roter Wisch beim Seitenwechsel
let wipeEl;
export function wipe() {
  if (reduced) return;
  wipeEl ??= document.body.appendChild(Object.assign(document.createElement("div"), { className: "wipe" }));
  wipeEl.classList.remove("go"); void wipeEl.offsetWidth; wipeEl.classList.add("go");
  setTimeout(() => wipeEl.classList.remove("go"), 650);
}

// Startbildschirm ausblenden (mind. kurz zeigen, damit es nicht flackert)
const bootStart = performance.now();
export function bootDone() {
  const b = document.getElementById("boot"); if (!b || b.classList.contains("done")) return;
  setTimeout(() => { b.classList.add("done"); setTimeout(() => b.remove(), 350); }, 0);
}

// Titel: Buchstaben „entschlüsseln“ sich wie in einem Spiel, danach kurzer Glitch
export function scramble(el) {
  if (!el || el.dataset.done || reduced) return;
  el.dataset.done = "1";
  const finalHTML = el.innerHTML, text = el.textContent, chars = "▓▒░<>/#%&01ABCDEF";
  el.dataset.text = text; el.classList.add("glitch");
  const t0 = performance.now(), dur = 700;
  const step = (now) => {
    const p = Math.min(1, (now - t0) / dur), k = Math.floor(text.length * p);
    if (p < 1) { el.textContent = text.slice(0, k) + [...text.slice(k)].map((ch) => (ch === " " ? " " : chars[(Math.random() * chars.length) | 0])).join(""); requestAnimationFrame(step); }
    else { el.innerHTML = finalHTML; el.classList.add("run"); setTimeout(() => el.classList.remove("run"), 1100); }
  };
  requestAnimationFrame(step);
}

// Kamerafahrt im Kopfbereich: Maus (PC) bzw. Scrollen (Handy/iPad) bewegt die Ebenen weich
export function parallax() {
  if (reduced) return;
  const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
  let tx = 0, ty = 0, x = 0, y = 0, sy = 0, raf = 0;
  const tick = () => {
    raf = 0;
    const h = document.querySelector(".hero"); if (!h) return;
    x += (tx - x) * .08; y += (ty - y) * .08;
    h.style.setProperty("--px", x.toFixed(3)); h.style.setProperty("--py", y.toFixed(3));
    h.style.setProperty("--sy", Math.min(sy, 700).toFixed(0));
    if (Math.abs(tx - x) > .002 || Math.abs(ty - y) > .002) raf = requestAnimationFrame(tick);
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };
  if (fine) addEventListener("pointermove", (e) => { tx = e.clientX / innerWidth - .5; ty = e.clientY / innerHeight - .5; kick(); }, { passive: true });
  addEventListener("scroll", () => { sy = scrollY; kick(); }, { passive: true });
}
