// Page-side geometry and style probes for the UX harness. This file is evaluated inside a
// renderer (the shell, a reader view, the Settings window) and defines `window.__ux`. It only
// reads the DOM: it never changes the page except to focus a control for the focus check
// (and it restores the previous focus afterwards).
(() => {
  if (window.__ux) return;

  const px = (v) => parseFloat(v) || 0;
  const visible = (el) => {
    if (!(el instanceof Element)) return false;
    // Content of a closed <details>, display:none ancestors, content-visibility: hidden.
    if (el.checkVisibility && !el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true })) return false;
    const closed = el.closest("details:not([open])");
    if (closed && !el.closest("summary")) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.display === "none" || px(s.opacity) === 0) return false;
    // Inside the viewport at all.
    return r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  };
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const cls = (el) => (typeof el.className === "string" ? el.className : el.getAttribute("class") || "").trim().split(/\s+/).filter(Boolean).slice(0, 3).join(".");
  /** A short, stable-ish description of an element for the report. */
  const describe = (el) => {
    if (!el) return null;
    const parts = [];
    let node = el;
    for (let i = 0; node && node !== document.body && i < 3; i++, node = node.parentElement) {
      const c = cls(node);
      const id = node.id ? `#${node.id}` : "";
      parts.unshift(`${node.tagName.toLowerCase()}${id}${c ? `.${c}` : ""}`);
    }
    const label = el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("placeholder") || (el.innerText || el.value || "").trim().slice(0, 40);
    return { path: parts.join(" > "), label: label || null, rect: rect(el) };
  };
  const within = (root) => (el) => !root || root.contains(el);

  // ── Colour maths ──
  const parseColor = (str) => {
    if (!str) return null;
    const m = str.match(/rgba?\(([^)]+)\)/);
    if (m) {
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    }
    // Anything else (oklch(), color(), color-mix() results): let the canvas rasterise it.
    const c = (parseColor.ctx ||= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true }));
    c.clearRect(0, 0, 1, 1);
    c.fillStyle = "rgba(0,0,0,0)";
    c.fillStyle = str;
    c.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
    return { r, g, b, a: a / 255 };
  };
  const over = (top, bottom) => {
    const a = top.a + bottom.a * (1 - top.a);
    if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: (top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / a,
      g: (top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / a,
      b: (top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / a,
      a,
    };
  };
  const lum = (c) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const contrast = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100;
  };
  const isDark = () => document.documentElement.dataset.theme === "dark" || (document.documentElement.dataset.theme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  /** The colour actually behind an element: its ancestors' backgrounds composited, over the
   *  window colour. Translucent sidebars are composited over the backdrop macOS would give. */
  const backdropOf = (el, includeSelf) => {
    const stack = [];
    for (let n = includeSelf ? el : el.parentElement; n; n = n.parentElement) {
      const c = parseColor(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0) {
        stack.push(c);
        if (c.a >= 1) break;
      }
    }
    let base = isDark() ? { r: 30, g: 30, b: 32, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
    for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base);
    return base;
  };
  const effOpacity = (el) => {
    let o = 1;
    for (let n = el; n; n = n.parentElement) o *= px(getComputedStyle(n).opacity) || (getComputedStyle(n).opacity === "0" ? 0 : 1);
    return Math.round(o * 100) / 100;
  };
  const hex = (c) => (c ? `#${[c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}${c.a < 1 ? Math.round(c.a * 255).toString(16).padStart(2, "0") : ""}` : null);

  // ── Layout checks ──
  const INTERACTIVE = "button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=combobox], [contenteditable=true]";
  const TOOLBARS = "[role=toolbar], .kui-toolbar, .kx-toolbar, .kx-page-actions, .kx-controls, .kx-controls-end, .kx-library-head, .kx-view-head, .kx-page-head, header, .key-tab-strip, [data-group-strip], .kx-db-toolbar, .kx-facets, .kx-reader-toolbar, .pdf-toolbar";
  const PILLS = "[class*=chip], [class*=pill], [class*=facet], [class*=tags], [class*=badges], .key-filter-chips";

  /** Children of a flex/grid row that sit on more than one line. */
  const lines = (el) => {
    const kids = [...el.children].filter(visible);
    if (kids.length < 2) return 1;
    // A child on a new line sits wholly below another; a short action beside a two-line title
    // block (top-aligned) shares its line.
    const rows = [];
    for (const k of kids) {
      const r = k.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      const row = rows.find((t) => Math.abs(t.mid - mid) < Math.max(6, r.height / 2) || (r.top < t.bottom - 2 && r.bottom > t.top + 2));
      if (row) (row.top = Math.min(row.top, r.top)), (row.bottom = Math.max(row.bottom, r.bottom));
      else rows.push({ mid, top: r.top, bottom: r.bottom });
    }
    return rows.length;
  };

  function layout(rootSel) {
    const root = rootSel ? document.querySelector(rootSel) : document.body;
    if (!root) return { error: `no root ${rootSel}` };
    const inRoot = within(root);
    const rootRect = root.getBoundingClientRect();
    const out = { root: rootSel || "body", rootWidth: Math.round(rootRect.width), rootHeight: Math.round(rootRect.height), hScroll: [], clipped: [], overlaps: [], toolbarWrap: [], pillWrap: [], squeezed: [], outside: [] };

    // Horizontal scroll: the page itself, and any container (not a table/list body, which may
    // legitimately scroll sideways) whose content is wider than it is.
    const se = document.scrollingElement;
    if (se && se.scrollWidth > se.clientWidth + 1) out.hScroll.push({ el: "document", by: se.scrollWidth - se.clientWidth });
    const all = [...root.querySelectorAll("*")].filter(visible);
    for (const el of all) {
      const s = getComputedStyle(el);
      if ((s.overflowX === "auto" || s.overflowX === "scroll") && el.scrollWidth > el.clientWidth + 2) {
        const tableish = el.matches("table, [role=grid], [role=table], .kx-db-scroll, .kx-list[data-layout=table], .key-user-database > .kx-list, .kx-table, .kx-table-scroll, .pdfjs-scroll, .cm-scroller, .xterm-viewport, .kx-canvas, [class*=timeline], [class*=board], [class*=calendar]") || el.querySelector(":scope > table, :scope > [role=grid]");
        // What sticks out furthest: the element to fix.
        const edge = el.getBoundingClientRect().right;
        let culprit = null, far = 0;
        const clippedInside = (c) => {
          for (let n = c.parentElement; n && n !== el; n = n.parentElement) if (getComputedStyle(n).overflowX !== "visible") return true;
          return false;
        };
        for (const c of el.querySelectorAll("*")) {
          const r = c.getBoundingClientRect();
          if (r.right - edge <= far + 0.5 || clippedInside(c)) continue;
          if (r.width && r.right - edge > far + 0.5) (far = r.right - edge), (culprit = c);
        }
        // Nothing unclipped sticks out: list what does (clipped or not) for whoever reads the
        // finding, then name the widest child.
        const texts = [];
        if (!culprit) {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const range = document.createRange();
            range.selectNodeContents(n);
            const r = range.getBoundingClientRect();
            if (r.width && r.right > edge + 1) texts.push(`text "${n.textContent.trim().slice(0, 40)}" in ${describe(n.parentElement).path} +${Math.round(r.right - edge)}`);
          }
        }
        const beyond = culprit ? [] : [...texts, ...[...el.querySelectorAll("*")].map((c) => [c, c.getBoundingClientRect()]).filter(([, r]) => r.width && r.right > edge + 1).sort((a, b) => b[1].right - a[1].right).slice(0, 5).map(([c, r]) => `${describe(c).path} +${Math.round(r.right - edge)} ${getComputedStyle(c).position}`)];
        if (!culprit) {
          const kids = [...el.children].filter((c) => c.getBoundingClientRect().width);
          const widest = kids.sort((a, b) => b.scrollWidth + b.getBoundingClientRect().left - (a.scrollWidth + a.getBoundingClientRect().left))[0];
          if (widest) culprit = widest;
        }
        out.hScroll.push({ el: describe(el), by: el.scrollWidth - el.clientWidth, intended: !!tableish, beyond, scrollLeft: Math.round(el.scrollLeft), left: culprit ? [] : [...el.querySelectorAll('*')].map((c) => [c, c.getBoundingClientRect()]).filter(([, r]) => r.width && r.left < el.getBoundingClientRect().left - 1).sort((a, b) => a[1].left - b[1].left).slice(0, 4).map(([c, r]) => `${describe(c).path} ${Math.round(r.left - el.getBoundingClientRect().left)} w${Math.round(r.width)}`), culprit: culprit ? `${describe(culprit).path ?? describe(culprit)} (${Math.round(culprit.getBoundingClientRect().width)}px)` : null });
      }
      // Content running out of a visible-overflow box into a neighbour, or a clipped box with no
      // ellipsis: text cut mid-glyph.
      const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
      // SVG text has no CSS box: its scrollWidth/clientWidth say nothing about clipping (a figure's
      // rotated or plain labels read as "spilling" while they sit inside their boxes).
      if (hasText && !(el instanceof SVGElement) && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
        const clips = s.overflowX !== "visible";
        const ellipsis = s.textOverflow === "ellipsis";
        if (clips && !ellipsis) out.clipped.push({ ...describe(el), kind: "clipped-no-ellipsis", over: el.scrollWidth - el.clientWidth });
        else if (!clips && s.whiteSpace.includes("nowrap")) out.clipped.push({ ...describe(el), kind: "spills", over: el.scrollWidth - el.clientWidth });
      }
      // Vertical clipping of a single-line control (text taller than its box).
      if (hasText && el.matches(INTERACTIVE) && el.scrollHeight > el.clientHeight + 2 && s.overflowY !== "visible" && el.clientHeight > 0 && !el.matches("textarea"))
        out.clipped.push({ ...describe(el), kind: "clipped-vertically", over: el.scrollHeight - el.clientHeight });
      // Squeezed columns: header cells and text cells under 40px wide holding words.
      if (el.matches("th, [role=columnheader], .kx-db-head-cell, .kx-th") && el.getBoundingClientRect().width < 48)
        out.squeezed.push({ ...describe(el), kind: "column", width: Math.round(el.getBoundingClientRect().width) });
      else if (hasText && el.getBoundingClientRect().width < 28 && (el.textContent || "").trim().length > 4 && s.whiteSpace !== "nowrap" && el.getBoundingClientRect().height > 3 * px(s.lineHeight || 16))
        out.squeezed.push({ ...describe(el), kind: "text", width: Math.round(el.getBoundingClientRect().width) });
    }
    // Elements that stick out of the pane (to the right) or the window.
    for (const el of all) {
      if (!el.matches(INTERACTIVE) && !el.matches("h1,h2,h3,p,span,label")) continue;
      const r = el.getBoundingClientRect();
      if (r.right > rootRect.right + 2 && r.left < rootRect.right && !el.closest("[role=menu], [role=dialog], .kx-menu, [class*=popover]")) {
        // The tightest clip on the way up (a cell clips its text, the table clips the cell).
        let cr = null;
        for (let n = el.parentElement; n && n !== root.parentElement; n = n.parentElement) {
          if (getComputedStyle(n).overflowX === "visible") continue;
          const r2 = n.getBoundingClientRect();
          if (!cr || r2.right < cr.right) cr = r2;
        }
        // Clipped by a box that itself ends inside the pane (a row's text, a table that scrolls
        // sideways): not visible past the pane, so not a finding.
        if (!cr || cr.right > rootRect.right + 2) out.outside.push({ ...describe(el), by: Math.round(r.right - rootRect.right) });
      }
    }

    // Overlapping controls.
    const stuck = (el) => {
      for (let n = el; n && n !== root; n = n.parentElement) if (getComputedStyle(n).position === "sticky") return true;
      return false;
    };
    const controls = all.filter((el) => el.matches(INTERACTIVE) && inRoot(el));
    // What is drawn of a control: its box cut by every ancestor that clips (a card scrolled
    // under a list's edge is hidden there, not painted over the button below the list).
    const drawn = (el) => {
      const r = el.getBoundingClientRect();
      let { left, top, right, bottom } = r;
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (s.overflowX === "visible" && s.overflowY === "visible") continue;
        const c = n.getBoundingClientRect();
        if (s.overflowX !== "visible") (left = Math.max(left, c.left)), (right = Math.min(right, c.right));
        if (s.overflowY !== "visible") (top = Math.max(top, c.top)), (bottom = Math.min(bottom, c.bottom));
      }
      return { left, top, right: Math.max(left, right), bottom: Math.max(top, bottom) };
    };
    const rects = controls.map(drawn);
    for (let i = 0; i < controls.length && i < 600; i++) {
      for (let j = i + 1; j < controls.length && j < 600; j++) {
        const a = controls[i], b = controls[j];
        if (a.contains(b) || b.contains(a)) continue;
        // A sticky footer or header that content scrolls under is not an overlap.
        if (stuck(a) || stuck(b)) continue;
        const ra = rects[i], rb = rects[j];
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w > 3 && h > 3) {
          // Only if both are actually painted there (one is not under a sticky header etc.).
          const cx = Math.max(ra.left, rb.left) + w / 2, cy = Math.max(ra.top, rb.top) + h / 2;
          const top = document.elementFromPoint(cx, cy);
          const hitA = top && (a.contains(top) || top.contains(a)), hitB = top && (b.contains(top) || top.contains(b));
          if (hitA || hitB) out.overlaps.push({ a: describe(a), b: describe(b), w: Math.round(w), h: Math.round(h) });
        }
      }
    }
    // Toolbars and headers that broke onto two lines.
    for (const el of all.filter((e) => e.matches(TOOLBARS) && inRoot(e))) {
      // A block header stacks its title and subtitle on purpose (a sheet's centred header);
      // only a row of controls (flex or grid) can wrap.
      const css = getComputedStyle(el);
      if (!/flex|grid/.test(css.display)) continue;
      // A column of rows (a header that puts its title, field and chips one under another) is
      // not a wrapped row; its own rows are checked as toolbars.
      if (/flex/.test(css.display) && css.flexDirection.startsWith("column")) continue;
      const n = lines(el);
      if (n > 1) out.toolbarWrap.push({ ...describe(el), lines: n, height: Math.round(el.getBoundingClientRect().height) });
    }
    // Pill and chip rows that wrap and push content down.
    for (const el of all.filter((e) => e.matches(PILLS) && inRoot(e))) {
      const s = getComputedStyle(el);
      if (!s.display.includes("flex") && !s.display.includes("grid")) continue;
      const n = lines(el);
      if (n > 1 && el.children.length > 2) out.pillWrap.push({ ...describe(el), lines: n, items: el.children.length, height: Math.round(el.getBoundingClientRect().height) });
    }
    return out;
  }

  // ── Inputs ──
  const CONTROLS = "input:not([type=hidden]), select, textarea, button, [role=checkbox], [role=switch], [role=radio], [role=combobox], [role=slider], [contenteditable=true]";
  /** How visible an element's edge is: its border (or a 0 0 0 Npx box-shadow ring) and its
   *  fill, each against what is behind it. */
  function edgeOf(el) {
    const s = getComputedStyle(el);
    const own = parseColor(s.backgroundColor) || { r: 0, g: 0, b: 0, a: 0 };
    const behind = backdropOf(el, false);
    const field = over(own, behind);
    const bw = Math.max(px(s.borderTopWidth), px(s.borderBottomWidth), px(s.borderLeftWidth));
    const bc = parseColor(s.borderTopColor);
    const border = bw > 0 && bc && bc.a > 0 ? over(bc, behind) : null;
    const ring = s.boxShadow && s.boxShadow !== "none" ? s.boxShadow.match(/rgba?\([^)]+\)\s+0px\s+0px\s+0px\s+([\d.]+)px/) : null;
    const ringColor = ring ? over(parseColor(ring[0].match(/rgba?\([^)]+\)/)[0]), behind) : null;
    return { own, behind, field, border, cBorder: border ? contrast(border, behind) : ringColor ? contrast(ringColor, behind) : null, cField: contrast(field, behind) };
  }
  function controlStyle(el) {
    const s = getComputedStyle(el);
    const own = parseColor(s.backgroundColor) || { r: 0, g: 0, b: 0, a: 0 };
    const behind = backdropOf(el, false);
    const field = over(own, behind);
    const text = parseColor(s.color);
    const bw = Math.max(px(s.borderTopWidth), px(s.borderBottomWidth), px(s.borderLeftWidth));
    const bc = parseColor(s.borderTopColor);
    const border = bw > 0 && bc && bc.a > 0 ? over(bc, behind) : null;
    // A box-shadow ring (0 0 0 Npx colour) counts as a border.
    const ring = s.boxShadow && s.boxShadow !== "none" ? s.boxShadow.match(/rgba?\([^)]+\)\s+0px\s+0px\s+0px\s+([\d.]+)px/) : null;
    const ringColor = ring ? over(parseColor(ring[0].match(/rgba?\([^)]+\)/)[0]), behind) : null;
    // A bare input inside a wrapper that draws the field (a search field with its icon): the
    // wrapper's edge is the field's edge. Only a wrapper about the input's own height counts.
    let wrapped = null;
    if (!border && !ringColor && own.a === 0 && el.matches("input, textarea, select")) {
      const r = el.getBoundingClientRect();
      for (let n = el.parentElement, i = 0; n && i < 2; n = n.parentElement, i++) {
        const w = n.getBoundingClientRect();
        if (w.height > r.height + 16 || w.width > r.width + 120) break;
        const e = edgeOf(n);
        if (Math.max(e.cBorder || 1, e.cField || 1) >= 1.25) {
          wrapped = e;
          break;
        }
      }
    }
    let placeholder = null;
    if (el.matches("input, textarea") && el.placeholder) placeholder = parseColor(getComputedStyle(el, "::placeholder").color);
    const disabled = el.disabled || el.getAttribute("aria-disabled") === "true";
    const opacity = effOpacity(el);
    return {
      ...describe(el),
      tag: el.tagName.toLowerCase(),
      type: el.type || el.getAttribute("role") || null,
      disabled,
      hasValue: el.matches("input, textarea") ? !!el.value : el.matches("select") ? true : null,
      opacity,
      height: Math.round(el.getBoundingClientRect().height),
      radius: s.borderTopLeftRadius,
      textColor: hex(text),
      fieldColor: hex(field),
      behindColor: hex(behind),
      borderColor: hex(border),
      cText: text ? contrast(over(text, field), field) : null,
      cPlaceholder: placeholder ? contrast(over(placeholder, field), field) : null,
      cBorder: wrapped ? wrapped.cBorder : border ? contrast(border, behind) : ringColor ? contrast(ringColor, behind) : null,
      cField: wrapped ? wrapped.cField : contrast(field, behind),
      edgeFrom: wrapped ? "wrapper" : "self",
      cursor: s.cursor,
    };
  }
  function inputs(rootSel) {
    const root = rootSel ? document.querySelector(rootSel) : document.body;
    if (!root) return [];
    const out = [];
    for (const el of root.querySelectorAll(CONTROLS)) {
      if (!visible(el)) continue;
      const st = controlStyle(el);
      const textual = el.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]), textarea, select, [role=combobox], [contenteditable=true]");
      const flags = [];
      const effText = st.opacity < 1 && st.cText ? st.cText * st.opacity : st.cText;
      if (textual && !st.disabled) {
        // A field whose edge you cannot see: no border to speak of and a fill barely different
        // from what is behind it.
        const edge = Math.max(st.cBorder || 1, st.cField || 1);
        if (edge < 1.25) flags.push("edge-invisible");
        else if (edge < 1.5) flags.push("edge-faint");
        if (st.cPlaceholder && st.cPlaceholder < 3 && !st.hasValue) flags.push("placeholder-faint");
        if (st.cPlaceholder && st.cText && st.hasValue === false && Math.abs(st.cPlaceholder - st.cText) < 0.6) flags.push("placeholder-like-value");
        if (st.opacity < 0.7) flags.push("faded-but-enabled");
        if (effText && effText < 4.5 && st.hasValue) flags.push("value-low-contrast");
      }
      if (!textual && !st.disabled && el.matches("button, [role=button]") && st.opacity < 0.7) flags.push("faded-but-enabled");
      if (!textual && !st.disabled && el.matches("button") && effText && effText < 3 && (el.innerText || "").trim()) flags.push("label-low-contrast");
      if (st.disabled && st.opacity >= 0.95 && effText && effText >= 4.5) flags.push("disabled-looks-enabled");
      if (!st.disabled && st.cursor === "not-allowed") flags.push("not-allowed-cursor-on-enabled");
      out.push({ ...st, textual, flags });
    }
    return out;
  }
  /** Focus each control as the keyboard would and see whether anything visible changes. */
  function focusCheck(rootSel, limit = 80) {
    const root = rootSel ? document.querySelector(rootSel) : document.body;
    if (!root) return [];
    const prev = document.activeElement;
    const out = [];
    const els = [...root.querySelectorAll(CONTROLS)].filter((el) => visible(el) && !el.disabled).slice(0, limit);
    const snap = (el) => {
      const s = getComputedStyle(el);
      return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderTopColor, s.backgroundColor].join("|");
    };
    for (const el of els) {
      try {
        el.blur();
        const before = snap(el);
        el.focus({ focusVisible: true, preventScroll: true });
        if (document.activeElement !== el) continue;
        const after = snap(el);
        const s = getComputedStyle(el);
        out.push({ ...describe(el), visibleFocus: before !== after, outline: s.outlineStyle !== "none" ? `${s.outlineWidth} ${s.outlineColor}` : null, matchesFocusVisible: el.matches(":focus-visible") });
        el.blur();
      } catch {}
    }
    try {
      prev?.focus?.({ preventScroll: true });
    } catch {}
    return out;
  }

  // ── Overlays ──
  const OVERLAY = "[role=menu], [role=listbox], [role=dialog], [role=tooltip], [role=alertdialog], .kx-menu, .kx-popover, [class*=popover], [class*=Popover], [class*=-menu]:not(.kx-menu-heading), [class*=picker], [class*=dropdown], [class*=tooltip], [class*=sheet], [class*=hover-card], [class*=peek]";
  const POPUP_ROLE = "[role=menu], [role=listbox], [role=dialog], [role=tooltip], [role=alertdialog]";
  /** A side panel or docked pane, laid over a narrow pane rather than hanging from a control
   *  (the note's Library panel): a docked panel, or a box flush with its container's left or
   *  right edge over that container's full height. Part of the layout, not an overlay. */
  function sidePanel(el, r) {
    if (el.matches(POPUP_ROLE)) return false;
    if (el.matches(".kx-dock, .kx-dock-inspector, .kx-edge-dock, .kx-agent-dock, [class*=side-panel], [class*=sidepanel], [role=contentinfo], .kx-status-bar")) return true;
    // Docked to the window: a bar across its whole width at its top or bottom (the status bar
    // as it reappears), or a panel down its whole height at its left or right.
    const across = r.left <= 1 && r.right >= innerWidth - 1 && (r.top <= 1 || r.bottom >= innerHeight - 1) && r.height < innerHeight / 3;
    const down = r.top <= 1 && r.bottom >= innerHeight - 1 && (r.left <= 1 || r.right >= innerWidth - 1) && r.width < innerWidth / 2;
    if (across || down) return true;
    const host = el.offsetParent;
    if (!host || host === document.body || host === document.documentElement) return false;
    const c = host.getBoundingClientRect();
    if (c.height < 120) return false;
    const flush = Math.abs(r.left - c.left) <= 1 || Math.abs(r.right - c.right) <= 1;
    const fullHeight = Math.abs(r.top - c.top) <= 1 && Math.abs(r.bottom - c.bottom) <= 1;
    return flush && fullHeight && r.width < c.width - 24;
  }
  /** True when neither the element nor any box around it is lifted out of the flow (absolute,
   *  fixed, or in the top layer). */
  function inFlow(el) {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const p = getComputedStyle(n).position;
      if (p === "absolute" || p === "fixed") return false;
      try {
        if (n.matches(":popover-open, dialog[open]")) return false;
      } catch {}
    }
    return true;
  }
  /** Everything that floats right now: positioned fixed/absolute with a raised z-index or an
   *  overlay role, visible, and not a side panel. Returned as a set of identities. */
  function floating() {
    const found = [];
    const panels = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!visible(el)) continue;
      const s = getComputedStyle(el);
      const positioned = s.position === "fixed" || (s.position === "absolute" && (parseInt(s.zIndex) || 0) >= 10);
      const role = el.matches(OVERLAY);
      if (!positioned && !role) continue;
      if (!positioned && role && !el.matches(POPUP_ROLE)) continue;
      // A list or menu laid out in the page's flow, or held in a side panel (the note Library
      // panel's results), is part of the layout, not a pop-up.
      if (!positioned && (inFlow(el) || el.parentElement?.closest("aside, [role=complementary]"))) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 24 || r.height < 16) continue;
      // A side panel and what it holds (its own results list) belong to the layout.
      if (panels.some((p) => p.contains(el))) continue;
      if (sidePanel(el, r)) {
        panels.push(el);
        continue;
      }
      // The outermost floating element only.
      if (found.some((f) => f.contains(el))) continue;
      for (let i = found.length - 1; i >= 0; i--) if (el.contains(found[i])) found.splice(i, 1);
      found.push(el);
    }
    return found;
  }
  let baseline = new Set();
  function markOverlays() {
    baseline = new Set(floating());
    return baseline.size;
  }
  /** The overlays that appeared since markOverlays(), measured against an anchor. */
  function measureOverlay(anchorSel, anchorRect, pointer) {
    const fresh = floating().filter((el) => !baseline.has(el));
    const anchorEl = anchorSel ? document.querySelector(anchorSel) : null;
    const clicked = anchorRect || (anchorEl ? anchorEl.getBoundingClientRect().toJSON() : null);
    // A hover card (role=tooltip) belongs to the item the pointer rests on, not to the control
    // that was clicked: it is measured against that item (the row), as the person sees it.
    const hovered = () => {
      if (!pointer) return null;
      const item = document.elementFromPoint(pointer.x, pointer.y)?.closest?.("[data-item], a[href^='key://']");
      return item ? item.getBoundingClientRect().toJSON() : null;
    };
    return fresh.map((wrapper) => {
      const tooltip = wrapper.matches("[role=tooltip], [class*=hover-card]");
      const a = tooltip ? hovered() : clicked;
      // The painted box: the wrapper itself when it has a background or shadow, else the first
      // descendant that does (a transparent positioning wrapper is not what the person sees).
      const painted = (n) => {
        const st = getComputedStyle(n);
        const bg = parseColor(st.backgroundColor);
        return (bg && bg.a > 0.05) || st.boxShadow !== "none";
      };
      let el = wrapper;
      if (!painted(wrapper)) el = [...wrapper.querySelectorAll("*")].find((n) => visible(n) && painted(n) && n.getBoundingClientRect().width > 40) || wrapper;
      const r = el.getBoundingClientRect();
      const res = { ...describe(el), role: el.getAttribute("role"), hover: tooltip, position: getComputedStyle(el).position, insideWindow: r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1, window: { w: innerWidth, h: innerHeight } };
      if (a) {
        const dx = r.left > a.right ? r.left - a.right : a.left > r.right ? a.left - r.right : 0;
        const dy = r.top > a.bottom ? r.top - a.bottom : a.top > r.bottom ? a.top - r.bottom : 0;
        res.anchor = { x: Math.round(a.left ?? a.x), y: Math.round(a.top ?? a.y), w: Math.round(a.width), h: Math.round(a.height) };
        res.gap = Math.round(Math.hypot(dx, dy));
        res.direction = r.top >= a.bottom - 2 ? "below" : r.bottom <= a.top + 2 ? "above" : r.left >= a.right - 2 ? "right" : r.right <= a.left + 2 ? "left" : "overlapping";
        // Leading-edge alignment: how far the overlay's left edge is from the anchor's.
        res.alignX = Math.round(r.left - a.left);
        res.alignY = Math.round(r.top - a.bottom);
        res.centerOffset = Math.round(r.left + r.width / 2 - (a.left + a.width / 2));
      }
      return res;
    });
  }
  window.__ux = { layout, inputs, focusCheck, markOverlays, measureOverlay, floating: () => floating().map(describe), describe, controlStyle, contrast, parseColor };
})();
