// Deterministic, seeded fixtures for the large-library end-to-end suite (e2e-large-library.cjs):
// 10k / 25k / 50k sources of every kind Key holds, the files behind them and the outside
// libraries Key syncs with. Files are cached under apps/key/.cache/large-library/ (gitignored),
// keyed by size, quick mode, seed and FIXTURE_VERSION; a second run reuses them.
//
// What `generate` writes (and lists in the manifest):
// - PDFs with real text, 3–24 pages each, a few of 300–500 pages, some image-only "scans";
// - saved web pages (HTML snapshots), video transcripts (WebVTT);
// - a linked folder of Markdown, text, Word and PowerPoint files;
// - a .bib file (two-way sync), a mock Zotero library (Key Sync plugin protocol) and
//   OpenAlex fixture records (KEY_OPENALEX_FIXTURES) for bulk lookup.
// `seedLibrary` brings them into a workspace through Key's own commands (store_create,
// store_import_files, store_web_clip_import, store_media_transcript_attach, store_note_save,
// store_canvas_save, store_database_create/apply, store_collection_create), as the UI does:
// never raw SQL.
//
//   node scripts/large-library-fixtures.cjs [--size 10k|25k|50k] [--quick]   (generate only)
const { mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, renameSync } = require("node:fs");
const path = require("node:path");
const { buildPdf } = require("./lib/pdf-writer.cjs");
const { writeDocx } = require("./lib/docx.cjs");
const { writePptx } = require("./lib/pptx.cjs");
const { rng, GIVEN, FAMILY, VENUES, TOPICS } = require("../../../../../scripts/ux-harness/seed.cjs");

const FIXTURE_VERSION = 2;
const CACHE = path.resolve(__dirname, "../.cache/large-library");
const SIZES = { "10k": 10000, "25k": 25000, "50k": 50000 };

const WORDS = (
  "analysis approach assessment association baseline behaviour bias cohort comparison confidence context control correlation " +
  "data design determinants distribution effect efficacy estimate evaluation evidence exposure factors framework growth health " +
  "heterogeneity households impact incidence income inequality intervention literacy measurement mechanism method mortality " +
  "network observation outcome participants pathway performance policy population prevalence primary protocol quality " +
  "randomised rates regression reliability replication response results risk sample sampling scale schooling sensitivity " +
  "setting signal social standard statistical structure survey sustainability theory treatment trend trial uncertainty " +
  "validity variance village wellbeing climate migration malaria nutrition vaccination fisheries rainfall harvest coastal " +
  "estuary sediment glacier moraine wetland forest urban transport energy carbon emissions markets prices wages labour"
).split(" ");
const KINDS_OF_TEXT = ["Introduction", "Background", "Methods", "Data", "Results", "Discussion", "Limitations", "Conclusion"];

/** Library shape for a size: how many of each kind, and how many files behind them. */
function plan(n, quick) {
  const f = (share) => Math.round(n * share);
  const cap = (full, q) => (quick ? q : full);
  const p = {
    total: n,
    pdfs: cap(Math.min(3000, f(0.1)), 120),
    bigPdfs: cap([300, 400, 500], [300, 500]),
    scans: cap(Math.max(10, f(0.002)), 6),
    snapshots: cap(f(0.04), 150),
    videos: cap(f(0.01), 60),
    bibEntries: cap(f(0.05), 500),
    zoteroItems: cap(f(0.05), 500),
    linkedFiles: cap(Math.min(10000, f(0.2)), 1000),
    openalexWorks: cap(1000, 200),
    notes: cap(f(0.05), 300),
    canvases: cap(60, 20),
    tags: Math.max(1000, f(0.25)),
    collections: Math.max(50, f(0.02)),
    duplicates: f(0.02),
    // Database rows: papers (a relation to people), people, and a sub-item task list.
    dbRows: { papers: cap(f(0.2), 3000), people: cap(f(0.04), 600), tasks: cap(f(0.05), 800) },
  };
  // What store_create makes: the rest of the library, by kind.
  p.records = n - p.pdfs - p.bigPdfs.length - p.scans - p.snapshots - p.videos - p.bibEntries - p.zoteroItems;
  return p;
}

const KIND_MIX = [
  // [share, kind, itemType]
  [0.46, "reference", "article"],
  [0.12, "reference", "book"],
  [0.09, "reference", "chapter"],
  [0.06, "reference", "report"],
  [0.04, "reference", "thesis"],
  [0.05, "reference", "dataset"],
  [0.04, "reference", "software"],
  [0.06, "reference", "conference"],
  [0.08, "webpage", "webpage"],
];

function words(r, count) {
  const out = [];
  for (let i = 0; i < count; i++) out.push(WORDS[Math.floor(r() * WORDS.length)]);
  return out;
}
const sentence = (r, n = 12) => {
  const w = words(r, n);
  w[0] = w[0][0].toUpperCase() + w[0].slice(1);
  return `${w.join(" ")}.`;
};
const pick = (r, list) => list[Math.floor(r() * list.length)];
const person = (r) => ({ given: pick(r, GIVEN), family: pick(r, FAMILY) });
const titleOf = (r, i) => `${pick(r, ["A", "The", "On", "Towards", "Revisiting"])} ${pick(r, TOPICS)} ${pick(r, ["study", "analysis", "review", "trial", "survey", "model"])} of ${words(r, 2).join(" and ")} (${i})`;
const doiOf = (i) => `10.5555/klb.${i}`;
const tagName = (i) => (i % 5 === 0 ? `topic/${TOPICS[i % TOPICS.length]}/${i}` : `${WORDS[i % WORDS.length]} ${i}`);
/** Zipf-like: low tag numbers are used much more often. */
const tagsFor = (r, p) => Array.from({ length: 1 + Math.floor(r() * 4) }, () => tagName(Math.floor(p.tags * Math.pow(r(), 2.2))));

function pdfPages(r, i, pages) {
  const out = [];
  for (let page = 0; page < pages; page++) {
    const lines = [];
    for (let l = 0; l < 44; l++) lines.push(sentence(r, 9 + Math.floor(r() * 5)).slice(0, 96));
    // A token unique to this document and page, so search can find exactly it.
    lines[3] = `Marker klbdoc${i}p${page + 1} ${lines[3]}`.slice(0, 96);
    out.push({ text: { heading: page === 0 ? titleOf(r, i) : KINDS_OF_TEXT[page % KINDS_OF_TEXT.length], lines, footer: `${page + 1}` } });
  }
  return out;
}

/** Writes every fixture file (once per cache key) and returns the manifest. */
function generate({ size = "10k", quick = false, seed = 20261204, log = () => {} } = {}) {
  const n = SIZES[size] ?? Number(size);
  if (!n) throw Error(`Unknown size ${size}`);
  const key = `${size}${quick ? "-quick" : ""}-s${seed}-v${FIXTURE_VERSION}`;
  const dir = path.join(CACHE, key);
  const manifestFile = path.join(dir, "manifest.json");
  if (existsSync(manifestFile)) return JSON.parse(readFileSync(manifestFile, "utf8"));
  const tmp = `${dir}.partial`;
  rmSync(tmp, { recursive: true, force: true });
  const sub = (name) => {
    const d = path.join(tmp, name);
    mkdirSync(d, { recursive: true });
    return d;
  };
  const r = rng(seed);
  const p = plan(n, quick);
  const t0 = Date.now();
  const m = { key, size, quick, seed, version: FIXTURE_VERSION, plan: p, dir };
  let next = 0; // running number shared by every source, so titles and markers never repeat

  // PDFs: articles with text, the big ones, the scans.
  const pdfDir = sub("pdfs");
  m.pdfs = [];
  for (let i = 0; i < p.pdfs; i++) {
    const id = next++;
    const pages = 3 + Math.floor(Math.pow(r(), 2) * 22);
    const file = `article-${id}.pdf`;
    writeFileSync(path.join(pdfDir, file), buildPdf(pdfPages(r, id, pages), { Title: titleOf(rng(id + 1), id), Author: `${pick(r, FAMILY)}` }));
    m.pdfs.push({ file: `pdfs/${file}`, pages, marker: `klbdoc${id}p1` });
  }
  m.bigPdfs = p.bigPdfs.map((pages) => {
    const id = next++;
    const file = `book-${pages}p-${id}.pdf`;
    writeFileSync(path.join(pdfDir, file), buildPdf(pdfPages(r, id, pages), { Title: `A long monograph of ${pages} pages (${id})` }));
    return { file: `pdfs/${file}`, pages, marker: `klbdoc${id}p${pages}` };
  });
  m.scans = Array.from({ length: p.scans }, () => {
    const id = next++;
    const pages = 5 + Math.floor(r() * 11);
    const file = `scan-${id}.pdf`;
    writeFileSync(path.join(pdfDir, file), buildPdf(Array.from({ length: pages }, (_, k) => ({ scan: { seed: id * 1000 + k } })), { Title: `Scanned archive document ${id}` }));
    return { file: `pdfs/${file}`, pages };
  });
  log(`fixtures: ${m.pdfs.length + m.bigPdfs.length + m.scans.length} PDFs (${Date.now() - t0} ms)`);

  // Saved web pages.
  const webDir = sub("web");
  m.snapshots = Array.from({ length: p.snapshots }, () => {
    const id = next++;
    const title = titleOf(r, id);
    const body = Array.from({ length: 30 + Math.floor(r() * 120) }, () => `<p>${sentence(r, 18)}</p>`).join("");
    const file = `page-${id}.html`;
    const doi = r() < 0.3 ? doiOf(id) : null;
    writeFileSync(
      path.join(webDir, file),
      `<!doctype html><html><head><title>${title}</title><meta name="citation_title" content="${title}"><meta name="citation_author" content="${pick(r, FAMILY)}, ${pick(r, GIVEN)}"><meta name="citation_publication_date" content="${1990 + (id % 35)}">${doi ? `<meta name="citation_doi" content="${doi}">` : ""}</head><body><article><h1>${title}</h1><p>klbweb${id}</p>${body}</article></body></html>`,
    );
    return { file: `web/${file}`, url: `https://example.org/key-bench/${id}`, marker: `klbweb${id}` };
  });

  // Video transcripts (WebVTT), for video sources made from their links.
  const videoDir = sub("video");
  m.videos = Array.from({ length: p.videos }, () => {
    const id = next++;
    const cues = 40 + Math.floor(r() * 200);
    let vtt = "WEBVTT\n\n";
    for (let c = 0; c < cues; c++) {
      const ts = (s) => `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.000`;
      vtt += `${ts(c * 4)} --> ${ts(c * 4 + 4)}\n${c === 1 ? `klbvid${id} ` : ""}${sentence(r, 10)}\n\n`;
    }
    const file = `talk-${id}.vtt`;
    writeFileSync(path.join(videoDir, file), vtt);
    return { file: `video/${file}`, title: `Lecture: ${titleOf(r, id)}`, url: `https://www.youtube.com/watch?v=klb${String(id).padStart(8, "0")}`, marker: `klbvid${id}` };
  });

  // The linked folder: Markdown and text notes, Word and PowerPoint files, in sub-folders.
  const linked = sub("linked");
  m.linked = { dir: "linked", files: [] };
  for (let i = 0; i < p.linkedFiles; i++) {
    const id = next++;
    const folder = `${pick(r, ["projects", "reading", "drafts", "teaching", "archive"])}/${String(Math.floor(i / 200)).padStart(3, "0")}`;
    mkdirSync(path.join(linked, folder), { recursive: true });
    const roll = r();
    let rel;
    if (roll < 0.03) {
      rel = `${folder}/chapter-${id}.docx`;
      writeDocx(path.join(linked, rel), [[titleOf(r, id)], ["Introduction", 0], [`klbfile${id} ${sentence(r, 20)}`], ["Methods", 0], [sentence(r, 30)], "page", ["Results", 0], [sentence(r, 30)]]);
    } else if (roll < 0.05) {
      rel = `${folder}/talk-${id}.pptx`;
      writePptx(path.join(linked, rel), [
        { title: titleOf(r, id), body: [`klbfile${id}`, sentence(r, 8)], notes: [sentence(r, 12)] },
        { title: "Findings", body: [sentence(r, 8), sentence(r, 8)], notes: [] },
      ]);
    } else {
      rel = `${folder}/${roll < 0.15 ? `notes-${id}.txt` : `note-${id}.md`}`;
      writeFileSync(path.join(linked, rel), `# ${titleOf(r, id)}\n\nklbfile${id} ${Array.from({ length: 3 + Math.floor(r() * 12) }, () => sentence(r, 16)).join(" ")}\n`);
    }
    m.linked.files.push(rel);
  }
  log(`fixtures: linked folder of ${m.linked.files.length} files (${Date.now() - t0} ms)`);

  // A .bib file for two-way sync.
  let bib = "";
  m.bib = { file: "library.bib", keys: [] };
  for (let i = 0; i < p.bibEntries; i++) {
    const id = next++;
    const k = `klbbib${id}`;
    const a = person(r);
    bib += `@article{${k},\n  title = {${titleOf(r, id)}},\n  author = {${a.family}, ${a.given} and ${pick(r, FAMILY)}, ${pick(r, GIVEN)}},\n  journal = {${pick(r, VENUES)}},\n  year = {${1980 + (id % 45)}},\n  volume = {${1 + (id % 60)}},\n  pages = {${id % 300}--${(id % 300) + 12}},\n  keywords = {${tagsFor(r, p).join(", ")}}\n}\n\n`;
    m.bib.keys.push(k);
  }
  writeFileSync(path.join(tmp, m.bib.file), bib);

  // The mock Zotero library (mock-zotero-plugin.cjs's records).
  const zCollections = Array.from({ length: 30 }, (_, i) => ({ key: `ZCOL${String(i).padStart(4, "0")}`, name: `Zotero ${pick(r, TOPICS)} ${i}`, parentKey: i >= 10 ? `ZCOL${String(i % 10).padStart(4, "0")}` : null }));
  const zItems = Array.from({ length: p.zoteroItems }, (_, i) => {
    const id = next++;
    const a = person(r);
    return {
      key: `Z${String(i).padStart(7, "0")}`,
      itemType: pick(r, ["journalArticle", "journalArticle", "book", "bookSection", "report", "webpage"]),
      fields: { title: titleOf(r, id), date: String(1980 + (id % 45)), publicationTitle: pick(r, VENUES), abstractNote: sentence(r, 30) },
      creators: [{ creatorType: "author", firstName: a.given, lastName: a.family }],
      tags: tagsFor(r, p),
      collections: [zCollections[i % zCollections.length].key],
    };
  });
  writeFileSync(path.join(tmp, "zotero.json"), JSON.stringify({ collections: zCollections, items: zItems }));
  m.zotero = { file: "zotero.json", items: zItems.length };

  // OpenAlex records for bulk lookup: works for the DOIs of `lookupTargets` below.
  m.openalex = { file: "openalex-works.json", dois: [] };
  const works = [];
  for (let i = 0; i < p.openalexWorks; i++) {
    const id = 9_000_000 + i;
    const doi = doiOf(id);
    const a = person(r);
    works.push({
      id: `https://openalex.org/W${id}`,
      doi: `https://doi.org/${doi}`,
      title: `Looked-up work ${titleOf(r, id)}`,
      display_name: `Looked-up work ${titleOf(r, id)}`,
      publication_year: 1990 + (i % 35),
      publication_date: `${1990 + (i % 35)}-01-01`,
      ids: { openalex: `https://openalex.org/W${id}`, doi: `https://doi.org/${doi}` },
      language: "en",
      type: "article",
      primary_location: { source: { id: "https://openalex.org/S1", display_name: pick(r, VENUES), type: "journal" } },
      authorships: [{ author: { id: `https://openalex.org/A${id}`, display_name: `${a.given} ${a.family}` }, raw_author_name: `${a.given} ${a.family}` }],
      cited_by_count: Math.floor(r() * 500),
      referenced_works: [],
      abstract_inverted_index: { Looked: [0], up: [1], abstract: [2] },
    });
    m.openalex.dois.push(doi);
  }
  writeFileSync(path.join(tmp, m.openalex.file), JSON.stringify({ results: works }));

  // Metadata-only sources (store_create): every other kind, with tags, collections and DOIs.
  m.records = [];
  for (let i = 0; i < p.records; i++) {
    const id = next++;
    let x = r();
    const [, kind, itemType] = KIND_MIX.find(([share]) => (x -= share) < 0) ?? KIND_MIX[0];
    const authors = Array.from({ length: 1 + Math.floor(r() * 4) }, () => person(r));
    const rec = { kind, itemType, title: titleOf(r, id), creators: authors, year: 1950 + Math.floor(r() * 76), tags: tagsFor(r, p), c: Math.floor(Math.pow(r(), 1.5) * p.collections) };
    if (itemType === "article") (rec.containerTitle = pick(r, VENUES)), (rec.doi = doiOf(id));
    if (kind === "webpage") rec.url = `https://example.org/ref/${id}`;
    if (itemType === "dataset") (rec.url = `https://data.example.org/d/${id}`), (rec.publisher = "Example Data Archive");
    if (itemType === "software") (rec.url = `https://code.example.org/klb/${id}`), (rec.version = `${1 + (id % 5)}.${id % 10}`);
    if (r() < 0.3) rec.abstract = Array.from({ length: 4 }, () => sentence(r, 20)).join(" ");
    m.records.push(rec);
  }
  // Lookup targets: the first works' DOIs on bare references (title only), so identify has work.
  m.lookupTargets = m.openalex.dois.map((doi, i) => ({ kind: "reference", itemType: "article", title: `Untitled reference ${i}`, doi }));
  // Duplicates: copies of earlier articles (same DOI and title, another case and spacing).
  const articles = m.records.filter((x) => x.doi);
  m.duplicates = Array.from({ length: Math.min(p.duplicates, articles.length) }, (_, i) => {
    const a = articles[Math.floor((i * 7919) % articles.length)];
    return { ...a, title: i % 2 ? a.title.toUpperCase() : `${a.title} `, doi: i % 3 ? a.doi : undefined };
  });
  m.notes = Array.from({ length: p.notes }, (_, i) => ({ title: `Reading note ${i}: ${pick(r, TOPICS)}`, cites: 1 + Math.floor(r() * 5), seed: Math.floor(r() * 1e9) }));
  m.canvases = Array.from({ length: p.canvases }, (_, i) => ({ title: `Argument map ${i}`, nodes: 20 + Math.floor(r() * 180), seed: Math.floor(r() * 1e9) }));
  m.tags = p.tags;
  m.collections = p.collections;
  m.dbRows = p.dbRows;
  m.generateMs = Date.now() - t0;
  writeFileSync(path.join(tmp, "manifest.json"), JSON.stringify({ ...m, dir }));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.dirname(dir), { recursive: true });
  renameSync(tmp, dir);
  log(`fixtures: ${key} generated in ${m.generateMs} ms`);
  return JSON.parse(readFileSync(manifestFile, "utf8"));
}

/**
 * Seeds `m` into the workspace through the app's own commands from the shell renderer.
 * `files` is the run's working copy root (linked folder and .bib are changed by the run).
 * Returns timings per part and the ids the flows need. PDFs are imported with indexing
 * paused, so the indexing flow measures it on its own (resume with store_index_control).
 */
async function seedLibrary(shell, wsId, m, { log = () => {} } = {}) {
  const call = (command, args = {}) => shell.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: wsId });
  // Many calls in one page round trip, `size` at a time.
  const batch = (command, list, size = 50) =>
    shell.evaluate(
      async ({ command, list, id, size }) => {
        const out = [];
        for (let i = 0; i < list.length; i += size) out.push(...(await Promise.all(list.slice(i, i + size).map((args) => window.key.invoke(command, args, id).then((x) => x?.id ?? x, (e) => ({ error: String(e) }))))));
        return out;
      },
      { command, list, id: wsId, size },
    );
  const timings = {};
  const errors = {};
  const time = async (name, f) => {
    const t = Date.now();
    // One part failing (a command renamed, a store limit) does not stop the others.
    const value = await f().catch((e) => {
      errors[name] = { count: 1, first: String(e?.message ?? e) };
      return [];
    });
    timings[name] = Date.now() - t;
    const failed = Array.isArray(value) ? value.filter((v) => v && v.error) : [];
    if (failed.length) errors[name] = { count: failed.length, first: failed[0].error };
    log(`seed ${name}: ${timings[name]} ms${failed.length ? ` (${failed.length} failed: ${failed[0].error})` : ""}`);
    return value;
  };
  const out = { timings, errors };

  // Collections: a tree (a tenth at the top, the rest under them).
  const collections = [];
  await time("collections", async () => {
    for (let i = 0; i < m.collections; i += 100) {
      const chunk = Array.from({ length: Math.min(100, m.collections - i) }, (_, k) => {
        const n = i + k;
        const parentId = n >= Math.ceil(m.collections / 10) ? collections[n % Math.ceil(m.collections / 10)] : null;
        return { name: `${TOPICS[n % TOPICS.length]} ${n}`, parentId };
      });
      collections.push(...(await batch("store_collection_create", chunk)));
    }
    return collections;
  });
  out.collectionIds = collections;

  // Metadata sources, duplicates and lookup targets.
  const toInput = ({ c, ...rec }) => ({ source: { ...rec, collections: typeof collections[c] === "string" ? [collections[c]] : [] } });
  out.recordIds = await time("records", async () => {
    const ids = [];
    for (let i = 0; i < m.records.length; i += 1000) ids.push(...(await batch("store_create", m.records.slice(i, i + 1000).map(toInput))));
    return ids;
  });
  out.duplicateIds = await time("duplicates", () => batch("store_create", m.duplicates.map(toInput)));
  out.lookupIds = await time("lookupTargets", () => batch("store_create", m.lookupTargets.map((source) => ({ source }))));

  // Saved web pages: the HTML as the browser's clipper sends it.
  out.snapshotIds = await time("webSnapshots", async () => {
    const list = m.snapshots.map((s) => ({ url: s.url, html: readFileSync(path.join(m.dir, s.file), "utf8") }));
    const ids = [];
    for (let i = 0; i < list.length; i += 100) ids.push(...(await batch("store_web_clip_import", list.slice(i, i + 100), 10)));
    return ids;
  });

  // Videos from their links, each with its transcript.
  out.videoIds = await time("videos", async () => {
    const ids = await batch("store_create", m.videos.map((v) => ({ source: { kind: "video", itemType: "videoRecording", title: v.title, url: v.url } })));
    const attach = m.videos.map((v, i) => ({ id: ids[i], provider: "youtube", via: "track", language: "en", label: "English", url: `${v.url}&captions`, format: "webvtt", text: readFileSync(path.join(m.dir, v.file), "utf8") }));
    const res = await batch("store_media_transcript_attach", attach.filter((a) => typeof a.id === "string"), 10);
    const failed = res.filter((x) => x && x.error);
    return failed.length ? [...ids, ...failed] : ids;
  });

  // Notes with citations (key://cite deep links to library sources) and canvases of sources.
  const citable = out.recordIds.filter((x) => typeof x === "string");
  out.noteIds = await time("notes", () =>
    batch(
      "store_note_save",
      m.notes.map((n, i) => {
        const r = rng(n.seed);
        const cites = Array.from({ length: n.cites }, () => citable[Math.floor(r() * citable.length)]);
        const body = `# ${n.title}\n\n${cites.map((id, k) => `${sentence(r, 25)} [(Source ${k + 1})](key://cite/-?k=${id}&w=${wsId})`).join("\n\n")}\n\n## Open questions\n\n- ${sentence(r, 10)}\n- klbnote${i}\n`;
        return { id: null, sourceId: null, title: n.title, body };
      }),
      20,
    ),
  );
  out.canvasIds = await time("canvases", () =>
    batch(
      "store_canvas_save",
      m.canvases.map((c) => {
        const r = rng(c.seed);
        const nodes = Array.from({ length: c.nodes }, (_, k) => ({ id: `n${k}`, type: "item", ref: { kind: "source", id: citable[Math.floor(r() * citable.length)] }, title: `Card ${k}`, x: (k % 15) * 340, y: Math.floor(k / 15) * 240, w: 300, h: 210, face: "abstract" }));
        const edges = Array.from({ length: Math.floor(c.nodes / 2) }, (_, k) => ({ id: `e${k}`, from: { node: `n${k}` }, to: { node: `n${(k * 7 + 3) % c.nodes}` }, color: "blue" }));
        return { id: null, title: c.title, doc: { version: 1, nodes, edges } };
      }),
      5,
    ),
  );

  // Databases: people, papers with a two-way relation to people, and nested tasks.
  out.databases = await time("databases", async () => {
    const create = async (title) => (await call("store_database_create", { title })).id;
    const apply = async (databaseId, ops) => {
      for (let i = 0; i < ops.length; i += 500) {
        const opened = await call("store_database_open", { databaseId });
        await call("store_database_apply", { databaseId, baseRevision: opened.revision, ops: ops.slice(i, i + 500) });
      }
    };
    const rank = (i) => `${i.toString(36).padStart(6, "0")}V`; // ranks never end in "0" (rank_between)
    const people = await create("People");
    const papers = await create("Papers");
    const tasks = await create("Reading tasks");
    await apply(people, [
      { type: "addColumn", column: { id: "field", name: "Field", type: "text", config: {} } },
      ...Array.from({ length: m.dbRows.people }, (_, i) => ({ type: "addRow", rowId: `p${i}`, rank: rank(i), cells: { title: `${GIVEN[i % GIVEN.length]} ${FAMILY[(i * 7) % FAMILY.length]} ${i}`, field: TOPICS[i % TOPICS.length] } })),
    ]);
    await apply(papers, [
      { type: "addColumn", column: { id: "authors", name: "Authors", type: "relation", config: { targetDatabase: people, kinds: ["record"], twoWay: true, reverseName: "Papers" } } },
      { type: "addColumn", column: { id: "year", name: "Year", type: "number", config: {} } },
      { type: "addColumn", column: { id: "read", name: "Read", type: "checkbox", config: {} } },
      { type: "addColumn", column: { id: "score", name: "Score", type: "formula", config: { formula: "prop(\"Year\") - 1900" } } },
      ...Array.from({ length: m.dbRows.papers }, (_, i) => ({
        type: "addRow",
        rowId: `r${i}`,
        rank: rank(i),
        cells: { title: `Paper ${i}: ${TOPICS[i % TOPICS.length]}`, year: 1980 + (i % 45), read: i % 3 === 0, authors: [{ kind: "record", id: people, anchor: `row:p${i % m.dbRows.people}` }, { kind: "record", id: people, anchor: `row:p${(i * 13) % m.dbRows.people}` }] },
      })),
    ]);
    await apply(tasks, Array.from({ length: m.dbRows.tasks }, (_, i) => ({ type: "addRow", rowId: `t${i}`, rank: rank(i), ...(i % 5 ? { parentId: `t${i - (i % 5)}` } : {}), cells: { title: `Task ${i}` } })));
    return { people, papers, tasks };
  });

  // Files: the PDFs with indexing paused (the indexing flow resumes it and measures).
  await call("store_index_control", { action: "pause" });
  out.pdfSources = await time("pdfImport", async () => {
    const paths = [...m.pdfs, ...m.bigPdfs, ...m.scans].map((x) => path.join(m.dir, x.file));
    const created = [];
    for (let i = 0; i < paths.length; i += 25) {
      const res = await call("store_import_files", { paths: paths.slice(i, i + 25), collectionId: null }).catch((e) => [{ error: String(e) }]);
      created.push(...res);
    }
    return created;
  });
  out.tagCount = m.tags;
  return out;
}

module.exports = { generate, seedLibrary, plan, SIZES, CACHE, FIXTURE_VERSION, sentence, titleOf, doiOf };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const size = argv.includes("--size") ? argv[argv.indexOf("--size") + 1] : "10k";
  const m = generate({ size, quick: argv.includes("--quick"), log: (s) => console.error(s) });
  console.log(JSON.stringify({ key: m.key, dir: m.dir, plan: m.plan, generateMs: m.generateMs }, null, 1));
}
