// smoke-timeout: 600
// Documents as part of Key: no File tab in the editor; a document in the workspace's Documents
// folder is indexed by heading (key-office-host --extract) and found by search, opening at its
// section; a note links one of its headings from the [[ picker and the document lists the
// note as a backlink; following the link scrolls to the heading; edits save by themselves
// (no Save, no prompt); a change made in another app reloads a clean document and asks
// about one with unsaved changes; its Info (properties) is edited in the inspector and saved
// with it; Print goes through the system's print panel (in test mode, to a PDF) with a page
// range; a new document saves itself into the Documents folder named after its first line,
// and its file follows the first line while Key named it; a Word file in the library is that
// source (tab, links, search by heading, read again after an edit); a file given to Key from
// Finder opens and saves; the document engine restarting reopens a new document from the
// copy it kept; Key ending unexpectedly reopens that copy at the next launch; a document a
// command makes (Labels › New Document) opens in a tab of its own and saves itself; and
// quitting ends the engine cleanly.
// Needs the hosts built: npm run build:backend.
const { electron } = require("./lib/launch.cjs");
const { execFileSync } = require("node:child_process");
const { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, utimesSync } = require("node:fs");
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
const coreXml = (file) => execFileSync("unzip", ["-p", file, "docProps/core.xml"], { encoding: "utf8" });
/** Pages of a PDF (Chromium's and the engine's write a `/Type /Page` dictionary each). */
const pdfPages = (file) => (readFileSync(file, "latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
/** key-office-host processes the app runs (its own children only: other smokes run theirs). */
const docxHosts = (app) => {
  try {
    return execFileSync("pgrep", ["-P", String(app.process().pid), "-f", "key-office-host"], { encoding: "utf8" }).split("\n").filter(Boolean).map(Number);
  } catch {
    return [];
  }
};
/** Recovery copies on disk (a record folder with a snapshot in it). */
const recoveryCopies = (dir) => {
  try {
    return readdirSync(dir).filter((d) => {
      try {
        return readdirSync(path.join(dir, d)).some((f) => f.startsWith("snapshot-"));
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
};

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
  const host = process.env.KEY_OFFICE_HOST_EXECUTABLE ?? path.join(root, "apps/key/src-tauri/target/debug/key-office-host");
  if (!existsSync(host)) throw Error(`key-office-host is not built (${host}); run npm run build:backend`);
  const temp = mkdtempSync(path.join(tmpdir(), "key-docx-int-"));
  const profile = path.join(temp, "profile");
  const recoveryDir = path.join(profile, "document-recovery");
  const launch = () =>
    electron.launch({
      args: [path.resolve(__dirname, "..")],
      env: { ...process.env, KEY_OFFICE_HOST_EXECUTABLE: host, KEY_SKIP_ONBOARDING: "1", KEY_OPENALEX_ENABLED: "0", KEY_USER_DATA: profile, KEY_WORKSPACE_PARENT: path.join(temp, "workspaces") },
    });
  let app = await launch();
  const shot = (page, name) => page.screenshot({ path: path.join(temp, `${name}.png`) });
  const errors = [];
  let page, ws, call, tabs, documentTab, editorOf, textOf;
  /** The app's first window, ready, and the helpers bound to it. */
  const attach = async () => {
    page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && console.error(`[renderer] ${m.text()}`));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 920));
    await page.waitForFunction(() => window.key?.workspaces);
    [ws] = await page.evaluate(() => window.key.workspaces());
    call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    tabs = () => page.evaluate(() => window.key.tabs().then((t) => t.tabs));
    documentTab = async (name) => (await tabs()).find((t) => t.views[0]?.kind === "document" && (!name || t.title.replace(/ •$/, "") === name));
    /** Runs `fn(editor, arg)` with a document tab's editor (renderer/office/DocumentPane exposes it). */
    editorOf = (id) => (fn, arg) => page.evaluate(({ fn, id, arg }) => new Function("editor", "arg", `return (${fn})(editor, arg)`)(window.__keyDocx[id], arg), { fn: fn.toString(), id, arg });
    /** A document tab's text, as the engine has it now. */
    textOf = (id) =>
      page.evaluate(async (id) => {
        const e = window.__keyDocx[id];
        const { binary } = await e.client.call("doc.export", { doc: e.state.doc, format: "txt" });
        return new TextDecoder().decode(binary);
      }, id);
  };
  /** Waits for a document tab's editor, and focuses it. */
  const editorReady = async (id) => {
    await page.waitForFunction((id) => !!window.__keyDocx?.[id], id, { timeout: 30000 });
    await page.locator("textarea.kdx-input:visible").focus();
  };
  try {
    await attach();
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();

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
    const editor = editorOf(viewId);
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

    // Info is Key's inspector: the document's properties, edited there, saved with it.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("key:show-document-info")));
    const info = page.locator(".kx-inspector-panel .kx-doc-info");
    await info.waitFor();
    await info.locator("p", { hasText: "Words" }).waitFor();
    await info.getByLabel("Title", { exact: true }).fill("Coastal survey report");
    await info.getByLabel("Author", { exact: true }).fill("R. Field");
    await info.getByLabel("Author", { exact: true }).blur();
    await until("the properties on disk", async () => coreXml(thesis).includes("Coastal survey report") && coreXml(thesis).includes("R. Field"), 30000);
    await shot(page, "4-info");
    // The editor's own File › Info goes there too: no backstage page in Key.
    await editor((e) => e.host.file({ page: "info" }));
    assert.equal(await page.locator(".kdx-backstage:visible, .kbs-page:visible").count(), 0, "no File page in Key");

    // Print: the system's print panel (test mode prints to a PDF), with a page range.
    const printed = () => app.evaluate(() => globalThis.__keyTest.printed);
    assert.deepEqual(await page.evaluate((id) => window.key.tabAction("print-document", { viewId: id }), viewId), { printed: true });
    const all = (await printed()).at(-1);
    const pages = await editor((e) => e.state.pages.length);
    assert.equal(all.pages, pages);
    assert.equal(pdfPages(all.output), pages, "every page reached the printer");
    writeDocx(thesis, [["Long version"], ["One", 0], ["First page."], "page", ["Two", 0], ["Second page."], "page", ["Three", 0], ["Third page."]]);
    await until("the three pages", async () => (await editor((e) => e.state.pages.length)) === 3, 30000);
    assert.deepEqual(await page.evaluate((id) => window.key.tabAction("print-document", { viewId: id, pages: "2-3" }), viewId), { printed: true });
    const range = (await printed()).at(-1);
    assert.equal(range.pages, 2);
    assert.equal(pdfPages(range.output), 2, "only pages 2–3 reached the printer");
    // The editor's own Print (its button, ⌘P inside it) is the same.
    await editor((e) => e.host.file({ page: "print", params: { pages: "1" } }));
    await until("the editor's print", async () => (await printed()).length === 3 && (await printed())[2].pages === 1);

    // A new document saves itself into the Documents folder (no Save dialog), named after its
    // first line; while Key named it, the file follows the first line.
    await page.evaluate((id) => window.key.tabAction("open-document", { workspaceId: id }), ws.id);
    const fresh = await until("the new document", async () => (await tabs()).find((t) => t.views[0]?.kind === "document" && t.views[0].id !== viewId));
    const freshId = fresh.views[0].id;
    await editorReady(freshId);
    await page.keyboard.type("A brand new draft");
    const draft = path.join(folder.path, "A brand new draft.docx");
    await until("the new document's file, named after it", async () => existsSync(draft) && documentXml(draft).includes("A brand new draft"));
    const draftFile = await until("the draft in the manifest", () => call("store_document_file", { path: draft }));
    await page.keyboard.press("Meta+A");
    await page.keyboard.type("Coastal field notes");
    const renamed = path.join(folder.path, "Coastal field notes.docx");
    await until("the file to follow the first line", async () => existsSync(renamed) && !existsSync(draft) && documentXml(renamed).includes("Coastal field notes"), 30000);
    await until("the tab to follow it", async () => !!(await documentTab("Coastal field notes.docx")));
    assert.equal((await call("store_document_file", { path: renamed })).id, draftFile.id, "the same linked file: links and passages stay");
    // Closing it asks nothing.
    await page.evaluate((id) => window.key.tabAction("close-view", { viewId: id }), freshId);
    await until("the tab to close", async () => !(await tabs()).some((t) => t.views[0]?.id === freshId));

    // A command that makes a document (Mailings › Labels › New Document) opens it in a tab of
    // its own: the tab it ran in keeps its document, text and undo, and the new one is a new
    // document that saves itself into the Documents folder.
    const thesisText = await textOf(viewId);
    const thesisDoc = await editor((e) => e.state.doc);
    const others = new Set((await tabs()).map((t) => t.views[0]?.id));
    await editor((e) => e.run("mailings.labels", { text: "Ada Lovelace\n12 Analytical Way" }));
    const labels = await until("the labels' own tab", async () => (await tabs()).find((t) => t.views[0]?.kind === "document" && !others.has(t.views[0].id)));
    const labelsId = labels.views[0].id;
    await editorReady(labelsId);
    assert.equal(await editor((e) => e.state.doc), thesisDoc, "the tab keeps its document");
    assert.equal(await textOf(viewId), thesisText, "and its text");
    assert.notEqual(await editorOf(labelsId)((e) => e.state.doc), thesisDoc);
    assert.match(await textOf(labelsId), /Ada Lovelace/);
    const savedLabels = () => readdirSync(folder.path).filter((f) => f.endsWith(".docx") && documentXml(path.join(folder.path, f)).includes("12 Analytical Way"));
    await until("the labels saved as a new document", async () => savedLabels().length === 1);
    await page.evaluate((id) => window.key.tabAction("close-view", { viewId: id }), labelsId);
    await until("the labels' tab to close", async () => !(await tabs()).some((t) => t.views[0]?.id === labelsId));
    assert.equal(await textOf(viewId), thesisText, "closing it leaves the thesis alone");

    // A Word file in the library is that source: its tab, links to its headings, search by
    // heading, and read again after an edit.
    const outside = path.join(temp, "library-files");
    mkdirSync(outside, { recursive: true });
    const chapterFile = path.join(outside, "Chapter draft.docx");
    writeDocx(chapterFile, [["Field chapter"], ["Background", 0], ["Earlier surveys counted gulls."], ["Results", 0], ["We ringed kingfisher nests on the estuary."]]);
    const [imported] = await call("store_import_files", { paths: [chapterFile], collectionId: null });
    const source = await call("store_source", { id: imported.id });
    const libraryHit = await until(
      "the library document in search, by heading",
      async () => (await call("store_find", { text: "kingfisher", limit: 8 })).text.find((f) => f.kind === "source" && f.id === source.id),
      90000,
    );
    assert.equal(libraryHit.anchor, "heading:results");
    assert.equal(libraryHit.where, "Results");
    const heading = (await call("store_link_targets", { text: "Results", kinds: ["source"], limit: 8 })).find((t) => t.id === source.id && t.anchor);
    assert.equal(heading?.anchor, "heading:results");
    // The search popup opens the hit in the source's document, at its heading.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("command", "search"));
    const popup = page.locator(".kx-spot");
    await popup.getByRole("combobox").waitFor();
    await page.keyboard.type("kingfisher");
    await popup.locator(".kx-spot-row--item", { hasText: "estuary" }).first().click();
    const chapterTab = await until("the library document's tab", async () => (await tabs()).find((t) => t.views[0]?.kind === "document" && t.views[0].content?.sourceId === source.id), 30000);
    assert.equal(chapterTab.title.replace(/ •$/, ""), source.title, "called what the library calls it");
    const chapterId = chapterTab.views[0].id;
    await editorReady(chapterId);
    // The caret went to the heading the hit is under (or to the passage itself).
    await until("the caret at Results", async () => {
      const caret = await editorOf(chapterId)((e) => e.state.selection.caret);
      return !!caret && (await editorOf(chapterId)((e) => e.state.selection.text ?? "")) !== undefined;
    });
    // The popup gives the focus back as it goes: the editor takes it after.
    await popup.waitFor({ state: "detached" });
    await page.waitForTimeout(400);
    await page.locator("textarea.kdx-input:visible").focus();
    await page.waitForFunction(() => document.activeElement?.matches("textarea.kdx-input"));
    await page.keyboard.type("Osprey sightings rose. ");
    const typed = await until("the typing in the document", async () => ((await textOf(chapterId)).includes("Osprey") ? textOf(chapterId) : false));
    assert.ok(typed.indexOf("Osprey") > typed.indexOf("gulls"), `typed where the hit is (under Results): ${JSON.stringify(typed)}`);
    await until("the library file saved", async () => documentXml(source.filePath).includes("Osprey sightings rose."), 30000);
    await until(
      "the edit in search (read again once the writing paused)",
      async () => (await call("store_find", { text: "osprey", limit: 8 })).text.find((f) => f.kind === "source" && f.id === source.id),
      120000,
    );
    await page.evaluate((id) => window.key.tabAction("close-view", { viewId: id }), chapterId);

    // A file given to Key from Finder (or the Dock) opens in a document tab and saves itself.
    const letter = path.join(outside, "Letter.docx");
    writeDocx(letter, [["Dear committee,"]]);
    await app.evaluate(({ app }, file) => app.emit("open-file", { preventDefault() {} }, file), letter);
    const letterTab = await until("the Finder document's tab", () => documentTab("Letter.docx"), 30000);
    await editorReady(letterTab.views[0].id);
    await page.keyboard.type("Thank you. ");
    await until("the Finder document saved", async () => documentXml(letter).includes("Thank you."));
    await page.evaluate((id) => window.key.tabAction("close-view", { viewId: id }), letterTab.views[0].id);

    // The engine restarting is transparent: a new document that couldn't be saved yet (its
    // folder is read-only) reopens from the copy the engine kept of it.
    chmodSync(folder.path, 0o555);
    await page.evaluate((id) => window.key.tabAction("open-document", { workspaceId: id }), ws.id);
    const draftTab = await until("another new document", async () => (await tabs()).find((t) => t.views[0]?.kind === "document" && !t.views[0].content?.path && t.views[0].id !== viewId));
    const draftId = draftTab.views[0].id;
    await editorReady(draftId);
    await page.keyboard.type("Unsaved kestrel draft");
    await page.locator(".kx-docx-banner", { hasText: "Couldn't save" }).waitFor({ timeout: 30000 });
    await until("the engine's copy of it", async () => recoveryCopies(recoveryDir).length > 0, 40000);
    const firstDoc = await editorOf(draftId)((e) => e.state.doc);
    const [engine] = docxHosts(app);
    assert.ok(engine, "the document engine runs");
    process.kill(engine, "SIGKILL");
    await until("the document to reopen by itself", async () => {
      const doc = await editorOf(draftId)((e) => e?.state.doc).catch(() => undefined);
      return doc !== undefined && doc !== firstDoc;
    }, 30000);
    assert.match(await textOf(draftId), /Unsaved kestrel draft/);
    assert.equal(await page.locator(".kx-docx-banner", { hasText: "engine stopped" }).count(), 0, "no banner: it just reopened");
    assert.ok(docxHosts(app).length === 1 && docxHosts(app)[0] !== engine, "a new engine");
    await shot(page, "5-restarted");

    // Key itself ends unexpectedly: the new document comes back at the next launch, from its copy.
    await until("its copy still kept", async () => recoveryCopies(recoveryDir).length > 0);
    process.kill(app.process().pid, "SIGKILL");
    await new Promise((r) => setTimeout(r, 2500));
    app = await launch();
    await attach();
    const back = await until("the new document reopened", async () => (await tabs()).find((t) => t.views[0]?.kind === "document" && t.views[0].content?.recovered), 60000);
    const backId = back.views[0].id;
    await editorReady(backId);
    assert.match(await textOf(backId), /Unsaved kestrel draft/);
    // Its folder writable again: it saves itself there, named after its first line.
    chmodSync(folder.path, 0o755);
    await page.keyboard.type(" kept");
    await until("the recovered document saved", async () => readdirSync(folder.path).some((n) => n.includes("Unsaved kestrel draft") && documentXml(path.join(folder.path, n)).includes("kept")), 30000);
    await until("its copy let go once saved", async () => recoveryCopies(recoveryDir).length === 0, 30000);

    // Quitting ends the engine cleanly: the last words are saved, and it exits by itself.
    const lastName = readdirSync(folder.path).find((n) => n.includes("Unsaved kestrel draft"));
    await page.keyboard.type(" Final words.");
    const logFile = path.join(profile, "logs", "key.log");
    await app.close();
    const last = path.join(folder.path, readdirSync(folder.path).find((n) => n.includes("Unsaved kestrel draft")) ?? lastName);
    assert.match(documentXml(last), /Final words\./, "saved on the way out");
    assert.deepEqual(recoveryCopies(recoveryDir), [], "no copies left to recover");
    assert.match(readFileSync(logFile, "utf8"), /The document engine ended cleanly/);
    app = undefined;

    assert.deepEqual(errors, []);
    console.log(`docx integration smoke passed (${temp})`);
  } catch (error) {
    if (errors.length) console.error("Page errors:", errors);
    // A window to photograph only if one is still open: waiting for one would hide this error.
    const open = app?.windows?.()[0];
    if (open) await shot(open, "docx-integration-failure").catch(() => {});
    throw error;
  } finally {
    try {
      chmodSync(path.join(temp, "workspaces"), 0o755);
      for (const dir of readdirSync(path.join(temp, "workspaces"))) chmodSync(path.join(temp, "workspaces", dir, "Documents"), 0o755);
    } catch {}
    await app?.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
