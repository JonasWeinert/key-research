// Seeds a realistic library into a fresh workspace through the app's own commands and actions
// (window.key.invoke / window.key.action, the same calls the UI makes). Everything is invented:
// names, titles, journals and DOIs (Crossref's 10.5555 test prefix). Nothing touches a real
// library: the app runs with a temporary user-data folder (lib.cjs).
const path = require("node:path");
const { writeFile, copyFile, mkdir } = require("node:fs/promises");

const REPO = path.resolve(__dirname, "../..");

// Deterministic pseudo-random numbers, so every run seeds the same library.
function rng(seed = 7) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

const GIVEN = ["Amara", "Lukas", "Mei", "Sofia", "Daniel", "Priya", "Henrik", "Elena", "Tomás", "Grace", "Noah", "Fatima", "Jun", "Olga", "Kwame", "Ingrid", "Rafael", "Aiyana", "Siddharth", "Zofia", "Matthias", "Chiara", "Oluwaseun", "Bartholomew"];
const FAMILY = ["Okafor", "Brenner", "Tanaka", "Marques", "Whitfield", "Raman", "Lund", "Varga", "Ruiz", "Liu", "Petersen", "Haddad", "Nakamura-Ellison", "Kowalczyk", "Mensah", "Sørensen", "Albuquerque de Souza", "Running Water", "Venkataraghavan", "Wiśniewska", "Oberhauser-Lindqvist", "Bellucci", "Adeyemi", "Featherstonehaugh"];
const VENUES = ["Journal of Open Research Practice", "Metascience Letters", "Methods in Behavioural Science", "Scholarly Communication Review", "Computational Research Notes", "Proceedings of the International Conference on Reproducible and Transparent Computational Methods in the Social and Life Sciences", "Annals of Applied Epidemiology", "Review of Educational Measurement"];
const TOPICS = ["preregistration", "replication", "open data", "peer review", "meta-analysis", "registered reports", "research software", "citation analysis", "open access", "statistical power", "p-hacking", "data sharing", "sample size", "effect sizes", "measurement invariance", "multilevel models", "Bayesian inference", "causal inference", "qualitative synthesis", "systematic review"];
const TAGS = ["to read", "read", "important", "methods", "ch1", "ch2", "ch3", "background", "disagree", "cite in intro", "teaching", "status: in progress", "needs PDF", "follow up with co-authors before submission", "2026 grant", "reviewer 2 asked"];
const TYPES = ["article", "article", "article", "article", "book", "chapter", "thesis", "report", "conference", "preprint", "dataset", "webpage", "article"];
const LONG = [
  "A comprehensive multi-site, multi-country preregistered replication of seventeen classic findings in social and cognitive psychology, with an analysis of heterogeneity across laboratories, languages, populations and decades of publication",
  "Why most published research findings in the behavioural sciences may be less reliable than their reported confidence intervals suggest: a re-analysis of 1,204 studies",
  "Supercalifragilisticexpialidociously-long-hyphenated-compound-identifiers-in-titles-that-never-break-anywhere-and-test-truncation",
];

function title(r, i) {
  if (i % 37 === 0) return LONG[(i / 37) % LONG.length];
  const a = TOPICS[Math.floor(r() * TOPICS.length)], b = TOPICS[Math.floor(r() * TOPICS.length)];
  const forms = [
    `${a[0].toUpperCase()}${a.slice(1)} and ${b}: evidence from ${Math.floor(r() * 900 + 20)} studies`,
    `What ${a} changes about ${b}`,
    `${a[0].toUpperCase()}${a.slice(1)} in practice: a survey of authors, reviewers and editors`,
    `Does ${a} improve ${b}? A randomised comparison`,
    `${a[0].toUpperCase()}${a.slice(1)}`,
    `Rethinking ${b} after a decade of ${a}`,
  ];
  return forms[i % forms.length];
}

/** Seeds the library. `ctx` is { shell, ws, call, action, temp }. Returns ids for the surfaces. */
async function seed(ctx, { sources = 320 } = {}) {
  const { call, action, ws, temp } = ctx;
  const r = rng();
  const ids = { sources: [], notes: [], collections: {}, files: {} };
  const t0 = Date.now();

  // Collections, nested, with long names.
  const thesis = await call("store_collection_create", { name: "Thesis", parentId: null });
  const ch2 = await call("store_collection_create", { name: "Chapter 2: Preregistration and the shrinking effect", parentId: thesis.id });
  const ch3 = await call("store_collection_create", { name: "Chapter 3", parentId: thesis.id });
  const reading = await call("store_collection_create", { name: "Reading group", parentId: null });
  const grant = await call("store_collection_create", { name: "2026 grant application: open science infrastructure for small labs", parentId: null });
  ids.collections = { thesis: thesis.id, ch2: ch2.id, ch3: ch3.id, reading: reading.id, grant: grant.id };
  const collList = Object.values(ids.collections);

  // Files: PDFs from the repository's fixtures and the media fixture.
  const fixtures = path.join(REPO, "tests/fixtures");
  const files = path.join(temp, "files");
  await mkdir(files, { recursive: true });
  const pdfs = ["interaction.pdf", "PUBMED_33654479.pdf", "PUBMED_34003134.pdf"];
  const paths = [];
  for (const [i, f] of pdfs.entries()) {
    const dest = path.join(files, i === 0 ? "Health versus income in later life.pdf" : f);
    await copyFile(path.join(fixtures, f), dest).catch(() => {});
    paths.push(dest);
  }
  const video = path.join(files, "Lecture: open science in practice.webm");
  await copyFile(path.join(REPO, "apps/key-office/apps/key/src/renderer/media-fixtures/sample.webm"), video).catch(() => {});
  const imported = await ctx.shell.evaluate(({ id, files }) => window.key.importPaths(id, files), { id: ws.id, files: paths }).catch((e) => (console.warn("[seed] PDF import:", e.message), []));
  ids.pdfs = (imported || []).map((s) => s.id);
  const media = await ctx.shell.evaluate(({ id, files }) => window.key.importPaths(id, files), { id: ws.id, files: [video] }).catch((e) => (console.warn("[seed] video import:", e.message), []));
  ids.video = media?.[0]?.id ?? null;

  // Sources of mixed types: long titles, many authors, many tags.
  const batch = [];
  for (let i = 0; i < sources; i++) {
    const nAuthors = i % 23 === 0 ? 48 : i % 7 === 0 ? 12 : 1 + Math.floor(r() * 5);
    const creators = Array.from({ length: nAuthors }, (_, k) => ({ given: GIVEN[(i + k * 5) % GIVEN.length], family: FAMILY[(i * 3 + k) % FAMILY.length], role: "author" }));
    const nTags = i % 11 === 0 ? 14 : Math.floor(r() * 5);
    const tags = [...new Set(Array.from({ length: nTags }, () => (r() < 0.5 ? TAGS : TOPICS)[Math.floor(r() * 16)]))];
    const itemType = TYPES[i % TYPES.length];
    const year = 1968 + Math.floor(r() * 58);
    const src = {
      kind: "reference",
      itemType,
      title: title(r, i),
      year,
      date: `${year}-${String(1 + (i % 12)).padStart(2, "0")}-14`,
      creators,
      tags,
      containerTitle: itemType === "book" ? undefined : VENUES[i % VENUES.length],
      publisher: itemType === "book" || itemType === "report" ? "Northbridge University Press" : undefined,
      volume: String(1 + (i % 40)),
      issue: String(1 + (i % 6)),
      pages: `${100 + i}–${118 + i}`,
      doi: i % 5 === 4 ? undefined : `10.5555/ux.${i}`,
      url: itemType === "webpage" ? `https://blog.methods-notebook.example/posts/${i}` : undefined,
      abstract: i % 3 === 0 ? undefined : `We studied ${TOPICS[i % TOPICS.length]} across ${20 + i} samples. ${"The results suggest that small design choices compound across a research programme, and that reporting them openly changes how readers weigh a single study. ".repeat(1 + (i % 3))}`,
      collections: i % 4 === 0 ? [collList[i % collList.length]] : [],
      indexStatus: "skipped",
    };
    batch.push(src);
  }
  for (let i = 0; i < batch.length; i += 20) {
    const created = await Promise.all(batch.slice(i, i + 20).map((source) => call("store_create", { source }).catch((e) => (console.warn("[seed] create:", e.message), null))));
    for (const c of created) if (c?.id) ids.sources.push(c.id);
  }
  for (const id of ids.sources.slice(0, 12)) await call("store_update", { id, patch: { starred: true } }).catch(() => {});

  // Notes: short, long, and one with citations, quotes and a checklist.
  const cite = (id, text) => `[${text}](key://source/${id})`;
  const s = ids.sources;
  const notes = [
    ["Chapter 2: what preregistration changes", [`Preregistered studies report effects about half as large ${cite(s[1], "(Okafor et al., 2023)")}.`, "", "## Open questions", "", "- Do registered reports select easier questions?", `- Compare with ${cite(s[2], "Tanaka & Petersen, 2020")}.`, "", "| Study | n | g |", "|---|---|---|", "| A | 120 | 0.24 |", "| B | 98 | 0.48 |", "", "```bibliography", "References", "```"].join("\n")],
    ["Reading group, 14 November", "Discussed open data badges and what happens to the data afterwards."],
    ["Methods checklist", "- [ ] Power analysis\n- [ ] Exclusion rules as code\n- [x] Primary outcome named"],
    ["A note with a very long title that goes on and on to test truncation in the sidebar, tabs and the note library list", "Body."],
  ];
  for (const [t, body] of notes) ids.notes.push((await call("store_note_save", { id: null, sourceId: null, title: t, body }).catch((e) => (console.warn("[seed] note:", e.message), {}))).id);

  // A canvas.
  const card = (n, id, x, y) => ({ id: `n${n}`, type: "item", ref: { kind: "source", id }, title: "card", x, y, w: 300, h: 210, face: "abstract" });
  ids.canvas = (await call("store_canvas_save", {
    id: null,
    title: "Argument map: chapter 2",
    doc: { version: 1, nodes: [{ id: "f1", type: "shape", shape: "frame", text: "Why effects shrink", color: "blue", x: 40, y: 40, w: 720, h: 560 }, card(1, s[0], 80, 110), card(2, s[1], 420, 110), card(3, s[2], 250, 360), { id: "t1", type: "text", text: "Flexibility inflates published effects", color: "ink", x: 830, y: 40, w: 300, h: 50 }], edges: [{ id: "e1", from: { node: "n1" }, to: { node: "n3" }, color: "blue" }] },
  }).catch((e) => (console.warn("[seed] canvas:", e.message), {}))).id;

  // A database with many columns and rows.
  try {
    const db = await action("database.create", { workspaceId: ws.id, title: "Coding sheet: 2026 replication sample" });
    ids.database = db.id;
    const opened = await action("database.open", { workspaceId: ws.id, databaseId: db.id });
    let revision = opened.revision;
    const columns = [
      ["status", "Status", "select", { options: ["To code", "Coding", "Coded", "Disputed", "Excluded after full text"].map((n, i) => ({ id: `o${i}`, name: n, color: ["gray", "blue", "green", "red", "orange"][i] })) }],
      ["n", "Sample size", "number", {}],
      ["g", "Effect size (Hedges' g)", "number", {}],
      ["due", "Due", "date", {}],
      ["coder", "Coder", "text", {}],
      ["prereg", "Preregistered", "checkbox", {}],
      ["field", "Field", "multiSelect", { options: TOPICS.slice(0, 8).map((n, i) => ({ id: `f${i}`, name: n, color: "gray" })) }],
      ["url", "OSF link", "url", {}],
      ["notes", "Notes from the second coder about disagreements", "text", {}],
      ["country", "Country", "text", {}],
      ["design", "Design", "select", { options: ["RCT", "Cohort", "Cross-sectional", "Case-control"].map((n, i) => ({ id: `d${i}`, name: n, color: "purple" })) }],
      ["year", "Year", "number", {}],
    ];
    const ops = columns.map(([id, name, type, config]) => ({ type: "addColumn", column: { id, name, type, config } }));
    revision = (await action("database.apply", { workspaceId: ws.id, databaseId: db.id, baseRevision: revision, ops }).catch((e) => (console.warn("[seed] db columns:", e.message), { revision }))).revision;
    const fresh = await action("database.open", { workspaceId: ws.id, databaseId: db.id });
    const title = fresh.schema.titleColumn;
    const rows = Array.from({ length: 60 }, (_, i) => ({ type: "addRow", rank: `M${"BCDEFGHIJKLMNOPQRSTUVWXY"[Math.floor(i / 24)]}${"BCDEFGHIJKLMNOPQRSTUVWXY"[i % 24]}`, cells: { [title]: title_(i), status: `o${i % 5}`, n: 20 + i * 7, g: Math.round((r() - 0.2) * 100) / 100, due: `2026-12-${String(1 + (i % 28)).padStart(2, "0")}`, coder: GIVEN[i % GIVEN.length], prereg: i % 3 === 0, field: [`f${i % 8}`, `f${(i + 3) % 8}`], url: `https://osf.example/${i}`, notes: i % 4 ? "" : "Coders disagreed on the primary outcome; resolved by discussion.", country: ["Ghana", "Norway", "Brazil", "Japan"][i % 4], design: `d${i % 4}`, year: 1990 + (i % 35) } }));
    function title_(i) {
      return i % 9 === 0 ? LONG[0] : `Study ${i + 1}: ${TOPICS[i % TOPICS.length]}`;
    }
    await action("database.apply", { workspaceId: ws.id, databaseId: db.id, baseRevision: fresh.revision, ops: rows }).catch((e) => console.warn("[seed] db rows:", e.message));
    const views = [["board", "Board by status", { board: { groupColumn: "status" } }], ["calendar", "Due dates", { calendar: { dateColumn: "due", mode: "month" } }], ["gallery", "Gallery", {}], ["list", "List", {}], ["timeline", "Timeline", { timeline: { startColumn: "due" } }]];
    let rev = (await action("database.open", { workspaceId: ws.id, databaseId: db.id })).revision;
    for (const [layout, name, options] of views) {
      const out = await action("database.apply", { workspaceId: ws.id, databaseId: db.id, baseRevision: rev, ops: [{ type: "addView", view: { id: `v-${layout}`, name, layout, options } }] }).catch((e) => (console.warn(`[seed] db view ${layout}:`, e.message), null));
      if (out) rev = out.revision;
    }
  } catch (e) {
    console.warn("[seed] database:", e.message);
  }

  // A systematic review with records.
  try {
    // Review v2 (docs/program/review-v2.md): a spec over a records database.
    const review = await call("review_create", { title: "Exercise interventions for chronic pain in adults over 65: a systematic review and meta-analysis", ownerName: "Ana Example" });
    ids.review = review.id;
    await call("review_records_add", {
      reviewId: ids.review,
      records: Array.from({ length: 40 }, (_, i) => ({ title: `${title(r, i + 3)} (${i})`, authors: [`${FAMILY[i % FAMILY.length]}, ${GIVEN[i % GIVEN.length]}`], year: 2000 + (i % 25), abstract: `Adults with chronic pain were randomised to ${TOPICS[i % TOPICS.length]} or usual care. Invented for a UX harness.` })),
      label: "Example database",
      kind: "database",
    });
    // Decisions so the review's panels have something to show: both reviewers screen, some agree.
    const person = review.team?.[0]?.id;
    if (person) {
      const two = { id: "p_ux2", name: "Ben Example", role: "reviewer" };
      await call("review_update", { reviewId: ids.review, team: [...review.team, two] }).catch(() => {});
      const queued = await call("review_queue", { reviewId: ids.review, phase: "tiab", person }).catch(() => []);
      const rows = Array.isArray(queued) ? queued : (queued?.records ?? []);
      for (const [i, row] of rows.slice(0, 12).entries()) {
        const rowId = typeof row === "string" ? row : (row.id ?? row.recordId);
        await call("review_decide", { reviewId: ids.review, rowId, person, phase: "tiab", decision: i % 3 === 0 ? "out" : "in" }).catch(() => {});
        await call("review_decide", { reviewId: ids.review, rowId, person: two.id, phase: "tiab", decision: i % 4 === 0 ? "out" : "in" }).catch(() => {});
      }
    }
    // The engine's answers for the review specimen's fixture (plugins/org.key.review/specimen).
    if (process.env.UX_REVIEW_DUMP && person) {
      const dump = {};
      const ask = async (command, args) => { try { dump[command] = await call(command, { reviewId: ids.review, ...args }); } catch (e) { dump[command] = { error: String(e?.message ?? e) }; } };
      for (const [command, args] of [
        ["review_summary", { person }], ["review_queue", { phase: "tiab", person }], ["review_conduct", {}], ["review_ai_use", {}], ["review_checklist", {}],
        ["review_search_report", {}], ["review_chase_view", {}], ["review_duplicates", {}], ["review_duplicates_pairs", {}], ["review_xpilots", {}], ["review_contacts", {}],
        ["review_outcomes", {}], ["review_grade_list", {}], ["review_protocol_doc", {}], ["review_fulltext_list", {}], ["review_conversions", {}], ["review_records_list", { person, query: {} }],
        ["review_studies", {}], ["review_rob_overview", { person }], ["review_rob_classic_tools", {}], ["review_audit", {}], ["review_links_pending", {}], ["review_links_suggestions", {}], ["review_extraction_record", {}],
      ]) await ask(command, args);
      const queue = Array.isArray(dump.review_queue) ? dump.review_queue : (dump.review_queue?.records ?? []);
      const first = queue[0];
      if (first) await ask("review_record", { rowId: typeof first === "string" ? first : (first.id ?? first.recordId), phase: "tiab", person });
      require("node:fs").writeFileSync(process.env.UX_REVIEW_DUMP, JSON.stringify(dump, null, 1));
    }
  } catch (e) {
    console.warn("[seed] review:", e.message);
  }

  // A web source: a saved page, imported as the browser extension's clip is.
  try {
    const html = path.join(temp, "files", "Vague plans.html");
    await writeFile(html, `<!doctype html><html><head><meta charset="utf-8"><title>Vague plans and what they cost</title><meta name="citation_title" content="Vague plans and what they cost"><meta name="citation_author" content="Okafor, Amara"></head><body><article><h1>Vague plans and what they cost</h1><p>By Amara Okafor</p>${"<p>A data set rarely dictates one analysis. Researchers choose which participants to exclude, which covariates to adjust for, how to code an outcome and which test to run. Each choice is defensible on its own, yet together they let the same data support quite different conclusions.</p>".repeat(14)}</article></body></html>`);
    ids.web = (await call("store_web_clip_import", { htmlPath: html, url: "https://blog.methods-notebook.example/vague-plans" }))?.id ?? null;
  } catch (e) {
    console.warn("[seed] web source:", e.message);
  }
  console.log(`[seed] ${ids.sources.length} sources, ${ids.pdfs.length} PDFs, video ${ids.video ? "yes" : "no"}, ${ids.notes.filter(Boolean).length} notes, canvas ${ids.canvas ? "yes" : "no"}, database ${ids.database ? "yes" : "no"}, review ${ids.review ? "yes" : "no"}, web ${ids.web ? "yes" : "no"} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return ids;
}

module.exports = { seed, rng, GIVEN, FAMILY, VENUES, TOPICS };
