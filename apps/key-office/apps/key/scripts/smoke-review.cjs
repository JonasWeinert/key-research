// A small systematic review from start to finish in the real app, with invented records:
// create it from the sidebar, import a RIS file (one duplicate), look at the Sources table and
// the duplicate decisions, set criteria and keywords, screen titles and abstracts with the
// keyboard by both routes (E then the criterion's number; the number then E), Other…, a label
// key and the counter, gather full texts (dropped PDFs matched by DOI, a CSV of file names),
// screen a full text in the embedded reader and exclude it from a selected passage, extract a
// value from a selection with its required source, a conditional form (Qualitative brings the
// method question; Quantitative hides it and it is not required), run the meta-analysis and
// look at the PRISMA diagram and forest plot. The network is a local mock: Crossref answers
// "Look up" and "Complete metadata", Unpaywall gives one PDF to "Find automatically", a mock
// journal (journal.example) serves the page "Save the page as full text" keeps, and the
// database connectors replay their recorded fixtures for a search run inside the review.
// Screenshots (light and dark) go to the printed temp folder.
const { electron } = require("./lib/launch.cjs");
const { reviewActions, importRecords, saveTeam, openNewReviewSheet, goTo, oneScreener } = require("./lib/review-actions.cjs");
const { mkdir, mkdtemp, readFile, readdir, writeFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const STUDIES = [
  ["Walking groups and blood pressure in older adults: a randomised trial", "Rivera, Ana", 2016, "10.9999/walk.1", "We randomised 240 adults aged over 65 to weekly walking groups or usual care. Systolic blood pressure fell more with walking."],
  ["Walking groups and blood pressure in older adults: a randomised trial", "Rivera, Ana", 2016, "10.9999/walk.1", "Duplicate of the first record from a second database."],
  ["Stretching breaks at work: a cluster randomised trial", "Okafor, Ben", 2019, "10.9999/stretch.2", "Offices were randomised to stretching breaks. Back pain at six months was lower in stretching offices."],
  ["Exercise habits in rats fed a high-salt diet", "Lind, Cara", 2015, "10.9999/rats.3", "Rats exercised on wheels; blood pressure was measured weekly."],
  ["Cycling to school and fitness in children", "Haas, Dev", 2021, "10.9999/cycle.4", "A cohort of children who cycled to school had higher fitness scores."],
  ["Yoga for chronic low back pain: a randomised trial", "Moreau, Eli", 2018, "10.9999/yoga.5", "Adults with chronic low back pain were randomised to yoga or a booklet. Pain improved more with yoga."],
  ["Tai chi and balance in older people: randomised controlled trial", "Ito, Fay", 2017, "10.9999/taichi.6", "Older people were randomised to tai chi or stretching. Falls were fewer with tai chi."],
  ["A survey of gym membership", "Berg, Gus", 1987, "", "A survey of 400 gym members about their habits."],
  ["Pilates versus usual care for neck pain: a randomised trial", "Silva, Hana", 2020, "10.9999/pilates.8", "Adults with neck pain were randomised to pilates or usual care."],
  ["Editorial: why we should all walk more", "Kerr, Ian", 2022, "10.9999/ed.9", "An editorial on walking."],
  ["Aquatic exercise for knee osteoarthritis: a randomised trial", "Novak, Jon", 2019, "10.9999/aqua.10", "Adults with knee osteoarthritis were randomised to pool exercise or education."],
];
/** A one-page PDF with these lines of text (Helvetica), for full texts in the smoke. */
function pdfWith(lines) {
  const text = lines.map((l, i) => `BT /F1 13 Tf 72 ${720 - i * 22} Td (${l.replace(/[()\\]/g, "")}) Tj ET`).join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const ris = STUDIES.map(([title, author, year, doi, abstract]) => ["TY  - JOUR", `TI  - ${title}`, `AU  - ${author}`, `PY  - ${year}`, doi && `DO  - ${doi}`, `AB  - ${abstract}`, "JO  - Journal of Invented Examples", "ER  - "].filter(Boolean).join("\n")).join("\n");

(async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "key-review-"));
  const file = path.join(temp, "pubmed-search.ris");
  await writeFile(file, ris);
  const yogaPdf = path.join(temp, "moreau-2018.pdf");
  await writeFile(yogaPdf, pdfWith(["Yoga for chronic low back pain: a randomised trial", "Eli Moreau", "doi: 10.9999/yoga.5", "Participants were recruited in Norway from four clinics.", "Pain improved more with yoga than with the booklet."]));
  const notesPdf = path.join(temp, "meeting-notes.pdf");
  await writeFile(notesPdf, pdfWith(["Notes from a team meeting about room bookings"]));
  const pilatesPdf = path.join(temp, "silva-2020.pdf");
  await writeFile(pilatesPdf, pdfWith(["Pilates versus usual care for neck pain: a randomised trial", "Participants were adolescents aged 12 to 16 at one school.", "Neck pain was measured at twelve weeks."]));
  const taichiPdf = path.join(temp, "taichi.pdf");
  await writeFile(taichiPdf, pdfWith(["Tai chi and balance in older people", "Falls were fewer with tai chi."]));
  // The local network: web lookups (Crossref, Unpaywall; OpenAlex knows nothing), a journal's
  // page, a PDF, and the database connectors' recorded exchanges.
  const stretchPdf = pdfWith(["Stretching breaks at work: a cluster randomised trial", "Offices were randomised to stretching breaks."]);
  const fixtures = path.resolve(__dirname, "../../../../../plugins/org.key.literature/connectors/fixtures");
  const exchanges = [];
  for (const dir of await readdir(fixtures)) {
    for (const f of await readdir(path.join(fixtures, dir)).catch(() => [])) {
      if (!f.endsWith(".json")) continue;
      const data = JSON.parse(await readFile(path.join(fixtures, dir, f), "utf8"));
      for (const e of data.exchanges ?? []) exchanges.push({ key: `/${new URL(e.url).host}${new URL(e.url).pathname}`, e });
    }
  }
  const crossref = (doi, title, journal, abstract) => ({ message: { DOI: doi, title: [title], "container-title": [journal], abstract: `<jats:p>${abstract}</jats:p>`, author: [{ given: "Ian", family: "Kerr" }], issued: { "date-parts": [[2022]] }, type: "journal-article" } });
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://mock");
    const json = (status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const hit = exchanges.find((x) => x.key === url.pathname);
    if (hit) return res.writeHead(hit.e.status, hit.e.headers).end(hit.e.body);
    if (url.pathname === "/works/10.9999/ed.9") return json(200, crossref("10.9999/ed.9", "Editorial: why we should all walk more", "Journal of Walking Studies", "An editorial on walking."));
    if (url.pathname === "/works/10.9999/cycle.4") return json(200, crossref("10.9999/cycle.4", "Cycling to school and fitness in children", "Journal of Child Health", "A cohort of children who cycled to school had higher fitness scores."));
    if (url.pathname === "/v2/10.9999/stretch.2") return json(200, { best_oa_location: { url_for_pdf: `http://127.0.0.1:${server.address().port}/files/stretch.pdf` } });
    if (url.pathname === "/files/stretch.pdf") return res.writeHead(200, { "content-type": "application/pdf", "content-length": stretchPdf.length }).end(stretchPdf);
    if (url.pathname === "/aqua")
      return res
        .writeHead(200, { "content-type": "text/html; charset=utf-8" })
        .end(`<!doctype html><html><head><title>Aquatic exercise for knee osteoarthritis</title><meta name="citation_title" content="Aquatic exercise for knee osteoarthritis: a randomised trial"></head><body><h1>Aquatic exercise for knee osteoarthritis</h1><h2>Methods</h2><p>Adults with knee osteoarthritis were randomised to pool exercise or education for twelve weeks.</p><h2>Results</h2><p>Pain fell more with pool exercise.</p></body></html>`);
    json(404, { error: "not found" });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const mock = `http://127.0.0.1:${server.address().port}`;
  const noOpenAlex = path.join(temp, "no-openalex");
  await mkdir(noOpenAlex);
  const app = await electron.launch({
    executablePath: process.env.KEY_ELECTRON_EXECUTABLE,
    args: [...(process.env.KEY_ELECTRON_EXECUTABLE ? [] : [path.resolve(__dirname, "..")]), `--host-resolver-rules=MAP journal.example 127.0.0.1:${server.address().port}`],
    env: {
      ...process.env,
      KEY_SKIP_ONBOARDING: "1",
      KEY_BROWSER_SMOKE: "1",
      KEY_USER_DATA: path.join(temp, "profile"),
      KEY_WORKSPACE_PARENT: path.join(temp, "workspaces"),
      KEY_DB_SEARCH_MOCK: "0",
      KEY_CONNECTORS_MOCK: mock,
      KEY_OPENALEX_FIXTURES: noOpenAlex,
      KEY_WEB_OPENALEX_URL: mock,
      KEY_WEB_UNPAYWALL_URL: mock,
      KEY_WEB_CROSSREF_URL: mock,
      KEY_WEB_NCBI_URL: mock,
      KEY_WEB_ARXIV_URL: mock,
      KEY_WEB_OPENLIBRARY_URL: mock,
    },
  });
  const report = {};
  const shot = async (page, name) => {
    await page.waitForTimeout(350);
    // Notices close themselves after a few seconds; for the pictures, close them now.
    for (const notice of await page.locator(".kx-rv-notice").all()) await notice.click({ position: { x: 4, y: 4 } }).catch(() => {});
    await page.screenshot({ path: path.join(temp, `${name}.png`) });
  };
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1360, 880));
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    const act = reviewActions(page, ws.id);
    await page.evaluate(() => window.key.setAppSettings({ openalexMailto: "smoke@example.org" }));

    // Create from the sidebar's Reviews row.
    const sheet = await openNewReviewSheet(app, page, ws.id);
    await sheet.waitFor();
    await sheet.getByRole("textbox", { name: "Name", exact: true }).fill("Exercise and health (smoke)");
    await sheet.getByRole("textbox", { name: "Your name" }).fill("Ana Example");
    await shot(page, "01-new-review");
    await sheet.getByRole("button", { name: "Create review" }).click();
    await page.getByRole("heading", { name: "Exercise and health (smoke)" }).waitFor();
    await page.getByText("Bring in records", { exact: true }).waitFor();
    await shot(page, "02-overview-empty");
    const [review] = await act("review.summaries");
    const reviewId = review.id;
    await oneScreener(act, reviewId);
    const summary = () => act("review.summary", { reviewId, viewer: "" });

    // Sources: import the RIS file through the file chooser.
    await goTo(page, "Records", "Imports and duplicates");
    await page.locator(".kx-rv-sources input[type=file]").first().setInputFiles(file);
    const importSheet = page.getByRole("dialog", { name: "Import records" });
    await importSheet.getByText("11 records", { exact: true }).waitFor();
    assert.equal(await importSheet.getByRole("combobox", { name: "Database" }).inputValue(), "PubMed");
    await importSheet.getByRole("textbox", { name: "Search strategy" }).fill("(exercise OR walking OR yoga) AND (randomised OR randomized)");
    await shot(page, "03-import-sheet");
    await importSheet.getByRole("button", { name: /Import 11 records/ }).click();
    await page.getByText(/1 duplicate removed/).first().waitFor();
    let s = await summary();
    assert.equal(s.records, 11);
    assert.equal(s.active, 10);
    await shot(page, "04-sources");
    report.import = { records: s.records, active: s.active, duplicates: s.duplicates };
    // Records: every record in one table; one without an abstract, filtered.
    await page.getByRole("radiogroup", { name: "Sources view" }).getByRole("radio", { name: /^Records/ }).click();
    await page.locator(".kx-rv-record-row .kx-rv-list-title").first().waitFor();
    assert.equal(await page.locator(".kx-rv-records .kx-rv-muted", { hasText: /^11 records$/ }).count(), 1);
    await page.getByRole("combobox", { name: "Status" }).selectOption("active");
    await page.locator(".kx-rv-records .kx-rv-muted", { hasText: /^10 records$/ }).waitFor();
    await shot(page, "04b-sources-records");
    // A record removed by hand leaves screening (PRISMA: removed for other reasons), then comes back.
    await page.locator(".kx-rv-record-row .kx-rv-list-main", { hasText: "Editorial" }).click();
    const recordSheet = page.getByRole("complementary", { name: "Record" });
    // Fields are edited in place, beside the table.
    await recordSheet.getByRole("textbox", { name: "Volume" }).fill("12");
    await recordSheet.getByRole("textbox", { name: "Volume" }).press("Enter");
    for (let i = 0; i < 50; i++) {
      const rows = (await act("review.records.list", { reviewId, viewer: "", query: { stage: "ta", filter: "all", text: "Editorial", scope: "sources" } })).rows;
      if ((await act("review.record", { reviewId, recordId: rows[0].id, stage: "ta", viewer: "" })).meta.volume === "12") break;
      await page.waitForTimeout(100);
    }
    // A full text dropped on (or chosen for) the record is kept with the review.
    await recordSheet.locator("input[type=file]").setInputFiles(taichiPdf);
    await recordSheet.getByText("kept with the review").waitFor();
    await recordSheet.getByRole("button", { name: "Remove", exact: true }).click();
    await recordSheet.getByText("None yet").waitFor();
    // Look up: Crossref's answer, field by field; the journal it gives is taken.
    await recordSheet.getByRole("button", { name: "Look up" }).click();
    const diff = recordSheet.getByRole("group", { name: "Lookup results" });
    await diff.getByText("From crossref").waitFor();
    await diff.locator("label", { hasText: "Journal or source" }).locator("input").check();
    await shot(page, "04a-sources-record-lookup");
    await diff.getByRole("button", { name: /^Take/ }).click();
    await recordSheet.getByRole("textbox", { name: "Journal or source" }).and(page.locator('[value="Journal of Walking Studies"]')).waitFor();
    await recordSheet.getByText("from crossref").first().waitFor();
    await shot(page, "04a-sources-record-panel");
    await recordSheet.getByRole("button", { name: "Remove…" }).click();
    await page.getByRole("button", { name: "Remove record" }).click();
    await page.locator(".kx-rv-records .kx-rv-muted", { hasText: /^9 records$/ }).waitFor();
    // v2's PRISMA counts the records database; a removed record leaves the records view.
    await page.locator(".kx-rv-notice button", { hasText: "Undo" }).click();
    await page.locator(".kx-rv-records .kx-rv-muted", { hasText: /^10 records$/ }).waitFor();
    // Complete metadata for a selection: looked up, every difference offered.
    await page.getByRole("checkbox", { name: /Select Cycling to school/ }).check();
    await page.getByRole("checkbox", { name: /Select Editorial/ }).check();
    await page.locator(".kx-rv-bulk").getByRole("button", { name: "Complete metadata…" }).click();
    const complete = page.getByRole("dialog", { name: "Complete metadata" });
    await complete.getByRole("button", { name: "Look up" }).click();
    await complete.getByText("2 of 2 looked up").waitFor();
    await complete.locator("li", { hasText: "Cycling to school" }).locator("label", { hasText: "Journal or source" }).locator("input").check();
    await shot(page, "04d-sources-complete-metadata");
    await complete.getByRole("button", { name: /^Take 1/ }).click();
    await complete.waitFor({ state: "detached" });
    const cycling = (await act("review.records.list", { reviewId, viewer: "", query: { stage: "ta", filter: "all", text: "Cycling", scope: "sources" } })).rows[0];
    assert.equal(cycling.journal, "Journal of Child Health");
    assert.equal(cycling.filled.journal, "crossref");
    await page.locator(".kx-rv-bulk").getByRole("button", { name: "Clear" }).click();
    // Duplicates: the automatic decision, with why; split, then merged again.
    await page.getByRole("radiogroup", { name: "Sources view" }).getByRole("radio", { name: /^Duplicates/ }).click();
    const dupGroup = page.locator(".kx-rv-dup-groups > li").first();
    await dupGroup.getByText("Automatically").waitFor();
    await shot(page, "04c-sources-duplicates");
    await dupGroup.getByRole("button", { name: "Not duplicates" }).click();
    for (let i = 0; i < 50 && (await summary()).active !== 11; i++) await page.waitForTimeout(100);
    assert.equal((await summary()).active, 11);
    await page.locator(".kx-rv-notice button", { hasText: "Undo" }).click();
    for (let i = 0; i < 50 && (await summary()).active !== 10; i++) await page.waitForTimeout(100);
    s = await summary();
    assert.equal(s.active, 10);
    assert.equal((await act("review.prisma", { reviewId })).duplicates, 1);

    // Setup: the question, keywords and a criterion checked from the year (through the host),
    // then criteria added from the suggestions in the editor (one click each).
    const protocol = s.protocol;
    protocol.question.parts = { p: "adults of any age", i: "a supervised exercise programme", c: "usual care", o: "pain or blood pressure" };
    protocol.keywords = { include: ["randomi*", "trial"], exclude: ["rats", "editorial", "survey"] };
    protocol.criteria = [
      { id: "c-year", element: "other", label: "Published 2000 or later", reason: "Published before 2000", guidance: "", stages: ["ta"], link: { conditions: [{ field: "year", op: "ge", value: 2000 }], all: true, effect: "suggest" } },
    ];
    protocol.forms.push((await act("review.forms.templates", { reviewId })).find((f) => f.id === "f-outcomes"));
    // Excluding at title and abstract asks for the first criterion not met.
    protocol.rules.ta.reasons = "first";
    // The country needs its place in the document; a conditional form for the design.
        protocol.forms.find((f) => f.id === "f-characteristics").sections.forEach((sec) => sec.fields.forEach((f) => f.id === "country" && (f.source = "required")));
    protocol.forms.push({
      id: "f-design",
      name: "Design",
      kind: "custom",
      sections: [
        {
          id: "s-design",
          title: "Design",
          guidance: "",
          fields: [
            { id: "study_type", label: "Study type", kind: "choice", guidance: "", required: true, quote: false, options: ["Quantitative", "Qualitative"], unit: "", columns: [], role: "", source: "none" },
            { id: "method", label: "Method", kind: "choice", guidance: "", required: true, quote: false, options: ["Interviews", "Focus groups", "Ethnography"], unit: "", columns: [], role: "", source: "none", showWhen: { conditions: [{ field: "study_type", op: "is", value: "Qualitative" }], all: true } },
          ],
        },
      ],
    });

    await act("review.protocol.save", { reviewId, protocol, note: "", actor: s.team[0].id, rescreen: false });
    await goTo(page, "Overview", "Setup");
    await page.getByRole("button", { name: "Criteria", exact: false }).first().click();
    // The criterion saved through the host shows before any edit (the editor starts from it).
    await page.locator('.kx-rv-criterion input[value="Published 2000 or later"]').waitFor();
    // One suggestion taken in the editor (saved as it is made: nothing was decided yet), the
    // rest through the action the editor's suggestions come from.
    const chip = page.locator(".kx-rv-suggest .kui-chip", { hasText: "Wrong population" });
    await chip.click();
    await chip.waitFor({ state: "detached" });
    for (let i = 0; i < 50 && (await summary()).protocol.criteria.length !== 2; i++) await page.waitForTimeout(200);
    {
      const now = (await summary()).protocol;
      const offered = (await act("review.protocol.criteria", { reviewId, question: now.question })).criteria;
      for (const reason of ["Wrong intervention", "Wrong study design", "Not in an included language"]) now.criteria.push(offered.find((c) => (c.reason || c.label) === reason));
      await act("review.protocol.save", { reviewId, protocol: now, note: "", actor: s.team[0].id, rescreen: false });
    }
    // The question's words became the guidance of the population criterion.
    for (let i = 0; i < 50 && (await summary()).protocol.criteria.length !== 5; i++) await page.waitForTimeout(200);
    s = await summary();
    assert.equal(s.protocol.criteria.find((c) => c.id === "c-population")?.guidance, "Include: adults of any age");
    assert(!("reasons" in s.protocol), "no separate list of reasons");
    await page.locator(".kx-rv-criterion", { has: page.locator('input[value="Published 2000 or later"]') }).getByRole("button", { name: "Show details" }).click();
    await shot(page, "05-setup-criteria");

    // A database search from inside the review, started from the question's parts and saved
    // with the review (running it needs the network, which the smoke does not have).
    await goTo(page, "Records", "Imports and duplicates");
    await page.getByRole("radiogroup", { name: "Sources view" }).getByRole("radio", { name: /^Imports/ }).click();
    await page.getByRole("button", { name: /Search databases/ }).click();
    await page.locator(".kx-rv-search-builder").getByText("a supervised exercise programme").first().waitFor();
    await shot(page, "05b-sources-search");
    await page.getByRole("textbox", { name: "Name of this search" }).fill("Exercise trials");
    await page.locator(".kx-rv-search-builder").getByRole("button", { name: "Save" }).click();
    await page.locator(".kx-rv-search-row", { hasText: "Exercise trials" }).waitFor();
    assert.equal((await summary()).searches[0].name, "Exercise trials");

    // Title and abstract: keyboard screening.
    await goTo(page, "Title & abstract", "Reader");
    await page.locator(".kx-rv-record-title").waitFor();
    await shot(page, "06-screen-first");
    const decide = async (key) => {
      const before = await page.locator(".kx-rv-record-title").textContent();
      await page.keyboard.press(key);
      await page.waitForFunction((b) => document.querySelector(".kx-rv-record-title")?.textContent !== b || document.querySelector(".kx-rv-done"), before);
      return before;
    };
    const taCriteria = s.protocol.criteria.filter((c) => !c.stages.length || c.stages.includes("ta"));
    const num = (id) => String(taCriteria.findIndex((c) => c.id === id) + 1);
    const counterText = () => page.locator(".kx-rv-counter").textContent();
    assert.equal(await counterText(), "1 of 10");
    const titles = [];
    for (let i = 0; i < 10; i++) {
      const title = await page.locator(".kx-rv-record-title").textContent();
      titles.push(title);
      if (/survey of gym/.test(title)) {
        // The rule suggests excluding the 1987 record.
        await page.locator(".kx-rv-suggestion").getByText("Not met: Year is 2000 or later").waitFor();
        await shot(page, "07-screen-suggestion");
        // Other…: E opens the criteria step, 0 the text field, Enter records and goes on.
        await page.keyboard.press("e");
        await page.locator(".kx-rv-criteria-pick[data-picking]").waitFor();
        await page.keyboard.press("0");
        await page.getByRole("textbox", { name: "Other reason" }).fill("A survey of members, not a trial");
        await shot(page, "07b-screen-other");
        await page.keyboard.press("Enter");
        await page.waitForFunction((b) => document.querySelector(".kx-rv-record-title")?.textContent !== b, title);
      } else if (/rats|Cycling/.test(title)) {
        // Route a: E, then the criterion's number (the first one: that records it).
        await page.keyboard.press("e");
        await page.locator(".kx-rv-criteria-pick[data-picking]").waitFor();
        if (/rats/.test(title)) await shot(page, "07c-screen-criteria-step");
        await page.keyboard.press(num("c-population"));
        await page.waitForFunction((b) => document.querySelector(".kx-rv-record-title")?.textContent !== b, title);
      } else if (/Editorial/.test(title)) {
        // Route b: the number first, then E.
        await page.keyboard.press(num("c-design"));
        await page.locator(".kx-rv-criteria-pick label[data-on]").waitFor();
        await decide("e");
      } else if (/Tai chi/.test(title)) {
        // A label key toggles the label and stays on the record.
        await page.keyboard.press("l");
        await page.locator(".kx-rv-label[aria-pressed=true]", { hasText: "Check later" }).waitFor();
        assert.equal(await page.locator(".kx-rv-record-title").textContent(), title);
        await decide("i");
      } else await decide(/Pilates/.test(title) ? "m" : "i");
      if (i === 0) assert.equal(await counterText(), "2 of 10", "the counter moves on through the session");
      if (i === 1) {
        // Undo brings the last record back, in its place.
        await page.keyboard.press("Meta+z");
        await page.locator(".kx-rv-notice", { hasText: "Took back" }).waitFor();
        await page.waitForFunction((t) => document.querySelector(".kx-rv-record-title")?.textContent === t, title);
        assert.equal(await counterText(), "2 of 10");
        await decide("i");
      }
    }
    await page.locator(".kx-rv-done").waitFor();
    await shot(page, "08-screen-done");
    s = await summary();
    report.ta = s.stages.ta;
    assert.equal(s.stages.ta.done, 10);
    assert.equal(s.stages.ta.excluded, 4);
    assert.equal(s.labelCounts["Check later"], 1);
    const survey = (await act("review.records.list", { reviewId, viewer: s.team[0].id, query: { stage: "ta", filter: "excluded", text: "gym" } })).rows[0];
    assert.equal((await act("review.record", { reviewId, recordId: survey.id, stage: "ta", viewer: s.team[0].id })).mine.other, "A survey of members, not a trial");

    // The list view.
    await page.getByRole("radio", { name: "List" }).click();
    await page.getByRole("combobox", { name: "Show" }).selectOption("all");
    await page.locator(".kx-rv-list-row .kx-rv-list-title").first().waitFor();
    await page.locator(".kx-rv-label-tabs [role=tab]", { hasText: "Check later" }).getByText("1").waitFor();
    await shot(page, "09-list");

    // Full texts: the Pilates record gets its PDF from the library (linked); dropped files are
    // matched by DOI (Yoga) and an unrelated one stays unmatched; a CSV names Tai chi's file.
    const pilatesInfo = await call("library_import_file", { path: pilatesPdf });
    const source = await call("store_source", { id: pilatesInfo.id });
    assert(source?.id, "the PDF is in the library");
    const ftRows = async () => (await act("review.fulltext.list", { reviewId })).rows;
    const recordOf = async (re) => (await ftRows()).find((r) => re.test(r.title)).id;
    await act("review.fulltext.set", { reviewId, recordId: await recordOf(/Pilates/), status: "retrieved", sourceId: source.id, actor: s.team[0].id });
    const librarySources = (await call("store_sources", { limit: 50 })).items.length;
    // The aquatic trial is known only by its journal page (no DOI).
    await act("review.records.edit", { reviewId, recordId: await recordOf(/Aquatic/), fields: { doi: "", url: "http://journal.example/aqua" }, actor: s.team[0].id });
    await goTo(page, "Full text", "Reader");
    await page.getByRole("radio", { name: /Full texts/ }).click();
    await page.locator(".kx-rv-fulltext-table tbody tr").first().waitFor();
    // Find automatically: Unpaywall (the mock) has the stretching trial's PDF; it is kept with
    // the review, the others stay needed.
    await page.getByRole("button", { name: "Find automatically" }).click();
    const stretchId = await recordOf(/Stretching/);
    for (let i = 0; i < 300; i++) {
      const row = (await ftRows()).find((r) => r.id === stretchId);
      if (row.state === "have" && !(await page.locator(".kx-rv-finding").count())) break;
      await page.waitForTimeout(200);
    }
    const stretch = (await ftRows()).find((r) => r.id === stretchId);
    assert.equal(stretch.state, "have");
    assert.equal(stretch.file.origin, "find");
    assert.equal(stretch.sourceId, null);
    await shot(page, "10c-fulltexts-found");
    await page.locator(".kx-rv-fulltexts input[type=file]").first().setInputFiles([yogaPdf, notesPdf]);
    const matchSheet = page.getByRole("dialog", { name: "Match files to records" });
    await matchSheet.locator("li[data-level=confident]", { hasText: "moreau-2018.pdf" }).waitFor();
    await matchSheet.locator("li[data-level=unmatched]", { hasText: "meeting-notes.pdf" }).waitFor();
    await shot(page, "10a-fulltexts-match");
    await matchSheet.getByRole("button", { name: "Attach 1" }).click();
    await matchSheet.waitFor({ state: "detached" });
    const yogaId = await recordOf(/Yoga/);
    const yoga = (await ftRows()).find((r) => r.id === yogaId);
    assert.equal(yoga.state, "have");
    assert.equal(yoga.sourceId, null, "kept with the review, not a library source");
    assert.equal((await call("store_sources", { limit: 50 })).items.length, librarySources, "no library source was made");
    const sheetCsv = (await act("review.export", { reviewId, kind: "fulltext-csv", viewer: s.team[0].id })).content;
    const taichiId = await recordOf(/Tai chi/);
    const filled = sheetCsv
      .trim()
      .split("\n")
      .map((line, n) => (n === 0 ? line : line.startsWith(taichiId) ? `${line}taichi.pdf` : /Aquatic/.test(line) ? `${line}missing.pdf` : line))
      .join("\n");
    const csvFile = path.join(temp, "full-texts.csv");
    await writeFile(csvFile, filled);
    await page.locator(".kx-rv-fulltexts input[type=file]").nth(1).setInputFiles([csvFile, taichiPdf]);
    const csvSheet = page.getByRole("dialog", { name: "Full texts from the CSV" });
    await csvSheet.getByText("“missing.pdf” was not among the files uploaded").waitFor();
    await shot(page, "10b-fulltexts-csv");
    await csvSheet.getByRole("button", { name: "Attach 1" }).click();
    await csvSheet.waitFor({ state: "detached" });
    assert.equal((await ftRows()).find((r) => r.id === taichiId).state, "have");
    report.fulltexts = (await act("review.fulltext.list", { reviewId })).have;

    // Screen at full text: the PDF is the main panel inside the review tab, the decision beside.
    await page.getByRole("radio", { name: "Screen" }).click();
    await page.locator(".kx-rv-record-title").first().waitFor();
    for (let i = 0; i < 12 && !(await page.locator(".kx-rv-done").count()); i++) {
      const title = await page.locator(".kx-rv-compact .kx-rv-record-title").textContent();
      if (/Aquatic/.test(title)) {
        // Its journal page saved as its full text (Key's browser, off screen), shown as saved.
        await page.getByRole("button", { name: "Save the page as full text" }).click();
        await page.locator(".kx-rv-reader[data-kind=page]").waitFor({ timeout: 60000 });
        const aquatic = (await ftRows()).find((r) => /Aquatic/.test(r.title));
        assert.equal(aquatic.file.origin, "snapshot");
        assert.equal(aquatic.file.mime, "text/html");
        await shot(page, "10d-fulltext-saved-page");
        await page.locator(".kx-rv-decide-head").click();
        await page.keyboard.press("i");
        await page.waitForFunction((b) => document.querySelector(".kx-rv-compact .kx-rv-record-title")?.textContent !== b || document.querySelector(".kx-rv-done"), title);
      } else if (/Pilates/.test(title)) {
        // The PDF renders in the review layout; a passage selected there shows the population
        // criterion is not met, and the record is excluded from it.
        const span = page.locator(".kx-rv-reader .pdfjs-text-layer span", { hasText: "adolescents" }).first();
        await span.waitFor();
        assert.equal(await page.locator(".kx-rv-single[data-layout=reader] .kx-rv-reader[data-kind=pdf]").count(), 1);
        await shot(page, "10-fulltext-reader");
        const box = await span.boundingBox();
        await page.mouse.move(box.x + 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 });
        await page.mouse.up();
        // The selection menu lists the criteria: 1 marks the first not met.
        await page.locator(".ksm[data-mode=screen]").waitFor();
        await shot(page, "11-fulltext-not-met");
        await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
        await shot(page, "11-fulltext-not-met-dark");
        await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
        await page.keyboard.press("1");
        await page.locator(".kx-rv-evidence-list li[data-kind=notMet]").waitFor();
        await page.locator(".ksm[data-mode=follow]").getByRole("button", { name: /Exclude and go to next/ }).click();
        await page.waitForFunction((b) => document.querySelector(".kx-rv-compact .kx-rv-record-title")?.textContent !== b || document.querySelector(".kx-rv-done"), title);
      } else {
        await page.locator(".kx-rv-decide-head").click();
        const before = title;
        await page.keyboard.press("i");
        await page.waitForFunction((b) => document.querySelector(".kx-rv-compact .kx-rv-record-title")?.textContent !== b || document.querySelector(".kx-rv-done"), before);
      }
      if (await page.locator(".kx-rv-done").count()) break;
    }
    await page.locator(".kx-rv-done").waitFor();
    const pilatesId = (await act("review.records.list", { reviewId, viewer: s.team[0].id, query: { stage: "ft", filter: "excluded", text: "Pilates" } })).rows[0].id;
    const pilates = await act("review.record", { reviewId, recordId: pilatesId, stage: "ft", viewer: s.team[0].id });
    assert.equal(pilates.mine.evidence[0].kind, "notMet");
    assert.equal(pilates.mine.evidence[0].page, 0);
    assert(pilates.mine.evidence[0].rects.length > 0, "the passage keeps its place");
    s = await summary();
    report.ft = s.stages.ft;
    assert.equal(s.included, 5);
    // PRISMA counts the exclusion under the criterion's reason.
    assert.deepEqual((await act("review.prisma", { reviewId })).excludedReasons, [["Wrong population", 1]]);

    // Extraction: outcome data for each included study (through the host), then the form.
    const studies = (await act("review.studies", { reviewId, viewer: s.team[0].id })).studies;
    const data = [
      [12, 120, 20, 118],
      [8, 60, 15, 62],
      [30, 150, 41, 149],
      [5, 40, 9, 42],
      [14, 98, 19, 101],
    ];
    for (const [i, st] of studies.entries()) {
      const [e1, n1, e2, n2] = data[i];
      await act("review.extraction.answer", { reviewId, recordId: st.id, formId: "f-outcomes", fieldId: "outcomes", value: [{ outcome: "Pain persisting", type: "Dichotomous", e1, n1, e2, n2 }], quote: "Table 2", page: 5, actor: s.team[0].id });
      await act("review.extraction.answer", { reviewId, recordId: st.id, formId: "f-characteristics", fieldId: "design", value: i % 2 ? "Cluster randomised trial" : "Randomised controlled trial", actor: s.team[0].id });
    }
    // AI pre-fill through main's two host steps around the AI service (review.ai.extract runs
    // them with a provider; a smoke has none, so it answers with a canned reply): the request
    // carries the study's text, the answer becomes a suggestion with its quote checked.
    const first = studies[0];
    const aiRequest = await call("review_ai_extract_request", { reviewId, recordId: first.id, formId: "f-characteristics" });
    assert(aiRequest.request.prompt.includes("We randomised 240 adults"), "the abstract is in the request");
    const answer = JSON.stringify({ values: [{ fieldId: "country", value: "Norway", quote: "randomised 240 adults", passage: "P1" }, { fieldId: "n_total", value: 240, quote: "made up words", passage: "P1" }] });
    const ai = await call("review_ai_extract_answer", { reviewId, recordId: first.id, formId: "f-characteristics", content: answer, model: "smoke" });
    assert.equal(ai.suggested, 2);
    await goTo(page, "Extraction", "Reader and tools");
    await page.locator(".kx-rv-xform").first().waitFor();
    await page.locator(".kx-rv-xsuggestion", { hasText: "Norway" }).waitFor();
    await shot(page, "12-extraction");
    // Yoga's study: its PDF in the reader; "Norway" taken from a selection with its place.
    await page.getByRole("combobox", { name: "Study", exact: true }).selectOption(yogaId);
    const norway = page.locator(".kx-rv-reader .pdfjs-text-layer span", { hasText: "Norway" }).first();
    await norway.waitFor();
    // Typed without its place, the country stops the form from being completed.
    await act("review.extraction.answer", { reviewId, recordId: yogaId, formId: "f-characteristics", fieldId: "country", value: "Norway", actor: s.team[0].id });
    const before = await act("review.extraction.complete", { reviewId, recordId: yogaId, formId: "f-characteristics", actor: s.team[0].id }).then(() => "", (e) => String(e));
    assert(/Country or countries: pick it from the document/.test(before), before);
    const nb = await norway.boundingBox();
    await page.mouse.move(nb.x + 2, nb.y + nb.height / 2);
    await page.mouse.down();
    await page.mouse.move(nb.x + nb.width - 2, nb.y + nb.height / 2, { steps: 8 });
    await page.mouse.up();
    // The selection menu offers the fields; the country takes the passage with its place.
    const country = page.locator('.ksm[data-mode=extract] .ksm-row[data-row="use-f-characteristics/country"] .ksm-row-main');
    await country.waitFor();
    await shot(page, "12b-extraction-use");
    await country.click();
    await page.locator(".kx-rv-xfield[data-field=country] .kx-rv-source-chip[data-placed]").waitFor();
    const xv = await act("review.extraction.record", { reviewId, recordId: yogaId, viewer: s.team[0].id });
    const countryValue = xv.values["f-characteristics/country"].mine;
    assert(/Norway/.test(countryValue.value) && countryValue.sourcePos?.page === 0 && countryValue.sourcePos.rects.length > 0, "the value keeps its place");
    const after = await act("review.extraction.complete", { reviewId, recordId: yogaId, formId: "f-characteristics", actor: s.team[0].id }).then(() => "", (e) => String(e));
    assert(!/Country or countries/.test(after), after);
    await page.locator(".kx-rv-xfield[data-field=country] .kx-rv-source-chip[data-placed]").waitFor();
    // The conditional form: Qualitative brings the method question; Quantitative hides it.
    const design = page.locator(".kx-rv-xform", { has: page.getByRole("heading", { name: "Design" }) });
    await design.getByRole("combobox", { name: "Study type" }).selectOption("Qualitative");
    await design.locator(".kx-rv-xfield[data-field=method]").waitFor();
    await shot(page, "12c-extraction-conditional");
    await design.getByRole("combobox", { name: "Study type" }).selectOption("Quantitative");
    await design.locator(".kx-rv-xfield[data-field=method]").waitFor({ state: "detached" });
    await design.getByRole("button", { name: "Complete form" }).click();
    await design.locator(".kx-rv-pill", { hasText: "Complete" }).waitFor();

    // Analysis: forest plot of the pooled risk ratio.
    await goTo(page, "Analysis", "Synthesis tools");
    await page.locator(".kx-forest").waitFor();
    const headline = await page.locator(".kx-rv-headline strong").textContent();
    report.pooled = headline;
    const ma = await act("review.analyse", { reviewId, request: { outcome: "Pain persisting", options: { measure: "RR", method: "reml", hartungKnapp: false, level: 0.95 }, subgroups: false } });
    assert.equal(ma.analysis.studies.length, 5);
    await shot(page, "13-analysis");
    await page.locator(".kx-rv-analysis").evaluate((el) => el.closest(".kx-rv-body").scrollTo(0, 10000));
    await shot(page, "14-analysis-funnel");

    // Overview with the PRISMA diagram.
    await goTo(page, "Overview");
    await page.getByRole("img", { name: "PRISMA 2020 flow diagram" }).waitFor();
    const prisma = await act("review.prisma", { reviewId });
    report.prisma = { identified: prisma.identified, duplicates: prisma.duplicates, screened: prisma.screened, excluded: prisma.excludedScreening, assessed: prisma.assessed, included: prisma.included };
    assert.deepEqual(report.prisma, { identified: 11, duplicates: 1, screened: 10, excluded: 4, assessed: 6, included: 5 });
    await shot(page, "15-overview-prisma");

    // Team, a stricter rule after decisions (a new version, flagged records), pilot, audit.
    await goTo(page, "Overview", "Setup");
    await page.getByRole("button", { name: "Team & rules" }).click();
    await page.getByRole("button", { name: "Add a person" }).click();
    await page.locator(".kx-rv-team tr").nth(1).waitFor();
    await page.getByRole("radiogroup", { name: "Title & abstract reviewers" }).getByRole("radio", { name: "2" }).click();
    const bar = page.getByRole("region", { name: "Save protocol changes" });
    await bar.waitFor();
    await shot(page, "19-setup-rules-savebar");
    await bar.getByRole("textbox", { name: "Change note" }).fill("Two reviewers per record from now on");
    await bar.getByRole("button", { name: "Save version 2" }).click();
    await bar.waitFor({ state: "detached" });
    s = await summary();
    assert.equal(s.versionNumber, 2);
    await page.getByRole("button", { name: "Pilot & assignment" }).click();
    await page.getByRole("heading", { name: "Pilot rounds" }).waitFor();
    await shot(page, "20-setup-pilot");
    await page.getByRole("button", { name: "Versions & audit" }).click();
    await page.getByRole("heading", { name: "Audit trail" }).waitFor();
    await shot(page, "21-setup-history");

    // A conflict under the two-reviewer rule: Ana includes, Reviewer 2 excludes; Ana resolves.
    const [ana, second] = s.team;
    await importRecords(act, { reviewId, records: [{ title: "Dance classes and mood in care homes: a randomised trial", authors: ["Ross, Kim"], year: 2023, abstractText: "Care home residents were randomised to weekly dance classes." }], batch: { group: "other", name: "Citation searching" }, actor: ana.id });
    const fresh = (await act("review.queue", { reviewId, stage: "ta", viewer: ana.id, filter: "" }))[0];
    await act("review.decideMany", { reviewId, recordIds: [fresh], stage: "ta", value: "include", reasons: [], note: "", actor: ana.id });
    const blind = await act("review.record", { reviewId, recordId: fresh, stage: "ta", viewer: second.id });
    assert.deepEqual(blind.others, [], "blind: the second reviewer does not see the first decision");
    await act("review.decideMany", { reviewId, recordIds: [fresh], stage: "ta", value: "exclude", reasons: [], other: "Not an exercise intervention", note: "", actor: second.id });
    await goTo(page, "Title & abstract", "Reader");
    await page.getByRole("radio", { name: /Conflicts/ }).click();
    await page.locator(".kx-rv-resolve-note").waitFor();
    await shot(page, "22-conflict");
    await page.keyboard.press("i");
    await page.locator(".kx-rv-done").waitFor();
    assert.equal((await act("review.record", { reviewId, recordId: fresh, stage: "ta", viewer: ana.id })).status.name, "included");

    // The library's "Send to review…" (its selection action opens this sheet).
    await page.evaluate(({ ws, id }) => window.dispatchEvent(new CustomEvent("key:review-sheet", { detail: { kind: "send", workspaceId: ws, sourceIds: [id] } })), { ws: ws.id, id: source.id });
    const send = page.getByRole("dialog", { name: "Send to review" });
    await send.getByRole("button", { name: /Exercise and health \(smoke\)/ }).click();
    await send.waitFor({ state: "detached" });
    s = await summary();
    assert(s.batches.some((b) => b.batch.kind === "library"), "the library source arrived as an import");

    // A review file from before criteria and reasons were one list: its reasons are criteria now.
    const legacyId = "0190a000-0000-7000-8000-00000000aaaa";
    const legacyEvent = (n, kind, payload, record) => ({ id: `0190a000-0000-7000-8000-${String(n).padStart(12, "0")}`, reviewId: legacyId, at: 1700000000000 + n, actor: "m1", device: "old", kind, version: "", recordId: record ?? null, payload });
    const legacy = {
      format: "key-review",
      version: 1,
      events: [
        legacyEvent(1, "review.create", { name: "An older review" }),
        legacyEvent(2, "team.set", { members: [{ id: "m1", name: "Ana Example", roles: ["owner", "reviewer"] }] }),
        legacyEvent(3, "protocol.set", { note: "Created", protocol: { criteria: [{ id: "c-animal", kind: "exclude", label: "Animal studies", stages: ["ta", "ft"], reasonId: "r-population" }], reasons: [{ id: "r-design", label: "Wrong study design" }, { id: "r-population", label: "Wrong population" }, { id: "r-other", label: "Other" }] } }),
      ],
    };
    await act("review.import", { text: JSON.stringify(legacy) });
    const migrated = await act("review.summary", { reviewId: legacyId, viewer: "m1" });
    assert.deepEqual(migrated.protocol.criteria.map((c) => c.id), ["c-design", "c-animal", "c-other"]);
    await page.evaluate(({ ws, id }) => window.key.tabAction("open-content", { section: "review", workspaceId: ws, entityId: id, title: "An older review" }), { ws: ws.id, id: legacyId });
    await page.getByRole("heading", { name: "An older review" }).waitFor();
    await goTo(page, "Overview", "Setup");
    await page.getByRole("button", { name: "Criteria", exact: false }).first().click();
    await page.locator(".kx-rv-criterion").nth(2).waitFor();
    await shot(page, "23-setup-migrated");
    await page.getByRole("button", { name: "Versions & audit" }).click();
    await page.getByText("Merged the exclusion reasons into the criteria").waitFor();
    // The owner's counts: 315 from a PubMed run, 3,402 from the library that an older Key put
    // under "other methods: Manual", 75 screened (70 excluded). The diagram says 75 of 315,
    // the old import is offered a fix, and once named it moves to the left column.
    const counts = (await act("review.create", { name: "Counts (smoke)", ownerName: "Ana Example" })).reviewId;
    const owner = (await act("review.summary", { reviewId: counts, viewer: "" })).team[0].id;
    const invented = (n, tag) => Array.from({ length: n }, (_, i) => ({ title: `${tag} study ${i} of walking and outcome ${(i * 7919) % 100003}`, authors: [`Author${i}, A.`], year: 2000 + (i % 24), doi: `10.9999/${tag}.${i}`, abstractText: "Invented." }));
    await importRecords(act, { reviewId: counts, records: invented(315, "pubmed"), batch: { group: "databases", name: "PubMed" }, actor: owner });
    await importRecords(act, { reviewId: counts, records: invented(3402, "library"), batch: { group: "other", name: "Manual" }, actor: owner });
    const pubmedIds = (await act("review.records.list", { reviewId: counts, viewer: owner, query: { stage: "ta", filter: "all", text: "pubmed", limit: 1000 } })).rows.map((r) => r.id).slice(0, 75);
    await act("review.decideMany", { reviewId: counts, recordIds: pubmedIds.slice(0, 70), stage: "ta", value: "exclude", reasons: [], note: "", actor: owner });
    await act("review.decideMany", { reviewId: counts, recordIds: pubmedIds.slice(70), stage: "ta", value: "include", reasons: [], note: "", actor: owner });
    let pc = await act("review.prisma", { reviewId: counts });
    // v2 counts every record into "screened" and the undecided ones as pending.
    assert.deepEqual([pc.identified, pc.screened, pc.pending, pc.excludedScreening, pc.sought, pc.pending === 0], [315, 315, 240, 70, 5, false]);
    await page.evaluate(({ ws, id }) => window.key.tabAction("open-content", { section: "review", workspaceId: ws, entityId: id, title: "Counts (smoke)" }), { ws: ws.id, id: counts });
    await page.getByRole("heading", { name: "Counts (smoke)" }).waitFor();
    await goTo(page, "Overview");
    const diagram = page.locator(".kx-rv-prisma-card .kx-prisma").first();
    await diagram.getByText("Records screened (n = 75 of 315)").waitFor();
    await diagram.getByText("240 still to screen").waitFor();
    await shot(page, "25-prisma-in-progress");
    await page.getByRole("button", { name: "Where did these come from?" }).click();
    const originSheet = page.getByRole("dialog", { name: "Where the records came from" });
    await originSheet.getByRole("radio", { name: "Database" }).click();
    await originSheet.getByRole("combobox").last().fill("Scopus");
    await originSheet.getByRole("button", { name: "Save" }).click();
    await originSheet.waitFor({ state: "detached" });
    await diagram.getByText("Scopus (n = 3,402)").waitFor();
    pc = await act("review.prisma", { reviewId: counts });
    assert.deepEqual([pc.identified, pc.screened, pc.pending, pc.other.length], [3717, 3717, 3642, 0]);
    await shot(page, "26-prisma-origin-fixed");
    // A database search run from inside the review (Crossref, answered from its recorded
    // fixture): imported as a batch with its counts; "Update search" brings nothing new.
    const query = { expr: { type: "group", id: "g1", op: "and", items: [{ type: "group", id: "g2", op: "or", items: [{ type: "term", id: "t1", text: "school feeding", field: "title_abstract" }] }] }, filters: {} };
    await act("review.search.save", { reviewId: counts, search: { id: "s-smoke", name: "School feeding (Crossref)", query, connectors: ["crossref"], overrides: {} }, actor: owner });
    await goTo(page, "Records", "Imports and duplicates");
    await page.getByRole("radiogroup", { name: "Sources view" }).getByRole("radio", { name: /^Database searches/ }).click();
    const searchRow = page.locator(".kx-rv-search-row", { hasText: "School feeding (Crossref)" });
    await searchRow.getByRole("button", { name: "Run" }).click();
    for (let i = 0; i < 300 && !((await act("review.summary", { reviewId: counts, viewer: owner })).searches[0].runs?.length > 0); i++) await page.waitForTimeout(200);
    let rs = await act("review.summary", { reviewId: counts, viewer: owner });
    const imported = rs.batches.find((b) => b.batch.dbRunId);
    assert(imported && imported.records > 0, "the run came in as an import");
    assert(Object.keys(imported.batch.perSource).length > 0, "with each database's count");
    await searchRow.getByText(/last run/).waitFor();
    await shot(page, "27-sources-search-run");
    await searchRow.getByRole("button", { name: "Update search" }).click();
    for (let i = 0; i < 300 && (await act("review.summary", { reviewId: counts, viewer: owner })).searches[0].runs.length < 2; i++) await page.waitForTimeout(200);
    rs = await act("review.summary", { reviewId: counts, viewer: owner });
    assert.equal(rs.searches[0].runs[1].update, true);
    assert.equal(rs.searches[0].runs[1].added, 0, "nothing new: the same recorded answer");

    // Back to the first review (its tab comes forward).
    await page.evaluate(({ ws, id }) => window.key.tabAction("open-content", { section: "review", workspaceId: ws, entityId: id }), { ws: ws.id, id: reviewId });
    await page.getByRole("heading", { name: "Exercise and health (smoke)" }).waitFor();

    // Dark mode.
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await shot(page, "16-overview-dark");
    await goTo(page, "Title & abstract", "Reader");
    await page.getByRole("radio", { name: "List" }).click();
    await shot(page, "17-list-dark");
    await goTo(page, "Analysis", "Synthesis tools");
    await page.locator(".kx-forest").waitFor();
    await shot(page, "18-analysis-dark");
    await goTo(page, "Overview", "Setup");
    await page.getByRole("button", { name: "Criteria", exact: false }).first().click();
    await page.locator(".kx-rv-criterion").first().waitFor();
    await shot(page, "24-setup-criteria-dark");

    await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));

    assert.deepEqual(errors, []);
    report.ok = true;
  } catch (e) {
    const [page] = app.windows();
    await page?.screenshot({ path: path.join(temp, "zz-failure.png") }).catch(() => {});
    throw e;
  } finally {
    console.log(JSON.stringify({ temp, ...report }, null, 2));
    await app.close();
    server.close();
    server.closeAllConnections?.();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
