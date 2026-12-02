// UI sweep: drives the real editor in headless Chrome against the dev harness and exercises every
// ribbon control (built-in and contextual tabs, their menus and galleries), every registered
// dialog (opened by its `ui.dialog` id, OK with typical values, undo), every pane and every File
// page. It records console errors, unhandled rejections, failed host calls, layout breakage
// (overflowing, clipped and overlapping elements) and light/dark screenshots, and prints a matrix.
// The format-free parts (capture, layout checks, the ribbon / dialog / pane loops, the matrix) are
// the office kit's `dev/sweep-kit.mjs`; this file is the DOCX side: contexts, the digest, undo.
//
//   npm run dev                                   # in another shell (or SWEEP_URL)
//   node dev/sweep.mjs                            # new document, every part
//   node dev/sweep.mjs --docs a.docx,b.docx       # also these documents (opened from copies)
//   node dev/sweep.mjs --parts dialogs,panes --only font,para --out /tmp/kdx-sweep
//
// Parts: ribbon, dialogs, panes, backstage, layout (ribbon tabs at a narrow width). `--only`
// filters dialog/pane/tab ids by substring; `--shots 0` skips screenshots. Uses Playwright from
// the apps/key-office workspace's node_modules and the installed Google Chrome (SWEEP_CHANNEL), always headless.
import { copyFileSync, mkdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { launch, parseArgs, PNG, Sweep } from "../../office-kit/dev/sweep-kit.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../src");

const args = parseArgs();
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
mkdirSync(join(OUT, "docs"), { recursive: true });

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
/** Dialogs whose OK makes a new document (Labels › New Document): Key gives it a tab of its own,
 *  but the harness puts it in this editor's place, so the sweep cancels them instead. */
const CANCEL = new Set(["labels"]);
/** Dialogs whose change isn't on the undo stack (document protection, as in Word). */
const NO_UNDO = new Set(["lockTracking"]);
/** Dialogs whose default button keeps them open (Find Next, Insert, Mark; Manual Hyphenation's Yes
 *  goes on to the next word). */
const KEEP_OPEN = new Set(["find", "replace", "goto", "symbol", "specialCharacters", "crossReference", "markEntry", "tocOptions", "captionNumbering", "newLabel", "manualHyphenation"]);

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

// ── the DOCX adapter: a document in a context, its digest, undo ─────────────────
async function inPageSetup(page) {
  await sweep.wrapHost(page, ["doc.digest"]);
  await page.evaluate(async (src) => {
    const ed = window.__kdxEditor;
    const S = window.__sweep;
    S.mod = await import(`/@fs${src}/state/editor.ts`);
    S.tabs = await import(`/@fs${src}/ribbon/tabs/index.ts`);
    S.q = (name, params) => ed.client.run("query", { doc: ed.state.doc, name, params });
    S.digest = () => S.q("doc.digest").then((d) => d, () => null);
  }, src);
}

/** Opens the document (new, or a copy of a file) in a fresh page load and applies a context. */
async function prepare(page, doc, ctx) {
  currentCtx = ctx;
  currentDoc = doc;
  const url = doc ? `${BASE}/?path=${encodeURIComponent(doc)}` : `${BASE}/?new=1`;
  await page.goto(url);
  await sweep.editorReady(page, ".kdx-page");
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


const sweep = new Sweep({ out: OUT, only: ONLY, shots: SHOTS, editor: "__kdxEditor", dialog: DLG, ignore: /unknown query `(shape\.format|section\.at)`/, adapter: { prepare, state, reset, changedParts } });

// ── dialogs ─────────────────────────────────────────────────────────────────────
async function sweepDialogs(page, doc, docLabel) {
  await prepare(page, doc, "text");
  const ids = await page.evaluate(() => window.__sweep.mod.registeredDialogs());
  await sweep.sweepDialogs(page, doc, docLabel, { ids, skip: DIALOG_SKIP, context: DIALOG_CONTEXT, defaultContext: "text", fill: FILL, noDocChange: NO_DOC_CHANGE, expectOkError: EXPECT_OK_ERROR, noUndo: NO_UNDO, keepOpen: KEEP_OPEN, cancel: CANCEL });
}

// ── panes ───────────────────────────────────────────────────────────────────────
async function sweepPanes(page, doc, docLabel) {
  await prepare(page, doc, "shape");
  const panes = await page.evaluate(() => window.__sweep.mod.registeredPanes().map((p) => p.id));
  await sweep.sweepPanes(page, doc, docLabel, panes, "shape");
}

// ── backstage ───────────────────────────────────────────────────────────────────
async function sweepBackstage(page, doc, docLabel) {
  await prepare(page, doc, "text");
  for (const p of ["home", "new", "open", "info", "saveAs", "print", "export", "options"].filter(only)) {
    const base = await state(page);
    await sweep.drain(page);
    await page.evaluate((p) => window.__kdxEditor.run("ui.backstage", { page: p }), p);
    const shown = await page
      .waitForSelector(".kbs", { timeout: 2500 })
      .then(() => true)
      .catch(() => false);
    await page.waitForTimeout(800);
    const r = { area: "backstage", doc: docLabel, id: p, status: shown ? "pass" : "fail", note: shown ? "" : "not shown" };
    if (shown) {
      r.layout = await sweep.layoutIssues(page, ".kbs");
      await sweep.shots(page, `backstage-${docLabel}-${p}`, ".kbs");
    }
    await reset(page, base);
    r.errors = sweep.errText(await sweep.drain(page));
    if (r.errors.length) r.status = "fail";
    if (r.layout?.length && r.status === "pass") r.status = "layout";
    r.note = [r.note, r.layout?.length ? `${r.layout.length} layout` : null, r.errors[0]].filter(Boolean).join("; ");
    sweep.record(r);
  }
}

// ── ribbon ──────────────────────────────────────────────────────────────────────
/** Commands the sweep never clicks: they replace or close the document, write files or leave the page. */
const RIBBON_SKIP = { label: /^(Show Compact Toolbar|Show Full Ribbon)$/, cmd: /^(file\.(save|saveAs|close|open|new|exit|print)|ui\.(newDocument|openDocument)|doc\.close|app\.)/ };

async function sweepRibbon(page, doc, docLabel) {
  await prepare(page, doc, "text");
  const tabs = await page.evaluate(() => window.__sweep.tabs.TABS.map((t) => t.label ?? t.name));
  for (const tab of tabs.filter(tabOnly)) await sweep.sweepTab(page, doc, docLabel, tab, "text", RIBBON_SKIP);
  for (const [tab, ctx] of Object.entries(TAB_CONTEXT).filter(([t]) => tabOnly(t))) await sweep.sweepTab(page, doc, docLabel, tab, ctx, RIBBON_SKIP);
}

/** Every tab at a narrow window: groups fold, nothing may overflow. */
async function sweepLayout(browser, doc, docLabel) {
  await sweep.sweepLayout(browser, doc, docLabel, { widths: [1024, 1440], tabs: (page) => page.evaluate(() => window.__sweep.tabs.TABS.map((t) => t.label ?? t.name)).then((t) => t.filter(only).map((x) => [x, "text"])) });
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

async function sweepScenarios(page, doc, docLabel) {
  for (const [name, ctx, body] of SCENARIOS.filter(([n]) => only(n))) {
    await prepare(page, doc, ctx);
    await sweep.drain(page);
    const problem = await page
      .evaluate(`(async () => { const ed = window.__kdxEditor; const q = window.__sweep.q; const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const titles = () => [...document.querySelectorAll(".kdx-dialog h2")].map((h) => h.textContent); ${body} })()`)
      .catch((e) => `threw: ${e.message}`);
    const errors = sweep.errText(await sweep.drain(page));
    sweep.record({ area: "scenario", doc: docLabel, id: name, status: problem || errors.length ? "fail" : "pass", errors, note: [problem, errors[0]].filter(Boolean).join("; ") });
  }
}

// ── run ─────────────────────────────────────────────────────────────────────────
const browser = await launch();
const page = await sweep.newPage(browser);
// `--no-new`: only the given documents.
const docs = [...(args["no-new"] ? [] : [null]), ...DOCS.map((d) => {
  const copy = join(OUT, "docs", basename(d));
  copyFileSync(d, copy);
  return copy;
})];
for (const doc of docs) {
  const label = doc ? basename(doc, ".docx") : "new";
  try {
    if (PARTS.has("scenarios")) await sweepScenarios(page, doc, label);
    if (PARTS.has("dialogs")) await sweepDialogs(page, doc, label);
    if (PARTS.has("panes")) await sweepPanes(page, doc, label);
    if (PARTS.has("backstage")) await sweepBackstage(page, doc, label);
    if (PARTS.has("ribbon")) await sweepRibbon(page, doc, label);
    if (PARTS.has("layout")) await sweepLayout(browser, doc, label);
  } catch (e) {
    sweep.record({ area: "sweep", doc: label, id: "crashed", status: "fail", note: String(e?.stack ?? e).slice(0, 400) });
  }
}
await browser.close();
sweep.finish();
