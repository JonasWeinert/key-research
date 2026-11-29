// UI sweep for the presentation editor: drives the real PptxEditor in headless Chrome against the
// dev harness (key-office-host) and exercises every ribbon tab (built-in, and contextual ones
// brought up by their context: shape, picture, table, chart, SmartArt, media, the master views)
// with its controls, menus, galleries and launchers; every registered dialog (opened by its
// `ui.dialog` id in a context it makes sense in, OK with typical values or Cancel, undone); every
// pane; the views (Normal, Slide Sorter, Reading View, the notes pane, the rail: select, add,
// duplicate, move, delete, sections; Slide Master); the ribbon's layout at 1024 and 1440 px in
// light and dark; and decks given with `--decks` (opened from copies, every slide shown, the
// dialogs and panes swept on them). It records console errors, unhandled rejections, failed host
// calls and layout breakage (overflow, clipping, overlap), takes light/dark screenshots and prints
// a part × item × deck matrix (ok / warn / fail / skip). The format-free machinery is the office
// kit's `dev/sweep-kit.mjs` (shared with docx-ui's sweep).
//
//   npm run dev -w @key/pptx-ui                       # in another shell (or SWEEP_URL / --url)
//   node dev/sweep.mjs                                # a new deck, every part but decks
//   node dev/sweep.mjs --decks /abs/a.pptx,/abs/b.pptx --out /tmp/kpx-sweep
//   node dev/sweep.mjs --parts dialogs,panes --only font,size --shots 0
//   node dev/sweep.mjs --parts ribbon --tabs "Home,Picture Format"
//   node dev/sweep.mjs --merge /tmp/a,/tmp/b --out /tmp/all       # shards' results in one matrix
//
// Output (`--out`, default $TMPDIR/kpx-sweep): summary.txt, matrix.json, results.json, shots/.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, parseArgs, PNG, Sweep } from "../../office-kit/dev/sweep-kit.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../src");

const args = parseArgs();
const BASE = (process.env.SWEEP_URL ?? args.url ?? `http://localhost:${process.env.PORT ?? 5198}`).replace(/\/$/, "");
const OUT = resolve(args.out ?? join(tmpdir(), "kpx-sweep"));
const PARTS = new Set((args.parts ?? "ribbon,dialogs,panes,views,layout,decks").split(","));
const ONLY = args.only ? args.only.split(",") : null;
const SHOTS = args.shots !== "0";
const DECKS = args.decks ? args.decks.split(",").filter(Boolean) : [];
/** `--tabs Home,Table Design`: exactly these ribbon tabs. */
const TAB_LIST = args.tabs ? args.tabs.split(",") : null;
const only = (id) => !ONLY || ONLY.some((o) => id.toLowerCase().includes(o.toLowerCase()));
const tabOnly = (t) => (TAB_LIST ? TAB_LIST.includes(t) : only(t));
mkdirSync(join(OUT, "decks"), { recursive: true });

/** 0.3 s of silence as a WAV, for a media context (Playback, Trim, Media Options). */
function wav(ms = 300) {
  const n = (8000 * ms) / 1000;
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(n * 2, 40);
  return b.toString("base64");
}
const WAV = wav();

// ── contexts: what is on the slide and selected when a tab, dialog or pane is exercised ──────
/** Steps (engine or `ui.*` commands, `@edit` = edit the selected shape's text and select it all,
 *  `@go` = show a slide) after the deck opens. Objects go on the current slide. */
const TEXT = "The quick brown fox jumps ovr the lazy dog";
const CONTEXTS = {
  slide: [],
  text: [["insert.textBox", { rect: [80, 330, 420, 90], text: TEXT }], ["@edit"]],
  word: [["insert.textBox", { rect: [80, 330, 420, 90], text: TEXT }], ["@edit"], ["text.selectWord", { at: [0, 5] }]],
  shape: [["shape.insert", { preset: "rect", rect: [560, 300, 200, 120], text: "Shape" }]],
  picture: [["insert.picture", { data: PNG, name: "sweep.png", rect: [560, 300, 160, 120] }]],
  table: [["insert.table", { rows: 3, cols: 3 }]],
  cell: [["insert.table", { rows: 3, cols: 3 }], ["@edit", { cell: [0, 0] }]],
  cells: [["insert.table", { rows: 3, cols: 3 }], ["table.selectCells", { from: [0, 0], to: [1, 1] }]],
  chart: [["insert.chart", { type: "column" }]],
  smartArt: [["insert.smartArt", { kind: "process", items: ["One", "Two", "Three"] }]],
  media: [["insert.audio", { data: WAV, name: "sweep.wav" }]],
  animated: [["shape.insert", { preset: "rect", rect: [560, 300, 200, 120], text: "Shape" }], ["animation.set", { effect: "fade" }]],
  transition: [["transition.set", { kind: "fade" }]],
  section: [["section.add", { name: "Sweep Section", at: 0 }]],
  // The deck's own layouts (a file may have none called titleAndContent).
  slides: [["slide.new", { title: "Second slide", body: "A point" }], ["slide.new", { title: "Third slide" }], ["@go", 0]],
  comment: [["shape.insert", { preset: "rect", rect: [560, 300, 200, 120], text: "Shape" }], ["comment.add", { text: "Sweep comment" }]],
  slideMaster: [["view.slideMaster", {}]],
  handoutMaster: [["view.handoutMaster", {}]],
  notesMaster: [["view.notesMaster", {}]],
};
/** Contexts whose selection is put back after an undo (by the ids the context selected). */
const RESELECT = new Set(["text", "word", "shape", "picture", "table", "cell", "cells", "chart", "smartArt", "media", "animated", "comment"]);

/** Ribbon tabs and the context they are swept in. */
const TAB_CONTEXT = {
  Home: "text",
  Insert: "slide",
  Design: "slide",
  Transitions: "slide",
  Animations: "animated",
  "Slide Show": "slides",
  Review: "comment",
  View: "slide",
  "Shape Format": "shape",
  "Picture Format": "picture",
  "Table Design": "table",
  "Table Layout": "cells",
  "Chart Design": "chart",
  "SmartArt Design": "smartArt",
  Playback: "media",
  "Slide Master": "slideMaster",
  "Handout Master": "handoutMaster",
  "Notes Master": "notesMaster",
};

/** Dialogs that need a context other than a plain slide. */
const DIALOG_CONTEXT = {
  font: "text", paragraph: "text", tabs: "text", language: "text", columns: "text", bullets: "text", link: "text", find: "text", replace: "text",
  symbol: "text", dateTime: "text", replaceFonts: "text", spelling: "text", thesaurus: "word", dictionary: "word",
  changeChartType: "chart", chartData: "chart", chartElements: "chart",
  smartArtLayout: "smartArt", smartArtText: "smartArt",
  sizePosition: "shape", altText: "shape", action: "shape", renameShape: "shape", comment: "shape",
  pictureCompress: "picture", accessibility: "picture",
  trim: "media", mediaOptions: "media",
  animationOptions: "animated", transitionOptions: "transition",
  renameSection: "section",
  renameLayout: "slideMaster", masterLayout: "slideMaster",
  handoutPlaceholders: "handoutMaster", notesPlaceholders: "notesMaster",
  zoomInsert: "slides", customShow: "slides", setupShow: "slides",
};
/** Dialogs not opened bare: they need what the sweep can't give. */
const DIALOG_SKIP = { "key-citations.convert": "converts other managers' citations, which decks don't hold (cite.convert skips them all)" };
/** Dialogs swept with Cancel only: their OK needs a file or leaves the page. */
const CANCEL_ONLY = new Set(["reuseSlides", "photoAlbum"]);
/** Dialogs whose OK leaves the deck alone (settings, navigation, reports, managers). */
const NO_DOC_CHANGE = new Set([
  "zoom", "find", "gridOptions", "dictionary", "spelling", "accessibility", "pasteSpecial", "language",
  // A manager: its default button is Close (New… / Edit… open the show's own sheet).
  "customShow",
  // The sweep's picture is 4 × 4 px: nothing to compress at any resolution.
  "pictureCompress",
]);
/** What OK asks next: Slide Size's Maximize / Ensure Fit. */
const THEN = { slideSize: [["button", "Ensure Fit"]] };
/** Dialogs whose OK may refuse on some decks (a known gap there: see KNOWN_REFUSALS). */
const EXPECT_OK_ERROR = new Set(["outline"]);
/** Refusals that are known gaps: [dialog, message, why]. */
const KNOWN_REFUSALS = [["outline", /No slides were made/, "engine: slide.fromOutline makes no slides (answers {slides: 0}) on some decks whose layouts slide.new uses fine"]];
const NO_UNDO = new Set([]);
/** Dialogs whose default button keeps them open (Find Next, Insert). */
const KEEP_OPEN = new Set(["find", "replace", "symbol", "spelling"]);
/** Typical values per dialog before OK. */
const FILL = {
  font: [["text", "Font style", "bold"], ["text", "Size", "31"]],
  paragraph: [["text", "Before", "6 pt"]],
  tabs: [["text", "Tab stop position", "3 cm"], ["button", "Set"]],
  columns: [["text", "Number of columns", "2"]],
  link: [["text", "Address", "https://example.com"]],
  find: [["text", "Find what", "quick"]],
  replace: [["text", "Find what", "quick"], ["text", "Replace with", "slow"]],
  changeChartType: [["button", "Clustered Bar"]],
  chartData: [["text", "Series name", "Revenue"]],
  chartElements: [["check", "Data labels"]],
  slideSize: [["radio", "Portrait"]],
  transitionOptions: [["text", "Duration", "1.5"]],
  animationOptions: [["text", "Animate text", "byParagraph"]],
  action: [["radio", "Hyperlink to"]],
  setupShow: [["check", "Loop continuously until 'Esc'"]],
  trim: [["text", "Start time", "0.1"]],
  mediaOptions: [["check", "Loop until Stopped"]],
  // A deck's masters may lack a placeholder already: flip it either way.
  masterLayout: [["toggle", "Title"]],
  handoutPlaceholders: [["toggle", "Header"]],
  notesPlaceholders: [["toggle", "Header"]],
  renameSection: [["text", "Section name", "Renamed"]],
  renameShape: [["text", "Name", "Renamed shape"]],
  renameLayout: [["text", "Layout name", "Renamed layout"]],
  comment: [["text", "Comment", "A sweep comment"]],
  altText: [["text", "Alt text", "A rectangle"]],
  thesaurus: [["button", "fast"]],
  smartArtText: [["text", "Diagram text", "One\nTwo\n\tTwo a\nThree"]],
  icons: [["text", "Category", "Arrows"], ["button", "Arrow up"]],
  outline: [["text", "Outline", "First slide\nSecond slide"]],
};

const DLG = ".kdx-dialog";

/** Gaps the sweep knows about, reported to the lead: warnings, not failures. `engine`: DeckCraft or
 *  key-office-host (a command enabled where it refuses, a required param it could default);
 *  `lead`: files this sweep doesn't own (the canvas's pointer tools, galleries, the kit's ribbon). */
const KNOWN = [
  { re: /query ribbonLayout: unknown command/, why: "host: no `ribbonLayout` query (the kit's Ribbon asks on every mount)" },
  { re: /`arrange\.regroup`: nothing to regroup/, why: "engine: arrange.regroup enabled with nothing to regroup" },
  { re: /`master\.deleteLayout`: slides use this layout/, why: "engine: master.deleteLayout enabled on a layout slides use" },
  { re: /`insert\.photoAlbumEdit`: this slide is not part of a photo album/, why: "engine: insert.photoAlbumEdit enabled off a photo album" },
  { re: /`smartArt\.(promote|demote|removeNode|picture)`: index is required/, why: "engine: SmartArt node commands need `index` (no default from the selected node)" },
  { re: /`table\.split`: that cell isn't merged/, why: "engine: table.split only unmerges (no rows × columns split), enabled on plain cells" },
  { re: /`animation\.painter`: shape \d+ has no animations to copy|`animation`: no animation to change/, why: "engine: Animations › Timing / Animation Painter enabled on an object without animations" },
  { re: /`comment\.(prev|next)`: no (more )?comments/, why: "engine: comment.prev / next enabled without a comment to go to" },
  { re: /`media\.posterFrame`: only videos have poster frames/, why: "engine: media.posterFrame enabled for audio" },
  { re: /`picture\.removeBackground`: no background found/, why: "the sweep's 4 × 4 picture has no background to remove" },
  { re: /`shape\.freeform`: need at least two points/, why: "lead: Shapes › Freeform runs shape.freeform without points (needs the canvas's freeform tool; ribbon/galleries.tsx)" },
  { re: /`picture\.transparentColor`: give `color`/, why: "lead: Set Transparent Color needs an eyedropper mode on the canvas" },
  { re: /`table\.drawLine`: missing `from`|`table\.eraseLine`: missing `at`/, why: "lead: Draw Table / Eraser need pen and eraser modes on the canvas" },
];

/** Controls whose click leaves the deck as it is on the sweep's context, and why (else a warning). */
const EXPECTED_NOOP = [
  [/› (Copy|Format Painter|Animation Painter)$/, "a clipboard or painter state, not the deck"],
  [/Select ▸ Select All/, "everything is already selected"],
  [/Remove All Sections|comments › Delete$/, "nothing to remove"],
  [/Clear All Formatting|Change Case ▸ Sentence case|Decrease List Level|No Recolor|Artistic Effects ▸ None|Reset Picture|Data Labels › None|Text Outline ▸ No Outline/, "already so"],
  [/Bring (to Front|Forward)|Align ▸ Align (Center|Middle)|Align ▸ Distribute|Distribute (Rows|Columns)/, "one object, already there"],
  [/More Colors…/, "the system colour picker (headless: none)"],
  [/Design Ideas/, "Designer is off in Key: a notice"],
  [/themes › DeckCraft$|Variant 1$|Colors ▸ DeckCraft|Slide Size ▸ Widescreen|Table Styles ▸ medium2-accent1|type › Clustered Column$/, "the current choice"],
  [/› Next row$/, "gallery paging"],
  [/Change Shape › Rectangle$|Text Effects ▸ No Transform|Text Highlight Color colors ▸ No Color|Effects ▸ DeckCraft$/, "already so"],
  [/Section ▸ Remove Section$/, "the slide isn't in a section: a notice"],
  [/Insert › media › Video$/, "the sweep has no video: the picker is cancelled"],
  [/Animations › animation › Fade$|Effect Options ▸ As One Object|Start ▸ On Click|Decrease Delay$/, "the animation already is so"],
  [/Transitions › transition › None$|Apply To All$/, "no transition to set or copy"],
  [/Compare$|Change Picture$/, "a file picker (the sweep cancels decks; the same picture)"],
  [/Playback › preview/, "playback is the window's, not the deck's"],
  [/Move (Earlier|Later)$/, "one animation: nowhere to move"],
  [/Text Outline ▸ 1 pt/, "engine: format.textOutline {width} without a colour clears the outline (gap)"],
  [/type › Stacked (Column|Bar)$/, "lead: the kit's chart gallery sends Word's `columnStacked` / `barStacked`; DeckCraft ignores them"],
];

// ── the PPTX adapter: a deck in a context, its digest, undo ──────────────────────────────
let currentDoc = null;

async function inPageSetup(page) {
  await sweep.wrapHost(page);
  await page.evaluate(async (src) => {
    const S = window.__sweep;
    const ed = S.ed;
    S.ctl = await import(`/@fs${src}/state/controller.ts`);
    S.tabs = await import(`/@fs${src}/ribbon/tabs/index.ts`);
    S.q = (name, params) => ed.client.run("query", { doc: ed.state.doc, name, params });
    S.hash = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s)))].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
    S.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // Puts the context's selection back (after an undo dropped it).
    S.reselect = async () => {
      const c = S.ctx;
      if (!c) return;
      if (ed.deck.current !== c.current) await ed.goTo(c.current);
      if (c.ids?.length) await ed.run("edit.select", { ids: c.ids }).catch(() => {});
      // The selection steps after the object went in (text editing, a word, a cell range).
      for (const [id, params] of c.post ?? []) {
        if (id === "@edit") {
          await ed.run("text.edit", { id: c.ids?.[0], ...(params ?? {}) }).catch(() => {});
          await ed.run("text.selectAll", {}).catch(() => {});
        } else await ed.run(id, params ?? {}).catch(() => {});
      }
    };
  }, src);
}

/** Opens the deck (new, or a copy of a file) in a fresh page load and applies a context. */
async function prepare(page, doc, ctx) {
  currentDoc = doc;
  await page.goto(doc ? `${BASE}/?path=${encodeURIComponent(doc)}` : `${BASE}/`);
  await sweep.editorReady(page, ".kdx-editor-canvas");
  await page.waitForTimeout(300);
  await inPageSetup(page);
  const failed = await page.evaluate(
    async ({ steps, reselect }) => {
      const S = window.__sweep;
      const ed = S.ed;
      const out = [];
      const post = [];
      for (const [id, params] of steps) {
        if (/^(@edit|text\.select|table\.selectCells)/.test(id)) post.push([id, params ?? {}]);
        try {
          if (id === "@go") await ed.goTo(params);
          else if (id === "@edit") {
            await ed.run("text.edit", { ...(params ?? {}) });
            await ed.run("text.selectAll", {});
          } else await ed.run(id, params ?? {});
        } catch (e) {
          out.push(`${id}: ${e && e.message ? e.message : e}`);
        }
      }
      await ed.client.run("doc.state", { doc: ed.state.doc }).then((p) => ed.apply(p));
      for (let i = 0; i < 8 && ed.state.dialogs.length; i++) ed.closeDialog();
      S.ctx = reselect ? { ids: [...(ed.state.selection.shapes ?? [])], current: ed.deck.current, post } : { current: ed.deck.current };
      return out;
    },
    { steps: CONTEXTS[ctx] ?? [], reselect: RESELECT.has(ctx) },
  );
  await page.waitForTimeout(250);
  await page.evaluate(() => (window.__sweep.log = []));
  return failed;
}

async function state(page) {
  return page.evaluate(async () => {
    const S = window.__sweep;
    const ed = S.ed;
    const strip = (d) => {
      if (d && typeof d === "object") for (const k of ["selection", "undo", "redo", "dirty"]) delete d[k];
      return JSON.stringify(d);
    };
    const [file, deck, slide, doc] = await Promise.all([
      S.q("file.saveBytes", { format: "deckcraft" }).then((r) => S.hash(r.data), () => null),
      S.q("document.inspect", {}).then((d) => S.hash(strip(d)), () => null),
      S.q("slide.inspect", {}).then((d) => S.hash(JSON.stringify(d)), () => null),
      S.q("document.inspect", {}).catch(() => null),
    ]);
    const sel = ed.state.selection;
    return {
      digest: file,
      parts: { deck, slide, file },
      undoLabel: doc?.undo ?? null,
      dialogs: ed.state.dialogs.map((x) => x.id),
      registered: ed.state.dialogs.map((x) => !!ed.registry.dialogFor(x.id)),
      panes: [...ed.state.panes],
      view: JSON.stringify({ mode: ed.chrome.mode, notes: ed.chrome.notes, deck: ed.deck.deckView?.mode ?? "slides", rulers: ed.state.view.rulers, gridlines: ed.state.view.gridlines }),
      mode: ed.chrome.mode,
      deckMode: ed.deck.deckView?.mode ?? "slides",
      notes: ed.chrome.notes,
      rulers: ed.state.view.rulers,
      gridlines: ed.state.view.gridlines,
      selection: JSON.stringify([ed.deck.current, sel.kind, sel.shapes, !!sel.editing, [...new Set((sel.handles ?? []).map((h) => h.kind))].sort()]),
      selText: (sel.text ?? "").slice(0, 30),
      slides: ed.deck.slides.length,
      menu: !!document.querySelector(".kr-menu, .kr-popover"),
      rev: ed.state.rev,
    };
  });
}

/** The parts of the deck that changed: the deck's outline, the current slide, else the file. */
const changedParts = (a, b) => {
  const out = ["deck", "slide"].filter((k) => a.parts[k] !== b.parts[k]);
  return out.length || a.parts.file === b.parts.file ? out : ["file"];
};

/** Closes menus, dialogs, panes, master views and Slide Sorter / Reading View; undoes deck changes
 *  back to `base` and puts the context's selection back. */
async function reset(page, base) {
  if (await page.evaluate(() => !!document.querySelector(".kr-menu, .kr-popover"))) await page.keyboard.press("Escape").catch(() => {});
  await page.evaluate(async (b) => {
    const ed = window.__sweep.ed;
    for (let i = 0; i < 8 && ed.state.dialogs.length; i++) ed.closeDialog();
    for (const p of ed.state.panes) if (!b.panes.includes(p)) ed.togglePane(p, false);
    ed.closeContextMenu?.();
    // Crop mode (Picture Format › Crop) ends.
    if (ed.state.selection.handles?.some((h) => h.kind === "crop"))
      await ed.client.run("cmd.run", { doc: ed.state.doc, id: "picture.cropMode", params: { value: false } }).then((r) => ed.apply(r.patch), () => {});
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    if ((ed.deck.deckView?.mode ?? "slides") !== b.deckMode && b.deckMode === "slides") await ed.run("view.closeMaster", {}).catch(() => {});
    if (ed.chrome.mode !== b.mode) ed.setChrome({ mode: b.mode }), ed.setView({ ...ed.state.view, mode: b.mode });
    if (ed.chrome.notes !== b.notes) ed.setChrome({ notes: b.notes });
    if (ed.state.view.rulers !== b.rulers) await ed.run("view.ruler", { value: b.rulers });
    if (ed.state.view.gridlines !== b.gridlines) await ed.run("view.gridlines", { value: b.gridlines });
  }, base);
  await page.waitForTimeout(60);
  let now = await state(page);
  let undo = null;
  if (now.digest !== base.digest) {
    undo = "failed";
    for (let i = 0; i < 6 && now.digest !== base.digest; i++) {
      await page.evaluate(() => window.__sweep.ed.run("edit.undo").catch(() => {}));
      now = await state(page);
    }
    if (now.digest === base.digest) undo = "ok";
  }
  if (now.digest === base.digest && now.selection !== base.selection) {
    await page.evaluate(() => window.__sweep.reselect());
    now = await state(page);
  }
  return { undo, clean: now.digest === base.digest && now.view === base.view && now.selection === base.selection && !now.dialogs.length };
}

/** What file pickers get: the sweep's picture, its sound; nothing for video, decks and themes. */
const SOUND = join(OUT, "sound.wav");
writeFileSync(SOUND, Buffer.from(WAV, "base64"));
const fileFor = (accept) => (/\.png|image\//.test(accept) || !accept ? sweep.picture : /\.wav|audio\//.test(accept) ? SOUND : null);

const sweep = new Sweep({ out: OUT, only: ONLY, shots: SHOTS, editor: "__kpxEditor", dialog: DLG, known: KNOWN, fileFor, adapter: { prepare, state, reset, changedParts } });

// ── ribbon ──────────────────────────────────────────────────────────────────────────────
/** Commands the sweep never clicks: they replace or close the deck, write files or leave the page. */
const RIBBON_SKIP = {
  label: /^(Collapse the ribbon|Pin the ribbon)$/,
  cmd: /^(file\.(save|saveAs|saveTemplate|close|open|new|exit|print|export|revert|adopt)|ui\.(newDocument|openDocument|backstage)|doc\.close|app\.)/,
};

async function sweepRibbon(page, doc, label) {
  sweep.part = "ribbon";
  await prepare(page, doc, "slide");
  const tabs = await page.evaluate(() => window.__sweep.tabs.ALL_TABS.map((t) => t.label ?? t.name));
  for (const tab of tabs.filter(tabOnly)) {
    const ctx = TAB_CONTEXT[tab];
    if (!ctx) {
      sweep.record({ area: "tab", doc: label, id: tab, status: "skip", note: "no context brings it up here" });
      continue;
    }
    await sweep.sweepTab(page, doc, label, tab, ctx, RIBBON_SKIP);
  }
}

// ── dialogs and panes ───────────────────────────────────────────────────────────────────
async function sweepDialogs(page, doc, label) {
  sweep.part = "dialogs";
  await prepare(page, doc, "slide");
  const ids = await page.evaluate(() => window.__sweep.ed.registry.registeredDialogs());
  await sweep.sweepDialogs(page, doc, label, {
    ids,
    skip: DIALOG_SKIP,
    context: DIALOG_CONTEXT,
    defaultContext: "slide",
    fill: FILL,
    cancel: CANCEL_ONLY,
    then: THEN,
    noDocChange: NO_DOC_CHANGE,
    expectOkError: EXPECT_OK_ERROR,
    noUndo: NO_UNDO,
    keepOpen: KEEP_OPEN,
  });
}

/** Every pane on a shape, a picture and text. */
async function sweepPanes(page, doc, label) {
  sweep.part = "panes";
  await prepare(page, doc, "slide");
  const panes = await page.evaluate(() => window.__sweep.ed.registry.registeredPanes().map((p) => p.id));
  for (const ctx of ["shape", "picture", "text"]) {
    const before = sweep.results.length;
    await sweep.sweepPanes(page, doc, label, panes, ctx);
    for (const r of sweep.results.slice(before)) if (r.area === "pane") r.id = `${r.id} (${ctx})`;
  }
}

// ── views: Normal, Slide Sorter, Reading View, notes, the rail, sections, Slide Master ───
/** [name, context, area to check and shoot, body(page, ev) → problem | null]. `ev(fn, arg)` runs
 *  `fn` in the page with `(ed, S, arg)`. */
const VIEWS = [
  ["Normal view", "slides", ".kpx-rail", async (page, ev) => {
    await ev((ed) => ed.run("view.normal"));
    await page.waitForTimeout(300);
    const n = await page.locator(".kpx-rail [data-slide]").count();
    const canvas = await page.locator(".kdx-editor-canvas").isVisible();
    return n === 3 && canvas ? null : `rail shows ${n} slides, canvas ${canvas ? "shown" : "hidden"}`;
  }],
  ["Rail: select, range, add to selection", "slides", ".kpx-rail", async (page, ev) => {
    const mod = process.platform === "darwin" ? "Meta" : "Control";
    await page.locator('.kpx-rail [data-slide="1"]').click();
    await page.waitForTimeout(300);
    let s = await ev((ed) => ({ current: ed.deck.current, selected: ed.deck.selected }));
    if (s.current !== 1) return `click: current ${s.current}`;
    await page.locator('.kpx-rail [data-slide="2"]').click({ modifiers: ["Shift"] });
    await page.waitForTimeout(300);
    s = await ev((ed) => ({ current: ed.deck.current, selected: ed.deck.selected }));
    if (s.selected.join() !== "1,2") return `shift-click: selected ${s.selected}`;
    await page.locator('.kpx-rail [data-slide="0"]').click({ modifiers: [mod] });
    await page.waitForTimeout(300);
    s = await ev((ed) => ({ current: ed.deck.current, selected: ed.deck.selected }));
    if (s.selected.join() !== "0,1,2") return `${mod}-click: selected ${s.selected}`;
    await page.keyboard.press("ArrowUp");
    await page.locator('.kpx-rail [data-slide="0"]').click();
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(300);
    s = await ev((ed) => ({ current: ed.deck.current, selected: ed.deck.selected }));
    return s.current === 1 && s.selected.join() === "1" ? null : `↓: ${JSON.stringify(s)}`;
  }],
  ["Rail: Return adds a slide, undo removes it", "slides", ".kpx-rail", async (page, ev) => {
    await page.locator('.kpx-rail [data-slide="0"]').click();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(600);
    const s = await ev((ed) => ({ n: ed.deck.slides.length, current: ed.deck.current }));
    if (s.n !== 4 || s.current !== 1) return `after Return: ${JSON.stringify(s)}`;
    await ev((ed) => ed.run("edit.undo"));
    await page.waitForTimeout(400);
    const n = await ev((ed) => ed.deck.slides.length);
    return n === 3 ? null : `after undo ${n} slides`;
  }],
  ["Rail: context menu › Duplicate Slide", "slides", ".kpx-rail", async (page, ev) => {
    await page.locator('.kpx-rail [data-slide="1"]').click({ button: "right" });
    await page.waitForTimeout(300);
    const item = page.locator(".kr-menu [role=menuitem], .kr-popover [role=menuitem]", { hasText: /^Duplicate Slide/ }).first();
    if (!(await item.count())) return `menu: ${(await page.locator(".kr-menu [role=menuitem]").allTextContents()).join(" | ")}`;
    await item.click();
    await page.waitForTimeout(600);
    const s = await ev((ed) => ({ n: ed.deck.slides.length, current: ed.deck.current, titles: ed.deck.slides.map((x) => x.title) }));
    return s.n === 4 && s.titles[2] === s.titles[1] && s.current === 2 ? null : `after Duplicate: ${JSON.stringify(s)}`;
  }],
  ["Rail: drag a slide to the end", "slides", ".kpx-rail", async (page, ev) => {
    const ids = await ev((ed) => ed.deck.slides.map((s) => s.id));
    const a = await page.locator('.kpx-rail [data-slide="0"]').boundingBox();
    const c = await page.locator('.kpx-rail [data-slide="2"]').boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 20, { steps: 4 });
    await page.mouse.move(c.x + c.width / 2, c.y + c.height - 2, { steps: 8 });
    await page.waitForTimeout(150);
    const shown = await page.locator(".kpx-rail-drop").count();
    await page.mouse.up();
    await page.waitForTimeout(700);
    const after = await ev((ed) => ed.deck.slides.map((s) => s.id));
    const want = [ids[1], ids[2], ids[0]].join();
    if (after.join() !== want) return `order ${after} (was ${ids}), drop marker ${shown ? "shown" : "not shown"}`;
    await ev((ed) => ed.run("edit.undo"));
    await page.waitForTimeout(400);
    const undone = await ev((ed) => ed.deck.slides.map((s) => s.id));
    return undone.join() === ids.join() ? null : `undo: ${undone}`;
  }],
  ["Rail: Delete removes the selected slides", "slides", ".kpx-rail", async (page, ev) => {
    await page.locator('.kpx-rail [data-slide="1"]').click();
    await page.locator('.kpx-rail [data-slide="2"]').click({ modifiers: ["Shift"] });
    await page.keyboard.press("Delete");
    await page.waitForTimeout(600);
    const s = await ev((ed) => ({ n: ed.deck.slides.length, current: ed.deck.current, selected: ed.deck.selected }));
    if (s.n !== 1 || s.current !== 0) return `after Delete: ${JSON.stringify(s)}`;
    await ev((ed) => ed.run("edit.undo"));
    await page.waitForTimeout(400);
    const n = await ev((ed) => ed.deck.slides.length);
    return n === 3 ? null : `after undo ${n} slides`;
  }],
  ["Rail: sections — add, rename, remove", "slides", ".kpx-rail", async (page, ev) => {
    await page.locator('.kpx-rail [data-slide="1"]').click({ button: "right" });
    await page.waitForTimeout(300);
    await page.locator(".kr-menu [role=menuitem], .kr-popover [role=menuitem]", { hasText: /^Add Section/ }).first().click();
    await page.waitForTimeout(600);
    let secs = await ev((ed) => ed.deck.sections);
    if (!secs.length) return "no section after Add Section";
    const header = page.locator(".kpx-rail-section").last();
    if (!(await header.count())) return `no section header in the rail (${JSON.stringify(secs)})`;
    await header.click({ button: "right" });
    await page.waitForTimeout(300);
    await page.locator(".kr-menu [role=menuitem], .kr-popover [role=menuitem]", { hasText: /^Rename Section/ }).first().click();
    const opened = await page.waitForSelector(DLG, { timeout: 2000 }).then(() => true, () => false);
    if (!opened) return "Rename Section didn't open";
    await page.locator(`${DLG} input`).first().fill("Renamed");
    await page.locator(`${DLG} [data-variant=primary]`).last().click();
    await page.waitForTimeout(500);
    secs = await ev((ed) => ed.deck.sections);
    if (!secs.some((s) => s.name === "Renamed")) return `after rename: ${JSON.stringify(secs)}`;
    await page.locator(".kpx-rail-section", { hasText: "Renamed" }).first().click({ button: "right" });
    await page.waitForTimeout(300);
    await page.locator(".kr-menu [role=menuitem], .kr-popover [role=menuitem]", { hasText: /^Remove All Sections/ }).first().click();
    await page.waitForTimeout(500);
    secs = await ev((ed) => ed.deck.sections);
    return secs.length ? `after Remove All: ${JSON.stringify(secs)}` : null;
  }],
  ["Slide Sorter: grid, select, Delete, double-click opens", "slides", ".kpx-sorter", async (page, ev) => {
    await ev((ed) => ed.run("view.slideSorter"));
    const shown = await page.waitForSelector(".kpx-sorter", { timeout: 2000 }).then(() => true, () => false);
    if (!shown) return "sorter not shown";
    await page.waitForTimeout(400);
    const n = await page.locator(".kpx-sorter [data-slide]").count();
    if (n !== 3) return `${n} slides in the sorter`;
    await page.locator('.kpx-sorter [data-slide="2"]').click();
    await page.keyboard.press("Delete");
    await page.waitForTimeout(600);
    if ((await ev((ed) => ed.deck.slides.length)) !== 2) return "Delete in the sorter didn't remove the slide";
    await ev((ed) => ed.run("edit.undo"));
    await page.waitForTimeout(400);
    await page.locator('.kpx-sorter [data-slide="1"]').dblclick();
    await page.waitForTimeout(600);
    const s = await ev((ed) => ({ mode: ed.chrome.mode, current: ed.deck.current, n: ed.deck.slides.length }));
    return s.mode === "normal" && s.current === 1 && s.n === 3 ? null : `after double-click: ${JSON.stringify(s)}`;
  }],
  ["Slide Sorter: context menu and drag", "slides", ".kpx-sorter", async (page, ev) => {
    await ev((ed) => ed.run("view.slideSorter"));
    await page.waitForSelector(".kpx-sorter [data-slide]", { timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(400);
    await page.locator('.kpx-sorter [data-slide="0"]').click({ button: "right" });
    await page.waitForTimeout(300);
    const items = await page.locator(".kr-menu [role=menuitem], .kr-popover [role=menuitem]").allTextContents();
    if (!items.some((t) => /New Slide/.test(t))) return `menu: ${items.join(" | ")}`;
    await page.keyboard.press("Escape");
    const ids = await ev((ed) => ed.deck.slides.map((s) => s.id));
    const a = await page.locator('.kpx-sorter [data-slide="0"]').boundingBox();
    const c = await page.locator('.kpx-sorter [data-slide="2"]').boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 20, a.y + a.height / 2, { steps: 4 });
    await page.mouse.move(c.x + c.width - 4, c.y + c.height / 2, { steps: 8 });
    await page.waitForTimeout(150);
    await page.mouse.up();
    await page.waitForTimeout(700);
    const after = await ev((ed) => ed.deck.slides.map((s) => s.id));
    return after.join() === [ids[1], ids[2], ids[0]].join() ? null : `order after drag ${after} (was ${ids})`;
  }],
  ["Reading View: arrows move, Esc leaves", "slides", null, async (page, ev) => {
    await ev((ed) => ed.run("view.readingView"));
    await page.waitForTimeout(500);
    if (await page.locator(".kdx-editor-ribbon").count()) return "ribbon shown in Reading View";
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(400);
    const c = await ev((ed) => ed.deck.current);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
    const m = await ev((ed) => ed.chrome.mode);
    return c === 1 && m === "normal" ? null : `→ to ${c}, after Esc ${m}`;
  }],
  ["Notes pane: typing saves the slide's notes, toggle hides it", "slides", ".kpx-notes", async (page, ev) => {
    if (!(await page.locator(".kpx-notes-text").count())) await ev((ed) => ed.run("view.notesPane", { value: true }));
    await page.waitForTimeout(300);
    await page.locator(".kpx-notes-text").click();
    await page.keyboard.type("Sweep notes");
    await page.locator('.kpx-rail [data-slide="1"]').click();
    await page.waitForTimeout(900);
    const notes = await ev((ed, S) => S.q("slide.inspect", { index: 0 }).then((s) => s.notes));
    if (notes !== "Sweep notes") return `slide 1 notes: ${JSON.stringify(notes)}`;
    await ev((ed) => ed.run("view.notesPane"));
    await page.waitForTimeout(300);
    if (await page.locator(".kpx-notes").count()) return "notes pane still shown after the toggle";
    await ev((ed) => ed.run("view.notesPane"));
    return null;
  }],
  ["Slide Master view: layouts in the rail, close", "slide", ".kpx-rail", async (page, ev) => {
    await ev((ed) => ed.run("view.slideMaster", {}));
    await page.waitForTimeout(700);
    const s = await ev((ed) => ({ mode: ed.deck.deckView?.mode, surfaces: ed.deck.deckView?.surfaces?.length ?? 0, tabs: [...document.querySelectorAll(".kr-tabs [role=tab]")].map((t) => t.textContent) }));
    if (s.mode !== "slideMaster" || !s.tabs.includes("Slide Master")) return `master view: ${JSON.stringify(s)}`;
    await sweep.shots(page, "view-new-slide-master", null);
    await ev((ed) => ed.run("view.closeMaster", {}));
    await page.waitForTimeout(500);
    const m = await ev((ed) => ({ mode: ed.deck.deckView?.mode, tabs: [...document.querySelectorAll(".kr-tabs [role=tab]")].map((t) => t.textContent) }));
    return m.mode === "slides" && !m.tabs.includes("Slide Master") ? null : `after Close: ${JSON.stringify(m)}`;
  }],
  ["Status bar", "slides", ".kdx-editor-status", async (page) => {
    const t = (await page.locator(".kdx-editor-status").textContent()) ?? "";
    return /Slide 1 of 3/.test(t) ? null : `status: ${t.slice(0, 80)}`;
  }],
];

async function sweepViews(page, doc, label) {
  sweep.part = "views";
  for (const [name, ctx, area, body] of VIEWS.filter(([n]) => only(n))) {
    const failed = await prepare(page, doc, ctx);
    await sweep.drain(page);
    const ev = (fn, arg) => page.evaluate(([f, a]) => new Function("ed", "S", "a", `return (${f})(ed, S, a)`)(window.__sweep.ed, window.__sweep, a), [fn.toString(), arg]);
    const problem = failed.length ? `context: ${failed.join("; ")}` : await body(page, ev).catch((e) => `threw: ${e.message.split("\n")[0]}`);
    const layout = area && (await page.locator(area).count()) ? await sweep.layoutIssues(page, area) : [];
    if (area) await sweep.shots(page, `view-${label}-${name.replace(/\W+/g, "_")}`, area);
    const errors = sweep.errText(await sweep.drain(page));
    sweep.record({ area: "view", doc: label, id: name, status: problem || errors.length ? "fail" : layout.length ? "layout" : "pass", errors, layout, note: [problem, layout.length ? `${layout.length} layout: ${layout.slice(0, 2).map((x) => `${x.kind} ${x.el}`).join(" | ")}` : null, errors[0]].filter(Boolean).join("; ") });
  }
}

// ── layout: the ribbon at 1024 and 1440 px, light and dark ────────────────────────────────
async function sweepLayout(browser, doc, label) {
  sweep.part = "layout";
  const order = Object.entries(TAB_CONTEXT).filter(([t]) => tabOnly(t));
  // Grouped by context so each is prepared once.
  order.sort((a, b) => (a[1] === b[1] ? 0 : a[1] < b[1] ? -1 : 1));
  await sweep.sweepLayout(browser, doc, label, { widths: [1024, 1440], themes: ["light", "dark"], ctx: order[0]?.[1] ?? "slide", tabs: async () => order });
}

// ── decks: open a copy, walk every slide, screenshot a few ─────────────────────────────────
async function sweepDeck(page, doc, label) {
  sweep.part = "decks";
  const t0 = Date.now();
  const failed = await prepare(page, doc, "slide");
  const info = await page.evaluate(() => ({ slides: window.__sweep.ed.deck.slides.length, sections: window.__sweep.ed.deck.sections.length, title: window.__sweep.ed.state.title }));
  let errors = sweep.errText(await sweep.drain(page));
  sweep.record({ area: "deck", doc: label, id: "open", status: failed.length || errors.length || !info.slides ? "fail" : "pass", errors, note: [`${info.slides} slides, ${info.sections} sections in ${((Date.now() - t0) / 1000).toFixed(1)} s`, ...failed, errors[0]].filter(Boolean).join("; ") });
  const shotAt = new Set([0, Math.floor(info.slides / 2), info.slides - 1]);
  const slow = [];
  for (let i = 0; i < info.slides; i++) {
    const t = Date.now();
    await page.evaluate((i) => window.__sweep.ed.goTo(i), i);
    // The slide's tiles drawn: the canvas has painted for this slide.
    await page.waitForTimeout(i < 3 || shotAt.has(i) ? 700 : 200);
    if (Date.now() - t > 3000) slow.push(i + 1);
    if (shotAt.has(i)) await sweep.shots(page, `deck-${label}-slide${i + 1}`, ".kpx-workspace");
  }
  const at = await page.evaluate(() => window.__sweep.ed.deck.current);
  errors = sweep.errText(await sweep.drain(page));
  sweep.record({ area: "deck", doc: label, id: "walk slides", status: errors.length || at !== info.slides - 1 ? "fail" : "pass", errors, note: [`ended on ${at + 1} of ${info.slides}`, slow.length ? `slow: ${slow.join(",")}` : null, errors[0]].filter(Boolean).join("; ") });
  // Slide Sorter over the whole deck.
  await page.evaluate(() => window.__sweep.ed.run("view.slideSorter"));
  await page.waitForTimeout(1200);
  const layout = await sweep.layoutIssues(page, ".kpx-sorter");
  await sweep.shots(page, `deck-${label}-sorter`, ".kpx-sorter");
  errors = sweep.errText(await sweep.drain(page));
  sweep.record({ area: "deck", doc: label, id: "slide sorter", status: errors.length ? "fail" : layout.length ? "layout" : "pass", errors, layout, note: [layout.length ? `${layout.length} layout` : null, errors[0]].filter(Boolean).join("; ") });
}

// ── run ─────────────────────────────────────────────────────────────────────────────────
if (args.merge) {
  // `--merge a,b`: the shards' results (each a sweep's --out) in one matrix, nothing run; a later
  // shard's row replaces an earlier one for the same item and deck (a re-run).
  const rows = new Map();
  for (const dir of args.merge.split(",").filter(Boolean))
    for (const r of JSON.parse(readFileSync(join(resolve(dir), "results.json"), "utf8"))) rows.set(`${r.area}|${r.doc}|${r.id}`, r);
  sweep.results.push(...rows.values());
}
const browser = args.merge ? null : await launch();
const page = browser ? await sweep.newPage(browser, 1600, 1000) : null;
const decks = args.merge ? [] : [...(args["no-new"] ? [] : [null]), ...DECKS.map((d) => {
  const copy = join(OUT, "decks", basename(d));
  copyFileSync(d, copy);
  return copy;
})];
for (const doc of decks) {
  const label = doc ? basename(doc).replace(/\.(pptx|potx|ppsx|pptm|ppt)$/i, "") : "new";
  try {
    if (doc) {
      if (PARTS.has("decks")) await sweepDeck(page, doc, label);
      if (PARTS.has("decks") || PARTS.has("dialogs")) await sweepDialogs(page, doc, label);
      if (PARTS.has("decks") || PARTS.has("panes")) await sweepPanes(page, doc, label);
      continue;
    }
    if (PARTS.has("views")) await sweepViews(page, doc, label);
    if (PARTS.has("dialogs")) await sweepDialogs(page, doc, label);
    if (PARTS.has("panes")) await sweepPanes(page, doc, label);
    if (PARTS.has("layout")) await sweepLayout(browser, doc, label);
    if (PARTS.has("ribbon")) await sweepRibbon(page, doc, label);
  } catch (e) {
    sweep.record({ area: "sweep", doc: label, id: "crashed", status: "fail", note: String(e?.stack ?? e).slice(0, 400) });
  }
}
await browser?.close();

// ── matrix: part × deck counts, then every warn / fail row ─────────────────────────────────
for (const r of sweep.results) {
  if (r.status !== "noop" || (r.area !== "ribbon" && r.area !== "menu")) continue;
  const hit = EXPECTED_NOOP.find(([re]) => re.test(r.id));
  if (hit) [r.status, r.note] = ["pass", [r.note, `no change expected: ${hit[1]}`].filter(Boolean).join("; ")];
  else if (!/no change$/.test(r.note ?? "")) r.note = [r.note, "no change"].filter(Boolean).join("; ");
}
for (const r of sweep.results) if (r.status === "noop" && !r.note) r.note = "OK left the deck unchanged";
for (const r of sweep.results) {
  const k = r.area === "dialog" && KNOWN_REFUSALS.find(([id, re]) => id === r.id && re.test(r.note ?? ""));
  if (k && !/known gap/.test(r.note)) [r.status, r.note] = ["warn", `${r.note}; known gap: ${k[2]}`];
}
const STATUS = { pass: "ok", noop: "warn", layout: "warn", warn: "warn", fail: "fail", skip: "skip" };
const rows = sweep.results.map((r) => ({ part: r.part ?? r.area, area: r.area, item: r.id, deck: r.doc, status: STATUS[r.status] ?? "fail", message: r.note || (r.notes?.[0] ?? "") }));
for (const r of sweep.results) r.part ??= r.area;
const bad = rows.filter((r) => r.status === "warn" || r.status === "fail");
sweep.finish({
  matrix: { keys: ["part", "doc"], columns: ["ok", "warn", "fail", "skip"], map: (s) => STATUS[s] ?? "fail" },
  extra: bad.length ? ["", "Warnings and failures:", ...bad.map((r) => `  ${r.status.padEnd(4)} ${r.part.padEnd(7)} ${r.deck.padEnd(14).slice(0, 14)} ${r.area.padEnd(7)} ${r.item}: ${r.message}`)] : [],
  failLine: null,
});
const counts = {};
for (const r of rows) {
  const k = `${r.part}|${r.deck}`;
  counts[k] ??= { part: r.part, deck: r.deck, ok: 0, warn: 0, fail: 0, skip: 0 };
  counts[k][r.status]++;
}
writeFileSync(join(OUT, "matrix.json"), JSON.stringify({ url: BASE, at: new Date().toISOString(), summary: Object.values(counts), rows }, null, 1));
