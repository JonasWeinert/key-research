// UI sweep: drives the real editor in headless Chrome against the dev harness and exercises every
// ribbon control (built-in and contextual tabs, their menus and galleries), every registered
// dialog (opened by its `ui.dialog` id, OK with typical values, undo), every pane and every File
// page. It records console errors, unhandled rejections, failed host calls, layout breakage
// (overflowing, clipped and overlapping elements) and light/dark screenshots, and prints a matrix.
//
//   npm run dev                                   # in another shell (or SWEEP_URL)
//   node dev/sweep.mjs                            # new document, every part
//   node dev/sweep.mjs --docs a.docx,b.docx       # also these documents (opened from copies)
//   node dev/sweep.mjs --parts dialogs,panes --only font,para --out /tmp/kdx-sweep
//
// Parts: ribbon, dialogs, panes, backstage, layout (ribbon tabs at a narrow width). `--only`
// filters dialog/pane/tab ids by substring; `--shots 0` skips screenshots. Uses Playwright from
// the apps/key-office workspace's node_modules and the installed Google Chrome (SWEEP_CHANNEL), always headless.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../src");
// Playwright from the apps/key-office workspace this package is in.
const require = createRequire(new URL("../../../package.json", import.meta.url));
const { chromium } = require("playwright");

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(" ")
    .split(/\s*--/)
    .filter(Boolean)
    .map((a) => {
      const [k, ...v] = a.split(/[\s=]+/);
      return [k, v.join(" ") || "1"];
    }),
);
const BASE = (process.env.SWEEP_URL ?? args.url ?? "http://localhost:5199").replace(/\/$/, "");
const OUT = resolve(args.out ?? join(tmpdir(), "kdx-sweep"));
const PARTS = new Set((args.parts ?? "scenarios,dialogs,panes,backstage,ribbon,layout").split(","));
const ONLY = args.only ? args.only.split(",") : null;
const SHOTS = args.shots !== "0";
const DOCS = args.docs ? args.docs.split(",").filter(Boolean) : [];
/** `--tabs Home,Table Design`: exactly these ribbon tabs. */
const TAB_LIST = args.tabs ? args.tabs.split(",") : null;
const tabOnly = (t) => (TAB_LIST ? TAB_LIST.includes(t) : only(t));
const only = (id) => !ONLY || ONLY.some((o) => id.toLowerCase().includes(o.toLowerCase()));
mkdirSync(join(OUT, "shots"), { recursive: true });
mkdirSync(join(OUT, "docs"), { recursive: true });

// A 2×2 PNG for Insert Picture.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGM4EaABRwzEcQASUhQBFGG4BQAAAABJRU5ErkJggg==";
const PICTURE = join(OUT, "picture.png");
writeFileSync(PICTURE, Buffer.from(PNG, "base64"));
const BASE_HTML = [
  "<h1>Kiln Report</h1>",
  "<p>The quick brown fox jumps over the lazy dog. Clay fires at high temperatures in the kiln.</p>",
  "<h2>Methods</h2>",
  "<p>Glazes were mixed by weight and applied by dipping.</p>",
  "<ul><li>First point</li><li>Second point</li></ul>",
  "<p>Alpha</p><p>Beta</p><p>Gamma</p>",
  "<h2>Results</h2>",
  "<p>Results paragraph with a citation-like (Smith, 2020) mention and a URL https://example.com.</p>",
].join("");

// ── contexts: what the selection is when a tab or dialog is exercised ───────────────
/** Steps (engine commands) after the base content, per context. */
const CONTEXTS = {
  text: [["select.text", { text: "quick brown" }]],
  char: [["select.text", { text: "q" }]],
  list: [["select.text", { text: "First point" }], ["para.numbering", {}]],
  field: [["caret.docEnd"], ["insert.field", { instr: "PAGE" }], ["caret.left", { extend: true }]],
  caret: [["caret.docStart"], ["caret.down"], ["caret.right"]],
  lines: [["select.text", { text: "Alpha" }], ["caret.home"], ["caret.paraDown", { extend: true }], ["caret.paraDown", { extend: true }], ["caret.end", { extend: true }]],
  table: [["caret.docEnd"], ["insert.table", { rows: 3, cols: 3 }], ["text.insert", { text: "12" }], ["caret.down"], ["text.insert", { text: "30" }], ["caret.up"]],
  picture: [["caret.docEnd"], ["insert.picture", { data: PNG, width: 120 }], ["@selectLast"]],
  shape: [["caret.docEnd"], ["insert.shape", { kind: "rectangle", width: 120, height: 80 }], ["@selectLast"]],
  textBox: [["caret.docEnd"], ["insert.textBox", { text: "Box text", width: 160, height: 80 }], ["@selectLast"]],
  chart: [["caret.docEnd"], ["insert.chart", { type: "column" }], ["@selectLast"]],
  smartArt: [["caret.docEnd"], ["insert.smartArt", { layout: "process" }], ["@selectLast"]],
  equation: [["caret.docEnd"], ["insert.equation", { builtin: "quadratic" }]],
  header: [["insert.header", {}]],
  outline: [["view.outline"]],
};
/** In an opened document (not the sweep's own text): the same contexts without its words. */
const DOC_CONTEXTS = {
  ...CONTEXTS,
  text: [["caret.docStart"], ["caret.wordRight"], ["select.word"]],
  char: [["caret.docStart"], ["caret.right", { extend: true }]],
  lines: [["caret.docStart"], ["caret.paraDown", { extend: true }], ["caret.paraDown", { extend: true }]],
  list: [["caret.docStart"], ["para.numbering", {}]],
};
/** Steps that put a context's selection back without changing the document. */
const OBJECT = [["@selectLast"]];
const RESELECT = (ctx, doc) =>
  ["picture", "shape", "textBox", "chart", "smartArt"].includes(ctx) ? OBJECT : ["text", "char", "caret", "lines"].includes(ctx) ? (doc ? DOC_CONTEXTS : CONTEXTS)[ctx] : null;
let currentCtx = null;
let currentDoc = null;

/** Contextual tab → context. */
const TAB_CONTEXT = {
  "Table Design": "table",
  "Table Layout": "table",
  "Picture Format": "picture",
  "Shape Format": "shape",
  "Chart Design": "chart",
  "SmartArt Design": "smartArt",
  Equation: "equation",
  "Header & Footer": "header",
  Outlining: "outline",
};
/** Dialogs that need a context other than selected text. */
const DIALOG_CONTEXT = {
  tableFormula: "table", tableSort: "table", splitCells: "table", tableToText: "table", tableProperties: "table", tableCellMargins: "table",
  modifyTableStyle: "table", textToTable: "lines", changeChartType: "chart", chartData: "chart", pictureSize: "picture", insertTable: "caret",
  dropCap: "caret", bookmark: "text", enclose: "char", phonetic: "char", editFieldCode: "field",
  insertCells: "table", formatPicture: "picture", linkTextBox: "textBox", numberingValue: "list", defineNumber: "lines", link: "text", caption: "picture", crossReference: "caret", insertChart: "caret", insertSmartArt: "caret",
};
/** Dialogs not opened bare: they need data the sweep can't give (a file, merge recipients, a control). */
const DIALOG_SKIP = {
  password: "asks for a file's password (opened by doc.open)",
  encryptPassword: "covered by File › Info › Protect",
  discardRecovery: "needs a recovery copy",
  "key-citations.convert": "citations team",
  selectTable: "needs a workbook with several sheets",
  findRecipient: "needs merge recipients",
  mergeRecords: "needs merge recipients",
  printRecords: "needs merge recipients",
  controlProperties: "needs a content control",
  organizer: "needs a template file",
  fontDownload: "needs fonts to download",
  editSource: "opened from Source Manager with a source",
  insertPicture: "a file picker, not a sheet (scenario: Insert › Pictures)",
};
/** Dialogs whose OK leaves the document alone (settings, navigation, reports). */
const NO_DOC_CHANGE = new Set([
  "find", "goto", "wordCount", "zoom", "autoCorrect", "trackChangesOptions", "customizeKeyboard", "customizeRibbon", "customizeQuickAccess",
  "macros", "templates", "renameDocument", "recipientList", "newRecipientList", "checkErrors", "matchFields", "compare", "combine",
  "fontDownload", "tocStyles", "tocOptions", "newLabel", "captionNumbering", "sourceManager", "createSource", "editSource", "specialCharacters",
  "pasteSpecial", "envelopes", "labels", "insertMergeField", "ruleIf", "ruleSkipIf", "manageStyles", "language", "fieldCode",
]);

/** Dialogs whose OK refuses the defaults with a message, as Word does (an empty recipient list). */
const EXPECT_OK_ERROR = new Set(["recipientList", "newRecipientList"]);
/** Dialogs whose change isn't on the undo stack (document protection, as in Word). */
const NO_UNDO = new Set(["lockTracking"]);
/** Dialogs whose default button keeps them open (Find Next, Insert, Mark). */
const KEEP_OPEN = new Set(["find", "replace", "goto", "symbol", "specialCharacters", "crossReference", "markEntry", "tocOptions", "captionNumbering", "newLabel"]);

/** Typical values per dialog before OK: [action, label or selector, value]. */
const FILL = {
  font: [["check", "Bold"], ["text", "Size", "14"]],
  paragraph: [["text", "Left", "1 cm"], ["text", "After", "12 pt"]],
  tabs: [["text", "Tab stop position", "3 cm"], ["button", "Set"]],
  columns: [["text", "Number of columns", "2"]],
  pageSetup: [["text", "Top", "3 cm"]],
  bookmark: [["text", "Bookmark name", "SweepMark"], ["button", "Add"]],
  link: [["text", "Address", "https://example.com"]],
  watermark: [["radio", "Text watermark"]],
  newStyle: [["text", "Name", "Sweep Style"]],
  insertTable: [["text", "Number of columns", "4"], ["text", "Number of rows", "3"]],
  tableFormula: [["text", "Formula", "=SUM(ABOVE)"]],
  caption: [["text", "Caption", "Figure 1"]],
  markEntry: [["text", "Main entry", "Kiln"]],
  createSource: [["text", "Title", "Sweep Source"]],
  customProperties: [["text", "Name", "Status"], ["text", "Value", "draft"], ["button", "Add"]],
  numberingValue: [["text", "Set value to", "4"]],
  formatPicture: [["text", "Brightness", "20"]],
};

/** A dialog as drawn: Key sheets, and the References team's floating windows. */
const DLG = ".kdx-dialog, .kdxb-refs-floating";

// ── in-page helpers ─────────────────────────────────────────────────────────────
const PAGE_HELPERS = `
// Every load starts from the default UI (no remembered tab, collapsed ribbon or QAT).
try { for (const k of Object.keys(localStorage)) if (!/^kdx-theme$/.test(k)) localStorage.removeItem(k); } catch {}
window.__sweep = window.__sweep || { log: [] };
window.addEventListener("unhandledrejection", (e) => window.__sweep.log.push({ kind: "rejection", text: String(e.reason && e.reason.message || e.reason) }));
window.addEventListener("error", (e) => window.__sweep.log.push({ kind: "error", text: String(e.message) }));
`;

async function inPageSetup(page) {
  await page.evaluate(async (src) => {
    const ed = window.__kdxEditor;
    const S = window.__sweep;
    S.mod = await import(`/@fs${src}/state/editor.ts`);
    S.tabs = await import(`/@fs${src}/ribbon/tabs/index.ts`);
    if (!ed.client.__wrapped) {
      const run = ed.client.run.bind(ed.client);
      ed.client.run = (method, a, b, c) =>
        run(method, a, b, c).catch((e) => {
          const name = a && (a.name || a.id);
          if (!(method === "query" && name === "doc.digest")) S.log.push({ kind: "host", text: `${method}${name ? ` ${name}` : ""}: ${e && e.message ? e.message : e}` });
          throw e;
        });
      ed.client.__wrapped = true;
    }
    S.q = (name, params) => ed.client.run("query", { doc: ed.state.doc, name, params });
    S.digest = () => S.q("doc.digest").then((d) => d, () => null);
  }, src);
}

/** The editor once it stays the same: in development React mounts the editor twice (StrictMode),
 *  and the first one's document is closed. */
async function editorReady(page) {
  await page.waitForFunction(() => window.__kdxEditor && document.querySelector(".kdx-page"), null, { timeout: 60000 });
  await page.waitForFunction(
    () => {
      const S = (window.__sweepStable ??= { ed: null, since: 0 });
      if (S.ed !== window.__kdxEditor) Object.assign(S, { ed: window.__kdxEditor, since: performance.now() });
      return performance.now() - S.since > 700;
    },
    null,
    { timeout: 60000, polling: 100 },
  );
}

/** Opens the document (new, or a copy of a file) in a fresh page load and applies a context. */
async function prepare(page, doc, ctx) {
  currentCtx = ctx;
  currentDoc = doc;
  const url = doc ? `${BASE}/?path=${encodeURIComponent(doc)}` : `${BASE}/?new=1`;
  await page.goto(url);
  await editorReady(page);
  await page.waitForTimeout(300);
  await inPageSetup(page);
  const failed = await page.evaluate(
    async ({ html, steps, isNew }) => {
      const ed = window.__kdxEditor;
      const out = [];
      if (isNew) {
        const r = await ed.client.run("input.paste", { doc: ed.state.doc, html, text: html.replace(/<[^>]+>/g, "\n") });
        ed.apply(r.patch);
      }
      for (const [id, params] of steps) {
        try {
          // The object a context inserted: the last in the Selection Pane's (document) order.
          if (id === "@selectLast") {
            const list = await ed.client.run("query", { doc: ed.state.doc, name: "arrange.selectionPane" });
            await ed.run("select.objects", { index: Math.max(0, (list?.length ?? 1) - 1) });
            continue;
          }
          await ed.run(id, params ?? {});
        } catch (e) {
          out.push(`${id}: ${e && e.message ? e.message : e}`);
        }
      }
      await ed.client.run("doc.state", { doc: ed.state.doc }).then((p) => ed.apply(p));
      return out;
    },
    { html: BASE_HTML, steps: (doc ? DOC_CONTEXTS : CONTEXTS)[ctx] ?? [], isNew: !doc },
  );
  await page.waitForTimeout(250);
  await page.evaluate(() => (window.__sweep.log = []));
  return failed;
}

async function drain(page, consoleBuf) {
  const log = await page.evaluate(() => {
    const l = window.__sweep?.log ?? [];
    if (window.__sweep) window.__sweep.log = [];
    return l;
  });
  const out = [...consoleBuf.splice(0), ...log];
  // Probing queries the UI falls back from are expected; keep the rest.
  return out.filter((e) => !/unknown query `(shape\.format|section\.at)`/.test(e.text));
}

async function state(page) {
  return page.evaluate(async () => {
    const ed = window.__kdxEditor;
    const S = window.__sweep;
    const d = await S.digest();
    return {
      digest: d?.all ?? null,
      parts: d?.parts ?? {},
      dialogs: ed.state.dialogs.map((x) => x.id),
      registered: ed.state.dialogs.map((x) => !!S.mod.dialogFor(x.id)),
      panes: [...ed.state.panes],
      view: JSON.stringify(ed.state.view),
      selText: (ed.state.selection.text ?? "").slice(0, 30),
      selection: JSON.stringify([ed.state.selection.caret, ed.state.selection.rects?.length, ed.state.selection.handles?.length]),
      backstage: !!document.querySelector(".kbs"),
      menu: !!document.querySelector(".kr-menu, .kr-popover"),
      rev: ed.state.rev,
    };
  });
}

const changedParts = (a, b) => Object.keys(b.parts).filter((k) => a.parts[k] !== b.parts[k]);

/** Closes menus, dialogs, panes and the backstage; undoes document changes back to `base`. */
async function reset(page, base) {
  await page.keyboard.press("Escape").catch(() => {});
  await page.evaluate(async (basePanes) => {
    const ed = window.__kdxEditor;
    for (let i = 0; i < 8 && ed.state.dialogs.length; i++) ed.closeDialog();
    for (const p of ed.state.panes) if (!basePanes.includes(p)) ed.togglePane(p, false);
    if (document.querySelector(".kbs")) await ed.run("ui.backstage", { open: false });
    document.querySelectorAll(".kr-menu").forEach(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  }, base.panes);
  await page.waitForTimeout(60);
  let now = await state(page);
  let undo = null;
  if (now.digest !== base.digest) {
    undo = "failed";
    for (let i = 0; i < 4 && now.digest !== base.digest; i++) {
      await page.evaluate(() => window.__kdxEditor.run("edit.undo").catch(() => {}));
      now = await state(page);
    }
    if (now.digest === base.digest) undo = "ok";
  }
  if (now.digest === base.digest && now.selection !== base.selection && RESELECT(currentCtx, currentDoc)) {
    await page.evaluate(async (steps) => {
      const ed = window.__kdxEditor;
      for (const [id, params] of steps) {
        if (id === "@selectLast") {
          const list = await ed.client.run("query", { doc: ed.state.doc, name: "arrange.selectionPane" }).catch(() => []);
          await ed.run("select.objects", { index: Math.max(0, (list?.length ?? 1) - 1) }).catch(() => {});
        } else await ed.run(id, params ?? {}).catch(() => {});
      }
    }, RESELECT(currentCtx, currentDoc));
    now = await state(page);
  }
  // A changed selection (a paste, a font applied to nothing) is unclean too: the next control needs the context's.
  return { undo, clean: now.digest === base.digest && now.view === base.view && now.selection === base.selection && !now.backstage && !now.dialogs.length };
}

// ── layout checks ───────────────────────────────────────────────────────────────
/** Elements under `selector` that overflow it, are clipped, or overlap each other (as shown:
 *  clipped by their scrollers, text by its glyph boxes). */
async function layoutIssues(page, selector) {
  return page.evaluate((selector) => {
    const roots = [...document.querySelectorAll(selector)];
    const out = [];
    const name = (el) => {
      const t = (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);
      return `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : ""}${t ? ` "${t}"` : ""}`;
    };
    const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const clipsOf = new Map();
    /** The element's box cut by every clipping ancestor (up to the root); null when nothing shows. */
    const shown = (el, root, r = el.getBoundingClientRect()) => {
      let [l, t, rt, b] = [r.left, r.top, r.right, r.bottom];
      for (let a = el.parentElement; a && a !== root.parentElement; a = a.parentElement) {
        let c = clipsOf.get(a);
        if (c === undefined) {
          const cs = getComputedStyle(a);
          c = cs.overflowX !== "visible" || cs.overflowY !== "visible" ? a.getBoundingClientRect() : null;
          clipsOf.set(a, c);
        }
        if (c) [l, t, rt, b] = [Math.max(l, c.left), Math.max(t, c.top), Math.min(rt, c.right), Math.min(b, c.bottom)];
      }
      return rt - l >= 1 && b - t >= 1 ? { left: l, top: t, right: rt, bottom: b } : null;
    };
    const textRect = (el) => {
      const range = document.createRange();
      let box = null;
      for (const n of el.childNodes) {
        if (n.nodeType !== 3 || !n.textContent.trim()) continue;
        range.selectNodeContents(n);
        const r = range.getBoundingClientRect();
        box = box ? { left: Math.min(box.left, r.left), top: Math.min(box.top, r.top), right: Math.max(box.right, r.right), bottom: Math.max(box.bottom, r.bottom) } : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      }
      return box;
    };
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05;
    };
    for (const root of roots) {
      const rr = root.getBoundingClientRect();
      if (rr.right > innerWidth + 1 || rr.bottom > innerHeight + 1 || rr.left < -1 || rr.top < -1) out.push({ kind: "offscreen", el: name(root), rect: [rr.x, rr.y, rr.width, rr.height].map(Math.round) });
      const all = [...root.querySelectorAll("*")].filter(visible).filter((el) => !el.closest("svg") || el.tagName === "svg");
      // Clipped text: a box narrower than its own text without an ellipsis.
      for (const el of all) {
        if (!ownText(el) || el.matches("input, textarea, select, option")) continue;
        const cs = getComputedStyle(el);
        // Clamped lines (-webkit-line-clamp) end in an ellipsis of their own.
        if (cs.webkitLineClamp && cs.webkitLineClamp !== "none") continue;
        if (el.scrollWidth > el.clientWidth + 2 && cs.overflowX !== "visible" && cs.textOverflow !== "ellipsis" && el.clientWidth > 0 && shown(el, root)) out.push({ kind: "clipped", el: name(el) });
      }
      // Escaping the root sideways (not inside a scroller).
      const scrollers = all.filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowX));
      for (const el of all) {
        if (scrollers.some((s) => s !== el && s.contains(el))) continue;
        if (getComputedStyle(el).position === "fixed") continue;
        const r = el.getBoundingClientRect();
        if (r.right > rr.right + 2 || r.left < rr.left - 2) out.push({ kind: "overflow", el: name(el), by: Math.round(Math.max(r.right - rr.right, rr.left - r.left)) });
      }
      // Overlapping labels: text and controls that cross each other where they show.
      const leaves = all.filter((el) => el.matches("button, input:not([type=checkbox]):not([type=radio]), select, textarea") || ownText(el)).slice(0, 600);
      const boxes = leaves.map((el) => {
        const own = ownText(el) && !el.matches("button, input, select, textarea") ? textRect(el) : el.getBoundingClientRect();
        return own ? shown(el, root, own) : null;
      });
      for (let i = 0; i < leaves.length; i++)
        for (let j = i + 1; j < leaves.length; j++) {
          const a = boxes[i], b = boxes[j];
          if (!a || !b) continue;
          const x = leaves[i], y = leaves[j];
          if (x.contains(y) || y.contains(x)) continue;
          // A field's own adornments (unit suffix, stepper, clear button) sit inside it.
          const field = (e) => e.closest(".kdx-number, .kdx-combo, .kdx-search, .kdxb-field, [data-adorned]");
          if (field(x) && field(x) === field(y)) continue;
          const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (w > 3 && h > 3) out.push({ kind: "overlap", el: `${name(x)} × ${name(y)}` });
        }
    }
    const seen = new Set();
    return out.filter((x) => {
      const k = `${x.kind}|${x.el}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, selector);
}

async function shots(page, file, selector) {
  if (!SHOTS) return;
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    await page.waitForTimeout(80);
    const path = join(OUT, "shots", `${file}-${theme}.png`);
    const el = selector ? page.locator(selector).last() : null;
    if (el && (await el.count())) await el.screenshot({ path }).catch(() => page.screenshot({ path }));
    else await page.screenshot({ path });
  }
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
}

// ── results ─────────────────────────────────────────────────────────────────────
const results = [];
function record(r) {
  if (soft.length) r.notes = soft;
  soft = [];
  results.push(r);
  const mark = { pass: "✓", skip: "·", noop: "○", layout: "▲", warn: "△" }[r.status] ?? "✗";
  console.log(`${mark} ${r.area.padEnd(9)} ${r.doc.padEnd(16).slice(0, 16)} ${r.id}${r.note ? `  — ${r.note}` : ""}`);
}
/** Host refusals the UI handles (a command not available here) are notes; anything else fails:
 *  console errors, exceptions, rejections, unknown queries or commands, bad parameters. */
const HARD_HOST = /unknown (query|command)|invalid|missing field|unknown variant|expected|panic|params|internal/i;
let soft = [];
const errText = (errs) => {
  const hard = [];
  for (const e of errs) {
    const t = `[${e.kind}] ${e.text}`.slice(0, 300);
    if (e.kind === "host" && !HARD_HOST.test(e.text)) soft.push(t);
    else if (e.kind === "console" && /^\[notify\]/.test(e.text) && !HARD_HOST.test(e.text)) soft.push(t);
    else hard.push(t);
  }
  return hard;
};

// ── dialogs ─────────────────────────────────────────────────────────────────────
async function fill(page, steps) {
  for (const [kind, label, value] of steps) {
    await page.evaluate(
      ({ kind, label, value }) => {
        const dlg = [...document.querySelectorAll(".kdx-dialog, .kdxb-refs-floating")].pop();
        if (!dlg) return;
        const byLabel = () => {
          const direct = dlg.querySelector(`[aria-label="${label}"]`);
          if (direct) return direct;
          for (const l of dlg.querySelectorAll("label, .kdx-field, .kdx-row, span, div")) {
            const own = [...l.childNodes].filter((n) => n.nodeType === 3 || n.matches?.("span, b, strong")).map((n) => n.textContent).join(" ").trim().replace(/:$/, "");
            if (own === label) {
              const input = l.querySelector("input, select, textarea") ?? (l.htmlFor ? document.getElementById(l.htmlFor) : null) ?? l.parentElement?.querySelector("input, select, textarea");
              if (input) return input;
            }
          }
          return null;
        };
        const setValue = (el, v) => {
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          el.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
          el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        };
        if (kind === "button") return [...dlg.querySelectorAll("button")].find((b) => b.textContent.trim() === label)?.click();
        const el = byLabel();
        if (!el) return;
        if (kind === "check" || kind === "radio") {
          if (!el.checked) el.click();
        } else setValue(el, value);
      },
      { kind, label, value },
    );
    await page.waitForTimeout(120);
  }
}

async function sweepDialogs(page, doc, docLabel, consoleBuf) {
  await prepare(page, doc, "text");
  const ids = await page.evaluate(() => window.__sweep.mod.registeredDialogs());
  let ctx = null;
  for (const id of ids.filter(only)) {
    if (DIALOG_SKIP[id]) {
      record({ area: "dialog", doc: docLabel, id, status: "skip", note: DIALOG_SKIP[id] });
      continue;
    }
    const want = DIALOG_CONTEXT[id] ?? "text";
    {
      const failed = await prepare(page, doc, want);
      ctx = want;
      if (failed.length) record({ area: "context", doc: docLabel, id: `${want} for ${id}`, status: "fail", note: failed.join("; ") });
    }
    const base = await state(page);
    await drain(page, consoleBuf);
    const r = { area: "dialog", doc: docLabel, id, status: "pass", errors: [], layout: [] };
    await page.evaluate((id) => window.__kdxEditor.run("ui.dialog", { name: id }).catch((e) => window.__sweep.log.push({ kind: "run", text: String(e?.message ?? e) })), id);
    const opened = await page
      .waitForSelector(DLG, { timeout: 2500 })
      .then(() => true)
      .catch(() => false);
    await page.waitForTimeout(400);
    if (!opened) {
      r.status = "fail";
      r.note = "did not open";
    } else {
      r.layout = await layoutIssues(page, DLG);
      await shots(page, `dialog-${docLabel}-${id}`, DLG);
      // Tabs inside the dialog: visit each for errors and layout.
      const tabCount = await page.locator(".kdx-dialog .kdx-tabs [role=tab]").count();
      for (let i = 1; i < tabCount; i++) {
        await page.locator(".kdx-dialog .kdx-tabs [role=tab]").nth(i).click({ timeout: 1000 }).catch(() => {});
        await page.waitForTimeout(200);
        r.layout.push(...(await layoutIssues(page, DLG)).map((x) => ({ ...x, tab: i })));
      }
      if (tabCount > 1) await page.locator(".kdx-dialog .kdx-tabs [role=tab]").first().click({ timeout: 1000 }).catch(() => {});
      if (FILL[id]) await fill(page, FILL[id]);
      const sheetsBefore = await page.locator(DLG).count();
      const ok = page.locator(`:is(${DLG}) [data-variant=primary]`).last();
      if (!(await ok.count())) r.okNote = "no OK (closes only)";
      else {
        r.okLabel = (await ok.textContent())?.trim();
        if (await ok.isDisabled()) r.okNote = "OK disabled with defaults";
        else {
          await ok.click({ timeout: 2000 }).catch(() => {});
          await page.waitForTimeout(500);
        }
      }
      const after = await state(page);
      const errorShown = await page.locator(`:is(${DLG}) :is(.kdx-error, .kdxb-error)`).last().textContent({ timeout: 200 }).catch(() => null);
      if (errorShown) r.okError = errorShown.trim();
      const sheetsAfter = await page.locator(DLG).count();
      r.opened = after.dialogs.filter((d) => !base.dialogs.includes(d) && d !== id);
      r.stillOpen = !r.okNote && sheetsAfter >= sheetsBefore && !r.opened.length && !KEEP_OPEN.has(id);
      r.changed = changedParts(base, after);
      if (after.digest !== base.digest) {
        const rs = await reset(page, base);
        r.undo = rs.undo;
        if (rs.undo !== "ok" && !NO_UNDO.has(id)) r.status = "fail";
      } else await reset(page, base);
    }
    r.errors = errText(await drain(page, consoleBuf));
    if (r.errors.length) r.status = "fail";
    if (EXPECT_OK_ERROR.has(id) && r.okError) [r.okError, r.stillOpen, r.okNote] = [null, false, `refused the defaults: ${r.okError}`];
    if (r.okError || r.stillOpen) r.status = "fail";
    if (r.status === "pass" && opened && !r.okNote && !r.changed?.length && !NO_DOC_CHANGE.has(id) && !r.opened?.length && !KEEP_OPEN.has(id)) r.status = "noop";
    if (r.layout.length && r.status === "pass") r.status = "layout";
    r.note = [r.note, r.okNote, r.okError && `OK error: ${r.okError}`, r.changed?.length ? `changed ${r.changed.join("+")}` : null, r.undo && `undo ${r.undo}`, r.opened?.length && `${r.okLabel} opened ${r.opened.join(",")}`, r.stillOpen && `still open after ${r.okLabel}`, r.layout.length ? `${r.layout.length} layout` : null, r.errors.length ? r.errors[0] : null]
      .filter(Boolean)
      .join("; ");
    record(r);
  }
}

// ── panes ───────────────────────────────────────────────────────────────────────
async function sweepPanes(page, doc, docLabel, consoleBuf) {
  const failed = await prepare(page, doc, "shape");
  if (failed.length) record({ area: "context", doc: docLabel, id: "shape (panes)", status: "fail", note: failed.join("; ") });
  const panes = await page.evaluate(() => window.__sweep.mod.registeredPanes().map((p) => p.id));
  for (const id of panes.filter(only)) {
    const base = await state(page);
    await drain(page, consoleBuf);
    await page.evaluate((id) => window.__kdxEditor.togglePane(id, true), id);
    const shown = await page
      .waitForSelector(`[data-pane="${id}"]`, { timeout: 2500 })
      .then(() => true)
      .catch(() => false);
    await page.waitForTimeout(700);
    const r = { area: "pane", doc: docLabel, id, status: shown ? "pass" : "fail", note: shown ? "" : "not shown" };
    if (shown) {
      r.layout = await layoutIssues(page, `[data-pane="${id}"]`);
      await shots(page, `pane-${docLabel}-${id}`, `[data-pane="${id}"]`);
    }
    await page.evaluate((id) => window.__kdxEditor.togglePane(id, false), id);
    await reset(page, base);
    r.errors = errText(await drain(page, consoleBuf));
    if (r.errors.length) r.status = "fail";
    if (r.layout?.length && r.status === "pass") r.status = "layout";
    r.note = [r.note, r.layout?.length ? `${r.layout.length} layout` : null, r.errors[0]].filter(Boolean).join("; ");
    record(r);
  }
}

// ── backstage ───────────────────────────────────────────────────────────────────
async function sweepBackstage(page, doc, docLabel, consoleBuf) {
  await prepare(page, doc, "text");
  for (const p of ["home", "new", "open", "info", "saveAs", "print", "export", "options"].filter(only)) {
    const base = await state(page);
    await drain(page, consoleBuf);
    await page.evaluate((p) => window.__kdxEditor.run("ui.backstage", { page: p }), p);
    const shown = await page
      .waitForSelector(".kbs", { timeout: 2500 })
      .then(() => true)
      .catch(() => false);
    await page.waitForTimeout(800);
    const r = { area: "backstage", doc: docLabel, id: p, status: shown ? "pass" : "fail", note: shown ? "" : "not shown" };
    if (shown) {
      r.layout = await layoutIssues(page, ".kbs");
      await shots(page, `backstage-${docLabel}-${p}`, ".kbs");
    }
    await reset(page, base);
    r.errors = errText(await drain(page, consoleBuf));
    if (r.errors.length) r.status = "fail";
    if (r.layout?.length && r.status === "pass") r.status = "layout";
    r.note = [r.note, r.layout?.length ? `${r.layout.length} layout` : null, r.errors[0]].filter(Boolean).join("; ");
    record(r);
  }
}

// ── ribbon ──────────────────────────────────────────────────────────────────────
/** Commands the sweep never clicks: they replace or close the document, write files or leave the page. */
const RIBBON_LABEL_SKIP = /^(Collapse the ribbon|Pin the ribbon)$/;
const RIBBON_SKIP = /^(file\.(save|saveAs|close|open|new|exit|print)|ui\.(newDocument|openDocument)|doc\.close|app\.)/;

async function controlsOf(page) {
  return page.evaluate(() => {
    const body = document.querySelector(".kr-ribbon-body");
    if (!body) return [];
    return [...body.querySelectorAll("button, input[type=checkbox]")].map((b, i) => ({
      i,
      label: (b.getAttribute("aria-label") || b.getAttribute("data-kt") || b.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60),
      cmd: b.getAttribute("data-cmd"),
      params: b.getAttribute("data-params"),
      disabled: b.disabled,
      menu: b.getAttribute("aria-haspopup") === "menu" || b.classList.contains("kr-split-arrow") || b.classList.contains("kr-combo-arrow"),
      group: b.closest("[data-group]")?.getAttribute("data-group") ?? b.closest(".kr-group")?.querySelector(".kr-group-title")?.textContent ?? "",
    }));
  });
}

async function selectTab(page, name) {
  return page.evaluate((name) => {
    const tab = [...document.querySelectorAll(".kr-tabs [role=tab], .kr-tabs .kr-tab")].find((t) => t.textContent.trim() === name);
    if (!tab) return false;
    tab.click();
    return true;
  }, name);
}

async function clickControl(page, c) {
  return page.evaluate((c) => {
    const body = document.querySelector(".kr-ribbon-body");
    const list = [...body.querySelectorAll("button, input[type=checkbox]")];
    let el = list[c.i];
    const lab = (b) => (b.getAttribute("aria-label") || b.getAttribute("data-kt") || b.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60);
    if (!el || lab(el) !== c.label) el = list.find((b) => lab(b) === c.label && b.getAttribute("data-cmd") === c.cmd);
    if (!el) return false;
    el.click();
    return true;
  }, c);
}

/** What happened after an action. */
function outcome(base, after, errors) {
  const o = [];
  if (after.dialogs.length > base.dialogs.length) {
    const id = after.dialogs[after.dialogs.length - 1];
    o.push(after.registered[after.registered.length - 1] ? `dialog ${id}` : `UNREGISTERED dialog ${id}`);
  }
  const newPanes = after.panes.filter((p) => !base.panes.includes(p));
  if (newPanes.length) o.push(`pane ${newPanes.join(",")}`);
  if (after.backstage && !base.backstage) o.push("backstage");
  if (after.digest !== base.digest) o.push(`doc ${changedParts(base, after).join("+")}`);
  if (after.view !== base.view) o.push("view");
  if (after.selection !== base.selection) o.push("selection");
  if (after.menu) o.push("menu");
  return o;
}

async function sweepTab(page, doc, docLabel, tab, ctx, consoleBuf) {
  await prepare(page, doc, ctx);
  if (!(await selectTab(page, tab))) {
    record({ area: "tab", doc: docLabel, id: tab, status: "fail", note: `tab not shown in context ${ctx}` });
    return;
  }
  await page.waitForTimeout(300);
  const tabErrors = errText(await drain(page, consoleBuf));
  const layout = await layoutIssues(page, ".kr-ribbon-body");
  record({ area: "tab", doc: docLabel, id: tab, status: tabErrors.length ? "fail" : layout.length ? "layout" : "pass", layout, errors: tabErrors, note: [layout.length ? `${layout.length} layout` : "", tabErrors[0]].filter(Boolean).join("; ") });
  await shots(page, `tab-${docLabel}-${tab.replace(/\W+/g, "_")}`, ".kr-ribbon-body");
  const controls = await controlsOf(page);
  let dirty = false;
  for (const c of controls) {
    if (c.disabled || RIBBON_LABEL_SKIP.test(c.label)) continue;
    if (c.cmd && RIBBON_SKIP.test(c.cmd)) {
      record({ area: "ribbon", doc: docLabel, id: `${tab} › ${c.group} › ${c.label}`, status: "skip", note: c.cmd });
      continue;
    }
    // A contextual tab goes when its selection does (undo deselects a picture): start again.
    if (!dirty && !(await page.evaluate((t) => [...document.querySelectorAll(".kr-tabs [role=tab]")].some((x) => x.textContent.trim() === t && x.getAttribute("aria-selected") === "true"), tab))) dirty = true;
    if (dirty) {
      await prepare(page, doc, ctx);
      await selectTab(page, tab);
      await page.waitForTimeout(250);
      dirty = false;
    }
    const base = await state(page);
    await drain(page, consoleBuf);
    const id = `${tab} › ${c.group} › ${c.label || c.cmd || `#${c.i}`}`;
    if (!(await clickControl(page, c))) {
      record({ area: "ribbon", doc: docLabel, id, status: "fail", note: "control vanished" });
      dirty = true;
      continue;
    }
    await page.waitForTimeout(350);
    const after = await state(page);
    const did = outcome(base, after);
    const errors = errText(await drain(page, consoleBuf));
    let menuRows = 0;
    let menuFails = 0;
    if (after.menu && c.menu) {
      // Each row of the menu (and its galleries' first tiles), reopening it each time.
      const rows = await page.evaluate(() => {
        const m = [...document.querySelectorAll(".kr-popover")].pop() ?? [...document.querySelectorAll(".kr-menu")].pop();
        if (!m) return [];
        const items = [...m.querySelectorAll("[data-row], [data-i], .kr-gallery-tile, [role=option], .kr-colors button")];
        return items.map((el, k) => ({ k, label: (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 50), disabled: el.getAttribute("aria-disabled") === "true" || el.disabled, submenu: el.hasAttribute("data-submenu") }));
      });
      await reset(page, base);
      // Galleries: the first three tiles and the last.
      const pick = rows.filter((r, k) => !r.disabled && (rows.length <= 40 || k < 3 || k === rows.length - 1 || !/^\s*$/.test(r.label) && k < 40));
      for (const row of pick) {
        if (!(await page.evaluate((t) => [...document.querySelectorAll(".kr-tabs [role=tab]")].some((x) => x.textContent.trim() === t && x.getAttribute("aria-selected") === "true"), tab))) {
          await prepare(page, doc, ctx);
          await selectTab(page, tab);
          await page.waitForTimeout(250);
        }
        const b2 = await state(page);
        await clickControl(page, c);
        await page.waitForTimeout(250);
        const clicked = await page.evaluate((row) => {
          const m = [...document.querySelectorAll(".kr-popover")].pop() ?? [...document.querySelectorAll(".kr-menu")].pop();
          if (!m) return false;
          const items = [...m.querySelectorAll("[data-row], [data-i], .kr-gallery-tile, [role=option], .kr-colors button")];
          const el = items[row.k];
          if (!el) return false;
          el.click();
          return true;
        }, row);
        await page.waitForTimeout(row.submenu ? 300 : 350);
        let subNote = "";
        if (row.submenu) {
          // First row of the submenu.
          const sub = await page.evaluate(() => {
            const menus = [...document.querySelectorAll(".kr-menu")];
            if (menus.length < 2) return null;
            const first = menus[menus.length - 1].querySelector("[data-row]:not([aria-disabled=true]), [data-i]");
            if (!first) return null;
            const label = first.textContent.trim().slice(0, 40);
            first.click();
            return label;
          });
          subNote = sub ? ` › ${sub}` : " (empty submenu)";
          await page.waitForTimeout(350);
        }
        const a2 = await state(page);
        const e2 = errText(await drain(page, consoleBuf));
        const did2 = outcome(b2, a2).filter((x) => x !== "menu");
        const rs = await reset(page, b2);
        menuRows++;
        const rid = `${id} ▸ ${row.label || `#${row.k}`}${subNote}`;
        const st = !clicked || e2.length || rs.undo === "failed" || did2.some((x) => x.startsWith("UNREGISTERED")) ? "fail" : did2.length ? "pass" : "noop";
        if (st === "fail") menuFails++;
        record({ area: "menu", doc: docLabel, id: rid, status: st, errors: e2, note: [!clicked ? "row vanished" : "", did2.join(", "), rs.undo && `undo ${rs.undo}`, e2[0]].filter(Boolean).join("; ") });
        if (!rs.clean) {
          await prepare(page, doc, ctx);
          await selectTab(page, tab);
          await page.waitForTimeout(250);
        }
      }
      record({ area: "ribbon", doc: docLabel, id, status: errors.length ? "fail" : "pass", errors, note: [`menu ${menuRows} rows${menuFails ? `, ${menuFails} failed` : ""}`, errors[0]].filter(Boolean).join("; ") });
      continue;
    }
    const rs = await reset(page, base);
    const st = errors.length || rs.undo === "failed" || did.some((x) => x.startsWith("UNREGISTERED")) ? "fail" : did.length ? "pass" : "noop";
    record({ area: "ribbon", doc: docLabel, id, status: st, cmd: c.cmd, errors, note: [c.cmd, st === "noop" ? `selection "${base.selText}"` : null, did.join(", "), rs.undo && `undo ${rs.undo}`, errors[0]].filter(Boolean).join("; ") });
    if (!rs.clean) dirty = true;
  }
}

async function sweepRibbon(page, doc, docLabel, consoleBuf) {
  await prepare(page, doc, "text");
  const tabs = await page.evaluate(() => window.__sweep.tabs.TABS.map((t) => t.label ?? t.name));
  for (const tab of tabs.filter(tabOnly)) await sweepTab(page, doc, docLabel, tab, "text", consoleBuf);
  for (const [tab, ctx] of Object.entries(TAB_CONTEXT).filter(([t]) => tabOnly(t))) await sweepTab(page, doc, docLabel, tab, ctx, consoleBuf);
}

/** Every tab at a narrow window: groups fold, nothing may overflow. */
async function sweepLayout(browser, doc, docLabel, consoleBuf) {
  for (const width of [1024, 1440]) {
    const page = await newPage(browser, consoleBuf, width);
    await prepare(page, doc, "text");
    const tabs = await page.evaluate(() => window.__sweep.tabs.TABS.map((t) => t.label ?? t.name));
    for (const tab of tabs.filter(only)) {
      await selectTab(page, tab);
      await page.waitForTimeout(250);
      const layout = await layoutIssues(page, ".kr-ribbon-body");
      const errors = errText(await drain(page, consoleBuf));
      await shots(page, `ribbon-${width}-${tab}`, ".kr-ribbon-body");
      record({ area: "layout", doc: docLabel, id: `${tab} @${width}px`, status: errors.length ? "fail" : layout.length ? "layout" : "pass", layout, errors, note: [layout.slice(0, 3).map((x) => `${x.kind} ${x.el}`).join(" | "), errors[0]].filter(Boolean).join("; ") });
    }
    await page.close();
  }
}

async function newPage(browser, consoleBuf, width = 2200) {
  const page = await browser.newPage({ viewport: { width, height: 1000 } });
  await page.addInitScript(PAGE_HELPERS);
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (/Failed to load resource.*404/.test(t) && !/__kdx|\/src\//.test(m.location()?.url ?? "")) return;
    consoleBuf.push({ kind: "console", text: t });
  });
  page.on("pageerror", (e) => consoleBuf.push({ kind: "pageerror", text: e.message }));
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  // File pickers (Insert › Pictures, Change Picture) get the sweep's picture.
  page.on("filechooser", (fc) => fc.setFiles(PICTURE).catch(() => {}));
  page.on("popup", (p) => p.close().catch(() => {}));
  return page;
}

// ── scenarios: flows across dialogs, panes and the ribbon ─────────────────────────
/** [name, context, body]: the body runs in the page (`ed`, `q`, `sleep`, `titles`) and returns
 *  null when all is well, else what went wrong. */
const SCENARIOS = [
  ["TOC › Modify › Modify Style stacks over the TOC", "text", `
    ed.openDialog("toc"); await sleep(700);
    [...document.querySelectorAll(".kdx-dialog button")].find((b) => b.textContent.trim() === "Modify…").click(); await sleep(500);
    [...document.querySelectorAll(".kdx-dialog button")].filter((b) => b.textContent.trim() === "Modify…").pop().click(); await sleep(900);
    const open = titles();
    if (open.join("|") !== "Table of Contents|Table of Contents Styles|Modify Style") return "open: " + open.join(", ");
    [...document.querySelectorAll(".kdx-dialog")].pop().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await sleep(400);
    return titles().join("|") === "Table of Contents|Table of Contents Styles" ? null : "after Escape: " + titles().join(", ");`],
  ["Customize Ribbon changes show when it closes", "text", `
    ed.openDialog("customizeRibbon"); await sleep(600);
    const eng = (p) => ed.client.run("cmd.run", { doc: ed.state.doc, id: "tools.customizeRibbon", params: p });
    await eng({ hide: "Draw" }); await eng({ newTab: { name: "Sweep", after: "Home" } }); await eng({ qatAdd: "file.print" });
    ed.closeDialog(); await sleep(800);
    const tabs = [...document.querySelectorAll(".kr-tabs [role=tab]")].map((t) => t.textContent);
    const qat = [...document.querySelectorAll(".kr-qat button")].map((b) => b.getAttribute("aria-label"));
    if (tabs.includes("Draw") || tabs[2] !== "Sweep") return "tabs: " + tabs.join(", ");
    return qat.includes("Print") ? null : "QAT: " + qat.join(", ");`],
  ["Split Cells offers Merge for several cells", "table", `
    await ed.run("caret.right", { extend: true }); await ed.run("caret.down", { extend: true });
    ed.openDialog("splitCells"); await sleep(800);
    const box = [...document.querySelectorAll(".kdx-dialog input[type=checkbox]")][0];
    return box && box.checked && !box.disabled ? null : "Merge cells before split is " + (box ? (box.disabled ? "disabled" : "off") : "missing");`],
  ["Format Shape shows a text box's alignment and direction", "textBox", `
    await ed.run("shape.alignText", { anchor: "b" }); await ed.run("shape.textDirection", { dir: "vert" });
    ed.togglePane("formatShape", true); await sleep(1500);
    const v = [...document.querySelectorAll("[data-pane=formatShape] select")].map((x) => x.value);
    return v.includes("b") && v.includes("vert") ? null : "selects: " + v.join(", ");`],
  ["Insert › Pictures inserts the picked file", "caret", `
    const before = (await q("doc.digest")).parts.media;
    await ed.run("insert.picture", {}); await sleep(1500);
    return (await q("doc.digest")).parts.media !== before ? null : "no picture inserted";`],
  ["Create Link offers the empty text boxes and links to one", "caret", `
    const esc = async () => ed.apply((await ed.client.run("input.key", { doc: ed.state.doc, key: "Escape", code: "Escape", mods: {} })).patch);
    await ed.run("caret.docEnd"); await ed.run("insert.textBox", { text: "Full" }); await esc(); await esc();
    await ed.run("caret.docEnd"); await ed.run("insert.textBox", { text: "Also full" }); await esc(); await esc();
    await ed.run("caret.docEnd"); await ed.run("insert.textBox", {}); await esc(); await esc();
    await ed.run("select.objects", { index: 0 });
    ed.openDialog("linkTextBox"); await sleep(1200);
    const offered = [...document.querySelectorAll(".kdx-dialog [role=option]")].map((o) => o.textContent.trim());
    if (offered.length !== 1) return "offered: " + offered.join(", ");
    [...document.querySelectorAll(".kdx-dialog [data-variant=primary]")].pop().click(); await sleep(600);
    const err = document.querySelector(".kdx-dialog .kdx-error");
    return err ? "Link: " + err.textContent : null;`],
  ["Icons lists the library with previews", "text", `
    ed.openDialog("icons"); await sleep(1200);
    const n = document.querySelectorAll(".kdx-dialog svg.kdx-icon-glyph path").length;
    return n > 50 ? null : n + " glyph paths";`],
  // ── canvas interactions: handles, crop, hover tips, find, formatting state, engine requests ──
  ["Table handles show with the caret; dragging them shows where the table goes", "table", `
    const kinds = () => [...document.querySelectorAll(".kdx-handles > *")].map((n) => [...n.classList].find((c) => c.startsWith("kdx-handle-") || c === "kdx-guide-drag"));
    await sleep(300);
    if (!kinds().includes("kdx-handle-tableMove") || !kinds().includes("kdx-handle-tableResize")) return "handles: " + kinds().join(",");
    const m = ed.state.selection.handles.find((h) => h.kind === "tableMove").rect;
    const P = (c, a) => ed.client.run(c, { doc: ed.state.doc, mods: {}, ...a }).then((r) => (r.patch && ed.apply(r.patch), r));
    await P("pointer.down", { page: m.page, x: m.x + 3, y: m.y + 3, clicks: 1, button: 0 });
    await P("pointer.move", { page: m.page, x: m.x + 50, y: m.y + 80, buttons: 1 }); await sleep(200);
    const moving = kinds().includes("kdx-handle-tableOutline");
    await P("pointer.up", { page: m.page, x: m.x + 3, y: m.y + 3 }); await sleep(200);
    if (!moving) return "no outline while dragging the move handle: " + kinds().join(",");
    if (kinds().includes("kdx-handle-tableOutline")) return "the outline stayed after the drop";
    // The resize handle: the table's new outline while it is dragged.
    const cells = ed.state.selection.handles.filter((h) => h.kind === "tableResize");
    const z = cells[0].rect;
    await P("pointer.down", { page: z.page, x: z.x + 2, y: z.y + 2, clicks: 1, button: 0 });
    await P("pointer.move", { page: z.page, x: z.x + 30, y: z.y + 20, buttons: 1 }); await sleep(200);
    const resizing = kinds().includes("kdx-handle-tableOutline");
    await P("pointer.up", { page: z.page, x: z.x + 2, y: z.y + 2 });
    return resizing ? null : "no outline while dragging the resize handle";`],
  ["Rotating a shape turns its frame while the handle is dragged", "shape", `
    await sleep(300);
    const f = ed.state.selection.handles?.find((h) => h.kind === "shape")?.rect;
    if (!f) return "no shape frame: " + JSON.stringify(ed.state.selection.handles);
    const zoom = ed.state.view.zoom || 1;
    const P = (c, a) => ed.client.run(c, { doc: ed.state.doc, mods: {}, ...a }).then((r) => (r.patch && ed.apply(r.patch), r));
    const cx = f.x + f.w / 2, top = f.y - 18 / zoom;
    const d = await P("pointer.down", { page: f.page, x: cx, y: top, clicks: 1, button: 0 });
    if (d.cursor !== "grab") return "rotate handle cursor: " + d.cursor;
    const m = await P("pointer.move", { page: f.page, x: f.x + f.w + 60, y: f.y + f.h / 2, buttons: 1 }); await sleep(200);
    const frame = document.querySelector(".kdx-handle-shape");
    const turned = (frame?.style.transform ?? "").includes("rotate(");
    await P("pointer.up", { page: f.page, x: f.x + f.w + 60, y: f.y + f.h / 2 }); await sleep(200);
    if (!turned || m.cursor !== "grabbing") return "while dragging: " + frame?.style.transform + " cursor " + m.cursor;
    const after = ed.state.selection.handles?.find((h) => h.kind === "shape");
    return after?.rotation > 45 ? null : "after the drop: " + JSON.stringify(after);`],
  ["Crop mode: crop marks, a side dragged in, Esc leaves it", "picture", `
    await ed.run("ui.crop"); await sleep(300);
    const has = (k) => !!document.querySelector(".kdx-handle-" + k);
    if (!has("crop") || !has("cropSource") || ed.state.commands["ui.crop"]?.checked !== true) return "not in crop mode";
    if (document.querySelectorAll(".kdx-crop").length !== 8) return "crop marks: " + document.querySelectorAll(".kdx-crop").length;
    const f = ed.state.selection.handles.find((h) => h.kind === "crop").rect;
    const P = (c, a) => ed.client.run(c, { doc: ed.state.doc, mods: {}, ...a }).then((r) => (r.patch && ed.apply(r.patch), r));
    const y = f.y + f.h / 2;
    await P("pointer.down", { page: f.page, x: f.x + f.w, y, clicks: 1, button: 0 });
    await P("pointer.move", { page: f.page, x: f.x + f.w * 0.6, y, buttons: 1 }); await sleep(200);
    if (!has("cropShade")) return "no shade while dragging";
    await P("pointer.up", { page: f.page, x: f.x + f.w * 0.6, y }); await sleep(200);
    const pic = await q("picture.selected");
    if (Math.abs(pic.width - f.w * 0.6) > 1.5) return "width after the crop: " + pic.width + " (was " + f.w + ")";
    const k = await ed.client.run("input.key", { doc: ed.state.doc, key: "Escape", code: "Escape", mods: {} }); ed.apply(k.patch); await sleep(200);
    if (has("crop") || !has("picture")) return "Esc didn't leave crop mode";
    await ed.run("edit.undo"); await sleep(200);
    return Math.abs((await q("picture.selected")).width - f.w) < 1.5 ? null : "undo didn't put the crop back";`],
  ["Hover tips: comment, tracked change, field and footnote", "caret", `
    await ed.run("review.trackChanges", { value: false }); await ed.run("caret.docEnd");
    await ed.run("text.insert", { text: " Kiln comment" }); await ed.run("select.text", { text: "Kiln comment" });
    await ed.run("review.newComment", { text: "Check the kiln" }); await ed.run("caret.docEnd");
    await ed.run("review.trackChanges", { value: true }); await ed.run("text.insert", { text: " Ash insert" }); await ed.run("review.trackChanges", { value: false });
    await ed.run("text.insert", { text: " " }); await ed.run("insert.field", { instr: "DATE" });
    await ed.run("caret.docEnd"); await ed.run("insert.bookmark", { name: "SweepEnd" });
    await ed.run("references.footnote"); await ed.run("text.insert", { text: "A note text" });
    // Where everything is now (the note may have pushed lines onto the next page).
    await ed.run("edit.goto", { bookmark: "SweepEnd" });
    const rectOf = async (text) => { await ed.run("select.text", { text }); return ed.state.selection.rects[0]; };
    const want = [["comment", await rectOf("Kiln comment"), "Check the kiln"], ["revision", await rectOf("Ash insert"), "Inserted: "]];
    await ed.run("caret.right"); await ed.run("caret.right"); await ed.run("caret.right", { extend: true });
    want.push(["field", ed.state.selection.rects[0], "DATE"]);
    await ed.run("edit.goto", { bookmark: "SweepEnd" });
    // Past the bookmark's markers (they take no room) onto the reference mark.
    for (let i = 0; i < 3 && !ed.state.selection.rects.length; i++) await ed.run("caret.right", { extend: true });
    if (!ed.state.selection.rects.length) {
      await ed.run("edit.goto", { bookmark: "SweepEnd" });
      for (let i = 0; i < 3 && !ed.state.selection.rects.length; i++) await ed.run("caret.left", { extend: true });
    }
    if (!ed.state.selection.rects[0]) return "footnote ref not selected: " + JSON.stringify(ed.state.selection).slice(0, 300);
    want.push(["footnote", ed.state.selection.rects[0], "A note text"]);
    await ed.run("caret.docEnd"); await sleep(300);
    const scroller = document.querySelector(".kdx-docview .kdx-scroller") ?? document.querySelector(".kdx-docview > div");
    const tipAt = async (rect) => {
      // On screen first, below the banners over the page's top.
      const box = (document.querySelector(".kdx-docview") ?? document.body).getBoundingClientRect();
      const r0 = ed.toClient(rect);
      const sc = document.querySelector(".kdx-content")?.parentElement;
      if (r0 && sc && (r0.top < box.top + 120 || r0.bottom > box.bottom - 40)) { sc.scrollTo({ top: sc.scrollTop + r0.top - (box.top + box.height / 2), behavior: "instant" }); await sleep(900); }
      const r = ed.toClient(rect);
      if (!r) return "(not on screen)";
      // At the canvas itself: a banner over the page's top (other managers' citations) would take a real pointer.
      const target = document.querySelector(".kdx-content") ?? scroller;
      document.querySelector(".kdx-tooltip") && (document.querySelector(".kdx-tooltip").style.display = "none");
      target.dispatchEvent(new PointerEvent("pointermove", { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, pointerId: 1 }));
      await sleep(900);
      const t = document.querySelector(".kdx-tooltip");
      return t && t.style.display !== "none" ? t.textContent : "(no tip over " + (target.className || target.tagName) + " at " + Math.round(r.left) + "," + Math.round(r.top) + ")";
    };
    const out = [];
    for (const [kind, rect, text] of want) {
      const tip = await tipAt(rect);
      if (!tip.includes(text)) out.push(kind + ": " + tip);
    }
    return out.length ? out.join("; ") : null;`],
  ["The Navigation pane's search highlights every match", "text", `
    ed.togglePane("navigation", true); await sleep(600);
    const input = document.querySelector("[data-pane=navigation] input") ?? [...document.querySelectorAll("input")].find((i) => i.placeholder === "Search document");
    if (!input) return "no search box";
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    set.call(input, "e"); input.dispatchEvent(new Event("input", { bubbles: true })); await sleep(1200);
    const hits = document.querySelectorAll(".kdx-hit").length;
    const rows = [...document.querySelectorAll("[role=listbox][aria-label=Results] [role=option]")].length;
    const count = ed.state.highlights?.count;
    if (!(hits >= 2) || rows !== Math.min(count, 500)) return "hits " + hits + ", rows " + rows + ", count " + count;
    if (!document.querySelector(".kdx-hit-current")) return "no current match";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); await sleep(500);
    const active = [...document.querySelectorAll("[aria-label=Results] [role=option]")].findIndex((o) => o.getAttribute("aria-selected") === "true");
    if (active !== ed.state.highlights?.current) return "active row " + active + " vs current " + ed.state.highlights?.current;
    set.call(input, ""); input.dispatchEvent(new Event("input", { bubbles: true })); await sleep(800);
    return document.querySelectorAll(".kdx-hit").length ? "highlights stayed after clearing" : null;`],
  ["Underline styles, double strikethrough and the italic caret reach the UI", "text", `
    await ed.run("format.underline", { style: "wave" }); await ed.run("format.set", { props: { doubleStrike: true } });
    if (ed.state.format.underline !== "wave" || ed.state.format.doubleStrike !== true) return "format: " + ed.state.format.underline + " " + ed.state.format.doubleStrike;
    ed.openDialog("font"); await sleep(900);
    const sel = [...document.querySelectorAll(".kdx-dialog select")].find((x) => [...x.options].some((o) => o.value === "doubleWave"));
    const dbl = [...document.querySelectorAll(".kdx-dialog label")].find((l) => /Double strikethrough/i.test(l.textContent))?.querySelector("input");
    const shown = [sel?.value, dbl?.checked];
    ed.closeDialog(); await sleep(200);
    if (shown[0] !== "wave" || shown[1] !== true) return "Font dialog shows " + shown.join(", ");
    // Inside the italic text: collapsed to its start, one character in.
    await ed.run("format.italic", { value: true }); await ed.run("caret.left"); await ed.run("caret.right"); await sleep(100);
    return ed.state.selection.caret?.slant > 0 ? null : "caret not slanted in italic text";`],
  ["New Window and Load System Fonts answer with a message", "text", `
    const seen = []; const apply = ed.apply.bind(ed);
    ed.apply = (p) => (seen.push(...(p.uiRequests ?? [])), apply(p));
    await ed.run("view.newWindow"); await ed.run("font.loadSystem"); await sleep(300); ed.apply = apply;
    const msgs = seen.filter((r) => r.kind === "message").map((r) => r.text);
    if (msgs.length !== 2) return "requests: " + JSON.stringify(seen);
    return ed.state.commands["view.newWindow"]?.enabled === false ? null : "New Window still enabled";`],
  ["Insert Cells › Shift cells right", "table", `
    const before = (await q("table.info"));
    ed.openDialog("insertCells"); await sleep(600);
    const radio = [...document.querySelectorAll(".kdx-dialog label")].find((l) => l.textContent.trim() === "Shift cells right")?.querySelector("input");
    if (!radio) return "no Shift cells right";
    radio.click(); await sleep(100);
    [...document.querySelectorAll(".kdx-dialog [data-variant=primary]")].pop().click(); await sleep(800);
    const after = await q("table.info");
    return JSON.stringify(after) !== JSON.stringify(before) ? null : "table unchanged: " + JSON.stringify(after).slice(0, 200);`],
  ["Other managers' citations hover as citations and right-click offers citation entries", "caret", `
    const list = await ed.client.run("cite.list", { doc: ed.state.doc });
    const c = list.find((x) => x.kind !== "key" && x.where && x.noteIndex === 0);
    if (!c) return null;
    await ed.client.run("cite.select", { doc: ed.state.doc, id: c.id }).then((r) => ed.apply(r.patch)); await sleep(500);
    await ed.run("caret.right"); await sleep(300);
    const w = c.where;
    const h = (await ed.client.run("pointer.move", { doc: ed.state.doc, page: w.page, x: w.x + w.w / 2, y: w.y + w.h / 2, mods: {}, buttons: 0 })).hover;
    if (h?.kind !== "citation" || h.citationId !== c.id) return c.kind + " hover: " + JSON.stringify(h);
    const cur = (await ed.client.run("cite.list", { doc: ed.state.doc })).find((x) => x.id === c.id).where;
    const r = ed.toClient(cur);
    if (!r) return "citation not on screen";
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const t = document.elementFromPoint(x, y);
    t.dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y, bubbles: true, pointerId: 1 })); await sleep(500);
    t.dispatchEvent(new MouseEvent("contextmenu", { clientX: x, clientY: y, bubbles: true, button: 2 })); await sleep(900);
    const items = [...document.querySelectorAll(".kr-menu [role=menuitem], .kr-popover [role=menuitem]")].map((i) => i.textContent.trim());
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    return items.some((i) => i.startsWith("Edit Citation")) ? null : c.kind + " menu: " + items.slice(0, 12).join(" | ");`],
];

async function sweepScenarios(page, doc, docLabel, consoleBuf) {
  for (const [name, ctx, body] of SCENARIOS.filter(([n]) => only(n))) {
    await prepare(page, doc, ctx);
    await drain(page, consoleBuf);
    const problem = await page
      .evaluate(`(async () => { const ed = window.__kdxEditor; const q = window.__sweep.q; const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const titles = () => [...document.querySelectorAll(".kdx-dialog h2")].map((h) => h.textContent); ${body} })()`)
      .catch((e) => `threw: ${e.message}`);
    const errors = errText(await drain(page, consoleBuf));
    record({ area: "scenario", doc: docLabel, id: name, status: problem || errors.length ? "fail" : "pass", errors, note: [problem, errors[0]].filter(Boolean).join("; ") });
  }
}

// ── run ─────────────────────────────────────────────────────────────────────────
const browser = await chromium.launch({ headless: true, channel: process.env.SWEEP_CHANNEL ?? "chrome" });
const consoleBuf = [];
const page = await newPage(browser, consoleBuf);
// `--no-new`: only the given documents.
const docs = [...(args["no-new"] ? [] : [null]), ...DOCS.map((d) => {
  const copy = join(OUT, "docs", basename(d));
  copyFileSync(d, copy);
  return copy;
})];
const t0 = Date.now();
for (const doc of docs) {
  const label = doc ? basename(doc, ".docx") : "new";
  try {
    if (PARTS.has("scenarios")) await sweepScenarios(page, doc, label, consoleBuf);
    if (PARTS.has("dialogs")) await sweepDialogs(page, doc, label, consoleBuf);
    if (PARTS.has("panes")) await sweepPanes(page, doc, label, consoleBuf);
    if (PARTS.has("backstage")) await sweepBackstage(page, doc, label, consoleBuf);
    if (PARTS.has("ribbon")) await sweepRibbon(page, doc, label, consoleBuf);
    if (PARTS.has("layout")) await sweepLayout(browser, doc, label, consoleBuf);
  } catch (e) {
    record({ area: "sweep", doc: label, id: "crashed", status: "fail", note: String(e?.stack ?? e).slice(0, 400) });
  }
}
await browser.close();

// ── matrix ──────────────────────────────────────────────────────────────────────
const matrix = {};
for (const r of results) {
  const k = `${r.area}|${r.doc}`;
  matrix[k] ??= { area: r.area, doc: r.doc, pass: 0, noop: 0, layout: 0, fail: 0, skip: 0 };
  matrix[k][r.status] = (matrix[k][r.status] ?? 0) + 1;
}
const lines = ["", `Sweep (${Math.round((Date.now() - t0) / 1000)} s): ${OUT}`, "area       doc               pass  noop  layout  fail  skip"];
for (const m of Object.values(matrix)) lines.push(`${m.area.padEnd(10)} ${m.doc.padEnd(16).slice(0, 16)}  ${String(m.pass).padStart(4)}  ${String(m.noop).padStart(4)}  ${String(m.layout).padStart(6)}  ${String(m.fail).padStart(4)}  ${String(m.skip).padStart(4)}`);
const fails = results.filter((r) => r.status === "fail");
if (fails.length) lines.push("", "Failures:", ...fails.map((r) => `  ${r.area} ${r.doc} ${r.id}: ${r.note}`));
console.log(lines.join("\n"));
writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, 1));
writeFileSync(join(OUT, "summary.txt"), lines.join("\n") + "\n");
process.exitCode = fails.length ? 1 : 0;
