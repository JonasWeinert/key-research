/* Shared helpers and the mini-demo player. The player is the one from docs/design/help-options/index.html,
   unchanged in behaviour: a drawn HTML scene plus a script of cursor moves, zooms and state changes. */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** An icon from Key's own set (assets/icons/key-icons.json): ink in the text colour, the caret in the accent. */
const ic = (n, c = "") => {
  const g = KEY_ICONS[n]; if (!g) { console.warn("no icon " + n); return ""; }
  return `<svg class="i ${c}" viewBox="0 0 16 16" aria-hidden="true">${g.ink ? `<path d="${g.ink}"/>` : ""}${g.caret ? `<path class="ca" d="${g.caret}"/>` : ""}${g.fill ? `<path class="fl" d="${g.fill}"/>` : ""}${g.magic ? `<path class="mg" d="${g.magic}"/>` : ""}</svg>`;
};
/** The Caret K mark (assets/logo/README.md): a teal caret bar and one ink chevron. */
const mark = (c = "") => `<svg class="mark ${c}" viewBox="0 0 120 120" aria-hidden="true"><rect class="mk-c" x="30" y="22" width="11" height="76" rx="5.5"/><path class="mk-k" d="M84 28 52 60 84 92"/></svg>`;
/** The app tile: Pearl in light, Graphite in dark. */
const tile = (c = "") => `<span class="tile ${c}">${mark()}</span>`;

/* ---------- Stand-in marks for other products ----------
   Drawn for this mock so each tile is recognisable at a glance. The build uses each product's official mark. */
const BRAND = {
  word: `<svg viewBox="0 0 32 32"><rect x="9" y="4" width="20" height="24" rx="2.5" fill="#41a5ee"/><rect x="9" y="12" width="20" height="8" fill="#2b7cd3"/><rect x="9" y="20" width="20" height="8" rx="0" fill="#185abd"/><rect x="3" y="9" width="15" height="14" rx="2" fill="#103f91"/><path d="m6.2 12.5 1.7 7 1.9-6.2h1.5l1.9 6.2 1.7-7" fill="none" stroke="#fff" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/></svg>`,
  libre: `<svg viewBox="0 0 32 32"><path d="M8 3.5h11.5L26 10v17a1.5 1.5 0 0 1-1.5 1.5h-16A1.5 1.5 0 0 1 7 27V5A1.5 1.5 0 0 1 8.5 3.5z" fill="#fff" stroke="#18a303" stroke-width="1.6" stroke-linejoin="round"/><path d="M19.5 3.5V10H26" fill="#d6f2d0" stroke="#18a303" stroke-width="1.6" stroke-linejoin="round"/><path d="M11 15h10M11 18.5h10M11 22h6.5" stroke="#18a303" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  overleaf: `<svg viewBox="0 0 32 32"><path d="M27 4C15.5 5 6 10.5 6 19a8.5 8.5 0 0 0 17 0c0-3.6-1.9-6.2-4.2-7.7C20.7 8.400 23.7 6 27 4z" fill="#47a141"/><circle cx="14.500" cy="19" r="3.3" fill="#fff"/></svg>`,
  github: `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>`,
  zotero: `<svg viewBox="0 0 32 32"><rect x="3" y="3" width="26" height="26" rx="6" fill="#cc2936"/><path d="M10 9.500h12.500v2L13.300 21.500h9.200v2.500H9.500v-2L18.700 12H10z" fill="#fff"/></svg>`,
  endnote: `<svg viewBox="0 0 32 32"><rect x="3" y="3" width="26" height="26" rx="6" fill="#3c3c41"/><path d="M8 11h5.500M8 16h4.500M8 21h5.500M8 11v10" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M17.500 21V11l6.500 10V11" fill="none" stroke="#e5352d" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  bib: `<svg viewBox="0 0 32 32"><path d="M8.500 3.500H19L26 10.500V27a1.500 1.500 0 0 1-1.500 1.500h-16A1.500 1.500 0 0 1 7 27V5a1.500 1.500 0 0 1 1.500-1.500z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M13.500 14c-1.600 0-1.300 1.800-1.300 3s-.4 1.500-1.200 1.500c.8 0 1.200.3 1.200 1.500s-.3 3 1.300 3M18.500 14c1.600 0 1.300 1.800 1.300 3s.4 1.500 1.200 1.500c-.8 0-1.200.3-1.200 1.500s.3 3-1.300 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  chrome: `<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" fill="#fff"/><path d="M16 16 4.740 9.500A13 13 0 0 1 27.260 9.500z" fill="#e33b2e"/><path d="M16 16 27.260 9.500A13 13 0 0 1 16 29z" fill="#fcc934"/><path d="M16 16 16 29A13 13 0 0 1 4.740 9.500z" fill="#1e8e3e"/><circle cx="16" cy="16" r="6.200" fill="#fff"/><circle cx="16" cy="16" r="4.800" fill="#1a73e8"/></svg>`,
  firefox: `<svg viewBox="0 0 32 32"><defs><radialGradient id="bfx" cx=".72" cy=".2" r=".95"><stop offset="0" stop-color="#fff36b"/><stop offset=".35" stop-color="#ff9a1f"/><stop offset=".7" stop-color="#ff3d47"/><stop offset="1" stop-color="#b5007f"/></radialGradient></defs><circle cx="16" cy="16.500" r="12.500" fill="#7542e5"/><path d="M27.800 12.500c-.5-2.300-1.800-4.300-3.300-5.500.6 1.200.9 2.300.9 3.300-1.500-3.700-4-5.200-6-8.300-1.700 1.500-2.200 3.900-1.800 5.600-2.300.2-4.300 1.500-5.300 3.400-1.300-.2-2.300-.1-3.200.3.500-1.300.4-2.600.2-3.400C6.500 10 4 13.600 4 17.200 4 23.700 9.400 29 16 29s12.300-5.300 12.300-11.800c0-1.700-.2-3.300-.5-4.700zM16 23.500c-3.200 0-5.700-1.900-5.700-4.300 1.300.9 3.200.9 4.500.1 1.100-.7 1.900-.7 2.900-.3-.5-1.500-2-2.500-3.800-2.500 3.500-2 8.300.2 8.300 3.400 0 2-2.800 3.600-6.200 3.600z" fill="url(#bfx)"/></svg>`,
  brave: `<svg viewBox="0 0 32 32"><path d="M23.500 6.500 21.300 4h-10.600L8.500 6.500l-2-.4L4.700 8l.8 2.300-.9 3.200 3.200 11.300c.4 1.300 1.200 2 2.300 2.700L14.500 30c.9.600 2.100.600 3 0l4.400-2.500c1.100-.7 1.900-1.400 2.300-2.700l3.200-11.300-.9-3.200.8-2.300-1.800-1.900z" fill="#fb542b"/><path d="M16 9.500l-3.500-.8-3 1.300 1.700 2.600-.6 2.200 3.200 3.300-.4 1.700 2.600 1.800 2.600-1.800-.4-1.700 3.200-3.300-.6-2.200 1.700-2.600-3-1.300z" fill="#fff"/></svg>`,
  edge: `<svg viewBox="0 0 32 32"><defs><linearGradient id="bed" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#35c1f1"/><stop offset=".55" stop-color="#0c59a4"/><stop offset="1" stop-color="#114a8b"/></linearGradient><linearGradient id="bed2" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#66eb6e"/><stop offset="1" stop-color="#1fbf9a"/></linearGradient></defs><circle cx="16" cy="16" r="13" fill="url(#bed)"/><path d="M3.200 14.500C4.300 8 9.600 3 16 3c6.800 0 12 4.700 12.900 10.500.3 2.200-.9 5-4.400 5h-8c0-2.300-1.500-4-4-4-3 0-5.800 2.300-6.300 5.800-.9-1.700-1.300-3.700-1-5.800z" fill="url(#bed2)"/><path d="M12.500 14.500c2.500 0 4 1.700 4 4 0 3 2.500 5.500 6 5.500 1.500 0 2.800-.4 3.800-1-2 3.600-5.900 6-10.300 6-5.500 0-9.500-4-9.500-8 0-3.600 2.800-6.500 6-6.500z" fill="#0b3d73" opacity=".55"/></svg>`,
  safari: `<svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" fill="#1e9bf0"/><circle cx="16" cy="16" r="11" fill="none" stroke="#fff" stroke-width=".8" stroke-dasharray=".8 2.080"/><path d="M22.800 9.200 14.300 14.300 17.700 17.700z" fill="#ff4b3e"/><path d="M9.200 22.800 14.300 14.300 17.700 17.700z" fill="#fff"/></svg>`,
  notion: `<svg viewBox="0 0 32 32"><rect x="5" y="4" width="22" height="24" rx="3.500" fill="#fff" stroke="#111" stroke-width="1.800"/><path d="M11.500 22V10.500L20.500 22V10.500" fill="none" stroke="#111" stroke-width="2.200" stroke-linejoin="round" stroke-linecap="round"/></svg>`,
  obsidian: `<svg viewBox="0 0 32 32"><path d="M19.500 3 9 8.500 6 19l5.500 10 9.500-1.500L26 18l-1.500-9z" fill="#7c5cf0"/><path d="M19.500 3 15 12.500l6 15M9 8.500l6 4L6 19M15 12.500 26 18" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="1"/></svg>`,
};
const brand = (n, c = "") => `<span class="brand ${c}" aria-hidden="true">${BRAND[n] || ""}</span>`;

/* ---------- Mini-demo player ---------- */
const DEMOS = {};
const CSS_SCALE = CSS.supports("transform", "scale(tan(atan2(100cqw, 560px)))");
const CURSOR = `<svg class="cur" viewBox="0 0 13 18"><path d="M1 1v13.2l3.4-3 2.2 5 2.1-.9-2.2-4.9h4.6z" fill="#111" stroke="#fff" stroke-width="1" stroke-linejoin="round"/></svg>`;

class Player {
  constructor(host, onStep) {
    this.host = host; this.def = DEMOS[host.dataset.demo]; this.onStep = onStep; this.tok = 0;
    host.innerHTML = `<div class="stage"><div class="cam">${this.def.html}${CURSOR}<div class="kcap"></div></div></div>`;
    this.stage = $(".stage", host); this.cam = $(".cam", host); this.cur = $(".cur", host); this.kc = $(".kcap", host);
    if (!CSS_SCALE) { this.ro = new ResizeObserver(() => this.stage.style.setProperty("--s", host.clientWidth / 560)); this.ro.observe(host); }
  }
  reset() {
    this.cam.className = "cam"; this.cam.style.transform = ""; this.cur.className.baseVal = "cur"; this.kc.className = "kcap";
    $$("[data-type]", this.cam).forEach((e) => { e.textContent = ""; e.classList.remove("typing"); });
    this.cur.style.left = "300px"; this.cur.style.top = "330px";
  }
  pt(sel, where) {
    const el = $(sel, this.cam); if (!el) { console.warn(`demo ${this.host.dataset.demo}: no ${sel}; step skipped`); return null; }
    const c = this.cam.getBoundingClientRect(), k = c.width / 560, rs = [...el.getClientRects()]; if (!rs.length) return null;
    const f = rs[0], l = rs[rs.length - 1], at = (x, y) => [(x - c.left) / k, (y - c.top) / k];
    if (where === "s") return at(f.left + 1, f.top + f.height / 2);
    if (where === "e") return at(l.right - 1, l.top + l.height / 2);
    const b = el.getBoundingClientRect(); return at(b.left + b.width / 2, b.top + b.height / 2);
  }
  async step([op, a, b, c], fast, t) {
    const w = (ms) => (fast ? null : sleep(ms));
    if (op === "wait") await w(a);
    else if (op === "on") this.cam.classList.add(a);
    else if (op === "off") this.cam.classList.remove(a);
    else if (op === "clear") { const el = $(a, this.cam); if (el) el.textContent = ""; }
    else if (op === "zoom") {
      let tr = "";
      const at = a && this.pt(a, "c"); if (a && !at) return;
      if (a) { const [x, y] = at, s = b, cl = (v, lo) => Math.min(0, Math.max(lo, v)); tr = `translate(${cl(280 - x * s, 560 - 560 * s)}px, ${cl(175 - y * s, 350 - 350 * s)}px) scale(${s})`; }
      this.cam.style.transform = tr; await w(850);
    } else if (op === "move") {
      const at = this.pt(a, b); if (!at) return; const [x, y] = at; this.cur.classList.add("show"); this.cur.style.setProperty("--md", (c || 700) + "ms");
      this.cur.style.left = x + "px"; this.cur.style.top = y + "px"; await w((c || 700) + 80);
    } else if (op === "down") { this.cur.classList.add("down"); await w(120); }
    else if (op === "up") this.cur.classList.remove("down");
    else if (op === "click") {
      if (fast) return; this.cur.classList.add("down");
      const r = document.createElement("i"); r.className = "clk"; r.style.left = this.cur.style.left; r.style.top = this.cur.style.top; this.cam.append(r); setTimeout(() => r.remove(), 500);
      await sleep(150); this.cur.classList.remove("down"); await sleep(200);
    } else if (op === "keys") { if (fast) return; this.kc.textContent = a; this.kc.classList.add("show"); await sleep(750); this.kc.classList.remove("show"); }
    else if (op === "type") {
      const el = $(a, this.cam); if (!el) return; if (fast) { el.textContent = b; return; }
      el.classList.add("typing"); for (const ch of b) { if (t !== this.tok) return; el.textContent += ch; await sleep(c || 40); } el.classList.remove("typing");
    }
  }
  async play(from = 0, { all = false, loop = true } = {}) {
    const t = ++this.tok; this.stage.classList.add("fast"); this.reset();
    let fast = true;
    for (const st of this.def.steps) {
      if (t !== this.tok) return;
      if (st[0] === "step") {
        if (!all && REDUCED && st[1] > from) break;
        if (!all && st[1] >= from && fast) { fast = false; this.cam.getBoundingClientRect(); this.stage.classList.remove("fast"); if (REDUCED) { fast = true; this.stage.classList.add("fast"); } }
        if (!all) this.onStep?.(st[1]); continue;
      }
      if (all && (st[0] === "zoom" || st[0] === "move")) continue;
      await this.step(st, fast, t);
    }
    if (t !== this.tok || all || REDUCED) return;
    await sleep(1400); if (t === this.tok && loop) this.play(0);
  }
  poster() { return this.play(0, { all: true }); }
  stop() { ++this.tok; }
}
/** Checks every demo's script against its scene (targets exist, state classes have rules, steps match captions). */
function checkDemos() {
  let readable = true; // a page opened from a file cannot read its linked style sheets; the state check is then skipped
  const css = [...document.styleSheets].flatMap((sh) => { try { return [...sh.cssRules]; } catch { readable = false; return []; } }).map((r) => r.cssText).join("\n"), bad = [];
  for (const [id, d] of Object.entries(DEMOS)) {
    const t = document.createElement("template"); t.innerHTML = d.html; let next = 0;
    for (const [op, a] of d.steps) {
      if (["move", "zoom", "type", "clear"].includes(op) && a && !t.content.querySelector(a)) bad.push(`${id}: "${op}" has no target ${a}`);
      if ((op === "on" || op === "off") && readable && !css.includes("." + a + " ")) bad.push(`${id}: no style rule for state ${a}`);
      if (op === "type" && a && !t.content.querySelector(a)?.hasAttribute("data-type")) bad.push(`${id}: ${a} is typed into but lacks data-type`);
      if (op === "step" && a !== next++) bad.push(`${id}: step ${a} is out of order`);
    }
    if (next !== d.caps.length) bad.push(`${id}: ${next} steps but ${d.caps.length} captions`);
  }
  return bad;
}
const players = new Map();
let demoIO;
/** Mounts every .demo[data-demo] inside root. data-play="hover" shows the finished scene until hovered. */
function mountDemos(root = document) {
  players.forEach((p, host) => { if (!host.isConnected) { p.stop(); p.ro?.disconnect(); players.delete(host); } });
  demoIO ??= new IntersectionObserver((es) => es.forEach((e) => { const p = players.get(e.target); if (!p || p.hover) return; e.isIntersecting ? p.play(0) : p.poster(); }), { threshold: .35 });
  $$(".demo[data-demo]", root).forEach((host) => {
    if (players.has(host) || !DEMOS[host.dataset.demo]) return;
    const fig = host.closest("[data-fig]"), id = host.dataset.demo;
    const p = new Player(host, (n) => {
      const cap = fig && $("[data-cap]", fig); if (cap) cap.innerHTML = `<i>${n + 1} of ${DEMOS[id].caps.length}</i><span>${DEMOS[id].caps[n]}</span>`;
      $$(`[data-steps="${id}"] li`).forEach((li, i) => li.classList.toggle("on", i === n));
      const dots = fig && $("[data-dots]", fig); if (dots) dots.innerHTML = DEMOS[id].caps.map((_, i) => `<b class="${i === n ? "on" : ""}"></b>`).join("");
    });
    players.set(host, p);
    if (host.dataset.play === "hover") {
      p.hover = true; p.poster(); const b = host.closest("button, [data-hoverplay]") || host;
      const go = () => p.play(0), end = () => p.poster();
      b.addEventListener("mouseenter", go); b.addEventListener("mouseleave", end); b.addEventListener("focus", go); b.addEventListener("blur", end);
    } else demoIO.observe(host);
  });
}
const fig = (id, { hover = false, cap = true, dots = false } = {}) => DEMOS[id]
  ? `<figure class="demo-fig" data-fig><div class="demo" data-demo="${id}" ${hover ? 'data-play="hover"' : ""} role="img" aria-label="Animated demonstration: ${esc(DEMOS[id].caps.join(" "))}"></div>${cap ? `<figcaption data-cap></figcaption>` : ""}${dots ? `<div class="demo-dots" data-dots></div>` : ""}</figure>` : "";
