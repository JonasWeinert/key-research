// smoke-timeout: 240
// The source move from a document's Citations pane (no network): a Word file with Zotero
// citations whose CSL carries an abstract, a link and a DOI. Add to library on a work the
// library lacks makes a source with all of it (and says where it came from); Add to library on
// a work the library has by its title, year and author fills that source in instead of adding
// a second one, and a value the library has otherwise is kept for review, not written over.
// Needs the hosts built: npm run build:backend.
const { electron } = require("./lib/launch.cjs");
const { execFileSync } = require("node:child_process");
const { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

(async () => {
  const root = path.resolve(__dirname, "../../../../..");
  const host = process.env.KEY_OFFICE_HOST_EXECUTABLE ?? path.join(root, "target/backend/debug/key-office-host");
  if (!existsSync(host)) throw Error(`key-office-host is not built (${host}); run npm run build:backend`);
  const temp = mkdtempSync(path.join(tmpdir(), "key-source-move-"));
  // The fixture's CSL, with an abstract, a link and a DOI for both works (as Zotero writes them).
  const unpacked = path.join(temp, "unpacked");
  mkdirSync(unpacked);
  execFileSync("unzip", ["-q", path.join(root, "plugins/org.key.office/crates/key-office/docx/tests/fixtures/citations/zotero-intext.docx"), "-d", unpacked]);
  const xmlPath = path.join(unpacked, "word/document.xml");
  let xml = readFileSync(xmlPath, "utf8");
  // The field codes are XML text: their quotes are written &quot;.
  const q = (text) => text.replaceAll('"', "&quot;");
  const enrich = (title, extra) => {
    const before = xml;
    xml = xml.split(q(`"title":"${title}",`)).join(q(`"title":"${title}",${extra}`));
    assert.notEqual(xml, before, `the fixture cites ${title}`);
  };
  enrich("Glazes", `"abstract":"How glazes melt and settle.","URL":"https://example.org/glazes","DOI":"10.5555/glazes","language":"en",`);
  enrich("Kilns and Their Fires", `"abstract":"Kilns fired at length change their clay.","URL":"https://example.org/kilns","page":"10-20",`);
  writeFileSync(xmlPath, xml);
  const file = path.join(temp, "Chapter.docx");
  execFileSync("zip", ["-q", "-r", "-X", file, "."], { cwd: unpacked });

  const offline = path.join(temp, "no-openalex");
  mkdirSync(offline);
  const app = await electron.launch({
    args: [path.resolve(__dirname, "..")],
    env: {
      ...process.env,
      KEY_OFFICE_HOST_EXECUTABLE: host,
      KEY_SKIP_ONBOARDING: "1",
      KEY_OPENALEX_ENABLED: "0",
      KEY_OPENALEX_FIXTURES: offline,
      KEY_USER_DATA: path.join(temp, "profile"),
      KEY_WORKSPACE_PARENT: path.join(temp, "workspaces"),
    },
  });
  const shot = (page, name) => page.screenshot({ path: path.join(temp, `${name}.png`) });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 920));
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    // Adds go straight to the library (no collection chooser).
    await call("store_workspace_settings", { patch: { addFromSource: "library" } });
    // The library has "Kilns" already, by title, year and author only, with its own journal name.
    const kilns = await call("store_create", {
      source: { kind: "reference", itemType: "article", title: "Kilns and their fires", year: 2020, containerTitle: "Ceramics Quarterly", creators: [{ family: "Doe", given: "Jane" }], indexStatus: "skipped" },
    });

    await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id }), { path: file, id: ws.id });
    const tab = () => page.evaluate(() => window.key.tabs().then((t) => t.tabs.find((x) => x.views[0]?.kind === "document")));
    const viewId = (await tab()).views[0].id;
    await page.waitForFunction((id) => !!window.__keyDocx?.[id], viewId, { timeout: 30000 });
    const editor = (fn, arg) => page.evaluate(({ fn, id, arg }) => new Function("editor", "arg", `return (${fn})(editor, arg)`)(window.__keyDocx[id], arg), { fn: fn.toString(), id: viewId, arg });
    await editor((e) => e.run("ui.cite.pane", { show: true }));
    const pane = page.locator(".kx-docx-refs");
    await pane.waitFor();

    // A work the library lacks: everything its citation carries goes along.
    const glazes = pane.locator(".key-ref-list li", { hasText: "Glazes" });
    await glazes.waitFor();
    // Picked, then the pane's Add to library (what the row's own button does too).
    const bulk = pane.locator(".kx-docx-refs-bulk");
    const addPicked = async (row, title) => {
      await row.hover();
      await row.getByRole("checkbox", { name: `Select ${title}` }).check({ force: true });
      await bulk.getByRole("button", { name: "Add to library" }).click();
    };
    const all = async () => (await call("store_sources", { scope: "all", limit: 50 })).items;
    const until = async (test) => {
      for (let i = 0; i < 120; i++) {
        if (await test()) return;
        await page.waitForTimeout(250);
      }
      throw Error("timed out");
    };
    await addPicked(glazes, "Glazes");
    await until(async () => (await all()).some((s) => s.title === "Glazes"));
    await glazes.getByText("In library").first().waitFor({ timeout: 30000 }).catch(() => {});
    const added = (await all()).find((s) => s.title === "Glazes");
    assert.ok(added, "Glazes is in the library");
    assert.equal(added.abstract, "How glazes melt and settle.", "the abstract came along");
    assert.equal(added.url, "https://example.org/glazes");
    assert.equal(added.doi, "10.5555/glazes");
    assert.equal(added.publisher, "Clay Press");
    assert.equal(added.language, "en");
    assert.deepEqual(added.creators.map((c) => c.family), ["Roe"]);
    const origins = await call("source_origins", { id: added.id });
    assert.equal(origins.fields.abstract.origin.kind, "citation-panel", "the abstract says where it came from");
    assert.equal(origins.records.length, 1);
    await shot(page, "source-move-added");

    // A work the library has: Add to library fills that source in, no second one.
    const kilnsRow = pane.locator(".key-ref-list li", { hasText: "Kilns and Their Fires" });
    await bulk.getByRole("button", { name: "Clear the selection" }).click().catch(() => {});
    await addPicked(kilnsRow, "Kilns and Their Fires");
    await until(async () => !!(await call("store_source", { id: kilns.id })).abstract);
    const sources = await all();
    assert.equal(sources.filter((s) => /^kilns and their fires$/i.test(s.title)).length, 1, "re-adding reconciles, it does not duplicate");
    const filled = await call("store_source", { id: kilns.id });
    assert.equal(filled.abstract, "Kilns fired at length change their clay.");
    assert.equal(filled.url, "https://example.org/kilns");
    assert.equal(filled.pages, "10-20");
    assert.equal(filled.title, "Kilns and their fires", "the library's title stays");
    assert.equal(filled.containerTitle, "Ceramics Quarterly", "a different journal is not written over");
    // The other journal waits on the source page for review.
    const proposal = await call("source_conflicts", { id: kilns.id });
    assert.deepEqual(proposal.changes.map((c) => [c.field, c.new]), [["containerTitle", "Journal of Ceramics"]]);
    await page.evaluate(({ id, sourceId }) => window.key.tabAction("open-source-page", { workspaceId: id, sourceId, title: "Kilns", read: false }), { id: ws.id, sourceId: kilns.id });
    const line = page.locator(".kx-conflicts-line");
    await line.waitFor();
    assert.match(await line.innerText(), /1 detail differs/);
    await line.getByRole("button", { name: "Review…" }).click();
    const sheet = page.locator(".kx-metadata-sheet");
    await sheet.getByText("Journal of Ceramics").waitFor();
    await shot(page, "source-move-conflicts");
    await sheet.getByRole("button", { name: "Keep the library's" }).click();
    await line.waitFor({ state: "detached" });
    assert.equal((await call("store_source", { id: kilns.id })).containerTitle, "Ceramics Quarterly");
    assert.equal((await call("source_conflicts", { id: kilns.id })).changes.length, 0, "set aside");

    assert.deepEqual(errors, []);
    console.log("source move smoke passed");
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
