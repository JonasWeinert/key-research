// Citations and internal links in a note work as in documents: ⌃⌘C cites through Key's citation
// finder; the "N citations" status item and ⌃⌘⇧C show the documents' Citations pane beside the
// note, which lists the work (In library) and jumps to the citation; a click on a citation shows
// the readers' card and Enter edits it in the finder; text typed inside a citation goes after it
// (it never splits); `[[` links a DOCX's heading, which opens the document at that heading and
// lists the note under the file's links; `[[Note#heading` links a note's heading and opens the
// note there. Screenshots in the temp folder.
const { electron } = require("./lib/launch.cjs");
const { execFileSync } = require("node:child_process");
const { existsSync, mkdtempSync, mkdirSync, writeFileSync, utimesSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const para = (text, level) => `<w:p>${level === undefined ? "" : `<w:pPr><w:outlineLvl w:val="${level}"/></w:pPr>`}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const pageBreak = `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;
/** A Word document from paragraphs (`[text, outline level]`, `"page"` for a page break). */
function writeDocx(file, paragraphs) {
  const dir = mkdtempSync(path.join(tmpdir(), "key-notes-cite-docx-"));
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
  execFileSync("mv", [out, file]);
}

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
  const host = process.env.KEY_OFFICE_HOST_EXECUTABLE ?? path.join(root, "target/backend/debug/key-office-host");
  if (!existsSync(host)) throw Error(`key-office-host is not built (${host}); run npm run build:backend`);
  const temp = mkdtempSync(path.join(tmpdir(), "key-notes-citations-"));
  const app = await electron.launch({
    executablePath: process.env.KEY_ELECTRON_EXECUTABLE,
    args: process.env.KEY_ELECTRON_EXECUTABLE ? [] : [path.resolve(__dirname, "..")],
    env: { ...process.env, KEY_OFFICE_HOST_EXECUTABLE: host, KEY_SKIP_ONBOARDING: "1", KEY_OPENALEX_ENABLED: "0", KEY_USER_DATA: path.join(temp, "profile"), KEY_WORKSPACE_PARENT: path.join(temp, "workspaces") },
  });
  const shot = (page, name) => page.screenshot({ path: path.join(temp, `${name}.png`) });
  const result = {};
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 920));
    await page.emulateMedia({ colorScheme: "light" });
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    const tabs = () => page.evaluate(() => window.key.tabs().then((t) => t.tabs));

    const doe = await call("store_create", { source: { kind: "reference", itemType: "article", title: "Measuring attention in reading", creators: [{ family: "Doe", given: "Jane", role: "author" }], year: 2020, containerTitle: "Cognition" } });
    await call("store_create", { source: { kind: "reference", itemType: "article", title: "Reading speed in adults", creators: [{ family: "Lee", given: "Ann", role: "author" }], year: 2021, containerTitle: "Vision" } });

    // A document in the workspace's Documents folder, indexed by heading.
    const folder = await call("store_documents_folder");
    const thesis = path.join(folder.path, "Thesis.docx");
    writeDocx(thesis, [["Coastal survey thesis"], ["Introduction", 0], ["Bed nets reduce malaria."], "page", ["Methods", 0], ["We sampled zebrafinch villages along the coast."]]);
    const past = new Date(Date.now() - 60_000);
    utimesSync(thesis, past, past);
    await call("store_linked_sync", { id: folder.id });
    const file = await until("the document in the manifest", () => call("store_document_file", { path: thesis }));
    await until("the document's headings", async () => (await call("store_link_targets", { text: "Methods", kinds: ["file"], limit: 8 })).find((t) => t.id === file.id && t.anchor === "heading:methods"), 60000);

    // A note with a heading of its own.
    const note = await call("store_note_save", { id: null, sourceId: null, title: "Reading plan", body: "# Reading plan\n\nAttention matters here.\n\n## Open questions\n\nWhat to read next." });
    await page.evaluate(({ id, noteId }) => window.key.tabAction("open-content", { section: "note", workspaceId: id, noteId, title: "Reading plan" }), { id: ws.id, noteId: note.id });
    const editor = page.locator(".kx-note-page:visible .ProseMirror");
    await editor.waitFor();

    // ⌃⌘C cites through Key's citation finder.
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
    result.insert = true;

    // The status item counts it; a click shows the Citations pane, which lists the work.
    const status = page.locator('[data-status-item="citations"]').first();
    await status.getByText("1 citation").waitFor();
    await status.click();
    const pane = page.locator(".kx-note-citations .kx-docx-refs");
    await pane.waitFor();
    const row = pane.locator(".key-ref-list li", { hasText: "Measuring attention in reading" });
    await row.waitFor();
    assert.match(await row.innerText(), /Doe · 2020 · Cognition/);
    await row.getByRole("button", { name: "In library" }).waitFor();
    await pane.getByRole("tab", { name: /In text/ }).click();
    await pane.locator(".key-ref-list li", { hasText: "Measuring attention in reading" }).waitFor();
    await shot(page, "1-pane");
    // ⌃⌘⇧C hides it and shows it again.
    await editor.click();
    await page.keyboard.press("Control+Meta+Shift+c");
    await pane.waitFor({ state: "detached" });
    await page.keyboard.press("Control+Meta+Shift+c");
    await pane.waitFor();
    result.pane = true;

    // A click shows the readers' card over the citation, selected whole.
    await cite.click();
    const card = page.locator(".kx-docx-work-card");
    await card.waitFor();
    await card.getByRole("button", { name: "In library" }).waitFor();
    await shot(page, "2-card");
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
    assert.equal(selected.trim(), "(Doe, 2020)", "the click selects the citation whole");
    // Edit citation from the card: the finder in edit mode, with a locator.
    await card.getByRole("button", { name: /Edit/ }).first().click();
    const edit = page.getByRole("dialog", { name: "Edit citation" });
    await edit.waitFor();
    await edit.getByRole("button", { name: /^Measuring attention/ }).click();
    await edit.getByRole("textbox", { name: "Locator" }).fill("12");
    await edit.getByRole("button", { name: "Update", exact: true }).click();
    await until("the edited citation", async () => /\(Doe, 2020, p\. 12\)/.test(await editor.innerText()));
    result.edit = true;

    // Typing inside a citation never splits it: the text goes after it.
    // The finder gives the keyboard back as it goes.
    await edit.waitFor({ state: "detached" });
    await page.waitForTimeout(300);
    await editor.focus();
    // The caret inside the citation (as an input method or a stray click would leave it).
    await page.evaluate(() => {
      const dom = [...document.querySelectorAll(".kx-note-page .ProseMirror")].find((el) => el.checkVisibility());
      const view = dom.editor.view;
      const a = dom.querySelector("a[href*='/r/'][href*='&cite=']");
      const at = view.posAtDOM(a, 0) + 3;
      dom.editor.commands.setTextSelection(at);
      view.focus();
    });
    await page.keyboard.type("xy");
    await until("the typed text after the citation", async () => (await editor.innerText()).includes("(Doe, 2020, p. 12)xy")).catch(async (e) => {
      throw Error(`${e.message}: ${JSON.stringify(await editor.innerText())} ${await page.evaluate(() => document.activeElement?.className)}`);
    });
    assert.equal(await editor.locator("a[href*='/r/'][href*='&cite=']").count(), 1, "still one citation");
    await page.waitForTimeout(1600);
    assert.equal(await editor.locator("a[href*='/r/'][href*='&cite=']").count(), 1, "still one citation after the render");
    await status.getByText("1 citation").waitFor();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    result.typing = true;

    // [[ links the document's heading; following it opens the document at the heading.
    await editor.locator("p", { hasText: "What to read next." }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" See [[Methods");
    const option = page.locator(".ne-menu-item", { hasText: "Thesis.docx" }).filter({ hasText: "Methods" }).first();
    await option.waitFor();
    await option.click();
    const headingHref = `key://file/${file.id}#heading%3Amethods`;
    const link = page.locator(`.kx-note-page:visible a[href='${headingHref}']`);
    await link.waitFor();
    const backlink = await until("the document's backlink", async () => (await call("store_links", { kind: "file", id: file.id })).backlinks.find((b) => b.from.id === note.id));
    assert.equal(backlink.to.anchor, "heading:methods");
    await link.click();
    const tab = await until("the document tab", async () => (await tabs()).find((t) => t.views[0]?.kind === "document" && t.title.replace(/ •$/, "") === "Thesis.docx"));
    const viewId = tab.views[0].id;
    await page.waitForFunction((id) => !!window.__keyDocx?.[id], viewId, { timeout: 30000 });
    await until("the caret at Methods", () => page.evaluate((id) => window.__keyDocx[id].state.selection.caret?.page === 1, viewId));
    // The document's inspector item is the file, whose Linked from lists the note.
    await until("the tab to know its file", async () => (await tabs()).find((t) => t.views[0]?.id === viewId)?.views[0].content?.fileId === file.id);
    await shot(page, "3-document-at-heading");
    result.documentHeading = true;

    // [[Note#heading links a heading of a note, and opens the note there.
    await page.evaluate(({ id, noteId }) => window.key.tabAction("open-content", { section: "note", workspaceId: id, noteId, title: "Reading plan" }), { id: ws.id, noteId: note.id });
    await editor.waitFor();
    await editor.locator("p", { hasText: "Attention matters" }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Back to [[Reading plan#Open");
    const headingOption = page.locator(".ne-menu-item", { hasText: "Open questions" }).first();
    await headingOption.waitFor();
    await headingOption.click();
    const noteHref = `key://note/${note.id}#heading%3Aopen-questions`;
    await page.locator(`.kx-note-page:visible a[href='${noteHref}']`).waitFor();
    // Opening it (from anywhere) puts the caret at the heading.
    await page.evaluate(({ id, noteId }) => window.key.tabAction("open-content", { section: "note", workspaceId: id, noteId, reveal: "heading:open-questions" }), { id: ws.id, noteId: note.id });
    await until("the caret at the note's heading", () =>
      page.evaluate(() => {
        const node = window.getSelection()?.anchorNode;
        const el = node?.nodeType === 1 ? node : node?.parentElement;
        return el?.closest("h2")?.textContent === "Open questions";
      }),
    );
    await shot(page, "4-note-heading");
    result.noteHeading = true;

    // The note's body keeps the citation and both links.
    const saved = await until("the saved note", async () => {
      const n = await call("store_note", { id: note.id });
      return /heading(:|%3A)open-questions/.test(n?.body ?? "") && n.body.includes(doe.id) ? n : null;
    });
    // The public reference page's link (docs/citation-links.md), the citation's items in `cite`.
    assert.match(saved.body, new RegExp(`\\[\\(Doe, 2020, p\\. 12\\)\\]\\(https://[^/)]+/r/[^?)]+\\?k=${doe.id}&w=${ws.id}&m=[^&)]+&cite=[^)]+\\)`));
    assert.match(saved.body, /key:\/\/file\/[^)]*#heading:methods|key:\/\/file\/[^)]*#heading%3Amethods/);

    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ ok: true, temp, ...result }));
  } catch (e) {
    await app.windows()[0]?.screenshot({ path: path.join(temp, "failure.png") }).catch(() => {});
    console.error("Artifacts", temp);
    throw e;
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
