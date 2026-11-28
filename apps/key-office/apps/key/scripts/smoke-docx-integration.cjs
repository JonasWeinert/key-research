// smoke-timeout: 300
// Documents as part of Key: no File tab in the editor; a document in the workspace's Documents
// folder is indexed by heading (key-docx-host --extract) and found by search, opening at its
// section; a note links one of its headings from the [[ picker and the document lists the
// note as a backlink; following the link scrolls to the heading; edits save by themselves
// (no Save, no prompt); a change made in another app reloads a clean document and asks
// about one with unsaved changes; a new document saves itself into the Documents folder.
// Needs the hosts built: npm run build:backend.
const { electron } = require("./lib/launch.cjs");
const { execFileSync } = require("node:child_process");
const { existsSync, mkdtempSync, mkdirSync, writeFileSync, readdirSync, utimesSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const para = (text, level) => `<w:p>${level === undefined ? "" : `<w:pPr><w:outlineLvl w:val="${level}"/></w:pPr>`}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const pageBreak = `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;
/** A Word document from paragraphs (`[text, outline level]`, `"page"` for a page break). */
function writeDocx(file, paragraphs) {
  const dir = mkdtempSync(path.join(tmpdir(), "key-docx-src-"));
  const put = (name, text) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  };
  const body = paragraphs.map((p) => (p === "page" ? pageBreak : para(p[0], p[1]))).join("");
  put("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  put("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  put("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`);
  const out = path.join(dir, "out.docx");
  execFileSync("zip", ["-q", "-X", "-r", out, "[Content_Types].xml", "_rels", "word"], { cwd: dir });
  // Written the way another app saves: a new file put in place.
  execFileSync("mv", [out, file]);
}
const documentXml = (file) => execFileSync("unzip", ["-p", file, "word/document.xml"], { encoding: "utf8" });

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
  const root = path.resolve(__dirname, "../../../../..");
  const host = process.env.KEY_DOCX_HOST_EXECUTABLE ?? path.join(root, "apps/key/src-tauri/target/debug/key-docx-host");
  if (!existsSync(host)) throw Error(`key-docx-host is not built (${host}); run npm run build:backend`);
  const temp = mkdtempSync(path.join(tmpdir(), "key-docx-int-"));
  const app = await electron.launch({
    args: [path.resolve(__dirname, "..")],
    env: { ...process.env, KEY_DOCX_HOST_EXECUTABLE: host, KEY_SKIP_ONBOARDING: "1", KEY_OPENALEX_ENABLED: "0", KEY_USER_DATA: path.join(temp, "profile"), KEY_WORKSPACE_PARENT: path.join(temp, "workspaces") },
  });
  const shot = (page, name) => page.screenshot({ path: path.join(temp, `${name}.png`) });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && console.error(`[renderer] ${m.text()}`));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 920));
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    const tabs = () => page.evaluate(() => window.key.tabs().then((t) => t.tabs));
    const documentTab = async (name) => (await tabs()).find((t) => t.views[0]?.kind === "document" && (!name || t.title.replace(/ •$/, "") === name));

    // The workspace's Documents folder: made on first use, linked, tracked and indexed.
    const folder = await call("store_documents_folder");
    assert.equal(folder.builtin, true);
    assert.equal(folder.indexed, true);
    const thesis = path.join(folder.path, "Thesis.docx");
    writeDocx(thesis, [["Coastal survey thesis"], ["Introduction", 0], ["Bed nets reduce malaria in children."], "page", ["Methods", 0], ["We sampled zebrafinch villages along the coast."], ["Sampling frame", 1], ["Households were listed twice."]]);
    // Written a while ago (a document being edited waits until the writing pauses).
    const past = new Date(Date.now() - 60_000);
    utimesSync(thesis, past, past);
    await call("store_linked_sync", { id: folder.id });
    const file = await until("the document in the manifest", () => call("store_document_file", { path: thesis }));
    assert.equal(file.kind, "document");

    // Indexed by heading: a search hit opens the document at its section.
    const hit = await until(
      "the document's text in search",
      async () => {
        const found = await call("store_find", { text: "zebrafinch", limit: 8 });
        return found.text.find((f) => f.kind === "file" && f.id === file.id);
      },
      60000,
    );
    assert.equal(hit.anchor, "heading:methods");
    assert.match(hit.where, /Thesis\.docx › Methods/);
    assert.match(hit.snippet, /\[\[zebrafinch\]\]/);

    // A note links the heading from the [[ picker.
    const sidebar = page.locator(".key-sidebar");
    await sidebar.getByRole("button", { name: "Create item" }).click();
    await sidebar.locator(".key-create-menu").getByRole("button", { name: "New note", exact: true }).click();
    await page.locator(".kx-note-title:visible").fill("Reading plan");
    await page.locator(".kx-note-page .ProseMirror:visible").click();
    await page.waitForFunction(() => document.activeElement?.closest(".kx-note-page"));
    await page.keyboard.type("See [[Methods");
    const option = page.locator(".ne-menu-item", { hasText: "Thesis.docx" }).filter({ hasText: "Methods" }).first();
    await option.waitFor();
    await shot(page, "1-picker");
    await option.click();
    const anchorHref = `key://file/${file.id}#heading%3Amethods`;
    await page.locator(`.kx-note-page:visible a[href='${anchorHref}']`).waitFor();
    // The document lists the note as linking to it, at the heading.
    const backlink = await until("the backlink", async () => (await call("store_links", { kind: "file", id: file.id })).backlinks[0]);
    assert.equal(backlink.from.title, "Reading plan");
    assert.equal(backlink.to.anchor, "heading:methods");
    assert.equal(backlink.to.anchorLabel, "Methods");

    // Following the link opens the document at the heading (page 2); no File tab in Key.
    await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id, anchor: "heading:methods" }), { path: thesis, id: ws.id });
    const viewId = (await until("the document tab", () => documentTab("Thesis.docx"))).views[0].id;
    await page.waitForFunction((id) => !!window.__keyDocx?.[id], viewId, { timeout: 30000 });
    const editor = (fn, arg) => page.evaluate(({ fn, id, arg }) => new Function("editor", "arg", `return (${fn})(editor, arg)`)(window.__keyDocx[id], arg), { fn: fn.toString(), id: viewId, arg });
    await until("the caret at Methods", async () => (await editor((e) => e.state.selection.caret?.page)) === 1);
    assert.equal(await page.locator(".kr-tab-file:visible").count(), 0, "Key's document tab has no File tab");
    // The tab is the linked file: the inspector's Linked from shows the note.
    await until("the tab to know its file", async () => (await documentTab("Thesis.docx")).views[0].content?.fileId === file.id);
    await shot(page, "2-at-heading");

    // Edits save by themselves: no Save, no unsaved mark left.
    await page.locator("textarea.kdx-input:visible").focus();
    await page.keyboard.type("Autosaved sentence. ");
    await until("the autosave on disk", async () => documentXml(thesis).includes("Autosaved sentence."));
    await until("the tab to be saved", async () => !(await documentTab("Thesis.docx")).title.endsWith("•"));
    assert.equal(await editor((e) => e.state.dirty), false);

    // Another app rewrites the file while it has no unsaved changes: the tab reloads it.
    await page.waitForTimeout(800);
    writeDocx(thesis, [["Coastal survey thesis"], ["Rewritten elsewhere", 0], ["Changed by a colleague."]]);
    await until("the reload", async () => {
      const outline = await page.evaluate((id) => window.__keyDocx[id].client.run("query.outline", { doc: window.__keyDocx[id].state.doc }), viewId);
      return outline.some((h) => h.text === "Rewritten elsewhere");
    });
    // ... and while it has some: the tab asks, and Keep Mine writes over the other version.
    await page.locator("textarea.kdx-input:visible").focus();
    await page.keyboard.type("Mine ");
    writeDocx(thesis, [["A third version"]]);
    const banner = page.locator(".kx-docx-banner", { hasText: "was changed in another app" });
    await banner.waitFor();
    await shot(page, "3-conflict");
    await banner.getByRole("button", { name: "Keep Mine" }).click();
    await until("my version on disk", async () => documentXml(thesis).includes("Mine"));
    await banner.waitFor({ state: "detached" });

    // A new document saves itself into the Documents folder (no Save dialog).
    await page.evaluate((id) => window.key.tabAction("open-document", { workspaceId: id }), ws.id);
    const fresh = await until("the new document", async () => (await tabs()).find((t) => t.views[0]?.kind === "document" && t.views[0].id !== viewId));
    const freshId = fresh.views[0].id;
    await page.waitForFunction((id) => !!window.__keyDocx?.[id], freshId, { timeout: 30000 });
    await page.locator("textarea.kdx-input:visible").focus();
    await page.keyboard.type("A brand new draft");
    const saved = await until("the new document's file", async () => readdirSync(folder.path).find((n) => n.endsWith(".docx") && n !== "Thesis.docx"));
    await until("its text on disk", async () => documentXml(path.join(folder.path, saved)).includes("A brand new draft"));
    // Closing it asks nothing.
    await page.evaluate((id) => window.key.tabAction("close-view", { viewId: id }), freshId);
    await until("the tab to close", async () => !(await tabs()).some((t) => t.views[0]?.id === freshId));

    assert.deepEqual(errors, []);
    console.log(`docx integration smoke passed (${temp})`);
  } catch (error) {
    if (errors.length) console.error("Page errors:", errors);
    await shot(await app.firstWindow(), "docx-integration-failure").catch(() => {});
    throw error;
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
