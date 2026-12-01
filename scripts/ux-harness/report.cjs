// Turns the raw measurements into issues (one per element and arrangement), counts them per
// check and surface, and compares two runs for the regression gate.
const FAR = 12; // px between an overlay and its anchor beyond which it reads as detached

function issues(f) {
  const out = [];
  const add = (check, surface, config, detail) => out.push({ check, surface, config, ...detail });
  const fromLayout = (l, surface, config, pane, where) => {
    if (!l || l.error) return;
    const d = (x) => ({ pane, where, el: x.path ?? x.el?.path ?? x.el, label: x.label ?? null });
    for (const x of l.hScroll || []) if (!x.intended) add("horizontal-scroll", surface, config, { ...d(x), by: x.culprit ? `${x.by} (${x.culprit})` : x.by });
    for (const x of l.clipped || []) add(`text-${x.kind}`, surface, config, { ...d(x), by: x.over });
    for (const x of l.overlaps || []) add("overlap", surface, config, { pane, where, el: `${x.a.path} ✕ ${x.b.path}`, label: `${x.a.label} ✕ ${x.b.label}`, by: `${x.w}×${x.h}` });
    for (const x of l.toolbarWrap || []) add("toolbar-wraps", surface, config, { ...d(x), by: `${x.lines} lines, ${x.height}px` });
    for (const x of l.pillWrap || []) add("pills-wrap", surface, config, { ...d(x), by: `${x.lines} lines of ${x.items}` });
    for (const x of l.squeezed || []) add(`squeezed-${x.kind}`, surface, config, { ...d(x), by: `${x.width}px` });
    for (const x of l.outside || []) add("outside-pane", surface, config, { ...d(x), by: x.by });
  };
  for (const p of f.panes || []) {
    fromLayout(p.layout, p.surface, `${p.config}${p.scheme === "dark" ? "-dark" : ""}`, p.paneWidth, "shell");
    fromLayout(p.nativeLayout, p.surface, p.config, p.paneWidth, "native");
  }
  for (const o of f.overlays || []) {
    for (const ov of o.overlays || []) {
      // Sheets and full-window modals are not anchored: they are measured as dialogs.
      if (/scrim|key-modal|sheet|backdrop/i.test(ov.path || "") || (ov.window && ov.rect.w > ov.window.w * 0.6)) continue;
      const base = { trigger: o.trigger, el: ov.path, label: ov.label };
      if (ov.gap != null && ov.gap > FAR) add("overlay-far-from-anchor", o.surface, o.config, { ...base, by: `${ov.gap}px ${ov.direction} (dx ${ov.alignX}, dy ${ov.alignY})` });
      if (!ov.insideWindow) add("overlay-outside-window", o.surface, o.config, { ...base, by: JSON.stringify(ov.rect) });
      if (ov.gap === 0 && ov.direction === "overlapping" && ov.role !== "dialog") add("overlay-covers-anchor", o.surface, o.config, { ...base, by: `dx ${ov.alignX}` });
    }
    if (o.onScroll && o.onScroll.startsWith("stays")) add("overlay-does-not-follow-scroll", o.surface, o.config, { trigger: o.trigger, by: o.onScroll });
    if (o.haspopup && !(o.overlays || []).some((ov) => !ov.hover) && !o.nativeMenu) add("popup-trigger-opened-nothing", o.surface, o.config, { trigger: o.trigger });
  }
  for (const i of f.inputs || []) for (const flag of i.flags || []) add(`input-${flag}`, i.surface, i.scheme, { el: i.path, label: i.label, by: `text ${i.cText} · placeholder ${i.cPlaceholder} · border ${i.cBorder} · fill ${i.cField} · opacity ${i.opacity}` });
  for (const x of f.focus || []) if (!x.visibleFocus) add("focus-invisible", x.surface, "w1440", { el: x.path, label: x.label });
  for (const m of f.modals || []) {
    if (m.error) continue;
    const c = `${m.config}${m.scheme === "dark" ? "-dark" : ""}`;
    fromLayout(m.layout, m.surface, c, m.dialog?.w, "dialog");
    if (m.dialog && !m.dialog.insideWindow) add("dialog-outside-window", m.surface, c, { by: JSON.stringify(m.dialog) });
    if (m.scheme !== "dark") for (const i of m.inputs || []) for (const flag of i.flags || []) add(`input-${flag}`, m.surface, c, { el: i.path, label: i.label, by: `text ${i.cText} · placeholder ${i.cPlaceholder} · border ${i.cBorder} · fill ${i.cField}` });
  }
  return out;
}

function summarise(f) {
  const list = issues(f);
  const byCheck = {};
  const bySurface = {};
  for (const i of list) {
    byCheck[i.check] = (byCheck[i.check] || 0) + 1;
    bySurface[i.surface] = (bySurface[i.surface] || 0) + 1;
  }
  // Unique elements per check (the same toolbar wrapping at five widths is one problem).
  const unique = {};
  for (const i of list) (unique[i.check] ||= new Set()).add(`${i.surface}|${i.el}|${i.trigger ?? ""}`);
  const rows = Object.entries(byCheck).sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} | ${unique[k].size} |`);
  const srows = Object.entries(bySurface).sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} |`);
  const markdown = [`# UX harness summary`, "", `${list.length} issue instances, ${Object.values(unique).reduce((n, s) => n + s.size, 0)} unique (surface × element × check), ${f.seconds}s.`, "", "| Check | Instances | Unique |", "|---|---|---|", ...rows, "", "| Surface | Instances |", "|---|---|", ...srows, "", `Errors: ${(f.errors || []).map((e) => `${e.surface}${e.config ? ` ${e.config}` : ""}: ${e.error}`).join("; ") || "none"}`].join("\n");
  return { total: list.length, byCheck, bySurface, unique: Object.fromEntries(Object.entries(unique).map(([k, s]) => [k, s.size])), issues: list, markdown };
}

/** The regression gate: any (check, surface) whose count rose is a failure. */
function compare(before, after) {
  const count = (f) => {
    const m = {};
    for (const i of issues(f)) m[`${i.check} · ${i.surface}`] = (m[`${i.check} · ${i.surface}`] || 0) + 1;
    return m;
  };
  const a = count(before), b = count(after);
  const lines = [];
  let worse = false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k] || 0, y = b[k] || 0;
    if (x === y) continue;
    if (y > x) worse = true;
    lines.push(`${y > x ? "WORSE" : "better"}  ${k}: ${x} → ${y}`);
  }
  return { worse, text: lines.sort().join("\n") || "No change against the baseline." };
}

module.exports = { issues, summarise, compare };
