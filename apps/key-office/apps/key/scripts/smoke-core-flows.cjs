// smoke-timeout: 420
// Run serially: native windows and focus are shared with other GUI checks.
// The core flows in one real app, headless (test mode), as the merge gate runs them:
// open the library, add a source (a PDF file and a reference), annotate the PDF (a highlight
// stored through the reader's own command), open it (the reader draws the highlight), a note with a citation inserted through the citation finder,
// search (the popup finds the note and the source), a database view (New database opens its
// table) and export (BibTeX from the library). Each step is timed and named in the summary.
// KEY_SMOKE_LIBRARY_SIZE=<n> seeds n fixture references first (lib/large-library.cjs), so the
// same flows run against a large library.
const { electron } = require("./lib/launch.cjs");
const { seedLibrary } = require("./lib/large-library.cjs");
const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");

const fixtures = path.resolve(__dirname, "../../../../../tests/fixtures");

async function until(what, check, timeout = 20000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await check().catch((e) => e);
    if (last && !(last instanceof Error)) return last;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw Error(`Timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ""}`);
}

(async () => {
  const temp = mkdtempSync(path.join(tmpdir(), "key-core-flows-"));
  const app = await electron.launch({
    executablePath: process.env.KEY_ELECTRON_EXECUTABLE,
    args: process.env.KEY_ELECTRON_EXECUTABLE ? [] : [path.resolve(__dirname, "..")],
    env: { ...process.env, KEY_SKIP_ONBOARDING: "1", KEY_OPENALEX_ENABLED: "0", KEY_USER_DATA: path.join(temp, "profile"), KEY_WORKSPACE_PARENT: path.join(temp, "workspaces") },
  });
  const steps = [];
  const step = async (name, run) => {
    const started = Date.now();
    try {
      await run();
      steps.push({ name, ms: Date.now() - started });
    } catch (error) {
      steps.push({ name, ms: Date.now() - started, failed: String(error?.message ?? error) });
      throw Object.assign(error, { message: `${name}: ${error.message}` });
    }
  };
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (e) => errors.push(String(e)));
    const shot = (name) => page.screenshot({ path: path.join(temp, `${name}.png`) });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 920));
    await page.emulateMedia({ colorScheme: "light" });
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    const action = (name, args = {}) => page.evaluate(({ name, args, id }) => window.key.action(name, { workspaceId: id, ...args }), { name, args, id: ws.id });
    const tabAction = (name, payload) => page.evaluate(([name, payload]) => window.key.tabAction(name, payload), [name, payload]);
    const activeKind = () => page.evaluate(async () => {
      const t = await window.key.tabs();
      return t.tabs.flatMap((tab) => tab.views).find((v) => v.id === t.activeViewId)?.kind;
    });

    const size = Number(process.env.KEY_SMOKE_LIBRARY_SIZE || 0);
    if (size > 0) await step(`seed a library of ${size}`, () => seedLibrary(call, size));

    let pdfSource, doe;
    await step("add a source", async () => {
      [pdfSource] = await page.evaluate(({ id, files }) => window.key.importPaths(id, files), { id: ws.id, files: [path.join(fixtures, "interaction.pdf")] });
      assert.ok(pdfSource?.id, "the PDF became a source");
      await call("store_update", { id: pdfSource.id, byHand: true, patch: { title: "Interaction study", creators: [{ family: "Palma", given: "Marco", role: "author" }], year: 2022 } });
      doe = await call("store_create", { source: { kind: "reference", itemType: "article", title: "Measuring attention in reading", creators: [{ family: "Doe", given: "Jane", role: "author" }], year: 2020, containerTitle: "Cognition" } });
      assert.ok(doe?.id, "the reference was created");
    });

    await step("open the library", async () => {
      await tabAction("open-content", { section: "sources", workspaceId: ws.id });
      await until("the library tab", async () => (await activeKind()) === "library");
      const library = page.locator(".kx-library:visible");
      await library.waitFor();
      await library.getByText("Measuring attention in reading").first().waitFor();
      await library.getByText("Interaction study").first().waitFor();
      await shot("1-library");
    });

    await step("annotate", async () => {
      const now = new Date().toISOString();
      await call("library_apply_annotations", { hash: pdfSource.hash, upserts: [{ id: "core-h1", documentId: "doc", text: "Interaction effects", comment: "Core flow", color: "green", range: { start: { page: 0, index: 0 }, end: { page: 0, index: 30 } }, createdAt: now, updatedAt: now }], deleted: [] });
      const listed = await action("annotation.highlight.list", { hash: pdfSource.hash });
      const items = Array.isArray(listed) ? listed : listed?.highlights ?? listed?.items ?? [];
      assert.ok(items.some((h) => h.id === "core-h1"), `the highlight is listed (${JSON.stringify(listed).slice(0, 200)})`);
    });

    let reader;
    await step("open a PDF", async () => {
      await page.evaluate((source) => window.key.openSource({ ...source, documentHash: source.hash, workspaceId: source.workspaceId }), { ...pdfSource, workspaceId: ws.id });
      reader = await until("the PDF view", async () => app.windows().find((p) => p.url().endsWith("/pdf.html")));
      reader.on("pageerror", (e) => errors.push(`pdf: ${e}`));
      await reader.getByRole("button", { name: "Zoom in", exact: true }).waitFor({ timeout: 30000 });
      await reader.waitForFunction(() => document.querySelectorAll("canvas").length > 0, undefined, { timeout: 30000 });
      // The reader draws the highlight stored before it opened.
      await reader.locator(".pdfjs-highlight").first().waitFor({ timeout: 30000 });
      await reader.screenshot({ path: path.join(temp, "2-pdf-highlight.png") });
    });

    await step("a note with a citation", async () => {
      const note = await call("store_note_save", { id: null, sourceId: null, title: "Reading plan", body: "# Reading plan\n\nAttention matters here." });
      await tabAction("open-content", { section: "note", workspaceId: ws.id, noteId: note.id, title: "Reading plan" });
      const editor = page.locator(".kx-note-page:visible .ProseMirror");
      await editor.waitFor();
      await editor.locator("p", { hasText: "Attention matters here." }).click();
      await page.keyboard.press("End");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.type(" ");
      await page.keyboard.press("Control+Meta+c");
      const finder = page.getByRole("dialog", { name: "Insert citation" });
      await finder.waitFor();
      await finder.getByRole("combobox", { name: "Search the library" }).fill("Measuring attention");
      await finder.getByRole("option", { name: /Measuring attention in reading/ }).click();
      await finder.getByRole("button", { name: "Insert", exact: true }).click();
      const cite = editor.locator("a[href*='/r/'][href*='&cite=']", { hasText: "Doe" });
      await cite.waitFor();
      await until("the formatted citation", async () => /^\(Doe, 2020\)$/.test((await cite.innerText()).trim()));
      const saved = await until("the citation saved in the note", async () => {
        const n = await call("store_note", { id: note.id }).catch(() => action("note.get", { id: note.id }));
        return n && new RegExp(`k=${doe.id}`).test(n.body) ? n : null;
      });
      assert.match(saved.body, /\[\(Doe, 2020\)\]\(https:\/\//);
      await shot("2-note-citation");
    });

    await step("search", async () => {
      await tabAction("open-content", { section: "sources", workspaceId: ws.id });
      await until("the library tab", async () => (await activeKind()) === "library");
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("command", "search"));
      const popup = page.locator(".kx-spot");
      await popup.waitFor();
      await page.keyboard.type("Reading");
      await popup.locator(".kx-kind-chips button", { hasText: /^All/ }).click();
      await popup.locator(".kx-spot-row", { hasText: "Reading plan" }).first().waitFor();
      await popup.locator(".kx-spot-row", { hasText: "Measuring attention in reading" }).first().waitFor();
      await shot("3-search");
      await page.keyboard.press("Escape");
      await popup.waitFor({ state: "detached" });
    });

    await step("a database view", async () => {
      await page.getByRole("button", { name: "Create item", exact: true }).click();
      await page.getByRole("button", { name: "New database", exact: true }).click();
      const table = page.locator("[data-content-view]:visible section.key-user-database[aria-label=Database]");
      await table.waitFor();
      const records = await call("workspace_records", { limit: 100, offset: 0 });
      assert.ok(records.some((r) => r.kind === "database" && r.properties?.table === true), "New database makes a table database");
      await shot("4-database");
    });

    await step("export", async () => {
      const exported = await call("store_biblio_export", { format: "bibtex", options: { abstracts: true, keywords: true, notes: false, files: false, encoding: "unicode" } });
      assert.match(exported.text, /Measuring attention in reading/);
      assert.match(exported.text, /Interaction study/);
      assert.match(exported.text, /@article\{/);
    });

    assert.deepEqual(errors, [], "no page errors");
    console.log(JSON.stringify({ ok: true, steps, temp }));
  } finally {
    if (steps.some((s) => s.failed) || process.exitCode) console.error(JSON.stringify({ steps, errors, temp }));
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
