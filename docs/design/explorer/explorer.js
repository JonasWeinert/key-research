/* Key design explorer. Offline, no dependencies. Renders six directions from tokens.js. */
(function () {
  "use strict";
  const KX = window.KX;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const ic = (id, cls = "") => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;

  /* ───────────── Colour maths (WCAG 2.x relative luminance) ───────────── */
  function parse(c) {
    if (c && typeof c === "object") return c;
    c = String(c).trim();
    if (c[0] === "#") {
      const h = c.slice(1);
      const n = h.length === 3 ? h.split("").map((x) => x + x).join("") : h;
      return { r: parseInt(n.slice(0, 2), 16), g: parseInt(n.slice(2, 4), 16), b: parseInt(n.slice(4, 6), 16), a: 1 };
    }
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (m) {
      const p = m[1].replace(/\//, " ").replace(/,/g, " ").split(/\s+/).filter(Boolean).map(parseFloat);
      return { r: p[0], g: p[1], b: p[2], a: p[3] == null ? 1 : p[3] };
    }
    return { r: 0, g: 0, b: 0, a: 1 };
  }
  const over = (fg, bg) => {
    const f = parse(fg), b = typeof bg === "string" ? parse(bg) : bg;
    return { r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 };
  };
  const toHex = (c) => "#" + [c.r, c.g, c.b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  // Contrast of fg over bg, where bg itself may be translucent over base.
  function ratio(fg, bg, base) {
    const b = base ? over(bg, base) : over(bg, "#ffffff");
    const f = over(fg, b);
    const x = lum(f), y = lum(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  const mix = (a, b, t) => { const x = parse(a), y = parse(b); return toHex({ r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t }); };
  function textSafe(color, bgs, dark, target = 4.5) {
    let c = color;
    for (let i = 0; i < 20; i++) {
      if (bgs.every((b) => ratio(c, b) >= target)) return c;
      c = mix(c, dark ? "#ffffff" : "#000000", 0.06);
    }
    return c;
  }
  const alpha = (c, a) => { const p = parse(c); return `rgb(${p.r} ${p.g} ${p.b} / ${a})`; };

  /* ───────────── State ───────────── */
  const DEF = { view: "overview", dir: "A", theme: "light", density: "regular", accent: "default", bg: "default", badges: "default", pane: 520, cmpL: "A", cmpR: "D", win: 1280, layout: "classic" };
  // The shell layouts Key ships (crates/key-plugin-api/src/key-layouts.json, Settings › Layout):
  // each a patch over Classic. The Screens view draws its windows in the chosen one.
  const CLASSIC = { sidebar: "left", tabs: "top", narrowTabs: false, activityBar: "off", tabStyle: "attached", inspector: "right", statusBar: true, titleBar: "regular", inset: "none", rounding: "none" };
  const LAYOUTS = {
    classic: { name: "Classic", patch: {} },
    "activity-bar": { name: "Activity bar", patch: { activityBar: "left" } },
    "vertical-tabs": { name: "Vertical tabs", patch: { tabs: "side", inset: "medium", rounding: "medium" } },
    focus: { name: "Focus", patch: { sidebar: "hidden", tabStyle: "floating", inset: "large", rounding: "large" } },
    compact: { name: "Compact", patch: { tabStyle: "compact", titleBar: "compact" } },
    "right-hand": { name: "Right-hand", patch: { sidebar: "right", activityBar: "right", inspector: "left" } },
  };
  const layoutOf = () => ({ ...CLASSIC, ...(LAYOUTS[state.layout] ?? LAYOUTS.classic).patch });
  const state = { ...DEF };
  try { Object.assign(state, JSON.parse(localStorage.getItem("kx-explorer") || "{}")); } catch (e) { /* storage unavailable */ }
  (location.hash.slice(1) || "").split("&").forEach((kv) => {
    const [k, v] = kv.split("=");
    if (k in DEF && v) state[k] = k === "pane" || k === "win" ? Math.max(200, Math.min(2400, +v)) : decodeURIComponent(v);
  });
  if (!KX.directions[state.dir]) state.dir = "A";
  if (!LAYOUTS[state.layout]) state.layout = "classic";
  if (!KX.directions[state.cmpL]) state.cmpL = "A";
  if (!KX.directions[state.cmpR]) state.cmpR = "D";
  if (!(state.bg === "default" || /^#[0-9a-f]{6}$/i.test(state.bg) || KX.backgrounds.some((b) => b.id === state.bg))) state.bg = "default";
  const save = () => {
    try { localStorage.setItem("kx-explorer", JSON.stringify(state)); } catch (e) { /* ignore */ }
    const hash = ["view", "dir", "theme", "density", "accent", "bg", "badges", "pane", "layout"].map((k) => `${k}=${encodeURIComponent(state[k])}`).join("&");
    history.replaceState(null, "", "#" + hash);
  };
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const mode = () => (state.theme === "auto" ? (media.matches ? "dark" : "light") : state.theme);
  // Split presets are fractions of the content area of a 1280px window with a 240px sidebar.
  const CONTENT_W = 1040;
  const PRESETS = [["20/80", 0.2], ["33/67", 0.33], ["50/50", 0.5]];

  /* ───────────── Background derivation ───────────── */
  function toHsl(hex) {
    const { r, g, b } = parse(hex);
    const R = r / 255, G = g / 255, B = b / 255, mx = Math.max(R, G, B), mn = Math.min(R, G, B), l = (mx + mn) / 2;
    if (mx === mn) return { h: 0, s: 0, l };
    const dd = mx - mn, s = l > 0.5 ? dd / (2 - mx - mn) : dd / (mx + mn);
    const h = mx === R ? (G - B) / dd + (G < B ? 6 : 0) : mx === G ? (B - R) / dd + 2 : (R - G) / dd + 4;
    return { h: h * 60, s, l };
  }
  function fromHsl({ h, s, l }) {
    s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
    const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return toHex({ r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 });
  }
  const step = (hex, dl, ds = 1) => { const x = toHsl(hex); return fromHsl({ h: x.h, s: x.s * ds, l: x.l + dl }); };
  // The base colour for the chosen background in this mode, or null for the direction default.
  // A custom colour keeps its own value in light mode; in dark mode it becomes a dark colour of
  // the same hue, with its saturation capped so the ground stays neutral enough for ink.
  function bgBase(id, m) {
    if (!id || id === "default") return null;
    if (id[0] === "#") {
      if (m === "light") return id;
      const x = toHsl(id);
      return fromHsl({ h: x.h, s: Math.min(x.s, 0.4) * 0.45, l: 0.115 });
    }
    const b = KX.backgrounds.find((x) => x.id === id);
    return b ? b[m] : null;
  }
  // Raised, sunken, sidebar and header follow one rule in each mode, so any base keeps the same
  // structure: in light the sidebar is the deepest step and raised is lighter than the window;
  // in dark raised and sidebar are lighter than the window and sunken darker.
  function deriveSurfaces(c, base, dark, d) {
    const headerTinted = d[dark ? "dark" : "light"]["header-bg"] !== d[dark ? "dark" : "light"].bg;
    c.bg = base;
    if (!dark) {
      c["bg-raised"] = mix(base, "#ffffff", 0.7);
      c["bg-sunken"] = step(base, -0.03);
      c["sidebar-solid"] = step(base, -0.075, 1.15);
      c["header-bg"] = headerTinted ? step(base, -0.015) : base;
    } else {
      c["bg-raised"] = step(base, 0.055);
      c["bg-sunken"] = step(base, -0.025);
      c["sidebar-solid"] = step(base, 0.03);
      c["header-bg"] = headerTinted ? step(base, 0.012) : base;
    }
  }

  /* ───────────── Tokens ───────────── */
  function resolve(dirId, m, density, accentId, bgId, badgeMode) {
    const d = KX.directions[dirId];
    const fl = d.flags || {};
    const c = { ...d[m] };
    const dark = m === "dark";
    const base = bgBase(bgId, m);
    if (base) {
      deriveSurfaces(c, base, dark, d);
      // A tinted ground eats the field edge: raise the border's alpha until the edge holds
      // Key's 1.5:1 floor (S2) against the new window colour.
      const edge = (k, fill, hover) => {
        const p = parse(c[k]); let a = p.a;
        const on = over(c[fill], c.bg);
        for (let i = 0; i < 30 && ratio(toHex(over(alpha(c[k], a), on)), c.bg) < 1.55; i++) a = Math.min(0.7, a + 0.02);
        if (a !== p.a) { c[k] = alpha(c[k], +a.toFixed(3)); if (hover) c[hover] = alpha(c[k], +Math.min(0.8, a + 0.1).toFixed(3)); }
      };
      edge("field-border", "field-bg", "field-border-hover");
      edge("search-border", "search-bg");
    }
    const acc = KX.accents.find((a) => a.id === accentId);
    if (acc && acc.id !== "default") {
      c.accent = acc[m];
      c["accent-text"] = acc[m];
      if (!fl.greyInactive) c["selection-inactive"] = alpha(acc[m], dark ? 0.22 : 0.12);
      if (fl.filledSelection) c["sidebar-selected"] = acc[m];
    }
    c["accent-ink"] = ratio("#ffffff", c.accent) >= 4.5 ? "#ffffff" : "#111114";
    if (fl.filledSelection) c["sidebar-selected-ink"] = ratio("#ffffff", c["sidebar-selected"]) >= 4.5 ? "#ffffff" : "#10180b";
    c["accent-text"] = textSafe(c["accent-text"], [c.bg, c["bg-sunken"], c["bg-raised"]], dark);
    c["accent-soft"] = alpha(c.accent, dark ? 0.2 : 0.11);
    // Guarantee AA for secondary ink and placeholders on every surface they sit on.
    const fieldOn = over(c["field-bg"], c.bg), searchOn = over(c["search-bg"], c.bg);
    c["text-2"] = textSafe(c["text-2"], [c.bg, c["bg-sunken"], c["sidebar-solid"], c["bg-raised"], c["header-bg"]], dark);
    c["field-placeholder"] = textSafe(c["field-placeholder"], [fieldOn, searchOn, c.bg], dark);
    for (const s of ["red", "green", "amber"]) {
      c[`${s}-text`] = textSafe(c[s], [c.bg, c["bg-raised"], over(alpha(c[s], 0.12), c.bg)], dark);
    }
    // Matched search terms: Key's highlight yellow as a tint, so ink keeps its own contrast.
    c["match-bg"] = dark ? "rgb(255 204 0 / 0.3)" : "rgb(255 196 0 / 0.36)";
    // Status capsules. Solid capsules darken (light) or lighten (dark) each fill until one label
    // colour holds 4.5:1 on all of them; tinted capsules keep the status hue as a dot.
    const solid = !!fl.solidCapsules;
    c["pill-fill"] = solid ? "100%" : dark ? "24%" : "16%";
    const capInk = dark ? "#121210" : "#ffffff";
    for (const s of ["green", "amber", "red"]) {
      let f = c[s];
      if (solid) for (let i = 0; i < 24 && ratio(capInk, f) < 4.5; i++) f = mix(f, dark ? "#ffffff" : "#000000", 0.06);
      c[`cap-${s}`] = f;
    }
    c["cap-grey"] = solid ? (dark ? "#a9a8a0" : "#6b6960") : c["text-2"];
    c["cap-ink"] = solid ? capInk : c.text;
    // Kind badges: filled, tinted, or glyph only (a 0% fill), by direction or by the Badges control.
    const mode = badgeMode === "filled" || badgeMode === "tinted" ? badgeMode : fl.filledBadges ? "filled" : d[m]["badge-fill"] === "0%" ? "glyph" : "tinted";
    if (mode === "filled") { c["badge-fill"] = "100%"; c["badge-ink-mix"] = "0%"; }
    if (mode === "tinted" && (c["badge-fill"] === "100%" || c["badge-fill"] === "0%")) { c["badge-fill"] = dark ? "20%" : "15%"; c["badge-ink-mix"] = "100%"; }
    const kinds = KX.kinds[m];
    for (const k in kinds) c[`kind-${k}`] = kinds[k];
    if (mode === "glyph") for (const k in kinds) c[`kind-${k}`] = textSafe(kinds[k], [c.bg], dark, 3);

    const mt = { ...d.metrics };
    const dn = KX.density[density] || KX.density.regular;
    const bump = (k, by) => { mt[k] = Math.max(dn.min[k] || 0, mt[k] + by); };
    ["control-h-sm", "control-h", "control-h-lg"].forEach((k) => bump(k, dn.control));
    ["row-h-compact", "row-h", "sidebar-row-h"].forEach((k) => bump(k, dn.row));
    bump("row-h-library", dn.library); bump("header-h", dn.header);
    bump("gutter", dn.gutter); bump("gutter-list", dn.gutter);

    const vars = { "--kx-scheme": m };
    for (const k in c) vars[`--kx-${k}`] = c[k];
    for (const k in mt) vars[`--kx-${k}`] = typeof mt[k] === "number" && !/weight/.test(k) ? `${mt[k]}px` : String(mt[k]);
    vars["--kx-font"] = d.fonts.ui;
    vars["--kx-font-display"] = d.fonts.display;
    vars["--kx-font-content"] = d.fonts.content;
    vars["--kx-font-reading"] = d.fonts.reading;
    vars["--kx-font-mono"] = d.fonts.mono;
    vars["--kx-ease"] = "cubic-bezier(0.2, 0.8, 0.2, 1)";
    vars["--kx-duration-fast"] = "120ms"; vars["--kx-duration"] = "180ms"; vars["--kx-duration-slow"] = "240ms";
    vars["--kx-radius-pill"] = "999px";
    return { vars, c, mt, d, flags: fl, badgeMode: mode };
  }
  function applyStage(el, dirId) {
    const m = mode();
    const t = resolve(dirId, m, state.density, state.accent, state.bg, state.badges);
    for (const k in t.vars) el.style.setProperty(k, t.vars[k]);
    el.dataset.dir = dirId;
    el.dataset.mode = m;
    el.dataset.density = state.density;
    // Direction behaviour reaches the stylesheet as data attributes, never as direction ids.
    el.dataset.selection = t.flags.filledSelection ? "filled" : "plain";
    el.dataset.badges = t.badgeMode;
    el.dataset.capsules = t.flags.solidCapsules ? "solid" : "tinted";
    el.dataset.rowTitles = t.flags.heavyRowTitles ? "heavy" : "regular";
    return t;
  }

  /* ───────────── Demo library (Key's invented demo data, scripts/screenshot-demo.cjs) ───────────── */
  const MANY = ["Moreau, J.", "Banerjee, P.", "Kowalczyk, E.", "Okafor, A.", "Brenner, L.", "Tanaka, M.", "Marques, S.", "Whitfield, D.", "Raman, P.", "Lund, H.", "Varga, E.", "Ruiz, T.", "Liu, G.", "Petersen, N.", "Haddad, F.", "Andersen, K.", "Mensah, A.", "Ito, K.", "Rahman, S.", "Peltonen, T.", "Novak, I.", "Ferreira, R.", "Oduya, B.", "Castillo, M.", "Lindgren, J.", "Dubois, C.", "Szabo, Z.", "Nakamura, H.", "Adeyemi, F.", "Kaur, J.", "Rossi, V.", "Jensen, M.", "Molina, L.", "Fischer, U.", "Hughes, O.", "Sato, Y.", "Mwangi, W.", "Costa, D.", "Bauer, S.", "Okonkwo, C.", "Silva, R.", "Hoffmann, A.", "Yilmaz, E.", "Park, J.", "Nilsson, A.", "Grant, E.", "Mendes, P.", "Weber, K."];
  const SRC = [
    { id: 1, kind: "pdf", title: "Preregistration and the shrinking effect: evidence from 412 psychology studies", au: ["Okafor, A.", "Brenner, L.", "Tanaka, M."], year: 2023, venue: "Journal of Open Research Practice", tags: ["preregistration", "replication", "to read"], st: "unread", added: "Today", cited: 41 },
    { id: 17, kind: "report", title: "Health versus income in later life: harmonised evidence from 31 European household panels, 2004–2022", au: MANY, year: 2024, venue: "Calder Institute for Social Research", tags: ["ageing", "income", "health", "panel data", "Europe", "harmonisation", "inequality", "SHARE", "methods", "to cite", "chapter 3", "longitudinal", "policy", "open data"], st: "unread", added: "Today", cited: 7 },
    { id: 2, kind: "article", title: "What a registered report changes: a survey of authors and reviewers", au: ["Marques, S.", "Varga, E."], year: 2019, venue: "Scholarly Communication Review", tags: ["peer review", "registered reports"], st: "read", added: "Yesterday", cited: 118 },
    { id: 3, kind: "article", title: "Analytic flexibility in published behavioural research", au: ["Brenner, L.", "Raman, P."], year: 2018, venue: "Methods in Behavioural Science", tags: ["methods", "replication"], st: "reading", added: "28 Nov", cited: 264 },
    { id: 18, kind: "pdf", title: "Supplementary_Materials_S1-S14_Okafor_et_al_2023_preregistration_deviations_coded_by_two_independent_raters.pdf", au: ["Okafor, A.", "Tanaka, M."], year: 2023, venue: "Journal of Open Research Practice", tags: ["supplement"], st: "unread", added: "28 Nov", cited: 0 },
    { id: 5, kind: "article", title: "Replication in the many-labs era: a quantitative review", au: ["Okafor, A.", "Lund, H."], year: 2021, venue: "Metascience Letters", tags: ["replication", "meta-analysis"], st: "read", added: "27 Nov", cited: 89 },
    { id: 19, kind: "web", title: "Why vague preregistrations behave like no plan at all", au: ["Raman, P."], year: 2026, venue: "blog.methods-notebook.example", tags: ["preregistration", "blog"], st: "reading", added: "26 Nov", cited: 0 },
    { id: 12, kind: "preprint", title: "Specification curves for the working scientist", au: ["Brenner, L.", "Tanaka, M.", "Raman, P."], year: 2022, venue: "Computational Research Notes", tags: ["methods", "research software"], st: "unread", added: "24 Nov", cited: 58 },
    { id: 20, kind: "book", title: "Measurement before modelling: construct validity for the working scientist", au: ["Whitfield, D."], year: 2022, venue: "Harbour Bay University Press", tags: ["measurement", "teaching"], st: "reading", added: "21 Nov", cited: 33 },
    { id: 22, kind: "dataset", title: "Many-labs replication data: trial-level responses and codebook", au: ["Lund, H.", "Okafor, A.", "Liu, G.", "Ruiz, T.", "Petersen, N.", "Varga, E."], year: 2024, venue: "Open Science Framework", tags: ["open data", "replication"], st: "read", added: "19 Nov", cited: 4 },
    { id: 21, kind: "video", title: "Lecture 9: causal diagrams for observational data", au: ["Liu, G."], year: 2023, venue: "Harbour Bay University · 1:14:22", tags: ["teaching", "causal inference"], st: "unread", added: "18 Nov", cited: 0 },
    { id: 23, kind: "thesis", title: "Habit, context and the persistence of health behaviour after life transitions", au: ["Petersen, N."], year: 2022, venue: "PhD thesis, University of Northbridge", tags: ["habits", "chapter 2"], st: "read", added: "12 Nov", cited: 3 },
    { id: 9, kind: "article", title: "Publication bias corrections compared on simulated literatures", au: ["Raman, P.", "Brenner, L."], year: 2019, venue: "Metascience Letters", tags: ["meta-analysis", "methods"], st: "read", added: "9 Nov", cited: 133 },
    { id: 24, kind: "chapter", title: "Interviewing elites: access, rapport and the ethics of anonymity", au: ["Haddad, F."], year: 2020, venue: "Handbook of Qualitative Methods, ch. 7", tags: ["qualitative"], st: "unread", added: "2 Nov", cited: 15 },
  ];
  const KIND_LABEL = { article: "Journal article", pdf: "PDF", web: "Web page", book: "Book", chapter: "Book chapter", thesis: "Thesis", preprint: "Preprint", dataset: "Dataset", video: "Video", note: "Note", report: "Report" };
  const surname = (a) => a.split(",")[0];
  const auLong = (au) => (au.length <= 3 ? au.map(surname).join(", ") : `${au.slice(0, 3).map(surname).join(", ")} +${au.length - 3}`);
  const auShort = (au) => (au.length === 1 ? surname(au[0]) : au.length === 2 ? `${surname(au[0])} & ${surname(au[1])}` : `${surname(au[0])} et al.`);
  const badge = (kind, cls = "") => `<span class="badge k-${kind} ${cls}" aria-hidden="true">${ic(kind)}</span>`;

  /* ───────────── Shared overlay placement (fix for S3) ───────────── */
  // One function places every menu, popover, picker and tooltip: preferred side, alignment,
  // flip to the opposite side, cross-axis flip of the alignment, shift to stay `pad` inside
  // the boundary, and a max-height clamp to the space available.
  function place(a, f, o) {
    const b = o.bound, pad = o.pad == null ? 8 : o.pad, off = o.offset == null ? 4 : o.offset;
    const space = { bottom: b.bottom - a.bottom - off - pad, top: a.top - b.top - off - pad, right: b.right - a.right - off - pad, left: a.left - b.left - off - pad };
    const opp = { bottom: "top", top: "bottom", left: "right", right: "left" };
    let side = o.side || "bottom", align = o.align || "start", flipped = false, alignFlipped = false;
    const vert = () => side === "top" || side === "bottom";
    const need = vert() ? f.h : f.w;
    if (space[side] < need && space[opp[side]] > space[side]) { side = opp[side]; flipped = true; }
    const maxH = vert() ? Math.max(96, space[side]) : b.bottom - b.top - 2 * pad;
    const h = Math.min(f.h, maxH);
    let x, y;
    if (vert()) {
      y = side === "bottom" ? a.bottom + off : a.top - off - h;
      x = align === "end" ? a.right - f.w : align === "center" ? a.left + a.width / 2 - f.w / 2 : a.left;
      if (align === "start" && x + f.w > b.right - pad && a.right - f.w >= b.left + pad) { x = a.right - f.w; alignFlipped = true; }
      if (align === "end" && x < b.left + pad && a.left + f.w <= b.right - pad) { x = a.left; alignFlipped = true; }
    } else {
      x = side === "right" ? a.right + off : a.left - off - f.w;
      y = align === "end" ? a.bottom - h : align === "center" ? a.top + a.height / 2 - h / 2 : a.top;
    }
    let shift = 0;
    if (vert()) { const nx = Math.max(b.left + pad, Math.min(x, b.right - pad - f.w)); shift = nx - x; x = nx; }
    else { const ny = Math.max(b.top + pad, Math.min(y, b.bottom - pad - h)); shift = ny - y; y = ny; }
    return { x, y, side, flipped, alignFlipped, shift: Math.round(shift), maxH: Math.floor(maxH) };
  }
  const viewport = () => ({ left: 0, top: 0, right: innerWidth, bottom: innerHeight });

  const Overlay = {
    stack: [],
    open(anchor, el, opts = {}) {
      if (!opts.nested) this.closeAll();
      const stage = anchor.closest(".stage");
      (stage === document.body ? $("#portal") : stage).appendChild(el);
      el.classList.add("ov");
      const entry = { anchor, el, opts, last: "", raf: 0 };
      this.stack.push(entry);
      if (!opts.tooltip) anchor.setAttribute("aria-expanded", "true");
      const tick = () => {
        if (!anchor.isConnected || !el.isConnected) { this.close(entry); return; }
        const a = opts.point ? { left: opts.point.x, right: opts.point.x, top: opts.point.y, bottom: opts.point.y, width: 0, height: 0 } : anchor.getBoundingClientRect();
        const bound = opts.bound ? opts.bound() : viewport();
        const key = [a.left, a.top, a.width, a.height, bound.left, bound.top, bound.right, bound.bottom].map(Math.round).join();
        if (key !== entry.last) {
          entry.last = key;
          el.style.maxHeight = "";
          const r = el.getBoundingClientRect();
          const p = place(a, { w: r.width, h: el.scrollHeight }, { side: opts.side, align: opts.align, bound, pad: 8, offset: opts.offset });
          el.style.left = `${Math.round(p.x)}px`;
          el.style.top = `${Math.round(p.y)}px`;
          el.style.maxHeight = `${p.maxH}px`;
          entry.placement = p;
          if (opts.onPlace) opts.onPlace(p, a);
          // Close when the anchor scrolls out of its own scroll container.
          if (opts.closeWhenHidden !== false && !opts.point) {
            const sc = anchor.closest(".scroll, .tblwrap, .list-scroll");
            if (sc) { const s = sc.getBoundingClientRect(); if (a.bottom < s.top || a.top > s.bottom) { this.close(entry); return; } }
          }
        }
        entry.raf = requestAnimationFrame(tick);
      };
      tick();
      requestAnimationFrame(() => el.classList.add("open"));
      if (!opts.tooltip) {
        const first = el.querySelector(".mi:not(:disabled), .pick, input, select, button");
        if (first && opts.focus !== false) setTimeout(() => first.focus({ preventScroll: true }), 0);
      }
      return entry;
    },
    close(entry, refocus) {
      if (!entry) return;
      cancelAnimationFrame(entry.raf);
      entry.el.remove();
      entry.anchor.removeAttribute("aria-expanded");
      this.stack = this.stack.filter((e) => e !== entry);
      if (entry.opts.onClose) entry.opts.onClose();
      if (refocus && entry.anchor.isConnected) entry.anchor.focus({ preventScroll: true });
    },
    closeAll(refocus) { [...this.stack].reverse().forEach((e) => this.close(e, refocus)); },
    top() { return this.stack[this.stack.length - 1]; },
  };
  document.addEventListener("pointerdown", (e) => {
    const t = Overlay.top();
    if (!t || t.opts.tooltip) return;
    if (t.el.contains(e.target) || t.anchor.contains(e.target)) return;
    Overlay.closeAll();
  }, true);
  document.addEventListener("keydown", (e) => {
    const t = Overlay.top();
    if (e.key === "Escape" && t) { e.preventDefault(); Overlay.close(t, true); return; }
    if (t && (e.key === "ArrowDown" || e.key === "ArrowUp") && t.el.contains(document.activeElement)) {
      const items = $$(".mi:not(:disabled), .pick", t.el);
      if (!items.length) return;
      e.preventDefault();
      const i = items.indexOf(document.activeElement);
      const n = e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
      items[n].focus();
    }
  });

  function menuEl(items) {
    const el = document.createElement("div");
    el.className = "menu";
    el.setAttribute("role", "menu");
    el.innerHTML = items.map((it) => {
      if (it === "-") return "<hr>";
      if (it.head) return `<div class="mh">${esc(it.head)}</div>`;
      return `<button class="mi ${it.danger ? "danger" : ""}" role="menuitem" ${it.disabled ? "disabled" : ""} data-act="${esc(it.act || "")}"><span class="lead">${it.check ? ic("check") : it.icon ? ic(it.icon) : ""}</span><span class="lbl">${esc(it.label)}</span>${it.sc ? `<span class="sc">${esc(it.sc)}</span>` : ""}</button>`;
    }).join("");
    el.addEventListener("click", (e) => {
      const b = e.target.closest(".mi");
      if (!b) return;
      const it = items.find((x) => x.label === b.querySelector(".lbl").textContent);
      Overlay.closeAll(true);
      if (it && it.run) it.run();
    });
    return el;
  }

  /* Tooltips: icon buttons (data-tip) and any truncated text. */
  let tipTimer = 0, tipEntry = null;
  const TRUNC_SEL = ".trunc, .title, .lbl, .meta, .h, .tbl td, .tbl th, .citechip .t2, .tok > span, .x-nav a";
  document.addEventListener("pointerover", (e) => {
    const t = e.target.closest("[data-tip]") || e.target.closest(TRUNC_SEL);
    clearTimeout(tipTimer);
    if (tipEntry && (!t || tipEntry.anchor !== t)) { Overlay.close(tipEntry); tipEntry = null; }
    if (!t || (tipEntry && tipEntry.anchor === t)) return;
    let text = t.dataset.tip;
    if (!text) {
      if (t.scrollWidth <= t.clientWidth + 1 && t.scrollHeight <= t.clientHeight + 1) return;
      text = t.textContent.trim();
    }
    tipTimer = setTimeout(() => {
      const el = document.createElement("div");
      el.className = "tooltip";
      el.setAttribute("role", "tooltip");
      el.textContent = text;
      tipEntry = Overlay.open(t, el, { tooltip: true, nested: true, side: "bottom", align: "start", offset: 6 });
    }, t.dataset.tip ? 450 : 600);
  });
  document.addEventListener("pointerdown", () => { clearTimeout(tipTimer); if (tipEntry) { Overlay.close(tipEntry); tipEntry = null; } }, true);

  /* ───────────── Overflow primitives (fix for S1) ───────────── */
  const rightOf = (el) => el.getBoundingClientRect().right;
  function fitToolbar(tb) {
    const items = [...tb.children].filter((c) => c.dataset.pri);
    items.forEach((i) => i.classList.remove("is-collapsed", "icon-only"));
    tb.classList.remove("has-overflow");
    const edge = () => rightOf(tb) + 0.5;
    const fits = () => [...tb.children].every((c) => c.offsetParent === null || rightOf(c) <= edge()) && (() => { const g = $(".grow", tb); return !g || g.getBoundingClientRect().width >= parseFloat(getComputedStyle(g).minWidth) - 1; })();
    if (fits()) return;
    tb.classList.add("has-overflow");
    const order = items.filter((i) => i.dataset.pri !== "0").sort((a, b) => b.dataset.pri - a.dataset.pri || items.indexOf(b) - items.indexOf(a));
    for (const it of order) if (it.dataset.collapse === "icon") { it.classList.add("icon-only"); if (fits()) return; }
    for (const it of order) { it.classList.add("is-collapsed"); if (fits()) break; }
    // Items that never leave the toolbar (priority 0) give up their label last.
    if (!fits()) for (const it of items) if (it.dataset.pri === "0" && it.dataset.collapse === "icon") it.classList.add("icon-only");
    if (!$$(".is-collapsed", tb).length) tb.classList.remove("has-overflow");
  }
  function toolbarMoreItems(tb) {
    return $$(".is-collapsed", tb).map((it) => {
      if (it.dataset.menu === "view") {
        return [{ head: "View as" }, ...["List", "Table", "Grid"].map((l, i) => ({ label: l, icon: ["list", "table", "grid"][i], check: i === 0 }))];
      }
      return [{ label: it.dataset.label || it.textContent.trim(), icon: it.dataset.ic, run: () => it.click() }];
    }).flat();
  }
  function fitChips(row) {
    const chips = $$(".chip:not(.more):not(.filters-btn)", row);
    const more = $(".chip.more", row);
    chips.forEach((c) => c.classList.remove("is-collapsed"));
    row.classList.remove("as-button");
    more.hidden = true;
    const w = row.getBoundingClientRect().width;
    const active = chips.filter((c) => c.getAttribute("aria-pressed") === "true").length;
    const cur = chips.find((c) => c.getAttribute("aria-pressed") === "true");
    $(".filters-btn .n", row).textContent = row.classList.contains("single") ? (cur ? cur.firstChild.textContent.trim() : "") : active ? `${active} on` : `${chips.length}`;
    if (w < 300) { row.classList.add("as-button"); return; }
    const edge = () => rightOf(row) + 0.5;
    if (chips.every((c) => rightOf(c) <= edge())) return;
    more.hidden = false;
    for (let i = chips.length - 1; i >= 0; i--) {
      chips[i].classList.add("is-collapsed");
      const hidden = chips.filter((c) => c.classList.contains("is-collapsed")).length;
      more.textContent = `+${hidden}`;
      if (rightOf(more) <= edge()) break;
    }
  }
  function fitTabs(wrap) {
    const seg = $(".seg", wrap), btns = $$(".seg-btn", seg), more = $(".otabs-more", wrap);
    btns.forEach((b) => b.classList.remove("is-collapsed"));
    wrap.classList.remove("has-overflow");
    seg.hidden = false;
    more.classList.remove("current");
    const edge = () => rightOf(wrap) + 0.5;
    const fits = () => rightOf(seg) <= edge() && seg.scrollWidth <= seg.clientWidth + 1 && (!wrap.classList.contains("has-overflow") || rightOf(more) <= edge());
    if (fits()) return;
    wrap.classList.add("has-overflow");
    const cur = btns.find((b) => b.getAttribute("aria-pressed") === "true");
    for (let i = btns.length - 1; i >= 0; i--) {
      if (btns[i] === cur) continue;
      btns[i].classList.add("is-collapsed");
      $(".n", more).textContent = `${btns.filter((b) => b.classList.contains("is-collapsed")).length} more`;
      if (fits()) return;
    }
    // Not even the current tab fits beside the button: the whole row becomes one pop-up.
    seg.hidden = true;
    more.classList.add("current");
    $(".n", more).textContent = cur ? cur.textContent.trim() : "View";
  }
  function fitTabStrip(bar) {
    const tabs = $$(".tab", bar), box = $(".tabs", bar), more = $(".tabs-more", bar);
    if (!box) return; // A group header under vertical tabs has no strip to fit.
    tabs.forEach((t) => t.classList.remove("is-collapsed"));
    bar.classList.remove("has-overflow");
    const fits = () => box.scrollWidth <= box.clientWidth + 1;
    if (fits()) return;
    bar.classList.add("has-overflow");
    for (let i = tabs.length - 1; i >= 0; i--) {
      if (tabs[i].classList.contains("cur")) continue;
      tabs[i].classList.add("is-collapsed");
      $(".n", more).textContent = tabs.filter((t) => t.classList.contains("is-collapsed")).length;
      if (fits()) break;
    }
  }
  const ro = new ResizeObserver((entries) => {
    for (const en of entries) {
      const t = en.target;
      if (t.classList.contains("otb")) fitToolbar(t);
      else if (t.classList.contains("chiprow")) fitChips(t);
      else if (t.classList.contains("otabs")) fitTabs(t);
      else if (t.classList.contains("tabbar")) fitTabStrip(t);
      else if (t.classList.contains("pane-body")) updatePaneMeta(t);
      else if (t.classList.contains("gs-field")) fitTokens(t);
    }
  });
  function updatePaneMeta(body) {
    const meta = body.parentElement.querySelector(".pane-meta");
    if (!meta) return;
    const w = Math.round(body.getBoundingClientRect().width);
    const tier = w < 520 ? "narrow tier (< 520)" : w < 760 ? "medium tier (520–760)" : w < 1000 ? "wide tier (760–1000)" : "design width (≥ 1000)";
    $(".w", meta).textContent = `${w}px`;
    $(".tier", meta).textContent = tier;
  }
  function wire(root) {
    const els = $$(".otb, .chiprow, .otabs, .tabbar, .pane-body, .gs-field", root);
    if (root.matches && root.matches(".gs-field, .chiprow")) els.push(root);
    els.forEach((el) => ro.observe(el));
    $$(".tblwrap", root).forEach((w) => w.addEventListener("scroll", () => w.classList.toggle("scrolled-x", w.scrollLeft > 0), { passive: true }));
  }

  /* ───────────── Component builders ───────────── */
  const tip = (label) => `aria-label="${esc(label)}" data-tip="${esc(label)}"`;
  const pane = (title, inner, opts = {}) => `
    <div class="pane ${opts.full ? "full" : ""}" ${opts.style ? `style="${opts.style}"` : ""}>
      <div class="pane-meta"><b>${esc(title)}</b><span>·</span><span class="w tnum">0px</span><span class="tier"></span></div>
      <div class="pane-body">${inner}</div>
      ${opts.full ? "" : `<div class="pane-grip" role="separator" aria-orientation="vertical" aria-label="Pane width" tabindex="0"></div>`}
    </div>`;

  function libraryHeader(o = {}) {
    const scopes = ["All", "Unfiled", "Recently added", "Recently read", "Duplicates", "Retracted", "Trash"];
    return `
    <div class="hdr">
      <div class="hdr-top">
        <div class="hdr-title"><h3 class="h">${esc(o.title || "All sources")}</h3><span class="count">325 sources</span></div>
        <div class="otb" style="flex: 0 1 auto">
          <button class="btn btn-quiet btn-icon" data-pri="3" data-label="Import from Zotero" data-ic="sync" ${tip("Import from Zotero")}>${ic("sync")}</button>
          <button class="btn btn-quiet" data-pri="2" data-collapse="icon" data-label="Add web or media" data-ic="web" ${tip("Add web or media")}>${ic("web")}<span>Add web or media…</span></button>
          <button class="btn btn-primary" data-pri="0" data-collapse="icon" ${tip("Add source (⌘N)")}>${ic("plus")}<span>Add</span></button>
          <button class="btn btn-quiet btn-icon otb-more" data-more ${tip("More")}>${ic("more")}</button>
        </div>
      </div>
      <div class="otb">
        <label class="field search grow" ${o.searchState || ""}>${ic("search")}<input placeholder="Search 325 sources" aria-label="Search sources" value="${esc(o.query || "")}"><span class="kbd">⌘F</span>
          <button class="btn btn-quiet btn-icon in-row filter-btn" data-overlay="filter" ${tip("Add a filter")}>${ic("filter")}</button></label>
        <button class="btn btn-quiet" data-pri="2" data-collapse="icon" data-label="Sort: Date added" data-ic="sort" data-overlay="sort" ${tip("Sort")}>${ic("sort")}<span>Date added</span></button>
        <button class="btn btn-quiet" data-pri="3" data-collapse="icon" data-label="Group: None" data-ic="group" ${tip("Group")}>${ic("group")}<span>Group</span></button>
        <div class="seg" data-pri="4" data-menu="view" role="group" aria-label="View as">
          <button class="seg-btn icon" aria-pressed="true" ${tip("List")}>${ic("list")}</button><button class="seg-btn icon" aria-pressed="false" ${tip("Table")}>${ic("table")}</button><button class="seg-btn icon" aria-pressed="false" ${tip("Grid")}>${ic("grid")}</button>
        </div>
        <button class="btn btn-quiet btn-icon" data-pri="5" data-label="Show inspector" data-ic="inspector" ${tip("Show inspector")}>${ic("inspector")}</button>
        <button class="btn btn-quiet btn-icon otb-more" data-more ${tip("More")}>${ic("more")}</button>
      </div>
      <div class="otabs">
        <div class="seg" role="tablist" aria-label="Scope">${scopes.map((s, i) => `<button class="seg-btn" role="tab" aria-pressed="${i === (o.scope || 0)}">${s}</button>`).join("")}</div>
        <button class="seg-btn otabs-more" data-tabs-more><span class="n">More</span>${ic("chev-down", "sm")}</button>
      </div>
      ${o.chips === false ? "" : chipRow()}
    </div>`;
  }
  function chipRow() {
    const chips = [["PDFs", 141, true], ["Journal articles", 96], ["Web pages", 38], ["Books", 21], ["Full text", 212], ["Has notes", 64], ["Preregistered", 27]];
    return `<div class="chiprow" aria-label="Facets">
      ${chips.map(([l, n, on]) => `<button class="chip" aria-pressed="${!!on}">${l} <span class="n">${n}</span></button>`).join("")}
      <button class="chip more" data-chips-more hidden>+0</button>
      <button class="chip filters-btn" data-chips-more>${ic("filter", "sm")} Filters <span class="n"></span></button>
    </div>`;
  }
  function dbToolbar() {
    const views = ["Table", "Board", "Timeline", "Gallery", "By coder", "Preregistered only"];
    return `
    <div class="hdr">
      <div class="hdr-top">
        <div class="hdr-title">${badge("db", "sm")}<h3 class="h" style="font-size:var(--kx-font-size-title2)">Coding sheet: 2026 replication</h3><span class="count">60 rows</span></div>
      </div>
      <div class="otabs">
        <div class="seg" role="tablist" aria-label="Views">${views.map((v, i) => `<button class="seg-btn" role="tab" aria-pressed="${i === 0}">${v}</button>`).join("")}</div>
        <button class="seg-btn otabs-more" data-tabs-more><span class="n">More</span>${ic("chev-down", "sm")}</button>
      </div>
      <div class="otb">
        <label class="field search grow">${ic("search")}<input placeholder="Search rows" aria-label="Search rows"></label>
        <button class="btn btn-quiet" data-pri="1" data-collapse="icon" data-label="Filter" data-ic="filter" data-overlay="filter" ${tip("Filter")}>${ic("filter")}<span>Filter</span></button>
        <button class="btn btn-quiet" data-pri="2" data-collapse="icon" data-label="Sort" data-ic="sort" data-overlay="sort" ${tip("Sort")}>${ic("sort")}<span>Sort</span></button>
        <button class="btn btn-quiet" data-pri="3" data-collapse="icon" data-label="Group" data-ic="group" ${tip("Group")}>${ic("group")}<span>Group</span></button>
        <button class="btn btn-quiet" data-pri="2" data-collapse="icon" data-label="Columns" data-ic="columns" data-overlay="columns" ${tip("Columns")}>${ic("columns")}<span>Columns</span></button>
        <span class="colhint" data-pri="4"><button class="btn btn-quiet btn-sm accent" data-label="Show 5 hidden columns" data-overlay="columns">5 hidden</button></span>
        <button class="btn btn-quiet btn-icon otb-more" data-more ${tip("More")}>${ic("more")}</button>
        <button class="btn btn-primary btn-icon" data-pri="0" ${tip("New row")}>${ic("plus")}</button>
      </div>
    </div>`;
  }
  function rows(list, o = {}) {
    return `<div class="list" role="listbox" aria-label="Sources" tabindex="0">${list.map((s, i) => `
      <div class="row ${o.sel === i ? "sel" : ""} ${o.hover === i ? "is-hover" : ""}" role="option" aria-selected="${o.sel === i}" data-id="${s.id}">
        ${badge(s.kind)}
        <div class="text">
          <div class="title">${esc(s.title)}</div>
          <div class="meta"><span class="long">${esc(auLong(s.au))} · ${esc(s.venue)}</span><span class="short">${esc(auShort(s.au))} · ${s.year}</span></div>
        </div>
        <div class="trail">
          <span class="tags">${s.tags.slice(0, 2).map((t) => `<span class="tagp">${esc(t)}</span>`).join("")}${s.tags.length > 2 ? `<span class="tagp">+${s.tags.length - 2}</span>` : ""}</span>
          <span class="acts"><button class="btn btn-quiet btn-icon in-row" ${tip("Add to favourites")}>${ic("star")}</button><button class="btn btn-quiet btn-icon in-row" ${tip("More actions")} data-overlay="rowmenu">${ic("more")}</button></span>
          <span class="stat-wrap"><span class="stat ${s.st}" role="img" aria-label="${s.st === "unread" ? "Unread" : s.st === "reading" ? "Reading" : "Read"}"></span></span>
          <span class="date">${s.year}</span>
        </div>
      </div>`).join("")}</div>`;
  }
  const DB_ROWS = SRC.filter((s) => s.kind !== "video").map((s, i) => ({
    s, coder: ["Okafor", "Tanaka", "Brenner", "Raman"][i % 4],
    status: [["Coded", "green"], ["In review", "amber"], ["Disagreement", "red"], ["Not started", "grey"]][i % 4],
    prereg: ["Yes", "No", "Partial"][i % 3], n: [412, 1140, 60, 4812, 300, 96, 28, 2040, 48, 10000, 211, 73, 1250][i % 13],
    d: [0.21, 0.38, 0.09, 0.44, 0.17, 0.52, 0.31, 0.12, 0.27, 0.05, 0.33, 0.24, 0.4][i % 13],
    design: ["Between-subjects", "Survey", "Re-analysis", "Field experiment", "Within-subjects"][i % 5],
    country: ["Netherlands", "United Kingdom", "Japan", "Brazil", "Germany", "Multi-site (31)"][i % 6],
  }));
  function table(o = {}) {
    return `<div class="tblwrap" tabindex="0" aria-label="Coding sheet rows"><table class="tbl">
      <thead><tr>
        <th class="sticky"><div class="thc">Title<button class="btn btn-quiet btn-icon in-row" data-overlay="colmenu" ${tip("Title column options")}>${ic("chev-down", "sm")}</button></div></th>
        <th class="p2"><div class="thc">Coder<button class="btn btn-quiet btn-icon in-row" data-overlay="colmenu" ${tip("Coder column options")}>${ic("chev-down", "sm")}</button></div></th>
        <th class="p1"><div class="thc">Status<button class="btn btn-quiet btn-icon in-row" data-overlay="colmenu" ${tip("Status column options")}>${ic("chev-down", "sm")}</button></div></th>
        <th class="p2"><div class="thc">Preregistered<button class="btn btn-quiet btn-icon in-row" data-overlay="colmenu" ${tip("Preregistered column options")}>${ic("chev-down", "sm")}</button></div></th>
        <th class="num p3"><div class="thc">N</div></th>
        <th class="num p3"><div class="thc">Effect (d)</div></th>
        <th class="p4"><div class="thc">Design</div></th>
        <th class="p4"><div class="thc">Country</div></th>
        <th class="num p3"><div class="thc">Year</div></th>
        <th class="p4"><div class="thc">Journal</div></th>
        <th class="p4"><div class="thc">Added</div></th>
      </tr></thead>
      <tbody>${DB_ROWS.slice(0, o.limit || 13).map((r, i) => `<tr class="${o.sel === i ? "sel" : ""}">
        <td class="sticky"><div class="cell-title">${badge(r.s.kind, "sm")}<span>${esc(r.s.title)}</span></div></td>
        <td class="p2">${r.coder}</td>
        <td class="p1"><span class="pill ${r.status[1]}">${r.status[0]}</span></td>
        <td class="p2">${r.prereg}</td>
        <td class="num p3">${r.n.toLocaleString("en-GB")}</td>
        <td class="num p3">${r.d.toFixed(2)}</td>
        <td class="p4">${r.design}</td>
        <td class="p4">${r.country}</td>
        <td class="num p3">${r.s.year}</td>
        <td class="p4 t2">${esc(r.s.venue)}</td>
        <td class="p4 t2">${r.s.added}</td>
      </tr>`).join("")}</tbody></table></div>`;
  }
  function sidebar(o = {}) {
    const it = (icon, label, n, extra = "") => `<button class="sb-i ${o.sel === label ? "sel" : ""} ${extra}">${icon ? ic(icon) : ""}<span class="lbl">${esc(label)}</span>${n != null ? (String(n).startsWith("u") ? `<span class="unread">${n.slice(1)}</span>` : `<span class="n">${n}</span>`) : ""}</button>`;
    return `<nav class="sb" aria-label="Sidebar">
      <div class="sb-h">Library</div>
      ${it("home", "Home")}${it("inbox", "Inbox", "u12")}${it("article", "All sources", 325)}${it("folder", "Unfiled", 41)}${it("clock", "Recently read")}${it("trash", "Trash", 6)}
      <div class="sb-h">Collections <button class="btn btn-quiet btn-icon in-row" ${tip("New collection")}>${ic("plus", "sm")}</button></div>
      ${it("folder", "Thesis", 86)}
      ${it("folder", "Chapter 2: why preregistered effects shrink", 34, "sub")}
      ${it("folder", "Chapter 3: health and income in later life, panel evidence", 52, "sub")}
      ${it("folder", "Systematic review: implementation intentions", 140)}
      ${it("folder", "Methods reading group, winter term 2026–27", 23)}
      <div class="sb-h">Databases</div>
      ${it("db", "Coding sheet: 2026 replication", 60)}
      ${it("db", "Reading log")}
      <div class="sb-h">Tags</div>
      ${it("tag", "preregistration", 27)}${it("tag", "replication", 57)}
    </nav>`;
  }
  function inspector() {
    const s = SRC[0];
    return `<aside class="insp" aria-label="Inspector">
      <div class="insp-head">${badge(s.kind)}<div style="min-width:0"><h4>${esc(s.title)}</h4><div class="t2" style="font-size:var(--kx-font-size-small)">Journal article · PDF, 18 pages</div></div></div>
      <section class="insp-sec"><button class="sh" aria-expanded="true">${ic("chev-down")}Info<span class="btn btn-quiet btn-sm accent" role="button" tabindex="0">Edit</span></button>
        <div class="fr-list">
          <div class="fr"><span class="k">Authors</span><span class="v"><a href="#" data-overlay="entity">Amara Okafor</a>, <a href="#" data-overlay="entity">Lukas Brenner</a>, <a href="#" data-overlay="entity">Mei Tanaka</a></span></div>
          <div class="fr"><span class="k">Journal</span><span class="v"><span class="trunc">${esc(s.venue)}</span></span></div>
          <div class="fr"><span class="k">Published</span><span class="v tnum">14 March 2023 · vol. 12</span></div>
          <div class="fr"><span class="k">DOI</span><span class="v"><a href="#" class="trunc">10.5555/key-demo.1</a></span></div>
          <div class="fr"><span class="k">Citation key</span><span class="v" style="font-family:var(--kx-font-mono);font-size:var(--kx-font-size-small)">okafor2023preregistration</span></div>
          <div class="fr editing"><span class="k">Short title</span><span class="v"><label class="field">${""}<input value="Preregistration and the shrinking effect" aria-label="Short title"></label></span></div>
        </div></section>
      <section class="insp-sec"><button class="sh" aria-expanded="true">${ic("chev-down")}Tags and collections</button>
        <div class="fr-list"><div class="fr"><span class="k">Tags</span><span class="v"><span class="wrap">${s.tags.map((t) => `<span class="tagp">${esc(t)}</span>`).join("")}<button class="btn btn-quiet btn-sm accent">Add</button></span></span></div>
        <div class="fr"><span class="k">In</span><span class="v">Thesis › Chapter 2: why preregistered effects shrink</span></div></div></section>
      <section class="insp-sec closed"><button class="sh" aria-expanded="false">${ic("chev-down")}Related<span class="t2" style="margin-left:6px;font-weight:400">6</span></button><div class="fr-list"></div></section>
      <section class="insp-sec"><button class="sh" aria-expanded="true">${ic("chev-down")}Reading</button>
        <div class="fr-list"><div class="fr"><span class="k">Status</span><span class="v"><span class="popup quiet" style="margin:-4px 0 -4px -10px"><select aria-label="Reading status"><option>To read</option><option>Reading</option><option>Read</option></select>${ic("chev-down")}</span></span></div>
        <div class="fr"><span class="k">Highlights</span><span class="v tnum">12 · 3 notes</span></div></div></section>
    </aside>`;
  }
  function statusbar() {
    return `<div class="statusbar" role="status">
      <button class="sbi ok" data-overlay="sync">${ic("check")}<span class="lbl">Zotero synced 2 min ago</span></button>
      <button class="sbi" data-overlay="lookup"><span class="prog" aria-hidden="true"><i style="width:63%"></i></span><span class="lbl">Looking up references · 46 of 73</span></button>
      <span class="push"></span>
      <span class="sbi hide-n">3 of 325 selected</span>
      <button class="sbi hide-n">${ic("sparkle")}<span class="lbl">Semantic index up to date</span></button>
    </div>`;
  }
  const TABS = [["article", "All sources", 1], ["pdf", "Preregistration and the shrinking effect: evidence from 412 psychology studies"], ["note", "Chapter 2 draft: why preregistered effects shrink"], ["db", "Coding sheet: 2026 replication"], ["web", "Why vague preregistrations behave like no plan at all"], ["book", "Measurement before modelling"], ["video", "Lecture 9: causal diagrams"]];
  /** The activity bar: one icon per part of Key, the current one marked, Settings at the foot. */
  function activityBar() {
    const items = [["article", "Library", 1], ["search", "Search"], ["inbox", "Inbox", 0, 12], ["db", "Databases"], ["note", "Notes"], ["check", "Reviews"], ["sparkle", "Agent"]];
    const b = ([i, l, cur, n]) => `<button class="ab-i" ${cur ? 'aria-current="page"' : ""} aria-label="${l}${n ? `, ${n} unread` : ""}" ${tip(l)}>${ic(i)}${n ? `<span class="ab-badge">${n}</span>` : ""}</button>`;
    return `<nav class="ab" aria-label="Activity bar">${items.map(b).join("")}<span class="push"></span>${b(["gear", "Settings"])}</nav>`;
  }
  /** Vertical tabs: the window's tabs listed down the side, pinned ones as icons on top. */
  function sideTabs(narrow) {
    return `<nav class="vt ${narrow ? "narrow" : ""}" aria-label="Tabs"><div class="vt-pins">${[["home", "Home"], ["inbox", "Inbox"]].map(([i, l]) => `<button class="vt-pin" ${tip(l)}>${ic(i)}</button>`).join("")}</div>
      <div class="vt-list" role="tablist" aria-orientation="vertical">${TABS.map(([k, l, cur]) => `<button class="vt-t ${cur ? "cur" : ""}" role="tab" aria-selected="${!!cur}" ${narrow ? tip(l) : ""}>${badge(k)}${narrow ? "" : `<span class="lbl">${esc(l)}</span>`}</button>`).join("")}
      <button class="vt-t vt-new">${ic("plus")}${narrow ? "" : `<span class="lbl">New tab</span>`}</button></div></nav>`;
  }
  /** A window's body in the chosen layout: the columns in their order, the content on a card. */
  function composeWin(body) {
    const L = layoutOf();
    const parts = [];
    if (L.activityBar === "left") parts.push(activityBar());
    let rest = body;
    const sb = /^<nav class="sb"[\s\S]*?<\/nav>/.exec(body.trim());
    const sbHtml = sb ? sb[0] : "";
    if (sb) rest = body.trim().slice(sbHtml.length);
    // Insp on the other side when it is to the left.
    if (L.sidebar === "left" && sbHtml) parts.push(sbHtml);
    if (L.tabs === "side" && L.sidebar !== "right") parts.push(sideTabs(L.narrowTabs));
    parts.push(rest);
    if (L.tabs === "side" && L.sidebar === "right") parts.push(sideTabs(L.narrowTabs));
    if (L.sidebar === "right" && sbHtml) parts.push(sbHtml);
    if (L.activityBar === "right") parts.push(activityBar());
    return parts.join("");
  }
  const layoutAttrs = () => {
    const L = layoutOf();
    const card = L.inset !== "none" || L.tabStyle === "floating";
    return `data-tabstyle="${L.tabStyle}" data-tabs="${L.tabs}" data-title="${L.titleBar}" data-inset="${card ? (L.inset === "none" ? "small" : L.inset) : "none"}" data-rounding="${L.rounding === "none" && card ? "medium" : L.rounding}" data-sidebar="${L.sidebar}" data-inspector="${L.inspector}"`;
  };
  function tabStrip() {
    if (layoutOf().tabs === "side") return `<div class="tabbar tabhead"><span class="tabhead-t">${badge("article")}<span class="lbl">All sources</span></span><button class="btn btn-quiet btn-icon" ${tip("Share")}>${ic("share")}</button><button class="btn btn-quiet btn-icon" ${tip("Split right")}>${ic("split")}</button></div>`;
    const tabs = [["article", "All sources", 1], ["pdf", "Preregistration and the shrinking effect: evidence from 412 psychology studies"], ["note", "Chapter 2 draft: why preregistered effects shrink"], ["db", "Coding sheet: 2026 replication"], ["web", "Why vague preregistrations behave like no plan at all"], ["book", "Measurement before modelling"], ["video", "Lecture 9: causal diagrams"]];
    return `<div class="tabbar" role="tablist" aria-label="Open tabs">
      <div class="tabs">${tabs.map(([k, l, cur]) => `<button class="tab ${cur ? "cur" : ""}" role="tab" aria-selected="${!!cur}">${badge(k)}<span class="lbl">${esc(l)}</span><span class="x" ${tip("Close tab")}>${ic("x")}</span></button>`).join("")}</div>
      <button class="btn btn-quiet btn-sm tabs-more" data-tabstrip-more ${tip("Hidden tabs")}><span class="n">0</span>${ic("chev-down", "sm")}</button>
      <button class="btn btn-quiet btn-icon" ${tip("New tab (⌘T)")}>${ic("plus")}</button>
    </div>`;
  }

  /* ───────────── Overlay contents ───────────── */
  function overlayFor(kind, anchor, o2) {
    if (kind === "sort") {
      const el = document.createElement("div");
      el.className = "popover";
      el.style.width = "300px";
      el.innerHTML = `<p class="pop-title">Sort by</p>
        <div class="frow" style="grid-template-columns:minmax(0,1fr) auto auto"><span class="popup"><select aria-label="Sort field"><option>Date added</option><option>Title</option><option>First author</option><option>Year</option></select>${ic("chev-down")}</span>
        <div class="seg" style="height:var(--kx-control-h-sm)"><button class="seg-btn" aria-pressed="false">Asc</button><button class="seg-btn" aria-pressed="true">Desc</button></div>
        <button class="btn btn-quiet btn-icon in-row" ${tip("Remove sort")}>${ic("x")}</button></div>
        <div class="frow" style="grid-template-columns:minmax(0,1fr) auto auto"><span class="popup"><select aria-label="Then by"><option>Then by year</option></select>${ic("chev-down")}</span>
        <div class="seg" style="height:var(--kx-control-h-sm)"><button class="seg-btn" aria-pressed="true">Asc</button><button class="seg-btn" aria-pressed="false">Desc</button></div>
        <button class="btn btn-quiet btn-icon in-row" ${tip("Remove sort")}>${ic("x")}</button></div>
        <div class="pop-foot"><button class="btn btn-quiet btn-sm accent">${ic("plus", "sm")}<span>Add sort</span></button></div>`;
      return { el, side: "bottom", align: "start" };
    }
    if (kind === "filter") {
      const el = document.createElement("div");
      el.className = "popover";
      el.style.width = "360px";
      el.innerHTML = `<p class="pop-title">Show sources where</p>
        <div class="frow"><span class="popup"><select aria-label="Field"><option>Authors</option></select>${ic("chev-down")}</span><span class="popup"><select aria-label="Operator"><option>contain</option></select>${ic("chev-down")}</span><label class="field"><input value="Okafor" aria-label="Value"></label><button class="btn btn-quiet btn-icon in-row" ${tip("Remove condition")}>${ic("x")}</button>
        <span class="conj">and</span></div>
        <div class="frow"><span class="popup"><select aria-label="Field"><option>Year</option></select>${ic("chev-down")}</span><span class="popup"><select aria-label="Operator"><option>is after</option></select>${ic("chev-down")}</span><label class="field"><input placeholder="Year" aria-label="Value" inputmode="numeric"></label><button class="btn btn-quiet btn-icon in-row" ${tip("Remove condition")}>${ic("x")}</button></div>
        <div class="pop-foot"><button class="btn btn-quiet btn-sm accent">${ic("plus", "sm")}<span>Add condition</span></button><span class="push"></span><button class="btn btn-sm">Clear</button><button class="btn btn-primary btn-sm">Apply</button></div>`;
      return { el, side: "bottom", align: anchor.closest(".search") ? "end" : "start" };
    }
    if (kind === "columns") {
      const cols = ["Title", "Coder", "Status", "Preregistered", "N", "Effect (d)", "Design", "Country", "Year", "Journal", "Added"];
      const el = menuEl([{ head: "Show columns" }, ...cols.map((c, i) => ({ label: c, check: i < 6 })), "-", { label: "Show all columns" }, { label: "Fit columns to pane" }]);
      return { el, side: "bottom", align: "end" };
    }
    if (kind === "colmenu") {
      return { el: menuEl([{ label: "Sort ascending", icon: "sort" }, { label: "Sort descending" }, "-", { label: "Filter by this column", icon: "filter" }, { label: "Group by this column", icon: "group" }, "-", { label: "Hide column" }, { label: "Freeze up to here" }]), side: "bottom", align: "end" };
    }
    if (kind === "rowmenu") {
      return { el: menuEl([{ label: "Open", sc: "↩" }, { label: "Open in new tab", sc: "⌘↩" }, { label: "Open in split", icon: "split" }, "-", { label: "Copy citation", icon: "quote", sc: "⇧⌘C" }, { label: "Add to collection", icon: "folder" }, { label: "Add tags…", icon: "tag" }, "-", { label: "Move to Trash", icon: "trash", danger: true, sc: "⌘⌫" }]), side: "bottom", align: "end" };
    }
    if (kind === "entity") {
      const el = document.createElement("div");
      el.className = "popover";
      el.style.width = "280px";
      el.innerHTML = `<div style="display:flex;gap:10px;align-items:center"><span class="badge k-note" style="border-radius:50%;width:32px;height:32px">${ic("person")}</span><div><b style="font-weight:600">${esc(anchor.textContent)}</b><div class="t2" style="font-size:var(--kx-font-size-small)">University of Northbridge</div></div></div>
        <p class="t2" style="font-size:var(--kx-font-size-small);margin:10px 0 0">9 sources in your library · first author on 4</p>
        <div class="pop-foot"><button class="btn btn-sm">Show sources</button><button class="btn btn-quiet btn-sm accent">Search the web</button></div>`;
      return { el, side: "bottom", align: "start" };
    }
    if (kind === "lookup") {
      const el = document.createElement("div");
      el.className = "popover";
      el.style.width = "300px";
      el.innerHTML = `<p class="pop-title">Looking up references</p><p class="t2" style="margin:0 0 8px;font-size:var(--kx-font-size-small)">Matching the reference list of “Preregistration and the shrinking effect” against OpenAlex.</p>
        <div class="cr-list"><span><b>46</b> matched</span><span><b>4</b> not found</span><span><b>23</b> to go</span></div>
        <div class="pop-foot"><button class="btn btn-sm">Show results</button><span class="push"></span><button class="btn btn-quiet btn-sm">Stop</button></div>`;
      return { el, side: "top", align: "start" };
    }
    if (kind === "sync") {
      return { el: menuEl([{ head: "Zotero · plugin sync" }, { label: "Sync now", icon: "sync" }, { label: "Show sync log" }, "-", { label: "Zotero settings…", icon: "gear" }]), side: "top", align: "start" };
    }
    if (kind === "gsfilter") {
      const field = (o2 && o2.field) || anchor.dataset.field;
      const el = document.createElement("div");
      el.className = "popover";
      if (field === "year") {
        el.style.width = "272px";
        el.innerHTML = `<p class="pop-title">Year</p><div class="frow" style="grid-template-columns:auto minmax(0,1fr) auto minmax(0,1fr)"><span class="t2" style="font-size:var(--kx-font-size-small)">From</span><label class="field"><input value="2018" aria-label="From year" inputmode="numeric"></label><span class="t2" style="font-size:var(--kx-font-size-small)">to</span><label class="field"><input value="2026" aria-label="To year" inputmode="numeric"></label></div>
          <div class="wrap" style="gap:4px;margin-top:2px">${["Last 5 years", "Since 2020", "Any year"].map((l) => `<button class="chip" aria-pressed="false">${l}</button>`).join("")}</div>
          <div class="pop-foot"><button class="btn btn-quiet btn-sm">Remove filter</button><span class="push"></span><button class="btn btn-primary btn-sm">Apply</button></div>`;
      } else if (field === "collection") {
        el.style.width = "300px";
        el.innerHTML = `<label class="field search">${ic("search")}<input placeholder="Find a collection" aria-label="Find a collection"></label>
          <div class="picker-list" role="listbox" aria-label="Collections">${[["Thesis", 86, true], ["Chapter 2: why preregistered effects shrink", 34], ["Chapter 3: health and income in later life, panel evidence", 52], ["Systematic review: implementation intentions", 140], ["Methods reading group, winter term 2026–27", 23]].map(([l, n, on]) => `<button class="pick gs-pick" role="option" aria-selected="${!!on}"><span class="ck">${on ? ic("check") : ""}</span><span class="t trunc">${esc(l)}</span><span class="t2 tnum">${n}</span></button>`).join("")}</div>
          <div class="pop-foot"><label class="check" style="font-size:var(--kx-font-size-small)"><input type="checkbox" checked>Include subcollections</label></div>`;
      } else if (field === "tag") {
        el.style.width = "300px";
        el.innerHTML = `<p class="pop-title">Tag</p><div class="frow" style="grid-template-columns:minmax(0,0.9fr) minmax(0,1.1fr)"><span class="popup"><select aria-label="Operator"><option>is not</option><option>is</option></select>${ic("chev-down")}</span><label class="field"><input value="draft" aria-label="Tag"></label></div>
          <div class="pop-foot"><button class="btn btn-quiet btn-sm">Remove filter</button><span class="push"></span><button class="btn btn-primary btn-sm">Apply</button></div>`;
      } else if (field === "author") {
        el.style.width = "300px";
        el.innerHTML = `<label class="field search">${ic("search")}<input value="Ok" aria-label="Author"></label><div class="picker-list" role="listbox" aria-label="Authors">${[["Okafor, Amara", 9], ["Okonkwo, Chidi", 2]].map(([l, n]) => `<button class="pick gs-pick" role="option"><span class="ck"></span><span class="t trunc">${l}</span><span class="t2 tnum">${n}</span></button>`).join("")}</div>`;
      } else {
        return { el: menuEl([{ head: "Type" }, ...["Journal article", "PDF", "Book", "Book chapter", "Preprint", "Thesis", "Dataset", "Web page", "Video"].map((l, i) => ({ label: l, check: i < 2 }))]), side: "bottom", align: "start" };
      }
      return { el, side: "bottom", align: "start" };
    }
    if (kind === "gsadd") {
      const p = anchor.closest("[data-gs]");
      const add = (key, k, v) => () => {
        const toks = $(".gs-toks", p), more = $(".ftok.more", toks);
        const t = document.createElement("span");
        t.className = "ftok"; t.dataset.ftok = key;
        t.innerHTML = `<button class="ftok-b" data-overlay="gsfilter" data-field="${key}" aria-label="${k} ${v}. Edit filter"><span class="k">${k}</span><span class="v">${v}</span></button><button class="ftok-x" aria-label="Remove the ${k} filter">${ic("x")}</button>`;
        toks.insertBefore(t, more);
        fitTokens($(".gs-field", p));
      };
      return { el: menuEl([{ head: "Add a filter" }, { label: "Type", icon: "article", run: add("type", "Type", "Article, PDF") }, { label: "Year", icon: "clock", run: add("year", "Year", "2020–2026") }, { label: "Author", icon: "person", run: add("author", "Author", "Okafor") }, { label: "Tag", icon: "tag", run: add("tag", "Tag", "replication") }, { label: "Collection", icon: "folder", run: add("collection", "Collection", "Chapter 2") }, "-", { label: "Search syntax…", sc: "⌘/" }]), side: "bottom", align: "end" };
    }
    if (kind === "cite") return { el: citePicker(), side: "bottom", align: "start" };
    return { el: menuEl([{ label: "Open" }]), side: "bottom", align: "start" };
  }
  function citePicker() {
    const el = document.createElement("div");
    el.className = "popover";
    el.style.width = "340px";
    el.innerHTML = `<label class="field search">${ic("search")}<input value="preregistration" aria-label="Find a source to cite"></label>
      <div class="picker-list" role="listbox">${[SRC[0], SRC[6], SRC[4], SRC[7]].map((s) => `<button class="pick" role="option">${badge(s.kind, "sm")}<span class="t trunc">${esc(s.title)}</span><span class="t2 trunc">${esc(auShort(s.au))} · ${s.year} · ${esc(s.venue)}</span></button>`).join("")}</div>`;
    return el;
  }
  document.addEventListener("click", (e) => {
    const trig = e.target.closest("[data-overlay], [data-more], [data-chips-more], [data-tabs-more], [data-tabstrip-more], [data-gs-more]");
    if (!trig) return;
    e.preventDefault();
    const open = Overlay.stack.find((s) => s.anchor === trig && !s.opts.tooltip);
    if (open) { Overlay.close(open); return; }
    if (trig.dataset.more != null) {
      const tb = trig.closest(".otb");
      return Overlay.open(trig, menuEl(toolbarMoreItems(tb)), { side: "bottom", align: "end" });
    }
    if (trig.dataset.gsMore != null) {
      const items = $$(".ftok.is-collapsed", trig.closest(".gs-toks")).map((t) => ({ label: `${$(".k", t).textContent}: ${$(".v", t).textContent}`, run: () => setTimeout(() => { const sp = overlayFor("gsfilter", trig, { field: t.dataset.ftok }); Overlay.open(trig, sp.el, { side: sp.side, align: sp.align }); }, 0) }));
      return Overlay.open(trig, menuEl([{ head: "Filters" }, ...items]), { side: "bottom", align: "start" });
    }
    if (trig.dataset.chipsMore != null) {
      const row = trig.closest(".chiprow");
      const items = $$(".chip:not(.more):not(.filters-btn)", row).filter((c) => row.classList.contains("as-button") || c.classList.contains("is-collapsed"))
        .map((c) => ({ label: c.firstChild.textContent.trim(), check: c.getAttribute("aria-pressed") === "true", run: () => pressChip(c) }));
      return Overlay.open(trig, menuEl(items), { side: "bottom", align: "start" });
    }
    if (trig.dataset.tabsMore != null) {
      const wrap = trig.closest(".otabs");
      const btns = $$(".seg-btn:not(.otabs-more)", wrap);
      const items = btns.filter((b) => b.classList.contains("is-collapsed") || $(".seg", wrap).hidden).map((b) => ({ label: b.textContent.trim(), check: b.getAttribute("aria-pressed") === "true", run: () => { btns.forEach((x) => x.setAttribute("aria-pressed", x === b)); fitTabs(wrap); } }));
      return Overlay.open(trig, menuEl(items), { side: "bottom", align: "end" });
    }
    if (trig.dataset.tabstripMore != null) {
      const bar = trig.closest(".tabbar");
      const items = $$(".tab.is-collapsed", bar).map((t) => ({ label: t.querySelector(".lbl").textContent, icon: [...t.querySelector(".badge").classList].find((c) => c.startsWith("k-")).slice(2) }));
      return Overlay.open(trig, menuEl(items), { side: "bottom", align: "end" });
    }
    const spec = overlayFor(trig.dataset.overlay, trig);
    Overlay.open(trig, spec.el, { side: spec.side, align: spec.align });
  });
  // Right-click on a library row opens the row menu at the pointer, placed by the same function.
  document.addEventListener("contextmenu", (e) => {
    const row = e.target.closest(".row, .tbl tbody tr");
    if (!row) return;
    e.preventDefault();
    const spec = overlayFor("rowmenu", row);
    Overlay.open(row, spec.el, { point: { x: e.clientX, y: e.clientY }, side: "bottom", align: "start", offset: 2 });
  });

  /* ───────────── Generic interactions ───────────── */
  document.addEventListener("click", (e) => {
    const seg = e.target.closest(".seg-btn:not(.otabs-more)");
    if (seg && !seg.closest("[data-x]")) {
      const group = seg.parentElement;
      $$(".seg-btn", group).forEach((b) => b.setAttribute("aria-pressed", b === seg));
      const wrap = seg.closest(".otabs");
      if (wrap) fitTabs(wrap);
    }
    const chip = e.target.closest(".chiprow .chip:not(.more):not(.filters-btn)");
    if (chip) pressChip(chip);
    const row = e.target.closest(".row");
    if (row && !e.target.closest("button")) {
      $$(".row", row.parentElement).forEach((r) => { r.classList.toggle("sel", r === row); r.setAttribute("aria-selected", r === row); });
    }
    const tr = e.target.closest(".tbl tbody tr");
    if (tr && !e.target.closest("button")) $$("tr", tr.parentElement).forEach((r) => r.classList.toggle("sel", r === tr));
    const sb = e.target.closest(".sb-i");
    if (sb && !e.target.closest(".btn")) $$(".sb-i", sb.closest(".sb")).forEach((x) => x.classList.toggle("sel", x === sb));
    const sh = e.target.closest(".insp-sec > .sh");
    if (sh && !e.target.closest(".btn")) { const sec = sh.parentElement; sec.classList.toggle("closed"); sh.setAttribute("aria-expanded", !sec.classList.contains("closed")); }
    const tab = e.target.closest(".tab");
    if (tab) {
      if (e.target.closest(".x")) { const bar = tab.closest(".tabbar"); tab.remove(); fitTabStrip(bar); }
      else { $$(".tab", tab.parentElement).forEach((t) => { t.classList.toggle("cur", t === tab); t.setAttribute("aria-selected", t === tab); }); fitTabStrip(tab.closest(".tabbar")); }
    }
    const step = e.target.closest("[data-step]");
    if (step) { const inp = $("input", step.closest(".stepper")); inp.value = Math.max(0, (+inp.value || 0) + +step.dataset.step); }
    const tokx = e.target.closest(".tok button");
    if (tokx) tokx.closest(".tok").remove();
    const ap = e.target.closest("[data-approve]");
    if (ap) {
      const card = ap.closest(".approval");
      card.classList.add("done");
      $(".af", card).innerHTML = ap.dataset.approve === "yes" ? `${ic("check")} Added the tag to 14 sources. <button class="btn btn-quiet btn-sm accent push">Undo</button>` : `Not changed. The agent was told you declined.`;
    }
    const cx = e.target.closest(".citechip button");
    if (cx) cx.closest(".citechip").remove();
    const modal = e.target.closest("[data-modal]");
    if (modal) openModal(modal.closest(".win") || $(modal.dataset.win), modal.dataset.modal, modal);
    const closeM = e.target.closest("[data-close]");
    if (closeM) closeModal(closeM.closest(".win"));
  });
  // Facet rows toggle; single-choice rows (search scopes) select one and re-run the search.
  function pressChip(chip) {
    const row = chip.closest(".chiprow");
    if (!row.classList.contains("single")) { chip.setAttribute("aria-pressed", chip.getAttribute("aria-pressed") !== "true"); fitChips(row); return; }
    $$(".chip", row).forEach((c) => c.setAttribute("aria-pressed", c === chip));
    const p = row.closest("[data-gs]");
    if (p) gsRefresh(p, { scope: chip.dataset.scope, sel: 0 }); else fitChips(row);
  }
  // Lists: arrow keys move the selection (selection is the focus indicator).
  document.addEventListener("keydown", (e) => {
    const list = e.target.closest && e.target.closest(".list");
    if (list && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const rs = $$(".row", list), i = rs.findIndex((r) => r.classList.contains("sel"));
      const n = Math.max(0, Math.min(rs.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
      rs.forEach((r, j) => { r.classList.toggle("sel", j === n); r.setAttribute("aria-selected", j === n); });
      rs[n].scrollIntoView({ block: "nearest" });
    }
    const w = e.target.closest && e.target.closest(".win.modal-open");
    if (w && e.key === "Escape") { e.preventDefault(); closeModal(w); }
    if (w && e.key === "Enter" && e.target.tagName !== "TEXTAREA") { const d = $(".sheet.on .btn-primary, .alert.on .btn-primary", w); if (d && !d.disabled) { e.preventDefault(); closeModal(w); } }
  });
  let modalReturn = null;
  function openModal(win, which, from) {
    modalReturn = from;
    win.classList.add("modal-open");
    $$(".sheet, .alert", win).forEach((s) => s.classList.toggle("on", s.dataset.name === which));
    $$(".win-body > :not(.dim):not(.sheet):not(.alert), .win-tb", win).forEach((n) => n.setAttribute("inert", ""));
    setTimeout(() => { const f = $(`[data-name="${which}"] input, [data-name="${which}"] .btn-primary`, win); if (f) f.focus(); }, 60);
  }
  function closeModal(win) {
    win.classList.remove("modal-open");
    $$("[inert]", win).forEach((n) => n.removeAttribute("inert"));
    setTimeout(() => $$(".sheet, .alert", win).forEach((s) => s.classList.remove("on")), 260);
    if (modalReturn) modalReturn.focus();
  }

  /* Pane width: grips on every frame drag the global width. */
  let drag = null;
  document.addEventListener("pointerdown", (e) => {
    const g = e.target.closest(".pane-grip");
    if (g) { drag = { x: e.clientX, w: g.parentElement.getBoundingClientRect().width }; g.setPointerCapture(e.pointerId); e.preventDefault(); }
  });
  document.addEventListener("pointermove", (e) => { if (drag) setPane(Math.round(drag.w + (e.clientX - drag.x))); });
  document.addEventListener("pointerup", () => { drag = null; });
  document.addEventListener("keydown", (e) => {
    const g = e.target.closest && e.target.closest(".pane-grip");
    if (g && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); setPane(state.pane + (e.key === "ArrowRight" ? 20 : -20)); }
  });
  function setPane(w) {
    state.pane = Math.max(200, Math.min(1400, w));
    document.documentElement.style.setProperty("--pane-w", `${state.pane}px`);
    const r = $("#pane-range"); if (r) { r.value = state.pane; $("#pane-out").textContent = `${state.pane}px`; }
    $$("[data-preset]").forEach((b) => b.setAttribute("aria-pressed", Math.round(CONTENT_W * +b.dataset.preset) === state.pane));
    const dbs = $("#db-split"); if (dbs) layoutDbSplit();
    save();
  }

  /* ───────────── Top bar ───────────── */
  const KEY_MARK = `<svg viewBox="0 0 96 94" aria-hidden="true"><rect width="96" height="94" rx="26" fill="#16161D"/><rect x="10" y="10" width="76" height="62" rx="16" fill="#DCD7BA"/><rect x="28" y="24" width="9" height="34" rx="2.5" fill="#6F9B4B"/><path d="M63 28L46 41L63 54" fill="none" stroke="#16161D" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  function renderTop(t) {
    const D = KX.directions, m = mode(), cur = D[state.dir];
    const custom = state.bg[0] === "#";
    const fails = state.bg !== "default" ? contrastRows(t.c).filter((r) => r[4] >= 4.5 && ratio(hexOf(r[2]), hexOf(r[3])) < r[4]) : [];
    const bgSw = KX.backgrounds.map((b) => `<button class="x-swatch ${b.id === "default" ? "is-default" : "is-bg"}" style="--sw:${b.id === "default" ? "transparent" : b[m]}" aria-pressed="${state.bg === b.id}" data-bg="${b.id}" aria-label="${b.name}" data-tip="${b.name}${b.id === "default" ? "" : ` · ${b[m]}`}"></button>`).join("");
    const customVal = custom ? state.bg : "#e8e4d4";
    $("#top").innerHTML = `
      <div class="x-bar">
        <div class="x-brand">${KEY_MARK}<span>Key design explorer</span></div>
        <div class="seg" role="tablist" aria-label="View" data-x>${[["overview", "Overview"], ["components", "Components"], ["screens", "Screens"], ["compare", "Compare"]].map(([v, l]) => `<button class="seg-btn" role="tab" aria-pressed="${state.view === v}" data-view="${v}">${l}</button>`).join("")}</div>
        <span class="x-spacer"></span>
        <div class="x-group"><span class="x-label" id="lbl-badge">Badges</span><div class="seg" role="radiogroup" aria-labelledby="lbl-badge" data-x>${[["default", "Direction"], ["tinted", "Tinted"], ["filled", "Filled"]].map(([k, l]) => `<button class="seg-btn" aria-pressed="${state.badges === k}" data-badges="${k}">${l}</button>`).join("")}</div></div>
        <div class="x-group"><span class="x-label" id="lbl-dir">Direction</span>
          <div class="seg x-dirseg" role="radiogroup" aria-labelledby="lbl-dir" data-x>${Object.values(D).map((d, i) => `<button class="seg-btn" role="radio" aria-checked="${state.dir === d.id}" aria-pressed="${state.dir === d.id}" data-dir="${d.id}" aria-label="${d.id} · ${d.name}" data-tip="${d.name} · key ${i + 1}">${d.id}</button>`).join("")}</div>
          <span class="x-dirname">${esc(cur.name)}</span></div>
      </div>
      <div class="x-bar">
        <div class="x-group"><span class="x-label" id="lbl-app">Appearance</span><div class="seg" role="radiogroup" aria-labelledby="lbl-app" data-x>${["light", "dark", "auto"].map((th) => `<button class="seg-btn" aria-pressed="${state.theme === th}" data-theme-set="${th}">${th[0].toUpperCase() + th.slice(1)}</button>`).join("")}</div></div>
        <div class="x-group"><span class="x-label" id="lbl-lay">Layout</span><div class="seg" role="radiogroup" aria-labelledby="lbl-lay" data-x>${Object.entries(LAYOUTS).map(([k, l]) => `<button class="seg-btn" aria-pressed="${state.layout === k}" data-layout="${k}" data-tip="Screens in the ${l.name} layout">${l.name}</button>`).join("")}</div></div>
        <div class="x-group"><span class="x-label" id="lbl-den">Density</span><div class="seg" role="radiogroup" aria-labelledby="lbl-den" data-x>${["compact", "regular", "comfortable"].map((th) => `<button class="seg-btn" aria-pressed="${state.density === th}" data-density="${th}">${th[0].toUpperCase() + th.slice(1)}</button>`).join("")}</div></div>
        <div class="x-group"><span class="x-label" id="lbl-acc">Accent</span><div class="x-swatches" role="radiogroup" aria-labelledby="lbl-acc">${KX.accents.map((a) => `<button class="x-swatch ${a.id === "default" ? "is-default" : ""}" style="--sw:${a.id === "default" ? "transparent" : a[m]}" aria-pressed="${state.accent === a.id}" data-accent="${a.id}" aria-label="${a.name}" data-tip="${a.name}"></button>`).join("")}</div></div>
        <div class="x-group"><span class="x-label" id="lbl-bg">Background</span><div class="x-swatches" role="radiogroup" aria-labelledby="lbl-bg">${bgSw}<label class="x-swatch is-custom" aria-pressed="${custom}" data-tip="Custom colour${custom ? ` · ${state.bg}` : ""}" style="--sw:${custom ? bgBase(state.bg, m) : "transparent"}">${ic("plus")}<input type="color" data-bg-custom value="${customVal}" aria-label="Custom background colour"></label></div>
          ${fails.length ? `<span class="x-warn" role="status" data-tip="${esc(`Below AA: ${fails.map((r) => r[1]).join("; ")}`)}">${ic("warn", "sm")}<span>${fails.length} below AA</span></span>` : ""}</div>
        <span class="x-spacer"></span>
        <div class="x-group x-range"><label class="x-label" for="pane-range">Pane width</label><input id="pane-range" type="range" min="200" max="1400" step="1" value="${state.pane}"><output id="pane-out" for="pane-range">${state.pane}px</output>
          <div class="seg" role="group" aria-label="Split presets (pane is the narrow side of a 1280px window)" data-x>${PRESETS.map(([l, f]) => `<button class="seg-btn" data-preset="${f}" aria-pressed="false" data-tip="Narrow side of a ${l} split: ${Math.round(CONTENT_W * f)}px">${l}</button>`).join("")}<button class="seg-btn" data-preset="1" aria-pressed="false" data-tip="Whole content area: 1040px">Full</button></div></div>
      </div>`;
  }
  const hexOf = (v) => (typeof v === "string" ? v : toHex(v));
  document.addEventListener("click", (e) => {
    const b = e.target.closest("#top [data-view], #top [data-dir], #top [data-theme-set], #top [data-density], #top [data-accent], #top [data-preset], #top [data-bg], #top [data-badges], #top [data-layout]");
    if (!b) return;
    if (b.dataset.view) { state.view = b.dataset.view; render(true); }
    else if (b.dataset.dir) setDir(b.dataset.dir);
    else if (b.dataset.themeSet) { state.theme = b.dataset.themeSet; render(); }
    else if (b.dataset.density) { state.density = b.dataset.density; render(); }
    else if (b.dataset.layout) { state.layout = b.dataset.layout; if (state.view !== "screens") state.view = "screens"; render(true); }
    else if (b.dataset.accent) { state.accent = b.dataset.accent; render(); }
    else if (b.dataset.bg) { state.bg = b.dataset.bg; render(); }
    else if (b.dataset.badges) { state.badges = b.dataset.badges; render(); }
    else if (b.dataset.preset) setPane(Math.round(CONTENT_W * +b.dataset.preset));
  });
  // The colour picker restyles live while it is open, and re-renders (contrast table, warning) on change.
  document.addEventListener("input", (e) => {
    if (!e.target.matches("[data-bg-custom]")) return;
    state.bg = e.target.value;
    applyStage(document.body, state.dir);
    $$("[data-cmp-stage]").forEach((el) => applyStage(el, state[el.dataset.cmpStage]));
    document.documentElement.style.background = getComputedStyle(document.body).getPropertyValue("--kx-bg-sunken");
  });
  document.addEventListener("change", (e) => { if (e.target.matches("[data-bg-custom]")) { state.bg = e.target.value; render(); } });
  document.addEventListener("input", (e) => { if (e.target.id === "pane-range") setPane(+e.target.value); if (e.target.matches("[data-win]")) { state.win = +e.target.value; render(); } });
  document.addEventListener("change", (e) => {
    if (e.target.matches("[data-cmp]")) { state[e.target.dataset.cmp] = e.target.value; render(); }
    if (e.target.matches("[data-win]")) { state.win = +e.target.value; render(); }
  });
  function setDir(d) { state.dir = d; render(); }
  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest("input, textarea, select, [contenteditable]")) return;
    const ids = Object.keys(KX.directions);
    const n = /^[1-9]$/.test(e.key) ? +e.key - 1 : -1;
    if (n >= 0 && n < ids.length) { e.preventDefault(); setDir(ids[n]); }
  });
  media.addEventListener("change", () => { if (state.theme === "auto") render(); });

  /* ───────────── Views ───────────── */
  function cr(fg, bg, base, label, target) {
    const r = ratio(fg, bg, base);
    const cls = target === 0 ? "na" : r >= target ? "" : "fail";
    return `<span class="${cls}">${label} <b>${r.toFixed(2)}</b></span>`;
  }

  function viewOverview(t) {
    const d = t.d, c = t.c;
    const fix = d.fixes.map(([k, v]) => `<dt><span class="tag">${k}</span></dt><dd>${esc(v)}</dd>`).join("");
    const imp = d.impeccable.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
    const sw = [["bg", "Window"], ["bg-raised", "Raised"], ["bg-sunken", "Sunken"], ["sidebar-solid", "Sidebar"], ["text", "Ink"], ["text-2", "Secondary ink"], ["text-3", "Tertiary (disabled only)"], ["line", "Hairline"], ["line-strong", "Strong hairline"], ["fill", "Fill"], ["fill-2", "Strong fill"], ["field-bg", "Field (NEW)"], ["field-border", "Field border (NEW)"], ["field-placeholder", "Placeholder (NEW)"], ["search-bg", "Search fill (NEW)"], ["header-bg", "Toolbar band (NEW)"], ["match-bg", "Search match (NEW)"], ["accent", "Accent"], ["accent-text", "Accent text"], ["sidebar-selected", "Source list selection"], ["selection-inactive", "Inactive selection (NEW)"], ["green", "Green"], ["amber", "Amber"], ["red", "Red"]]
      .map(([k, l]) => `<div class="sw"><i style="background:${c[k]}"></i><div style="min-width:0"><b>${l}</b><code>--kx-${k}: ${c[k]}</code></div></div>`).join("");
    const mt = t.mt;
    const ts = [["large", "Preregistration and the shrinking effect"], ["title1", "All sources"], ["title2", "Coding sheet: 2026 replication"], ["title3", "Show sources where"], ["body", "Analytic flexibility in published behavioural research"], ["small", "Brenner, Raman · Methods in Behavioural Science"], ["caption", "Looking up references · 46 of 73"], ["mini", "⌘F  12  325"]]
      .map(([k, s]) => `<div><code>${k} · ${mt[`font-size-${k}`]}px</code><span style="font-size:${mt[`font-size-${k}`]}px;font-weight:${k === "large" || k === "title1" ? mt["weight-view"] : k.startsWith("title") ? mt["weight-title"] : 400};font-family:${k === "large" ? "var(--kx-font-content)" : k.startsWith("title") ? "var(--kx-font-display)" : "var(--kx-font)"};letter-spacing:${k.startsWith("title") || k === "large" ? mt["title-tracking"] : 0};color:${k === "large" || k.startsWith("title") ? "var(--kx-title-ink)" : "inherit"}">${esc(s)}</span></div>`).join("")
      + `<div><code>reading · ${mt["font-size-reading"]}px</code><span style="font-family:var(--kx-font-reading);font-size:${mt["font-size-reading"]}px">Preregistered studies reported effects about half as large.</span></div>`;
    const metrics = ["control-h-sm", "control-h", "control-h-lg", "row-h-compact", "row-h", "row-h-library", "header-h", "sidebar-row-h", "gutter", "gutter-list", "toolbar-gap", "radius-xs", "radius-sm", "radius-md", "radius-lg"]
      .map((k) => `<div><code>--kx-${k}</code><span class="tnum">${mt[k]}px</span></div>`).join("");
    return `<div style="max-width:1320px;margin:0 auto" class="x-content">
      <section class="x-sec">
        <h2>${d.id} · ${esc(d.name)} <span class="tag">${mode()} · ${state.density}</span></h2>
        <div class="ov-grid" style="margin-top:16px">
          <div class="ov-body">
            <p class="ov-thesis">${esc(d.thesis)}</p>
            ${d.rationale.map((p) => `<p>${esc(p)}</p>`).join("")}
            <p class="ov-best">${esc(d.bestFor)}</p>
            <h3 style="margin-top:24px">What you are looking at</h3>
            ${pane("Library header and rows", libraryHeader({ chips: false }) + rows(SRC.slice(0, 5), { sel: 0 }), { full: true })}
          </div>
          <div class="stack" style="gap:24px">
            <div><h3 style="margin-top:0">Audit findings this direction fixes</h3><dl class="deflist">${fix}</dl></div>
            <div><h3>Impeccable principles applied</h3><dl class="deflist">${imp}</dl></div>
          </div>
        </div>
      </section>
      <section class="x-sec"><h2>Contrast, WCAG 2.2</h2><p>Computed from the tokens below, translucent values composited over the surface they sit on. Text needs 4.5:1. Non-text controls and focus need 3:1 (1.4.11). Field and search edges have Key's own floor of 1.5:1 from the audit (S2); macOS fields sit near 1.3:1, and the 3:1 rule is met by the placeholder and label. Disabled text is exempt and kept deliberately under 3:1 so it never reads as enabled.</p>
        ${contrastTable(c)}</section>
      <section class="x-sec"><h2>Colour tokens · ${mode()}</h2><p>Names are Key's own <code>--kx-*</code> tokens; NEW marks tokens native.css does not have yet. README.md maps every one.</p><div class="swatches">${sw}</div></section>
      <section class="x-sec"><h2>Type</h2><p>Chrome: ${esc(d.fonts.ui.split(",")[0].replace(/"/g, ""))} (system UI). Content: ${esc(d.fonts.content.split(",")[0].replace(/"/g, ""))}. Reading: ${esc(d.fonts.reading.split(",")[0].replace(/"/g, ""))}.</p><div class="typescale">${ts}</div></section>
      <section class="x-sec"><h2>Sizes · ${state.density}</h2><p>Density changes heights and gutters only. The spacing scale (2, 4, 6, 8, 12, 16, 20, 24, 32) and type sizes do not move.</p><div class="metrics">${metrics}</div></section>
    </div>`;
  }
  function contrastTable(c) {
    const rowsT = contrastRows(c);
    const fails = rowsT.filter((r) => r[4] > 0 && ratio(hexOf(r[2]), hexOf(r[3])) < r[4]);
    const bgNote = state.bg === "default" ? "" : fails.length
      ? `<div class="banner" role="alert">${ic("warn")}<div class="bt"><b>This background breaks AA in ${fails.length} ${fails.length === 1 ? "pair" : "pairs"}</b><span>${esc(fails.map((r) => `${r[1]} (${ratio(hexOf(r[2]), hexOf(r[3])).toFixed(2)}:1)`).join("; "))}. Secondary ink, placeholders and accent text are corrected automatically; primary ink is not. Choose a lighter colour in light mode.</span></div><button class="btn btn-sm" data-bg-reset>Use direction default</button></div>`
      : `<div class="banner ok" role="status">${ic("check")}<div class="bt"><b>Every pair passes on this background</b><span>Window ${esc(toHex(parse(c.bg)))}, sidebar ${esc(toHex(parse(c["sidebar-solid"])))}, raised ${esc(toHex(parse(c["bg-raised"])))}, sunken ${esc(toHex(parse(c["bg-sunken"])))}.</span></div></div>`;
    return `${bgNote}<table class="crtable"><thead><tr><th>Role</th><th>Pair</th><th>Sample</th><th class="num">Ratio</th><th class="num">Target</th><th>Result</th></tr></thead><tbody>${rowsT.map(([role, l, fg, b, tgt]) => {
      const fgS = hexOf(fg), bS = hexOf(b);
      const r = ratio(fgS, bS);
      const res = tgt === 0 ? `<span class="t2">Informational</span>` : r >= tgt ? `<span class="ok">Pass</span>` : `<span class="bad">Below</span>`;
      return `<tr><td class="t2">${role}</td><td>${l}</td><td><span class="chip-s" style="background:${bS};box-shadow:inset 0 0 0 3px ${bS}, inset 0 0 0 7px ${fgS}"></span></td><td class="num">${r.toFixed(2)}:1</td><td class="num t2">${tgt ? tgt + ":1" : "–"}</td><td>${res}</td></tr>`;
    }).join("")}</tbody></table>`;
  }
  document.addEventListener("click", (e) => { if (e.target.closest("[data-bg-reset]")) { state.bg = "default"; render(); } });
  function contrastRows(c) {
    const bg = c.bg, sun = over(c["bg-sunken"], bg), sb = over(c["sidebar-solid"], bg);
    const fieldOnBg = over(c["field-bg"], bg);
    const cap = (s) => over(alpha(c[`cap-${s}`], parseFloat(c["pill-fill"]) / 100), bg);
    return [
      ["Text", "Ink on window", c.text, bg, 4.5],
      ["Text", "Ink on raised (menus, sheets)", c.text, over(c["bg-raised"], bg), 4.5],
      ["Text", "Ink on sidebar", c.text, sb, 4.5],
      ["Text", "Ink on toolbar band", c.text, over(c["header-bg"], bg), 4.5],
      ["Text", "Secondary ink on window", c["text-2"], bg, 4.5],
      ["Text", "Secondary ink on sunken", c["text-2"], sun, 4.5],
      ["Text", "Secondary ink on sidebar", c["text-2"], sb, 4.5],
      ["Text", "Placeholder in a field", c["field-placeholder"], fieldOnBg, 4.5],
      ["Text", "Placeholder in search", c["field-placeholder"], over(c["search-bg"], bg), 4.5],
      ["Text", "Accent text on window", c["accent-text"], bg, 4.5],
      ["Text", "Accent text on sunken", c["accent-text"], sun, 4.5],
      ["Text", "Label on accent (primary button, selection)", c["accent-ink"], over(c.accent, bg), 4.5],
      ["Text", "Source list selection", c["sidebar-selected-ink"], over(c["sidebar-selected"], sb), 4.5],
      ["Text", "Error text on window", c["red-text"], bg, 4.5],
      ["Text", "Error text on its banner tint", c["red-text"], over(alpha(c.red, 0.1), bg), 4.5],
      ["Text", "Warning text on window", c["amber-text"], bg, 4.5],
      ["Text", "Success text on window", c["green-text"], bg, 4.5],
      ["Disabled", "Disabled label on window (exempt, kept low)", c["disabled-text"], bg, 0],
      ["Control", "Field border against window", over(c["field-border"], fieldOnBg), bg, 1.5],
      ["Control", "Search field edge against window", over(c["search-border"], over(c["search-bg"], bg)), bg, 1.5],
      ["Control", "Disabled field edge (intentionally faint)", over(c["disabled-border"], bg), bg, 0],
      ["Control", "Focus ring against window", c.accent, bg, 3],
      ["Control", "Focus ring against sunken", c.accent, sun, 3],
      ["Control", "Primary button fill against window", c.accent, bg, 3],
      ["Control", "Checkbox edge against window", over(c["field-border"], fieldOnBg), bg, 1.5],
      ["Control", "Hairline against window (decorative)", over(c.line, bg), bg, 0],
      ["Control", "Sidebar against window (tonal step)", sb, bg, 0],
      ["Text", "Status capsule label, green", c["cap-ink"], cap("green"), 4.5],
      ["Text", "Status capsule label, amber", c["cap-ink"], cap("amber"), 4.5],
      ["Text", "Status capsule label, red", c["cap-ink"], cap("red"), 4.5],
      ["Text", "Search match on window", c.text, over(c["match-bg"], bg), 4.5],
    ];
  }

  function stateCell(label, html, crHtml = "") {
    return `<div class="state"><div class="lbl">${label}${crHtml ? `<span class="cr">${crHtml}</span>` : ""}</div>${html}</div>`;
  }
  function viewComponents(t) {
    const c = t.c, bg = c.bg, fieldOnBg = toHex(over(c["field-bg"], bg)), searchOnBg = toHex(over(c["search-bg"], bg));
    const r2 = (a, b) => ratio(a, b).toFixed(1);
    const fieldCr = `<div class="cr-list">${cr(c.text, fieldOnBg, null, "Text", 4.5)}${cr(c["field-placeholder"], fieldOnBg, null, "Placeholder", 4.5)}${cr(toHex(over(c["field-border"], fieldOnBg)), bg, null, "Edge", 1.5)}${cr(c["disabled-text"], toHex(over(c["disabled-bg"], bg)), null, "Disabled text", 0)}${cr(toHex(over(c["disabled-border"], bg)), bg, null, "Disabled edge", 0)}</div>`;
    const searchCr = `<div class="cr-list">${cr(c["field-placeholder"], searchOnBg, null, "Placeholder", 4.5)}${cr(toHex(over(c["search-border"], searchOnBg)), bg, null, "Edge", 1.5)}${cr(c["text-2"], searchOnBg, null, "Icon", 3)}</div>`;
    const states = ["Rest", "Hover", "Focus", "Active", "Disabled", "Error", "Loading"];
    const fieldStates = (mk) => `<div class="states">${states.map((s) => stateCell(s, mk(s))).join("")}</div>`;
    const stCls = (s) => ({ Hover: "is-hover", Focus: "is-focus", Active: "is-active", Disabled: "is-disabled", Error: "is-error", Loading: "is-loading" }[s] || "");

    const text = fieldStates((s) => `<label class="field ${stCls(s)}"><input ${s === "Disabled" ? "disabled" : ""} ${s === "Rest" || s === "Disabled" ? 'placeholder="name@university.example"' : 'value="a.okafor@northbridge.example"'} aria-label="Contact email for OpenAlex (${s})">${s === "Loading" ? '<span class="spin-sm" aria-label="Checking"></span>' : s === "Error" ? ic("warn") : ""}</label>${s === "Error" ? '<div class="field-msg err">OpenAlex rejected this address. Check the spelling.</div>' : ""}`);
    const search = fieldStates((s) => `<label class="field search ${stCls(s)}">${ic("search")}<input ${s === "Disabled" ? "disabled" : ""} ${s === "Rest" || s === "Disabled" ? 'placeholder="Search 325 sources"' : 'value="preregistration"'} aria-label="Search (${s})">${s === "Loading" ? '<span class="spin-sm"></span>' : '<span class="kbd">⌘F</span>'}</label>${s === "Error" ? '<div class="field-msg err">The semantic index is rebuilding. Word search still works.</div>' : ""}`);
    const select = fieldStates((s) => `<span class="popup ${stCls(s)}"><select ${s === "Disabled" ? "disabled" : ""} aria-label="Citation style (${s})"><option>${s === "Loading" ? "Loading styles…" : "APA 7th edition"}</option><option>Chicago author-date</option><option>Vancouver</option></select>${ic("chev-down")}</span>${s === "Error" ? '<div class="field-msg err">This style failed to load. Choose another.</div>' : ""}`);
    const checks = `<div class="states">${stateCell("Rest", `<label class="check"><input type="checkbox">Open PDFs in a new tab</label>`)}${stateCell("Checked", `<label class="check"><input type="checkbox" checked>Open PDFs in a new tab</label>`)}${stateCell("Mixed", `<label class="check"><input type="checkbox" class="mixed">Select all 14</label>`)}${stateCell("Hover", `<label class="check is-hover"><input type="checkbox">Open PDFs in a new tab</label>`)}${stateCell("Focus", `<label class="check is-focus"><input type="checkbox" checked>Open PDFs in a new tab</label>`)}${stateCell("Disabled", `<label class="check is-disabled"><input type="checkbox" disabled>Sync annotations to Zotero</label>`)}${stateCell("Disabled on", `<label class="check is-disabled"><input type="checkbox" disabled checked>Sync annotations to Zotero</label>`)}${stateCell("Error", `<label class="check is-error"><input type="checkbox">I have the rights to share this PDF</label>`)}</div>`;
    const switches = `<div class="states">${stateCell("Off", `<label class="switch"><input type="checkbox" role="switch">Add page numbers</label>`)}${stateCell("On", `<label class="switch"><input type="checkbox" role="switch" checked>Add page numbers</label>`)}${stateCell("Hover", `<label class="switch is-hover"><input type="checkbox" role="switch">Add page numbers</label>`)}${stateCell("Focus", `<label class="switch is-focus"><input type="checkbox" role="switch" checked>Add page numbers</label>`)}${stateCell("Disabled", `<label class="switch is-disabled"><input type="checkbox" role="switch" disabled>Two-way Zotero sync</label>`)}${stateCell("Disabled on", `<label class="switch is-disabled"><input type="checkbox" role="switch" disabled checked>Two-way Zotero sync</label>`)}${stateCell("Loading", `<label class="switch is-loading" style="padding-left:40px"><input type="checkbox" role="switch" style="position:absolute;left:0" checked disabled>Connecting…</label>`)}</div>`;
    const segs = `<div class="states">${stateCell("Rest", `<div class="seg"><button class="seg-btn" aria-pressed="true">Light</button><button class="seg-btn" aria-pressed="false">Dark</button><button class="seg-btn" aria-pressed="false">Auto</button></div>`)}${stateCell("Hover", `<div class="seg"><button class="seg-btn" aria-pressed="true">Light</button><button class="seg-btn is-hover" aria-pressed="false">Dark</button><button class="seg-btn" aria-pressed="false">Auto</button></div>`)}${stateCell("Focus", `<div class="seg"><button class="seg-btn is-focus" aria-pressed="true">Light</button><button class="seg-btn" aria-pressed="false">Dark</button><button class="seg-btn" aria-pressed="false">Auto</button></div>`)}${stateCell("Icons", `<div class="seg"><button class="seg-btn icon" aria-pressed="true" ${tip("List")}>${ic("list")}</button><button class="seg-btn icon" aria-pressed="false" ${tip("Table")}>${ic("table")}</button><button class="seg-btn icon" aria-pressed="false" ${tip("Grid")}>${ic("grid")}</button></div>`)}${stateCell("Disabled", `<div class="seg is-disabled"><button class="seg-btn" disabled aria-pressed="true">Light</button><button class="seg-btn" disabled aria-pressed="false">Dark</button><button class="seg-btn" disabled aria-pressed="false">Auto</button></div>`)}</div>`;
    const steppers = `<div class="states">${["Rest", "Focus", "Disabled", "Error"].map((s) => stateCell(s, `<div class="stepper ${s === "Disabled" ? "is-disabled" : ""}"><label class="field ${stCls(s)}"><input value="${s === "Error" ? "0" : "20"}" ${s === "Disabled" ? "disabled" : ""} aria-label="Recent items (${s})" inputmode="numeric"></label><span class="stepper-btns"><button data-step="1" aria-label="Increase" ${s === "Disabled" ? "disabled" : ""}>${ic("chev-up")}</button><button data-step="-1" aria-label="Decrease" ${s === "Disabled" ? "disabled" : ""}>${ic("chev-down")}</button></span><span class="t2" style="font-size:var(--kx-font-size-small)">items</span></div>${s === "Error" ? '<div class="field-msg err">Choose 1 to 200.</div>' : ""}`)).join("")}</div>`;
    const tokTags = ["preregistration", "replication", "to read", "chapter 2: why preregistered effects shrink"];
    const tokens = `<div class="states" style="grid-template-columns:repeat(auto-fill,minmax(240px,1fr))">${["Rest", "Focus", "Disabled", "Error"].map((s) => stateCell(s, `<label class="field tokens ${stCls(s)}">${tokTags.map((g, i) => `<span class="tok ${s === "Focus" && i === 1 ? "sel" : ""}"><span>${esc(g)}</span><button aria-label="Remove ${esc(g)}" tabindex="-1">${ic("x")}</button></span>`).join("")}<input ${s === "Disabled" ? "disabled" : ""} placeholder="${s === "Error" ? "" : "Add tag"}" aria-label="Tags (${s})" ${s === "Error" ? 'value="status: to;read"' : ""}></label>${s === "Error" ? '<div class="field-msg err">Tags cannot contain “;”.</div>' : ""}`)).join("")}</div>`;

    const btnRow = (cls, label, icon) => `<div class="states">${states.map((s) => stateCell(s, `<div><button class="btn ${cls} ${stCls(s)}" ${s === "Disabled" ? "disabled" : ""} ${s === "Loading" ? 'aria-busy="true"' : ""}>${icon ? ic(icon) : ""}<span>${label}</span></button></div>`)).join("")}</div>`;
    const btnCr = `<div class="cr-list">${cr(c["accent-ink"], c.accent, bg, "Primary label", 4.5)}${cr(c.accent, bg, null, "Primary fill", 3)}${cr(c.text, c["bg-raised"], bg, "Secondary label", 4.5)}${cr(c["text-2"], bg, null, "Plain label", 4.5)}${cr(c["accent-text"], bg, null, "Plain accent", 4.5)}${cr(c["red-text"], c["bg-raised"], bg, "Destructive", 4.5)}${cr(c["disabled-text"], toHex(over(c["disabled-bg"], bg)), null, "Disabled", 0)}</div>`;

    const sec = (id, title, fixes, desc, body) => `<section class="x-sec" id="${id}"><h2>${title}${fixes.map((f) => `<span class="tag">${f}</span>`).join("")}</h2><p>${desc}</p>${body}</section>`;
    const matrix = (rowsM) => rowsM.map(([l, sub, b]) => `<div class="matrix-row"><div class="rl">${l}${sub ? `<small>${sub}</small>` : ""}</div><div style="min-width:0">${b}</div></div>`).join("");

    const parts = [
      sec("inputs", "Inputs and fields", ["S2", "P1-6", "P1-8"], "Enabled fields have a white well and a 22% edge; disabled fields drop the well, the edge and the label colour together, so the difference does not depend on one cue. Placeholders use secondary ink. Ratios are computed live from the current tokens.",
        pane("Settings and sheet fields", `<div class="pad">${matrix([
          ["Text field", "32px in sheets, 28px in toolbars", fieldCr + `<div style="height:8px"></div>` + text],
          ["Search field", "Fill plus a 0.5px edge", searchCr + `<div style="height:8px"></div>` + search],
          ["Pop-up button", "Native select, value then chevron", select],
          ["Checkbox", "", checks],
          ["Switch", "", switches],
          ["Segmented", "2px inset track", segs],
          ["Stepper", "", steppers],
          ["Token field", "Tags; wraps inside the field, never past it", tokens],
        ])}</div>`)),
      sec("buttons", "Buttons", ["S4", "S6"], "Five kinds at the native sizes, all with the same radius: primary (one per view), secondary push button, plain, toolbar icon and destructive. Loading keeps the button's width so nothing moves.",
        pane("Buttons", `<div class="pad">${btnCr}${matrix([
          ["Primary", `${t.mt["control-h"]}px in toolbars`, btnRow("btn-primary", "Add source", "plus")],
          ["Primary, sheet", `${t.mt["control-h-lg"]}px`, btnRow("btn-primary btn-lg", "Import 14 sources")],
          ["Secondary", "Push button", btnRow("", "Choose files…")],
          ["Plain", "Borderless; quiet actions", btnRow("btn-quiet", "Add a property")],
          ["Plain, accent", "Enabled page actions", btnRow("btn-quiet accent", "Add icon")],
          ["Toolbar icon", `${t.mt["control-h"]}px square`, `<div class="states">${states.map((s) => stateCell(s, `<div><button class="btn btn-quiet btn-icon ${stCls(s)}" ${s === "Disabled" ? "disabled" : ""} ${tip("Show inspector")}>${ic("inspector")}</button> <button class="btn btn-quiet btn-icon" aria-pressed="${s === "Active"}" ${tip("Filter")}>${ic("filter")}</button></div>`)).join("")}</div>`],
          ["Destructive", "Text in alerts; filled only for the irreversible default", btnRow("btn-destructive", "Move to Trash", "trash") + `<div style="height:12px"></div>` + btnRow("btn-destructive filled", "Delete 14 sources")],
        ])}</div>`)),
      sec("toolbars", "Toolbars and headers with overflow", ["S1", "P0-2", "P0-5", "P1-12"], "One toolbar primitive: each item has a priority. As the pane narrows, labelled buttons turn into icons, then the lowest-priority items move into the More menu. The search field keeps at least 112px. Scope and view tabs hand their overflow to a pop-up that names the hidden tabs, and the facet chips turn into a count, then into one Filters button. Drag the pane edge or use the width control.",
        `<div class="stack">${pane("Library header", libraryHeader() + rows(SRC.slice(0, 3)))}${pane("Database toolbar", dbToolbar())}</div>`),
      sec("overlays", "Anchored overlays", ["S3", "P0-6", "P1-1", "P1-2", "P1-9"], "Every menu, popover, dropdown, picker and tooltip is placed by one function: preferred side and alignment, flip to the other side, flip the alignment, shift to stay 8px inside the window, clamp the height, and follow the anchor every frame. Drag the anchor to the edges of the dashed window.",
        pane("Overlay playground", `<div class="pad" style="padding-bottom:12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center"><div class="seg" role="radiogroup" aria-label="Overlay" id="pg-kind" data-x>${[["menu", "Context menu"], ["popover", "Popover"], ["dropdown", "Dropdown"], ["picker", "Picker"], ["tooltip", "Tooltip"], ["filter", "Filter builder"]].map(([k, l], i) => `<button class="seg-btn" data-pg="${k}" aria-pressed="${i === 0}">${l}</button>`).join("")}</div><span class="ov-readout" id="pg-read" aria-live="polite"></span></div>
          <div class="playground" id="pg"><button class="btn anchor" id="pg-anchor" style="left:40%;top:40%">${ic("more")}<span>Anchor</span></button><span class="hint">Drag the anchor. Arrow keys move it when focused.</span></div>`)
        + `<div class="stack" style="margin-top:16px">${pane("In context: table header menus and row menus", `<div class="pad t2" style="font-size:var(--kx-font-size-small);padding-bottom:0">Open a column chevron or right-click a row: the menu is content-width and sits under its trigger, even for the right-most column.</div>` + table({ limit: 5 }))}</div>`),
      sec("search", "Global search and quick open", ["S1", "S2", "S3", "P1-8", "P1-13", "P2-6"], "Search everything (⌘⇧F) and quick open (⌘P) share one panel. Filter tokens sit in the field and give way to “+N”, then to one “N filters” token, so the typed words keep 120px. Scope chips carry counts and turn into one Show pop-up under 300px. Results are grouped by kind with matched terms marked; passages show their page. The preview pane narrows under 760px and leaves under 520px. ↑ and ↓ move the selection from the field, ⇥ switches to Online, and every filter popover is placed by the shared overlay function.",
        `<div class="gs-demo stack">${gsSwitch()}${pane("Search everything", gsPanel({}))}</div>`),
      sec("lists", "Lists", ["S5", "P0-3", "P1-22", "P1-23", "P2-15"], "Library rows are two-line full-bleed bands with a fixed badge column, a truncating text column and a trailing column that gives way first: tags hide under 760px, status under 520px, the date under 300px. Selection is accent when the list has focus, soft when it does not. Hover a cut title to see the full text. The table keeps a sticky header and first column, shows an edge when scrolled, and hides low-priority columns by tier with a count in the toolbar.",
        `<div class="stack">${pane("Library rows, list focused", `<div class="list-scroll">${rows(SRC.slice(0, 8), { sel: 1, hover: 3 }).replace('class="list"', 'class="list is-focused"')}</div>`)}
          <div class="wrap" style="gap:16px;align-items:flex-start">${pane("Same list, not focused", rows(SRC.slice(2, 4), { sel: 0 }), { style: "width:min(var(--pane-w), 100%)" })}</div>
          ${pane("Table: sticky header, sticky title column, column priority", table({ sel: 2 }))}</div>`),
      sec("sidebar", "Sidebar", ["P3-4"], "A source list with sections, counts in tabular secondary ink, unread badges, nested collections and the direction's selection style. Long names truncate with a tooltip.",
        `<div class="wrap" style="align-items:flex-start">${pane("Sidebar", sidebar({ sel: "All sources" }), { style: "width:min(260px,100%)" })}${pane("Narrow sidebar", sidebar({ sel: "Systematic review: implementation intentions" }), { style: "width:200px" })}</div>`),
      sec("tabs", "Tabs and split panes", ["S1"], "Document tabs shrink to 96px, then hand the rest to a count button; the current tab never hides. The split below has a draggable divider; each side is its own container, so its header, toolbar and rows adapt to the side's width, not the window's.",
        pane("Tab strip and split", tabStrip() + `<div class="split" id="demo-split"><div class="sp focused" style="flex:0 0 55%"><div class="sp-h"><span class="h">All sources</span><span class="t2 tnum" style="font-size:var(--kx-font-size-small)">325</span></div>${rows(SRC.slice(0, 4), { sel: 0 })}</div><div class="divider" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize split"></div><div class="sp" style="flex:1 1 0"><div class="sp-h"><span class="h">Coding sheet: 2026 replication</span><button class="btn btn-quiet btn-icon" ${tip("Close split")}>${ic("x")}</button></div>${table({ limit: 4 })}</div></div>`)),
      sec("inspector", "Inspector", ["S2", "P1-20"], "Field rows with a right-aligned label column (at least 72px, at most 30%) that stacks above the value under 320px. Sections collapse. Links and editable values use accent text, so they read as live.",
        `<div class="wrap" style="align-items:flex-start">${pane("Inspector", inspector(), { style: "width:min(340px,100%)" })}${pane("Inspector, narrow", inspector(), { style: "width:280px" })}</div>`),
      sec("sheets", "Sheets and alerts", ["S6", "P1-17", "P2-2", "P2-3"], "Sheets drop from under the title bar and dim the whole window, sidebar and tab bar included, which become inert. Header centred, body inset, a hairline footer with secondary actions leading, then Cancel, then the one default button. Escape cancels, Return confirms. Alerts follow macOS 14: centred, app icon, stacked buttons.",
        `<div class="wrap" style="margin-bottom:12px"><button class="btn" data-modal="add" data-win="#sheetwin">Open “Add web or media” sheet</button><button class="btn" data-modal="alert" data-win="#sheetwin">Open delete alert</button></div>` +
        pane("Window", sheetWindow(), { })),
      sec("states", "Empty, loading and error states", ["S7", "P2-16"], "One centred block for empty panes, a filtered-empty state that names the filter and offers to clear it, skeleton rows at real row height, and inline banners that say what happened and what to do.",
        `<div class="stack">${pane("Empty, filtered empty", `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))">
          <div class="empty"><div class="tile">${ic("inbox", "lg")}</div><h5>Inbox is empty</h5><p>New sources from feeds, the browser extension and Zotero land here first.</p><button class="btn">Add a feed…</button></div>
          <div class="empty"><div class="tile">${ic("search", "lg")}</div><h5>No sources match</h5><p>Nothing in Unfiled matches “preregistered AND 2026”. The filter Year is after 2025 is on.</p><button class="btn">Clear filter</button></div></div>`)}
          ${pane("Loading", `<div aria-busy="true" aria-label="Loading sources">${[0, 1, 2].map(() => `<div class="skel"><i class="b"></i><div class="l"><i style="width:72%"></i><i style="width:44%"></i></div><i></i></div>`).join("")}</div>`)}
          ${pane("Errors", `<div class="pad stack"><div class="banner" role="alert">${ic("warn")}<div class="bt"><b>Could not reach OpenAlex</b><span>46 of 73 references were matched before the connection dropped. Key will keep the matches.</span></div><button class="btn btn-sm">Retry</button></div>
            <div class="banner warn">${ic("info")}<div class="bt"><b>The agent is not set up</b><span>Add an API key in Settings › Services to use the agent.</span></div><button class="btn btn-sm">Open Settings</button></div>
            <div><label class="field is-error"><input value="10.5555/key-demo" aria-label="DOI" aria-invalid="true"></label><div class="field-msg err">This DOI is incomplete. A DOI looks like 10.5555/key-demo.1.</div></div></div>`)}</div>`),
      sec("statusbar", "Status bar items", ["P3-5"], "Status items are buttons: a long-running lookup shows its progress and opens a popover that says what it is doing and lets you stop it. Low-priority items hide in narrow panes.",
        pane("Status bar", `<div style="height:48px"></div>` + statusbar())),
      sec("agent", "Agent composer, approval card and citations", ["S2", "S6", "P2-8"], "The composer is a field with context chips; the approval card states the change, previews it, and offers Don't allow then Allow with the default trailing. Citation chips show author and year, then the title where there is room; the picker shows author, year and venue so look-alike titles can be told apart.",
        pane("Agent", `<div class="pad stack" style="gap:16px">
          <div class="msg user">Tag every preregistered study in Chapter 2 with “replication”.</div>
          <div class="msg">I found 14 sources in <b>Chapter 2: why preregistered effects shrink</b> whose metadata or notes say they were preregistered, for example <button class="cite" data-overlay="entity">Okafor et al. 2023</button> and <button class="cite" data-overlay="entity">Raman 2026</button>.</div>
          <div class="approval" role="group" aria-label="Approval needed"><div class="ah"><span class="ic">${ic("tag")}</span><div style="min-width:0"><b>Add the tag “replication” to 14 sources?</b><p>The agent wants to change your library. You can undo this from the Activity log.</p></div></div>
            <div class="diff">${SRC.slice(0, 4).map((s) => `<div>${badge(s.kind, "sm")}<span class="trunc">${esc(s.title)}</span><ins>+ replication</ins></div>`).join("")}<div class="t2">and 10 more</div></div>
            <div class="af"><button class="btn btn-quiet">Show all 14</button><span class="push"></span><button class="btn" data-approve="no">Don't allow</button><button class="btn btn-primary" data-approve="yes">Allow</button></div></div>
          <div><div class="t2" style="font-size:var(--kx-font-size-caption);margin-bottom:6px">Citations in this paragraph</div><div class="citerow">
            ${[SRC[0], SRC[6], SRC[2]].map((s) => `<span class="citechip"><b>${esc(auShort(s.au))} ${s.year}</b><span class="t2">${esc(s.title)}</span><button aria-label="Remove citation">${ic("x")}</button></span>`).join("")}
            <button class="btn btn-quiet btn-sm accent" data-overlay="cite">${ic("plus", "sm")}<span>Cite</span></button></div></div>
          <div class="composer"><div class="ctx"><span class="ctxchip">${badge("folder")}<span>Chapter 2: why preregistered effects shrink</span></span><span class="ctxchip">${badge("pdf")}<span>Preregistration and the shrinking effect</span></span></div>
            <textarea rows="2" placeholder="Ask about your library, or @ to cite" aria-label="Message the agent"></textarea>
            <div class="bar"><button class="btn btn-quiet btn-icon in-row" ${tip("Attach")}>${ic("clip")}</button><button class="btn btn-quiet btn-icon in-row" ${tip("Mention a source")}>${ic("at")}</button><span class="popup quiet" style="height:var(--kx-control-h-sm)"><select aria-label="Model" style="font-size:var(--kx-font-size-small)"><option>Library only</option><option>Library and web</option></select>${ic("chev-down")}</span><span class="push"></span><button class="btn btn-primary send" ${tip("Send (↩)")}>${ic("up")}</button></div></div>
        </div>`)),
    ];
    const nav = [["inputs", "Inputs and fields", "S2"], ["buttons", "Buttons", "S4"], ["toolbars", "Toolbars and overflow", "S1"], ["overlays", "Anchored overlays", "S3"], ["search", "Global search", "S1"], ["lists", "Lists", "S5"], ["sidebar", "Sidebar"], ["tabs", "Tabs and splits", "S1"], ["inspector", "Inspector"], ["sheets", "Sheets and alerts", "S6"], ["states", "Empty, loading, error"], ["statusbar", "Status bar"], ["agent", "Agent and citations"]];
    return `<div class="x-layout"><nav class="x-nav" aria-label="Components"><h4>Components</h4>${nav.map(([id, l, s]) => `<a href="#${id}" data-jump="${id}">${l}${s ? `<span class="tag">${s}</span>` : ""}</a>`).join("")}</nav><div class="x-content">${parts.join("")}</div></div>`;
  }
  function sheetWindow() {
    return `<div class="win" id="sheetwin" style="height:440px;box-shadow:none;border-radius:0"><div class="win-tb"><span class="lights"><i></i><i></i><i></i></span></div>
      <div class="win-body">${sidebar({ sel: "All sources" })}<div class="content">${libraryHeader({ chips: false })}${rows(SRC.slice(0, 3))}</div>
        <div class="dim" data-close></div>
        <div class="sheet" data-name="add" role="dialog" aria-modal="true" aria-labelledby="sh-t"><div class="sheet-h"><h4 id="sh-t">Add web or media</h4><p>Paste a link to a web page, a video or a podcast episode.</p></div>
          <div class="sheet-b"><div class="frm"><label for="sh-url">Address</label><label class="field lg"><input id="sh-url" placeholder="https://"></label>
          <label for="sh-col">Add to</label><span class="popup lg"><select id="sh-col"><option>Unfiled</option><option>Thesis › Chapter 2</option></select>${ic("chev-down")}</span>
          <span></span><label class="check full"><input type="checkbox" checked>Save a readable copy for offline reading</label></div></div>
          <div class="sheet-f"><button class="btn btn-quiet btn-lg">Help</button><span class="push"></span><button class="btn btn-lg" data-close>Cancel</button><button class="btn btn-primary btn-lg" data-close>Add source</button></div></div>
        <div class="alert" data-name="alert" role="alertdialog" aria-modal="true" aria-labelledby="al-t"><span class="appicon">${KEY_MARK}</span><h4 id="al-t">Move 3 sources to the Trash?</h4><p>Their highlights and notes stay with them. You can restore them from the Trash for 30 days.</p>
          <div class="btns"><button class="btn btn-primary" data-close>Move to Trash</button><button class="btn" data-close>Cancel</button></div></div>
      </div></div>`;
  }

  /* ───────────── Global search (Search everything ⌘⇧F) and quick open (⌘P) ───────────── */
  // Modelled on Key's CommandCenter → SearchPicker: a field with filter tokens, scope chips with
  // counts, results grouped by kind, a detail pane at ≥ 520px of panel width, key hints.
  const mk = (s) => s.replace(/\[\[(.+?)\]\]/g, "<mark>$1</mark>");
  const GS_SCOPES = [["all", "All"], ["sources", "Sources"], ["notes", "Notes"], ["passages", "Passages"], ["highlights", "Highlights"], ["collections", "Collections"], ["databases", "Databases"]];
  const GS_FILTERS = [
    { key: "year", k: "Year", v: "2018–2026" },
    { key: "collection", k: "Collection", v: "Thesis" },
    { key: "tag", k: "Tag", v: "not draft", neg: true },
  ];
  const GS = {
    sources: { label: "Sources", icon: "article", total: 9, hits: [
      { s: SRC[0], t: "[[Preregistration]] and the shrinking effect: evidence from 412 psychology studies", m: "Okafor, Brenner, Tanaka · 2023 · Journal of Open Research Practice", snip: "Abstract: …effect sizes in 412 [[preregistered]] and non-[[preregistered]] studies published between 2012 and 2021…", n: 14 },
      { s: SRC[6], t: "Why vague [[preregistrations]] behave like no plan at all", m: "Raman · 2026 · blog.methods-notebook.example", snip: "…a [[preregistration]] that names no model leaves every fork open…", n: 6 },
      { s: SRC[4], t: "Supplementary_Materials_S1-S14_Okafor_et_al_2023_[[preregistration]]_deviations_coded_by_two_independent_raters.pdf", m: "Okafor, Tanaka · 2023 · Journal of Open Research Practice", snip: "", n: 3 },
    ] },
    passages: { label: "Passages", icon: "quote", total: 21, hits: [
      { s: SRC[0], page: 1, t: "Preregistration and the shrinking effect", snip: "We compared effect sizes in 412 [[preregistered]] and non-[[preregistered]] studies published between 2012 and 2021. [[Preregistered]] studies reported effects about half as large…", ctx: "Results" },
      { s: SRC[3], page: 7, t: "Analytic flexibility in published behavioural research", snip: "…[[preregistration]] constrains the garden of forking paths only when the plan names the model, the exclusions and the outcome in advance.", ctx: "Discussion" },
      { s: SRC[2], page: 12, t: "What a registered report changes", snip: "Authors who had used [[preregistration]] before were twice as likely to submit a registered report within two years.", ctx: "Table 3" },
    ] },
    highlights: { label: "Highlights", icon: "highlight", total: 7, hits: [
      { s: SRC[0], hc: "#f5d74a", page: 2, t: "[[Preregistration]] answers this by fixing the analysis before the data are seen.", note: "Use as the opening claim of 2.1" },
      { s: SRC[6], hc: "#8fd18a", page: 0, t: "Vague [[preregistrations]] leave as much room for flexibility as no plan at all.", note: "" },
    ] },
    notes: { label: "Notes", icon: "note", total: 5, hits: [
      { t: "Chapter 2 draft: why [[preregistered]] effects shrink", m: "Note · edited yesterday · 3,420 words", snip: "…the [[preregistration]] gap is widest where plans are most specific (Okafor et al. 2023), which suggests the mechanism is…" },
      { t: "Reading notes: registered reports", m: "Note · 12 Nov", snip: "Registered reports go further than [[preregistration]]: the plan alone decides publication." },
    ] },
    collections: { label: "Collections", icon: "folder", total: 1, hits: [
      { t: "Chapter 2: why [[preregistered]] effects shrink", m: "Thesis › Chapter 2 · 34 sources" },
    ] },
    databases: { label: "Databases", icon: "db", total: 3, hits: [
      { t: "Coding sheet: 2026 replication", m: "Row “Okafor et al. 2023” · [[Preregistered]]: Yes", snip: "3 rows match in Title and [[Preregistered]]" },
    ] },
  };
  const GS_ORDER = ["sources", "passages", "highlights", "notes", "collections", "databases"];
  const GS_LIMIT = { sources: 3, passages: 3, highlights: 2, notes: 2, collections: 1, databases: 1 };
  const gsTotal = GS_ORDER.reduce((n, k) => n + GS[k].total, 0);

  function gsLead(kind, h) {
    if (kind === "highlights") return `<span class="gs-swatch" style="--hc:${h.hc}" aria-hidden="true"></span>`;
    if (kind === "notes") return badge("note");
    if (kind === "collections") return badge("folder");
    if (kind === "databases") return badge("db");
    return badge(h.s.kind);
  }
  function gsHit(kind, h, i, sel) {
    const id = `gsh-${kind}-${i}`;
    let title = h.t, where = "", meta = h.m || "", snip = h.snip || "";
    if (kind === "passages") { where = `p.&nbsp;${h.page}`; meta = `${auShort(h.s.au)} ${h.s.year} · ${h.ctx}`; title = esc(h.t); }
    if (kind === "highlights") { meta = `${auShort(h.s.au)} ${h.s.year}${h.page ? ` · p. ${h.page}` : " · web page"}${h.note ? ` · 1 note` : ""}`; }
    if (kind === "sources") where = `${h.n}&nbsp;matches`;
    const cls = kind === "highlights" ? "gs-hit is-quote" : kind === "passages" ? "gs-hit is-passage" : "gs-hit";
    return `<div class="${cls} ${sel ? "sel" : ""}" role="option" id="${id}" aria-selected="${!!sel}" data-hit="${kind}:${i}">
      <span class="gs-lead">${gsLead(kind, h)}</span>
      <div class="gs-main">
        <div class="gs-t"><span class="gs-title">${kind === "passages" ? title : mk(esc(title))}</span>${where ? `<span class="gs-where tnum">${where}</span>` : ""}</div>
        ${kind === "passages" ? `<div class="gs-snip">${mk(esc(snip))}</div><div class="gs-m">${esc(meta)}</div>` : `<div class="gs-m">${mk(esc(meta))}</div>${snip ? `<div class="gs-snip">${mk(esc(snip))}</div>` : ""}`}
      </div>
    </div>`;
  }
  function gsGroups(scope, sel, skip) {
    const keys = scope === "all" ? GS_ORDER : [scope];
    let n = 0;
    return keys.filter((k) => !(skip || []).includes(k)).map((k) => {
      const g = GS[k], hits = g.hits.slice(0, scope === "all" ? GS_LIMIT[k] : 8);
      const more = g.total - hits.length;
      const rows = hits.map((h, i) => gsHit(k, h, i, n++ === sel)).join("");
      return `<div class="gs-group" role="group" aria-label="${g.label}"><div class="gs-gh"><span>${g.label}</span><span class="n tnum">${g.total}</span>${more > 0 ? `<button class="btn btn-quiet btn-sm accent" data-gs-scope="${k}">${scope === "all" ? `Show all ${g.total}` : `Show ${more} more`}</button>` : ""}</div>${rows}</div>`;
    }).join("");
  }
  function gsFindHit(key) {
    const [k, i] = key.split(":");
    return { kind: k, h: GS[k] && GS[k].hits[+i] };
  }
  function gsPreview(key) {
    if (!key) return `<div class="gs-pv-empty t2">Nothing selected</div>`;
    const { kind, h } = gsFindHit(key);
    const acts = (open) => `<div class="gs-pv-acts"><button class="btn btn-primary btn-sm">${open}</button><button class="btn btn-sm">Beside</button>${kind === "sources" || kind === "highlights" || kind === "passages" ? `<button class="btn btn-quiet btn-sm accent">Copy citation</button>` : ""}</div>`;
    if (kind === "sources") {
      const s = h.s;
      return `<div class="gs-pv-head">${badge(s.kind)}<div style="min-width:0"><h4>${mk(esc(h.t))}</h4><div class="gs-pv-sub">${esc(auLong(s.au))} · ${s.year}</div><div class="gs-pv-sub">${esc(s.venue)}</div></div></div>
        ${acts("Open")}
        <div class="gs-pv-h">Matches in this source <span class="tnum">${h.n}</span></div>
        <ul class="gs-pv-matches">${[["Abstract", "…effect sizes in 412 [[preregistered]] and non-[[preregistered]] studies…"], ["p. 1", "[[Preregistered]] studies reported effects about half as large, and the gap was widest where analysis plans were most specific."], ["p. 2", "[[Preregistration]] answers this by fixing the analysis before the data are seen."], ["p. 3", "Each [[preregistered]] study was matched to a non-[[preregistered]] study on subfield, design and year."]].slice(0, h.n > 3 ? 4 : 2).map(([w, t]) => `<li><span class="w tnum">${w}</span><span>${mk(esc(t))}</span></li>`).join("")}</ul>`;
    }
    if (kind === "passages") {
      return `<div class="gs-pv-head">${badge(h.s.kind)}<div style="min-width:0"><h4>${esc(h.s.title)}</h4><div class="gs-pv-sub">${esc(auShort(h.s.au))} ${h.s.year} · Page ${h.page} · ${esc(h.ctx)}</div></div></div>
        ${acts(`Open at page ${h.page}`)}
        <div class="gs-pv-h">Passage in context</div>
        <div class="gs-pv-ctx"><p class="around">${h.page === 1 ? "Preregistration answers this by fixing the analysis before the data are seen. Registered reports go further and decide publication on the plan alone." : "Flexibility in the analysis is rarely visible in the published paper."}</p><p>${mk(esc(h.snip.replace(/^…|…$/g, "")))}</p><p class="around">${h.page === 1 ? "The gap was widest where analysis plans were most specific." : "We return to this in the final section."}</p></div>`;
    }
    if (kind === "highlights") {
      return `<div class="gs-pv-head">${badge(h.s.kind)}<div style="min-width:0"><h4>${esc(h.s.title)}</h4><div class="gs-pv-sub">${esc(auShort(h.s.au))} ${h.s.year}${h.page ? ` · Page ${h.page}` : ""}</div></div></div>
        ${acts("Open highlight")}
        <div class="hl gs-pv-hl" style="--hc:${h.hc}"><q>${mk(esc(h.t))}</q>${h.note ? `<div class="t2">${ic("note", "sm")}${esc(h.note)}</div>` : ""}</div>`;
    }
    if (kind === "notes") {
      return `<div class="gs-pv-head">${badge("note")}<div style="min-width:0"><h4>${mk(esc(h.t))}</h4><div class="gs-pv-sub">${esc(h.m)}</div></div></div>
        ${acts("Open note")}
        <div class="gs-pv-ctx"><p>${mk(esc(h.snip.replace(/^…|…$/g, "")))}</p><p class="around">Two readings are possible. Either specific plans remove inflated estimates, or they select for designs with smaller true effects.</p></div>`;
    }
    if (kind === "collections") {
      return `<div class="gs-pv-head">${badge("folder")}<div style="min-width:0"><h4>${mk(esc(h.t))}</h4><div class="gs-pv-sub">${esc(h.m)}</div></div></div>
        ${acts("Open collection")}<div class="gs-pv-h">Recently added</div>
        <ul class="gs-pv-list">${[SRC[0], SRC[6], SRC[3], SRC[7]].map((s) => `<li>${badge(s.kind, "sm")}<span class="trunc">${esc(s.title)}</span></li>`).join("")}</ul>`;
    }
    return `<div class="gs-pv-head">${badge("db")}<div style="min-width:0"><h4>${esc(h.t)}</h4><div class="gs-pv-sub">Database · 60 rows · 3 match</div></div></div>
      ${acts("Open row")}<div class="gs-pv-h">Matching row</div>
      <div class="fr-list gs-pv-fr"><div class="fr"><span class="k">Title</span><span class="v">Preregistration and the shrinking effect</span></div><div class="fr"><span class="k">Coder</span><span class="v">Okafor</span></div><div class="fr"><span class="k">Status</span><span class="v"><span class="pill green">Coded</span></span></div><div class="fr"><span class="k">Preregistered</span><span class="v"><mark>Yes</mark></span></div><div class="fr"><span class="k">N</span><span class="v tnum">412</span></div></div>`;
  }
  function gsEmptyField(sel) {
    let n = 0;
    const row = (lead, t, sub, k) => `<div class="gs-hit is-plain ${n === sel ? "sel" : ""}" role="option" aria-selected="${n++ === sel}" data-hit="${k}"><span class="gs-lead">${lead}</span><div class="gs-main"><div class="gs-t"><span class="gs-title">${t}</span></div>${sub ? `<div class="gs-m">${sub}</div>` : ""}</div></div>`;
    const tile = (i) => `<span class="gs-ico">${ic(i)}</span>`;
    return `<div class="gs-group"><div class="gs-gh"><span>Recent searches</span><button class="btn btn-quiet btn-sm accent">Clear</button></div>
        ${row(tile("clock"), "preregistration", "Year 2018–2026 · Collection Thesis", "recent")}
        ${row(tile("clock"), "“garden of forking paths”", "Highlights", "recent")}
        ${row(tile("clock"), "specification curve", "", "recent")}</div>
      <div class="gs-group"><div class="gs-gh"><span>Suggestions</span></div>
        ${row(tile("filter"), "Unread PDFs added this week", `<code>has:pdf reading:unread added:this-week</code>`, "suggest")}
        ${row(tile("highlight"), "Highlights in Chapter 2", `<code>in:highlights collection:"Chapter 2"</code>`, "suggest")}
        ${row(tile("link"), "Sources that cite Okafor et al. 2023", `<code>cites:okafor2023preregistration</code>`, "suggest")}</div>
      <div class="gs-group"><div class="gs-gh"><span>Recently opened</span></div>
        ${[SRC[0], SRC[1], SRC[8]].map((s) => row(badge(s.kind), esc(s.title), `${esc(auShort(s.au))} · ${s.year}`, "opened")).join("")}</div>`;
  }
  const GS_SYNTAX = `<div class="gs-pv-h" style="margin-top:0">Search syntax</div>
    <dl class="gs-syntax">${[["year:2015..2020", "a range"], ["-tag:draft", "leave out"], ["author:Okafor | author:Raman", "either"], ["“exact phrase”", "these words in order"], ["has:pdf reading:unread", "properties"], ["10.1038/nature12373", "a DOI opens its source"]].map(([k, v]) => `<dt><code>${esc(k)}</code></dt><dd>${v}</dd>`).join("")}</dl>
    <p class="gs-pv-note">Search runs on this Mac. Only Online sends the words and filters to the catalogues you turned on in Settings › Search.</p>`;

  function gsField(o) {
    const loading = o.state === "loading", empty = o.state === "empty", quick = o.mode === "quick";
    const q = quick ? "prereg" : o.state === "none" ? "preregistered dance therapy" : empty ? "" : "preregistration";
    const ph = quick ? "Open a note, source, highlight, canvas or page…" : "Search notes, sources, highlights, canvases and pages…";
    const toks = quick || empty ? "" : GS_FILTERS.map((f) => `<span class="ftok ${f.neg ? "neg" : ""}" data-ftok="${f.key}"><button class="ftok-b" data-overlay="gsfilter" data-field="${f.key}" aria-label="${f.k} ${f.v}. Edit filter"><span class="k">${f.k}</span><span class="v">${f.v}</span></button><button class="ftok-x" aria-label="Remove the ${f.k} filter">${ic("x")}</button></span>`).join("");
    return `<label class="field search gs-field">${ic("search")}<span class="gs-toks">${toks}<button class="ftok more" data-gs-more hidden><span class="v">+0</span></button></span><input class="gs-input" value="${esc(q)}" placeholder="${empty && !quick ? "Search everything" : esc(ph)}" aria-label="${quick ? "Quick open" : "Search everything"}" role="combobox" aria-expanded="true" aria-autocomplete="list">${loading ? `<span class="spin-sm" role="status" aria-label="Searching"></span>` : ""}${q && !loading ? `<button class="gs-clear" aria-label="Clear search">${ic("x")}</button>` : ""}${quick ? `<span class="kbd">⌘P</span>` : `<button class="btn btn-quiet btn-icon in-row" data-overlay="gsadd" ${tip("Add a filter")}>${ic("filter")}</button>`}</label>`;
  }
  function gsPanel(o) {
    o = { mode: "search", state: "results", scope: "all", sel: 0, place: "inline", ...o };
    const quick = o.mode === "quick", st = o.state;
    const chipN = (k) => st === "loading" ? "…" : st === "none" || st === "empty" ? "" : k === "all" ? (st === "error" ? gsTotal - GS.passages.total : gsTotal) : st === "error" && k === "passages" ? "–" : GS[k].total;
    const scopes = quick ? "" : `<div class="chiprow single gs-scopes" aria-label="Show">${GS_SCOPES.map(([k, l]) => `<button class="chip" data-scope="${k}" aria-pressed="${o.scope === k}" ${st === "error" && k === "passages" ? `data-tip="Unavailable while the full-text index rebuilds"` : ""}>${l} <span class="n">${chipN(k)}</span></button>`).join("")}<button class="chip more" data-chips-more hidden>+0</button><button class="chip filters-btn" data-chips-more><span class="fl">Show</span> <span class="n"></span>${ic("chev-down", "sm")}</button></div>`;
    const where = quick ? "" : `<div class="seg gs-where" role="radiogroup" aria-label="Search in" data-x><button class="seg-btn" aria-pressed="${st !== "online"}" data-gs-where="library" ${tip("Your library (⇥)")}>Library</button><button class="seg-btn" aria-pressed="${st === "online"}" data-gs-where="online" ${tip("Scholarly catalogues and web engines (⇥)")}>Online</button></div>`;
    let list = "", prev = "", single = false;
    if (quick) {
      let n = 0;
      list = `<div class="gs-group"><div class="gs-gh"><span>Sources</span></div>${[[SRC[0], "[[Prereg]]istration and the shrinking effect: evidence from 412 psychology studies"], [SRC[6], "Why vague [[prereg]]istrations behave like no plan at all"], [SRC[4], "Supplementary_Materials_S1-S14_Okafor_et_al_2023_[[prereg]]istration_deviations…"]].map(([s, t]) => `<div class="gs-hit ${n === o.sel ? "sel" : ""}" role="option" aria-selected="${n++ === o.sel}" data-hit="sources:0"><span class="gs-lead">${badge(s.kind)}</span><div class="gs-main"><div class="gs-t"><span class="gs-title">${mk(esc(t))}</span></div><div class="gs-m">${esc(auShort(s.au))} · ${s.year}</div></div></div>`).join("")}</div>
        <div class="gs-group"><div class="gs-gh"><span>Notes and pages</span></div>${[["note", "Chapter 2 draft: why [[prereg]]istered effects shrink", "Note · edited yesterday"], ["folder", "Chapter 2: why [[prereg]]istered effects shrink", "Collection · 34 sources"]].map(([k, t, m]) => `<div class="gs-hit ${n === o.sel ? "sel" : ""}" role="option" aria-selected="${n++ === o.sel}" data-hit="notes:0"><span class="gs-lead">${badge(k)}</span><div class="gs-main"><div class="gs-t"><span class="gs-title">${mk(esc(t))}</span></div><div class="gs-m">${m}</div></div></div>`).join("")}</div>
        <div class="gs-group"><div class="gs-gh"><span>Commands</span></div><div class="gs-hit ${n === o.sel ? "sel" : ""}" role="option" aria-selected="${n++ === o.sel}" data-hit="cmd"><span class="gs-lead"><span class="gs-ico">${ic("search")}</span></span><div class="gs-main"><div class="gs-t"><span class="gs-title">Search everything for “prereg”</span><span class="gs-where kbd">⌘⇧F</span></div></div></div></div>`;
      single = true;
    } else if (st === "empty") {
      list = gsEmptyField(o.sel); prev = GS_SYNTAX;
    } else if (st === "loading") {
      list = ["Sources", "Passages", "Highlights"].map((g, gi) => `<div class="gs-group"><div class="gs-gh"><span>${g}</span><span class="n">Searching…</span></div>${[0, 1].slice(0, gi === 2 ? 1 : 2).map(() => `<div class="skel gs-skel"><i class="b"></i><div class="l"><i style="width:68%"></i><i style="width:40%"></i></div></div>`).join("")}</div>`).join("");
      prev = `<div class="gs-pv-skel" aria-hidden="true"><div class="skel"><i class="b"></i><div class="l"><i style="width:80%"></i><i style="width:50%"></i></div></div><i style="width:90%"></i><i style="width:72%"></i><i style="width:84%"></i></div>`;
    } else if (st === "none") {
      single = true;
      list = `<div class="empty gs-none"><div class="tile">${ic("search", "lg")}</div><h5>Nothing matches “preregistered dance therapy”</h5><p>Three filters are on: Year 2018–2026, Collection Thesis and Tag not draft. Clearing them searches the whole library.</p><div class="wrap" style="justify-content:center"><button class="btn">Clear filters</button><button class="btn btn-quiet accent" data-gs-where="online">Search online</button></div></div>`;
    } else if (st === "online") {
      single = true;
      list = `<div class="empty gs-none"><div class="tile">${ic("web", "lg")}</div><h5>Search online for “preregistration”</h5><p>Looks for works you do not have yet in OpenAlex and Semantic Scholar. Only the words and filters are sent.</p><div class="wrap" style="justify-content:center"><button class="btn btn-primary">Search online</button><button class="btn btn-quiet" data-gs-where="library">Back to library</button></div></div>`;
    } else {
      const err = st === "error";
      const banner = err ? `<div class="banner warn gs-banner" role="status">${ic("warn")}<div class="bt"><b>Passages are unavailable while the full-text index rebuilds</b><span>62% done. Titles, notes, highlights and databases still match.</span></div><button class="btn btn-sm">Retry</button></div>` : "";
      list = banner + gsGroups(err && o.scope === "passages" ? "all" : o.scope, o.sel, err ? ["passages"] : []);
      const keys = []; (o.scope === "all" ? GS_ORDER : [o.scope]).filter((k) => !(err && k === "passages")).forEach((k) => GS[k].hits.slice(0, o.scope === "all" ? GS_LIMIT[k] : 8).forEach((_, i) => keys.push(`${k}:${i}`)));
      prev = gsPreview(keys[o.sel] || keys[0]);
    }
    const keysHint = quick
      ? `<span><kbd>↩</kbd> open</span><span class="k2"><kbd>⌥↩</kbd> beside</span><span class="k3"><kbd>⌘↩</kbd> open as tab</span>`
      : `<span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↩</kbd> open</span><span class="k2"><kbd>⌘↩</kbd> beside</span><span class="k3"><kbd>⇥</kbd> ${st === "online" ? "library" : "online"}</span><span class="k3"><kbd>⌘Y</kbd> Quick Look</span>`;
    return `<div class="gs ${quick ? "quick" : ""} ${o.place} ${single || quick ? "single" : ""}" data-gs data-mode="${o.mode}" data-state="${st}" data-scope="${o.scope}" data-sel="${o.sel}" data-place="${o.place}" role="dialog" aria-label="${quick ? "Quick open" : "Search everything"}">
      <div class="gs-head">${gsField(o)}${where}${scopes}</div>
      <div class="gs-body"><div class="gs-list" role="listbox" aria-label="Results" tabindex="-1">${list}</div>${single || quick ? "" : `<aside class="gs-prev" aria-label="Preview">${prev}</aside>`}</div>
      <div class="gs-foot"><span class="gs-keys">${keysHint}</span><span class="push"></span>${quick ? "" : `<button class="btn btn-quiet btn-sm">Open in tab<span class="kbd">⌘⇧↩</span></button>`}</div>
    </div>`;
  }
  function gsRefresh(p, patch) {
    const o = { mode: p.dataset.mode, state: p.dataset.state, scope: p.dataset.scope, sel: +p.dataset.sel, place: p.dataset.place, ...patch };
    const focused = p.contains(document.activeElement) && document.activeElement.matches(".gs-input");
    const tmp = document.createElement("div");
    tmp.innerHTML = gsPanel(o);
    const np = tmp.firstElementChild;
    p.replaceWith(np);
    wire(np);
    if (focused) { const inp = $(".gs-input", np); inp.focus({ preventScroll: true }); inp.setSelectionRange(inp.value.length, inp.value.length); }
    return np;
  }
  // Filter tokens give way to a "+N" token, then to one "N filters" token, so the typed words
  // keep at least 120px at any pane width.
  function fitTokens(field) {
    const toks = $$(".ftok:not(.more)", field), more = $(".ftok.more", field), inp = $(".gs-input", field);
    if (!more) return;
    toks.forEach((t) => t.classList.remove("is-collapsed"));
    more.hidden = true;
    if (!toks.length) return;
    const ok = () => inp.getBoundingClientRect().width >= 120;
    if (ok()) return;
    more.hidden = false;
    for (let i = toks.length - 1; i >= 0; i--) {
      toks[i].classList.add("is-collapsed");
      const n = toks.filter((t) => t.classList.contains("is-collapsed")).length;
      $(".v", more).textContent = n === toks.length ? `${n} filters` : `+${n}`;
      more.setAttribute("aria-label", `${n} more filters`);
      if (ok()) break;
    }
  }
  function gsSelect(p, idx) {
    const hits = $$(".gs-hit", p);
    if (!hits.length) return;
    const n = Math.max(0, Math.min(hits.length - 1, idx));
    hits.forEach((h, j) => { h.classList.toggle("sel", j === n); h.setAttribute("aria-selected", j === n); });
    p.dataset.sel = n;
    const inp = $(".gs-input", p); if (hits[n].id) inp.setAttribute("aria-activedescendant", hits[n].id);
    hits[n].scrollIntoView({ block: "nearest" });
    const pv = $(".gs-prev", p);
    if (pv && p.dataset.state !== "empty" && p.dataset.state !== "loading") pv.innerHTML = gsPreview(hits[n].dataset.hit);
  }
  document.addEventListener("keydown", (e) => {
    const inp = e.target.closest && e.target.closest(".gs-input");
    if (!inp) return;
    const p = inp.closest("[data-gs]");
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); gsSelect(p, +p.dataset.sel + (e.key === "ArrowDown" ? 1 : -1)); }
    else if (e.key === "Enter") { e.preventDefault(); const s = $(".gs-hit.sel", p); if (s) { s.classList.add("is-opening"); setTimeout(() => s.classList.remove("is-opening"), 260); } }
    else if (e.key === "Tab" && p.dataset.mode === "search") { e.preventDefault(); gsRefresh(p, { state: p.dataset.state === "online" ? "results" : "online", sel: 0 }); }
    else if (e.key === "Backspace" && !inp.value) { const t = $$(".ftok:not(.more)", p).pop(); if (t) { t.remove(); fitTokens($(".gs-field", p)); } }
  });
  document.addEventListener("click", (e) => {
    const p = e.target.closest("[data-gs]");
    if (!p) return;
    const hit = e.target.closest(".gs-hit");
    if (hit && !e.target.closest("button")) { gsSelect(p, $$(".gs-hit", p).indexOf(hit)); return; }
    const sc = e.target.closest("[data-gs-scope]");
    if (sc) { gsRefresh(p, { scope: sc.dataset.gsScope, sel: 0 }); return; }
    const wh = e.target.closest("[data-gs-where]");
    if (wh) { gsRefresh(p, { state: wh.dataset.gsWhere === "online" ? "online" : "results", sel: 0 }); return; }
    const x = e.target.closest(".ftok-x");
    if (x) { e.preventDefault(); x.closest(".ftok").remove(); fitTokens($(".gs-field", p)); return; }
    const cl = e.target.closest(".gs-clear");
    if (cl) { e.preventDefault(); gsRefresh(p, { state: "empty", sel: 0 }); }
  });
  // Scenario switchers above a panel (Components and Screens).
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-gs-set]");
    if (!b) return;
    const host = b.closest(".gs-demo"), p = $("[data-gs]", host);
    $$(`[data-gs-set="${b.dataset.gsSet}"]`, host).forEach((x) => x.setAttribute("aria-pressed", x === b));
    const patch = { [b.dataset.gsSet]: b.dataset.v, sel: 0 };
    if (b.dataset.gsSet === "mode") patch.state = b.dataset.v === "quick" ? "results" : $(`[data-gs-set="state"][aria-pressed="true"]`, host).dataset.v;
    if (b.dataset.gsSet === "state") patch.mode = "search";
    if (patch.mode === "search") $$(`[data-gs-set="mode"]`, host).forEach((x) => x.setAttribute("aria-pressed", x.dataset.v === "search"));
    gsRefresh(p, patch);
  });
  const gsSwitch = () => `<div class="wrap gs-switch"><div class="seg" role="radiogroup" aria-label="Surface" data-x>${[["search", "Search everything ⌘⇧F"], ["quick", "Quick open ⌘P"]].map(([v, l], i) => `<button class="seg-btn" data-gs-set="mode" data-v="${v}" aria-pressed="${i === 0}">${l}</button>`).join("")}</div>
    <div class="seg" role="radiogroup" aria-label="State" data-x>${[["results", "Results"], ["empty", "Empty field"], ["loading", "Loading"], ["none", "No results"], ["error", "Error"]].map(([v, l], i) => `<button class="seg-btn" data-gs-set="state" data-v="${v}" aria-pressed="${i === 0}">${l}</button>`).join("")}</div></div>`;

  /* ───────────── Composite screens ───────────── */
  function viewScreens() {
    const wsel = `<span class="popup"><select data-win aria-label="Window width">${[1024, 1280, 1440].map((w) => `<option value="${w}" ${state.win === w ? "selected" : ""}>${w}px window</option>`).join("")}</select>${ic("chev-down")}</span>`;
    const win = (body, title, h) => `<div class="win shell-win" ${layoutAttrs()} style="height:${h || 760}px"><div class="win-tb"><span class="lights"><i></i><i></i><i></i></span><span class="t2 trunc" style="font-size:var(--kx-font-size-small);flex:1;text-align:center;margin-right:52px">${esc(title)}</span></div><div class="win-body">${composeWin(body)}</div></div>`;
    const s1 = win(`${sidebar({ sel: "All sources" })}<div class="content">${tabStrip()}<div class="page" style="display:flex;flex-direction:column;flex:1 1 auto;min-height:0">${libraryHeader()}<div class="scroll">${rows(SRC, { sel: 0 })}</div>${statusbar()}</div></div>`, "Key — Personal");
    const s2 = win(`${sidebar({ sel: "Chapter 2: why preregistered effects shrink" })}<div class="content">${tabStrip()}<div class="scroll page"><div class="page-in">
        <div class="crumbs">${badge("pdf", "sm")}<span>Journal article</span><span>·</span><span>Thesis › Chapter 2</span></div>
        <h1>${esc(SRC[0].title)}</h1>
        <div class="by"><a href="#" data-overlay="entity">Amara Okafor</a>, <a href="#" data-overlay="entity">Lukas Brenner</a> and <a href="#" data-overlay="entity">Mei Tanaka</a></div>
        <div class="t2" style="font-size:var(--kx-font-size-small)">Journal of Open Research Practice · 2023 · cited by 41</div>
        <div class="page-acts" style="margin-top:12px"><button class="btn btn-quiet accent">${ic("palette")}<span>Add icon</span></button><button class="btn btn-quiet accent">${ic("plus")}<span>Add a property</span></button><button class="btn btn-quiet">${ic("quote")}<span>Copy citation</span></button><button class="btn btn-quiet" data-overlay="rowmenu">${ic("more")}<span class="sr">More</span></button></div>
        <p class="abstract">We compared effect sizes in 412 preregistered and non-preregistered studies published between 2012 and 2021. Preregistered studies reported effects about half as large, and the gap was widest where analysis plans were most specific.</p>
        <div class="filecard">${badge("pdf")}<div class="trunc"><div class="trunc">Okafor et al. - 2023 - Preregistration and the shrinking effect.pdf</div><div class="t2" style="font-size:var(--kx-font-size-small)">18 pages · 2.4 MB · 12 highlights</div></div><button class="btn">Open PDF</button></div>
        <h2>Highlights</h2>
        <div class="hl" style="--hc:#f5d74a"><q>Preregistered studies reported effects about half as large, and the gap was widest where analysis plans were most specific.</q><div class="t2">Page 1 · Results</div></div>
        <div class="hl" style="--hc:#8fd18a"><q>Whether this changes the results that reach print is an empirical question.</q><div class="t2">Page 2 · Introduction · 1 note</div></div>
        <div class="hl" style="--hc:#9ec5ff"><q>Two coders rated the specificity of each plan on a five-point scale, covering hypotheses, exclusions, model and outcome.</q><div class="t2">Page 3 · Method</div></div>
      </div></div></div><div style="width:320px;flex:none;border-left:0.5px solid var(--kx-line-strong);overflow:auto;container:pane/inline-size">${inspector()}</div>`, "Preregistration and the shrinking effect");
    const s3 = win(`${sidebar({ sel: "Coding sheet: 2026 replication" })}<div class="content">${tabStrip()}<div class="split" id="db-split" style="flex:1 1 auto;min-height:0">
        <div class="sp" style="flex:1 1 0;position:relative"><div class="sp-h"><span class="h">Preregistration and the shrinking effect.pdf</span><span class="t2 tnum" style="font-size:var(--kx-font-size-small)">1 / 18</span></div>
          <div class="pdfpane"><div class="pdfpage"><div class="j"><span>JOURNAL OF OPEN RESEARCH PRACTICE</span><span>Vol. 12 · 2023</span></div><h6>Preregistration and the shrinking effect: evidence from 412 psychology studies</h6><p style="font-style:italic">Amara Okafor, Lukas Brenner and Mei Tanaka</p><p>Preregistration answers this by fixing the analysis before the data are seen. Registered reports go further and decide publication on the plan alone. <mark>Whether this changes the results that reach print is an empirical question.</mark> Earlier comparisons were small or limited to one journal, and many preregistrations left room for flexibility themselves.</p><p>Here we compare 412 studies, matched on topic, design and journal, of which 206 were preregistered. We ask whether preregistered studies report smaller effects, and whether the difference depends on how specific the plan was.</p><p>We searched six journals for studies published between 2012 and 2021 that reported a focal test of a between-subjects effect. Each preregistered study was matched to a non-preregistered study on subfield, design and year.</p></div></div>
          <div class="capsule" role="toolbar" aria-label="PDF tools"><button class="btn btn-quiet btn-icon" ${tip("Sidebar")}>${ic("sidebar")}</button><span class="sep"></span><button class="btn btn-quiet btn-icon" aria-pressed="true" ${tip("Highlight")}>${ic("highlight")}</button><button class="btn btn-quiet btn-icon" ${tip("Note")}>${ic("note")}</button><span class="sep"></span><button class="btn btn-quiet btn-icon" ${tip("Search in PDF")}>${ic("search")}</button></div></div>
        <div class="divider" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize split"></div>
        <div class="sp focused" id="db-pane" style="flex:0 0 auto">${dbToolbar()}${table({ sel: 1 })}</div>
      </div></div>`, "Coding sheet: 2026 replication");
    const s4 = settingsWindow();
    const s5 = win(`${sidebar({ sel: "All sources" }).replace('<nav class="sb"', '<nav class="sb" inert')}<div class="content" inert>${tabStrip()}<div class="page" style="display:flex;flex-direction:column;flex:1 1 auto;min-height:0">${libraryHeader()}<div class="scroll">${rows(SRC, { sel: 0 })}</div>${statusbar()}</div></div><div class="gs-scrim"></div><div class="gs-float-wrap">${gsPanel({ place: "float" })}</div>`, "Key — Personal");
    const cap = (h, p, extra = "") => `<div class="screen-cap"><h2>${h}</h2><p>${p}</p>${extra}</div>`;
    return `<div style="max-width:1460px;margin:0 auto" class="x-content" id="screens">
      <div class="wrap"><span class="x-label">Screens render at</span>${wsel}<span class="x-label">in the <b>${esc((LAYOUTS[state.layout] ?? LAYOUTS.classic).name)}</b> layout (the Layout control above), and narrow with the browser window when it is smaller.</span></div>
      <section class="screen">${cap("Library list", "All 325 sources, scope tabs, facets and the status bar. Rows use the direction's selection and density.")}${s1}</section>
      <section class="screen gs-demo" id="search-screen">${cap("Search everything", "⌘⇧F over the library. Scopes with counts, filter tokens, results grouped by kind, a preview of the selected result. Use ↑ ↓ in the field.", gsSwitch())}${s5}</section>
      <section class="screen">${cap("Source page with inspector", "Item page at the reading measure with highlights; inspector at 320px. Page actions read as enabled.")}${s2}</section>
      <section class="screen">${cap("Database in a narrow split", `PDF beside the coding sheet. The sheet pane follows the global pane width (now <b id="db-w" class="tnum"></b>): toolbar collapses, view tabs overflow, columns hide by priority.`, `<div class="seg" data-x>${PRESETS.map(([l, f]) => `<button class="seg-btn" data-preset="${f}" aria-pressed="${Math.round(CONTENT_W * f) === state.pane}">${l}</button>`).join("")}</div>`)}${s3}</section>
      <section class="screen">${cap("Settings", "System Settings structure: source list, grouped rows, values trailing. One disabled row shows why it is disabled.")}${s4}</section>
    </div>`;
  }
  function settingsWindow() {
    const cats = [["gear", "General"], ["palette", "Appearance"], ["quote", "Library and citations", 1], ["sync", "Zotero and EndNote"], ["key", "Services and API keys"], ["sparkle", "Agent"], ["terminal", "Command line"], ["link", "Local API"], ["plug", "Plugins"], ["keyboard", "Keyboard shortcuts"]];
    return `<div class="win settings" style="height:720px"><div class="win-tb"><span class="lights"><i></i><i></i><i></i></span><span class="t2" style="font-size:var(--kx-font-size-small);flex:1;text-align:center;margin-right:52px">Settings</span></div><div class="win-body">
      <nav class="sb" aria-label="Settings"><label class="field search" style="margin-bottom:8px">${ic("search")}<input placeholder="Search settings" aria-label="Search settings"></label>${cats.map(([i, l, s]) => `<button class="sb-i ${s ? "sel" : ""}">${ic(i)}<span class="lbl">${l}</span></button>`).join("")}</nav>
      <div class="content"><div class="scroll page"><div class="form">
        <h1>Library and citations</h1>
        <div class="grp-h">Citations</div>
        <div class="grp">
          <div class="grp-r"><div class="lb">Citation style<small>Used for Copy citation and new documents.</small></div><div class="ctl"><span class="popup"><select aria-label="Citation style"><option>APA 7th edition</option><option>Chicago author-date</option></select>${ic("chev-down")}</span></div></div>
          <div class="grp-r"><div class="lb">Language</div><div class="ctl"><span class="popup"><select aria-label="Citation language"><option>English (UK)</option><option>English (US)</option><option>Deutsch</option></select>${ic("chev-down")}</span></div></div>
          <div class="grp-r"><div class="lb">Include page numbers when quoting</div><div class="ctl"><label class="switch"><input type="checkbox" role="switch" checked aria-label="Include page numbers"></label></div></div>
        </div>
        <div class="grp-h">Metadata lookup</div>
        <div class="grp">
          <div class="grp-r"><div class="lb">Contact email for OpenAlex<small>Sent with lookups so OpenAlex can reach you about heavy use.</small></div><div class="ctl"><label class="field"><input placeholder="name@university.example" aria-label="Contact email for OpenAlex"></label></div></div>
          <div class="grp-r"><div class="lb">Look up references of new PDFs</div><div class="ctl"><label class="switch"><input type="checkbox" role="switch" checked aria-label="Look up references"></label></div></div>
          <div class="grp-r"><div class="lb">Recent items in Home</div><div class="ctl"><div class="stepper"><label class="field" style="width:64px"><input value="20" aria-label="Recent items" inputmode="numeric"></label><span class="stepper-btns"><button data-step="1" aria-label="Increase">${ic("chev-up")}</button><button data-step="-1" aria-label="Decrease">${ic("chev-down")}</button></span></div></div></div>
          <div class="grp-r"><div class="lb">Tags for new sources</div><div class="ctl" style="flex:0 1 280px"><label class="field tokens" style="width:100%"><span class="tok"><span>to read</span><button aria-label="Remove to read" tabindex="-1">${ic("x")}</button></span><input placeholder="Add tag" aria-label="Tags for new sources"></label></div></div>
        </div>
        <div class="grp-h">Zotero</div>
        <div class="grp">
          <div class="grp-r is-disabled"><div class="lb">Two-way sync<small>Install the Key plugin in Zotero to turn this on.</small></div><div class="ctl"><label class="switch is-disabled"><input type="checkbox" role="switch" disabled aria-label="Two-way sync"></label></div></div>
          <div class="grp-r"><div class="lb">Zotero plugin</div><div class="ctl"><button class="btn">Install in Zotero…</button></div></div>
          <div class="grp-r"><div class="lb">Plugins</div><div class="ctl"><span class="val">On ${ic("chev-right", "sm")}</span></div></div>
        </div>
        <p class="grp-note">Key keeps your library in this workspace folder. Nothing here leaves your Mac except OpenAlex lookups.</p>
      </div></div></div></div></div>`;
  }
  function layoutDbSplit() {
    const pane = $("#db-pane"); if (!pane) return;
    const split = $("#db-split");
    const max = split.getBoundingClientRect().width - 220;
    const w = Math.max(200, Math.min(state.pane, max));
    pane.style.width = `${w}px`;
    const out = $("#db-w"); if (out) out.textContent = `${Math.round(w)}px`;
  }

  /* ───────────── Compare ───────────── */
  function compareBoard() {
    return `${pane("Library", libraryHeader({ chips: false }) + rows(SRC.slice(0, 5), { sel: 0 }), { full: true })}
      ${pane("Controls", `<div class="pad stack">
        <div class="frm"><label>Contact email</label><label class="field"><input placeholder="name@university.example" aria-label="Contact email"></label>
        <label>Search</label><label class="field search">${ic("search")}<input value="preregistration" aria-label="Search"></label>
        <label>Citation style</label><span class="popup"><select aria-label="Citation style"><option>APA 7th edition</option></select>${ic("chev-down")}</span>
        <label>Disabled</label><label class="field is-disabled"><input disabled placeholder="Install the Zotero plugin first" aria-label="Disabled"></label>
        <span></span><label class="switch full"><input type="checkbox" role="switch" checked>Include page numbers</label></div>
        <div class="wrap" style="justify-content:flex-end"><button class="btn btn-quiet accent">Add icon</button><button class="btn">Cancel</button><button class="btn btn-primary">Add source</button></div>
        <div class="banner" role="alert">${ic("warn")}<div class="bt"><b>Could not reach OpenAlex</b><span>46 of 73 references matched.</span></div><button class="btn btn-sm">Retry</button></div></div>`, { full: true })}
      <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px">${pane("Sidebar", sidebar({ sel: "All sources" }).replace(/<div class="sb-h">Databases[\s\S]*<\/nav>/, "</nav>"), { full: true })}${pane("Menu", `<div style="padding:12px;background:var(--kx-bg-sunken)"><div class="ov open" style="position:relative">${menuEl([{ label: "Open", sc: "↩" }, { label: "Open in split", icon: "split" }, "-", { label: "Copy citation", icon: "quote", sc: "⇧⌘C" }, { label: "Add tags…", icon: "tag" }, "-", { label: "Move to Trash", icon: "trash", danger: true }]).outerHTML}</div></div>`, { full: true })}</div>`;
  }
  function viewCompare() {
    const sel = (k) => `<span class="popup"><select data-cmp="${k}" aria-label="Direction">${Object.values(KX.directions).map((d) => `<option value="${d.id}" ${state[k] === d.id ? "selected" : ""}>${d.id} · ${d.name}</option>`).join("")}</select>${ic("chev-down")}</span>`;
    return `<div class="compare" style="max-width:1600px;margin:0 auto">
      ${["cmpL", "cmpR"].map((k) => `<div class="cmp stage" data-cmp-stage="${k}"><div class="cmp-h"><b>${state[k]} · ${esc(KX.directions[state[k]].name)}</b><span class="t2" style="font-size:var(--kx-font-size-small)">${mode()}</span>${sel(k)}</div><div class="cmp-body">${compareBoard()}</div></div>`).join("")}
    </div>`;
  }

  /* ───────────── Playground ───────────── */
  function initPlayground() {
    const pg = $("#pg"); if (!pg) return;
    const anchor = $("#pg-anchor"), read = $("#pg-read");
    let kind = "menu", entry = null;
    const bound = () => { const r = pg.getBoundingClientRect(); return { left: r.left + 8, top: r.top + 8, right: r.right - 8, bottom: r.bottom - 8 }; };
    const build = () => {
      if (kind === "menu") return { el: menuEl([{ label: "Open", sc: "↩" }, { label: "Open in new tab", sc: "⌘↩" }, { label: "Open in split", icon: "split" }, "-", { label: "Copy citation", icon: "quote", sc: "⇧⌘C" }, { label: "Add to collection", icon: "folder" }, { label: "Add tags…", icon: "tag" }, "-", { label: "Move to Trash", icon: "trash", danger: true }]), side: "bottom", align: "start" };
      if (kind === "dropdown") return { el: menuEl([{ label: "Date added", check: true }, { label: "Title" }, { label: "First author" }, { label: "Year" }, { label: "Journal" }]), side: "bottom", align: "start" };
      if (kind === "tooltip") { const el = document.createElement("div"); el.className = "tooltip"; el.textContent = "Show inspector (⌥⌘I)"; return { el, side: "top", align: "center" }; }
      if (kind === "picker") return { el: citePicker(), side: "bottom", align: "start" };
      if (kind === "filter") return overlayFor("filter", anchor);
      return overlayFor("entity", { textContent: "Amara Okafor", closest: () => null });
    };
    const open = () => {
      Overlay.closeAll();
      const spec = build();
      entry = Overlay.open(anchor, spec.el, { side: spec.side, align: spec.align, bound, focus: false, closeWhenHidden: false, tooltip: kind === "tooltip", nested: false,
        onPlace: (p) => { read.textContent = `${p.side}${p.flipped ? " (flipped)" : ""} · align ${p.alignFlipped ? "flipped" : (spec.align || "start")} · shift ${p.shift}px · max height ${p.maxH}px`; },
        onClose: () => { entry = null; } });
    };
    $("#pg-kind").addEventListener("click", (e) => { const b = e.target.closest("[data-pg]"); if (!b) return; $$("[data-pg]").forEach((x) => x.setAttribute("aria-pressed", x === b)); kind = b.dataset.pg; open(); });
    let d = null;
    anchor.addEventListener("pointerdown", (e) => { d = { x: e.clientX, y: e.clientY, l: anchor.offsetLeft, t: anchor.offsetTop, moved: false }; anchor.setPointerCapture(e.pointerId); e.stopPropagation(); });
    anchor.addEventListener("pointermove", (e) => {
      if (!d) return;
      const nx = d.l + e.clientX - d.x, ny = d.t + e.clientY - d.y;
      if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
      anchor.style.left = `${Math.max(8, Math.min(pg.clientWidth - anchor.offsetWidth - 8, nx))}px`;
      anchor.style.top = `${Math.max(8, Math.min(pg.clientHeight - anchor.offsetHeight - 8, ny))}px`;
    });
    anchor.addEventListener("pointerup", () => { if (d && !d.moved && !entry) open(); d = null; });
    anchor.addEventListener("keydown", (e) => {
      const k = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] }[e.key];
      if (k && e.target === anchor && !(Overlay.top() && Overlay.top().el.contains(document.activeElement))) {
        e.preventDefault(); e.stopPropagation();
        anchor.style.left = `${Math.max(8, Math.min(pg.clientWidth - anchor.offsetWidth - 8, anchor.offsetLeft + k[0]))}px`;
        anchor.style.top = `${Math.max(8, Math.min(pg.clientHeight - anchor.offsetHeight - 8, anchor.offsetTop + k[1]))}px`;
      }
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); entry ? Overlay.closeAll() : open(); }
    }, true);
    // Keep the playground overlay open while the anchor is dragged.
    pg.addEventListener("pointerdown", (e) => e.stopPropagation());
    setTimeout(open, 80);
  }
  function initSplit(split) {
    if (!split) return;
    const div = $(".divider", split), left = $(".sp", split);
    let s = null;
    div.addEventListener("pointerdown", (e) => { s = { x: e.clientX, w: left.getBoundingClientRect().width }; div.setPointerCapture(e.pointerId); });
    div.addEventListener("pointermove", (e) => { if (!s) return; const total = split.getBoundingClientRect().width; left.style.flex = `0 0 ${Math.max(200, Math.min(total - 200, s.w + e.clientX - s.x))}px`; });
    div.addEventListener("pointerup", () => { s = null; });
    div.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); const w = left.getBoundingClientRect().width + (e.key === "ArrowRight" ? 24 : -24); left.style.flex = `0 0 ${Math.max(200, w)}px`; } });
  }

  /* ───────────── Render ───────────── */
  function render(resetScroll) {
    Overlay.closeAll();
    ro.disconnect();
    const t = applyStage(document.body, state.dir);
    document.documentElement.style.setProperty("--pane-w", `${state.pane}px`);
    document.documentElement.style.setProperty("--win-w", `${state.win}px`);
    document.documentElement.style.background = t.c["bg-sunken"];
    document.documentElement.style.colorScheme = mode();
    renderTop(t);
    const v = $("#view");
    v.innerHTML = state.view === "components" ? viewComponents(t) : state.view === "screens" ? viewScreens() : state.view === "compare" ? viewCompare() : viewOverview(t);
    $$("[data-cmp-stage]").forEach((el) => applyStage(el, state[el.dataset.cmpStage]));
    $$("input.mixed").forEach((i) => { i.indeterminate = true; });
    wire(document);
    initPlayground();
    initSplit($("#demo-split"));
    layoutDbSplit();
    setPane(state.pane);
    document.title = `Key design explorer · ${state.dir} ${KX.directions[state.dir].name}`;
    if (resetScroll) window.scrollTo(0, 0);
    save();
  }
  document.addEventListener("click", (e) => {
    const j = e.target.closest("[data-jump]");
    if (j) { e.preventDefault(); const el = document.getElementById(j.dataset.jump); if (el) { el.scrollIntoView({ block: "start" }); history.replaceState(null, "", location.hash); } }
  });
  window.addEventListener("resize", layoutDbSplit);
  window.KXExplorer = { state, render, place, resolve, ratio, contrastRows, toHex };
  render();
})();
