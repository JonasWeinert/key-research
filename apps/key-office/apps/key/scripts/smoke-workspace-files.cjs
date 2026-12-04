// smoke-timeout: 420
// Documents brought into the workspace from Finder, and the sidebar tree's keys.
// - Drops (synthetic drag events carrying real, file-backed Files): a Word file dropped on the
//   sidebar is copied into the workspace's Documents folder, listed there and opened; dropped
//   again it is "Report 2.docx"; a deck dropped on one of the section's folders is copied in
//   and filed into that folder; one dropped on a linked folder's subfolder is copied there;
//   other files still go to the library's Inbox.
// - A document already in a linked folder asks first (a sheet): Keep It Where It Is opens the
//   original, Copy into Workspace copies it, and Don't ask again remembers the answer.
// - The drop highlights go however a drag ends (drags that pass over the window first, as from
//   Finder): copied onto a section folder or a linked folder's folder, asked about in the sheet
//   and cancelled, an unsupported file, a mixed drop, dragged out of the window or Escape; while
//   a row takes the drag, the window's overlay and the section's own highlight are down.
// - Decks ask like Word files: a .pptx (and .potx, .ppsx, .pptm, .ppt, .dotx) in a linked folder
//   or Zotero's storage, dropped on the window, the section, a section folder or a linked
//   folder's folder; Keep It Where It Is opens the deck in place, Copy into Workspace copies it.
// - The tree's keys: arrows move and extend the selection, Return renames (a file's name
//   without its extension selected; an empty or taken name says why), Escape cancels, typing
//   selects by name, ⌘D duplicates, ⌘⌫ deletes with Undo (a linked file goes to the Trash),
//   ⌘C on a file puts it on the clipboard as Finder's and ⌘V copies it into a folder; menus
//   show the shortcuts.
// - Open With on a Key that is not running: the file arrives before the app is ready and
//   opens in a tab once the window has loaded.
// Needs the hosts built (npm run build:backend), or the prebuilt ones in target/debug.
const { electron } = require("./lib/launch.cjs");
const { writePptx } = require("./lib/pptx.cjs");
const { execFileSync } = require("node:child_process");
const { existsSync, mkdtempSync, mkdirSync, readdirSync, writeFileSync, copyFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

function writeDocx(file, text) {
  const dir = mkdtempSync(path.join(tmpdir(), "key-docx-src-"));
  const put = (name, body) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), body);
  };
  put("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  put("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  put("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`);
  execFileSync("zip", ["-q", "-X", "-r", file, "[Content_Types].xml", "_rels", "word"], { cwd: dir });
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
  const temp = mkdtempSync(path.join(tmpdir(), "key-ws-files-"));
  const outside = path.join(temp, "Downloads");
  const linked = path.join(temp, "Thesis");
  mkdirSync(outside, { recursive: true });
  mkdirSync(path.join(linked, "Chapters"), { recursive: true });
  writeDocx(path.join(outside, "Report.docx"), "Quarterly report");
  writePptx(path.join(outside, "Talk.pptx"), [{ title: "Talk", body: ["One point"] }]);
  writeDocx(path.join(outside, "Outline.docx"), "Outline");
  writeDocx(path.join(linked, "Paper.docx"), "The paper");
  writeDocx(path.join(linked, "Chapters", "Methods.docx"), "Methods");
  writeDocx(path.join(outside, "Brief.docx"), "Brief");
  // Decks Key tracks: in the linked folder (every PowerPoint format, and a Word template) and in
  // Zotero's storage.
  writePptx(path.join(linked, "Deck.pptx"), [{ title: "Deck", body: ["A point"] }]);
  for (const ext of ["potx", "ppsx", "pptm", "ppt"]) copyFileSync(path.join(linked, "Deck.pptx"), path.join(linked, `Deck.${ext}`));
  copyFileSync(path.join(linked, "Paper.docx"), path.join(linked, "Letter.dotx"));
  const zotero = path.join(temp, "Zotero");
  mkdirSync(path.join(zotero, "storage", "ABCD1234"), { recursive: true });
  copyFileSync(path.join(linked, "Deck.pptx"), path.join(zotero, "storage", "ABCD1234", "Slides.pptx"));
  copyFileSync(path.resolve(root, "tests/fixtures/interaction.pdf"), path.join(outside, "Interaction.pdf"));
  const env = { ...process.env, KEY_OFFICE_HOST_EXECUTABLE: host, KEY_SKIP_ONBOARDING: "1", KEY_OPENALEX_ENABLED: "0", KEY_USER_DATA: path.join(temp, "profile"), KEY_WORKSPACE_PARENT: path.join(temp, "workspaces"), KEY_ZOTERO_DATA_DIR: zotero };
  let app = await electron.launch({ args: [path.resolve(__dirname, "..")], env });
  const shot = (page, name) => page.screenshot({ path: path.join(temp, `${name}.png`) });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    page.on("pageerror", (e) => errors.push(String(e)));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    const tabs = () => page.evaluate(() => window.key.tabs().then((t) => t.tabs));
    const documentTab = (name) =>
      until(`the tab of ${name}`, async () => {
        const all = await tabs();
        return all.find((t) => ["document", "presentation"].includes(t.views[0]?.kind) && t.title.replace(/ •$/, "") === name) ?? Error(`tabs: ${all.map((t) => `${t.views[0]?.kind}:${t.title}`).join(", ")}`);
      });
    const closeTab = (tab) => page.evaluate((id) => window.key.tabAction("close-view", { viewId: id }), tab.views[0].id);
    const sidebar = page.locator(".key-sidebar");
    const tree = sidebar.getByRole("tree", { name: "Workspace" });
    const row = (name) => tree.locator(`[role=treeitem][data-tree-label="${name}"]`).first();
    const documentsFolder = (await call("store_documents_folder")).path;
    const inDocuments = () => readdirSync(documentsFolder).filter((n) => !n.startsWith(".")).sort();

    /** Drops files from "Finder" on an element: real File objects (an input's), in a synthetic drag. */
    const dropOn = async (target, paths, { alt = false } = {}) => {
      await page.evaluate(() => {
        let input = document.getElementById("smoke-files");
        if (!input) {
          input = Object.assign(document.createElement("input"), { type: "file", id: "smoke-files", multiple: true, hidden: true });
          document.body.append(input);
        }
      });
      await page.locator("#smoke-files").setInputFiles(paths);
      await target.evaluate((el, alt) => {
        const data = new DataTransfer();
        for (const file of document.getElementById("smoke-files").files) data.items.add(file);
        const rect = el.getBoundingClientRect();
        const at = { bubbles: true, cancelable: true, dataTransfer: data, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, altKey: alt };
        el.dispatchEvent(new DragEvent("dragenter", at));
        el.dispatchEvent(new DragEvent("dragover", at));
        el.dispatchEvent(new DragEvent("drop", at));
      }, alt);
    };

    /**
     * A drag from "Finder" as it reaches the window: over the window first (its overlay shows),
     * then onto a target (`over`), then dropped there or ended (`end`: "drop", or "leave" for
     * dragged out of the window and Escape, both a dragleave to nowhere). The phases are apart so
     * what shows in between can be checked.
     */
    const drag = {
      async start(paths) {
        await page.evaluate(() => {
          let input = document.getElementById("smoke-files");
          if (!input) {
            input = Object.assign(document.createElement("input"), { type: "file", id: "smoke-files", multiple: true, hidden: true });
            document.body.append(input);
          }
        });
        await page.locator("#smoke-files").setInputFiles(paths);
        await page.evaluate(() => {
          const data = new DataTransfer();
          for (const file of document.getElementById("smoke-files").files) data.items.add(file);
          const fire = (el, type, extra) => {
            const rect = el.getBoundingClientRect();
            el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, ...extra }));
          };
          window.__smokeDrag = { fire, at: document.querySelector(".key-shell") };
          fire(window.__smokeDrag.at, "dragenter");
          fire(window.__smokeDrag.at, "dragover");
        });
      },
      over: (target) =>
        target.evaluate((el) => {
          const { fire, at } = window.__smokeDrag;
          fire(el, "dragenter", { relatedTarget: at });
          fire(at, "dragleave", { relatedTarget: el });
          fire(el, "dragover");
          window.__smokeDrag.at = el;
        }),
      end: (how = "drop") =>
        page.evaluate((how) => {
          const { fire, at } = window.__smokeDrag;
          if (how === "drop") fire(at, "drop");
          else fire(at, "dragleave", { relatedTarget: null });
        }, how),
    };
    const overlay = () => page.locator(".key-shell").getAttribute("data-inbox-drop");
    const highlightsGone = (what) =>
      until(
        `no drop highlight after ${what}`,
        async () => {
          const left = await page.evaluate(() => [...document.querySelectorAll(".key-shell[data-inbox-drop], .key-shell [data-drop=inside], .key-shell [data-file-drop]")].map((el) => el.className || el.tagName));
          return !left.length || Error(`still up: ${left.join(", ")}`);
        },
        5000,
      );
    /** Over the window, its overlay; over `target` (a row that takes the drag), only the row's highlight. */
    const dragOnto = async (target, paths) => {
      await drag.start(paths);
      await until("the window's overlay", async () => (await overlay()) || Error("no overlay"), 5000);
      await drag.over(target);
      await until(
        "the row's highlight alone",
        async () => {
          const [o, at, section] = [await overlay(), await target.getAttribute("data-drop"), await tree.getAttribute("data-file-drop")];
          return (!o && at === "inside" && !section) || Error(`overlay ${o}, row ${at}, section ${section}`);
        },
        5000,
      );
    };

    // ── A Word file dropped on the sidebar: copied into Documents and opened. ──
    await dropOn(tree.locator(".kx-workspace-end"), [path.join(outside, "Report.docx")]);
    const report = await documentTab("Report.docx");
    assert.deepEqual(inDocuments(), ["Report.docx"]);
    await page.locator(".kx-toast", { hasText: "Copied “Report.docx” into Documents" }).waitFor();
    // Listed in the Documents linked folder at once (synced, with an id).
    const docsFolder = (await call("store_linked_folders")).find((f) => f.builtin);
    const listed = await until("Report.docx listed", async () => (await call("store_linked_entries", { folderId: docsFolder.id, dir: "" })).files.find((f) => f.name === "Report.docx"));
    assert.ok(listed.id, "the copy is a linked file with an id");
    await closeTab(report);
    // Dropped again: Finder's name for the copy.
    await dropOn(tree.locator(".kx-workspace-end"), [path.join(outside, "Report.docx")]);
    await documentTab("Report 2.docx");
    assert.deepEqual(inDocuments(), ["Report 2.docx", "Report.docx"]);

    // ── A deck dropped on one of the section's folders: copied in, and filed in that folder. ──
    await sidebar.getByRole("button", { name: "New folder", exact: true }).click();
    const nameField = tree.getByRole("textbox", { name: "Folder name" });
    await nameField.waitFor();
    // The new folder's name is selected: typing replaces it; Return keeps it.
    await page.keyboard.type("Decks");
    await page.keyboard.press("Enter");
    const decks = row("Decks");
    await decks.waitFor();
    await dropOn(decks.locator(".kx-tree-row"), [path.join(outside, "Talk.pptx")]);
    await documentTab("Talk.pptx");
    assert.ok(inDocuments().includes("Talk.pptx"));
    await decks.locator(`[role=treeitem][data-tree-label="Talk.pptx"]`).waitFor();
    const layout = await call("store_ui_get", { key: "sidebar.workspace" });
    const decksKey = Object.entries(layout.folders).find(([, f]) => f.name === "Decks")[0];
    assert.ok(layout.children[decksKey].some((k) => k.startsWith("file:")), "the deck is filed into the folder");
    await shot(page, "1-filed-deck");

    // ── Other files still go to the library's Inbox. ──
    const before = (await call("store_sources", { limit: 50 })).total ?? (await call("store_sources", { limit: 50 })).items.length;
    await dropOn(tree.locator(".kx-workspace-end"), [path.join(outside, "Interaction.pdf")]);
    await page.locator(".kx-toast", { hasText: "to the Inbox" }).waitFor();
    const after = (await call("store_sources", { limit: 50 })).total ?? (await call("store_sources", { limit: 50 })).items.length;
    assert.ok(after > before, "the PDF joined the library");

    // ── A linked folder: dropped onto its subfolder, a document is copied there. ──
    const thesis = await call("store_linked_link", { path: linked });
    await row("Thesis").waitFor();
    if ((await row("Thesis").getAttribute("aria-expanded")) === "false") await row("Thesis").locator(".kx-tree-label").click();
    await row("Chapters").waitFor();
    await dropOn(row("Chapters").locator(".kx-tree-row").first(), [path.join(outside, "Outline.docx")]);
    await until("Outline.docx in Chapters", async () => readdirSync(path.join(linked, "Chapters")).includes("Outline.docx"));
    await documentTab("Outline.docx");

    // ── A document Key tracks already: the sheet asks. ──
    const sheet = page.locator(".kx-tracked-sheet");
    await dropOn(tree.locator(".kx-workspace-end"), [path.join(linked, "Paper.docx")]);
    await sheet.getByRole("heading", { name: "Copy “Paper.docx” into the workspace?" }).waitFor();
    assert.match(await sheet.textContent(), /in the linked folder “Thesis”/);
    await page.waitForTimeout(500);
    await shot(page, "2-tracked-sheet");
    await sheet.getByRole("button", { name: "Keep It Where It Is" }).click();
    const paperTab = await documentTab("Paper.docx");
    assert.ok(!inDocuments().includes("Paper.docx"), "kept where it is: no copy");
    await closeTab(paperTab);
    // Copy into Workspace, remembered.
    await dropOn(tree.locator(".kx-workspace-end"), [path.join(linked, "Paper.docx")]);
    await sheet.waitFor();
    await sheet.getByRole("checkbox", { name: "Don’t ask again" }).check();
    await sheet.getByRole("button", { name: "Copy into Workspace" }).click();
    await until("the copy of Paper.docx", async () => inDocuments().includes("Paper.docx"));
    // Remembered: the next one is copied without asking, and the toast offers to ask again.
    await dropOn(tree.locator(".kx-workspace-end"), [path.join(linked, "Paper.docx")]);
    await until("Paper 2.docx", async () => inDocuments().includes("Paper 2.docx"));
    await sheet.waitFor({ state: "detached" });
    await page.locator(".kx-toast", { hasText: "Copied “Paper 2.docx”" }).getByRole("button", { name: "Ask next time" }).click();
    // ⌥ while dropping always asks.
    await dropOn(tree.locator(".kx-workspace-end"), [path.join(linked, "Paper.docx")], { alt: true });
    await sheet.waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    for (const tab of (await tabs()).filter((t) => ["document", "presentation"].includes(t.views[0]?.kind))) await closeTab(tab);
    const closeDocuments = async () => {
      for (const tab of (await tabs()).filter((t) => ["document", "presentation"].includes(t.views[0]?.kind))) await closeTab(tab);
    };

    // ── The drop highlights go however the drag ends. ──
    // Copied onto one of the section's folders: the row takes it (the window's overlay goes down
    // while it is over the row), and nothing stays up after the drop.
    const decksRow = decks.locator(".kx-tree-row").first();
    const chaptersRow = row("Chapters").locator(".kx-tree-row").first();
    await dragOnto(decksRow, [path.join(outside, "Brief.docx")]);
    await drag.end("drop");
    await highlightsGone("a copy onto a section folder");
    await documentTab("Brief.docx");
    // Onto a linked folder's folder (the section's own highlight is down too).
    await dragOnto(chaptersRow, [path.join(outside, "Brief.docx")]);
    await drag.end("drop");
    await highlightsGone("a copy onto a linked folder's folder");
    await until("Brief.docx in Chapters", async () => readdirSync(path.join(linked, "Chapters")).includes("Brief.docx"));
    // A tracked file: the sheet asks with nothing up behind it; cancelled, still nothing.
    await dragOnto(decksRow, [path.join(linked, "Paper.docx")]);
    await drag.end("drop");
    await sheet.waitFor();
    await highlightsGone("a drop that opened the sheet");
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await highlightsGone("the sheet cancelled");
    // An unsupported file: the window takes it (to the Inbox), and its overlay goes with the drop.
    await drag.start([path.join(outside, "Interaction.pdf")]);
    await until("the Inbox overlay", async () => (await overlay()) === "inbox" || Error(`overlay ${await overlay()}`), 5000);
    await drag.over(tree.locator(".kx-workspace-end"));
    await drag.end("drop");
    await highlightsGone("an unsupported file");
    // A mixed drop onto a folder: the document copied, the PDF to the Inbox.
    await dragOnto(decksRow, [path.join(outside, "Brief.docx"), path.join(outside, "Interaction.pdf")]);
    await drag.end("drop");
    await highlightsGone("a mixed drop");
    await documentTab("Brief 2.docx");
    // Dragged out of the window, or Escape: a dragleave to nowhere.
    await dragOnto(chaptersRow, [path.join(outside, "Brief.docx")]);
    await drag.end("leave");
    await highlightsGone("a drag that left the window");
    await drag.start([path.join(outside, "Brief.docx")]);
    await drag.end("leave");
    await highlightsGone("Escape over the window");
    await closeDocuments();

    // ── Decks Key tracks ask like Word files, wherever they are dropped. ──
    const deckSheet = sheet.getByRole("heading", { name: "Copy “Deck.pptx” into the workspace?" });
    for (const [what, target] of [
      ["the window", null],
      ["the section", tree.locator(".kx-workspace-end")],
      ["a section folder", decksRow],
      ["a linked folder's folder", chaptersRow],
    ]) {
      if (what === "the section") {
        // The section itself highlights (its tree), the window's overlay is down.
        await drag.start([path.join(linked, "Deck.pptx")]);
        await drag.over(target);
        await until("the section's highlight alone", async () => (!(await overlay()) && (await tree.getAttribute("data-file-drop")) === "true") || Error(`overlay ${await overlay()}`), 5000);
      } else if (target) await dragOnto(target, [path.join(linked, "Deck.pptx")]);
      else await drag.start([path.join(linked, "Deck.pptx")]);
      await drag.end("drop");
      await deckSheet.waitFor();
      assert.match(await sheet.textContent(), /in the linked folder “Thesis”/, `the deck dropped on ${what}`);
      await highlightsGone(`a deck dropped on ${what}`);
      await page.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached" });
    }
    // Every PowerPoint format, and a Word template, in one drop.
    const family = ["Deck.potx", "Deck.ppsx", "Deck.pptm", "Deck.ppt", "Letter.dotx"];
    await drag.start(family.map((n) => path.join(linked, n)));
    await drag.end("drop");
    await sheet.getByRole("heading", { name: `Copy ${family.length} documents into the workspace?` }).waitFor();
    assert.deepEqual(await sheet.getByRole("list", { name: "Documents" }).locator("li > span").allTextContents(), family);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    // In Zotero's storage.
    await drag.start([path.join(zotero, "storage", "ABCD1234", "Slides.pptx")]);
    await drag.end("drop");
    await sheet.getByRole("heading", { name: "Copy “Slides.pptx” into the workspace?" }).waitFor();
    assert.match(await sheet.textContent(), /in Zotero’s storage/);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    // Keep It Where It Is opens the deck in place; Copy into Workspace copies it.
    await drag.start([path.join(linked, "Deck.pptx")]);
    await drag.end("drop");
    await sheet.getByRole("button", { name: "Keep It Where It Is" }).click();
    await documentTab("Deck.pptx");
    assert.ok(!inDocuments().includes("Deck.pptx"), "the deck kept where it is: no copy");
    await drag.start([path.join(linked, "Deck.pptx")]);
    await drag.end("drop");
    await sheet.getByRole("button", { name: "Copy into Workspace" }).click();
    await until("the copy of Deck.pptx", async () => inDocuments().includes("Deck.pptx"));
    await shot(page, "2b-deck-copied");
    await closeDocuments();

    // ── The tree's keys. ──
    for (const title of ["Alpha", "Beta", "Gamma"]) await call("store_note_save", { id: null, sourceId: null, title, body: `${title} body` });
    await page.evaluate(() => window.dispatchEvent(new Event("key:notes-changed")));
    await row("Gamma").waitFor();
    // The notes in the order the tree shows them (newest first, at the end of the top level).
    const [n1, n2, n3] = await tree.locator('[role=treeitem][data-tree-key^="note:"]').evaluateAll((els) => els.map((e) => e.dataset.treeLabel));
    const focused = () => page.evaluate(() => document.activeElement?.closest?.("[data-tree-key]")?.dataset?.treeLabel);
    const focusIs = (name) =>
      until(`${name} focused`, async () => (await focused()) === name || Error(`focus is on ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 160))}`), 5000);
    const selectedRows = () => tree.locator("[role=treeitem][aria-selected=true]").evaluateAll((els) => els.map((e) => e.dataset.treeLabel));
    await row(n1).locator("button").click();
    await focusIs(n1);
    await page.keyboard.press("ArrowDown");
    await focusIs(n2);
    assert.deepEqual(await selectedRows(), [n2]);
    await page.keyboard.press("Shift+ArrowDown");
    await focusIs(n3);
    assert.deepEqual(await selectedRows(), [n2, n3]);
    await page.keyboard.press("ArrowUp");
    await focusIs(n2);
    assert.deepEqual(await selectedRows(), [n2]);
    // Return renames; an empty name says why and isn't taken; Escape puts it back.
    await page.keyboard.press("Enter");
    const field = tree.getByRole("textbox", { name: "Name" });
    await field.waitFor();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
    await tree.getByRole("alert").filter({ hasText: "A name can’t be empty" }).waitFor();
    await page.keyboard.press("Escape");
    await field.waitFor({ state: "detached" });
    await focusIs(n2);
    await page.keyboard.press("Enter");
    await field.waitFor();
    await page.keyboard.type(`${n2} revised`);
    await page.keyboard.press("Enter");
    await row(`${n2} revised`).waitFor();
    const notes = await call("store_notes", {});
    assert.ok(notes.some((n) => n.title === `${n2} revised`), "renamed in the store");
    await focusIs(`${n2} revised`);
    // Typing selects by name.
    await page.keyboard.type("ga");
    await focusIs("Gamma");
    // ⌘D duplicates; ⌘⌫ deletes, with Undo.
    await page.keyboard.press("Meta+d");
    await row("Gamma copy").waitFor();
    await row("Gamma copy").locator("button").click({ modifiers: ["Meta"] });
    await row("Gamma").locator("button").click({ modifiers: ["Meta"] });
    assert.deepEqual(await selectedRows(), ["Gamma copy"], "⌘-click toggles rows in and out");
    await row("Gamma copy").locator("button").click();
    await page.keyboard.press("Meta+Backspace");
    await row("Gamma copy").waitFor({ state: "detached" });
    await page.locator(".kx-toast", { hasText: "Deleted “Gamma copy”" }).getByRole("button", { name: "Undo" }).click();
    await row("Gamma copy").waitFor();
    // A folder's name must be its own among its neighbours.
    await sidebar.getByRole("button", { name: "New folder", exact: true }).click();
    await nameField.waitFor();
    await page.keyboard.type("decks");
    await page.keyboard.press("Enter");
    await tree.getByRole("alert").filter({ hasText: "“decks” is already taken here" }).waitFor();
    await page.keyboard.press("Escape");
    // Menus show the shortcuts.
    await row("Alpha").locator("button").click({ button: "right" });
    const menu = page.locator(".kx-item-menu");
    for (const [label, key] of [["Rename", "↩"], ["Duplicate", "⌘D"], ["Delete", "⌘⌫"]]) await menu.locator("[role=menuitem]", { hasText: label }).locator("kbd", { hasText: key }).first().waitFor();
    await page.keyboard.press("Escape");
    await shot(page, "3-keys");

    // ── Linked files: rename (the name without its extension), copy and paste, Trash. ──
    const paperRow = row("Thesis").locator(`[role=treeitem][data-tree-label="Paper.docx"]`);
    await paperRow.locator("button").click();
    await documentTab("Paper.docx").then(closeTab);
    await paperRow.focus();
    await page.keyboard.press("F2");
    const fileField = tree.getByRole("textbox", { name: "File name" });
    await fileField.waitFor();
    assert.deepEqual(await fileField.evaluate((el) => [el.selectionStart, el.selectionEnd]), [0, "Paper".length]);
    await page.keyboard.type("Paper final");
    await page.keyboard.press("Enter");
    await until("the renamed file", async () => readdirSync(linked).includes("Paper final.docx"));
    const finalRow = row("Thesis").locator(`[role=treeitem][data-tree-key$=":Paper final.docx"]`);
    await finalRow.waitFor();
    // ⌘C puts the file on the clipboard as Finder's; ⌘V on the Chapters folder copies it there.
    await finalRow.focus();
    await finalRow.dispatchEvent("copy");
    // The copy reaches main's clipboard by an action, a moment after the event.
    await page.locator(".kx-toast", { hasText: "Copied “Paper final.docx”" }).waitFor();
    const clip = await until("the copied file on the clipboard", () => app.evaluate(({ clipboard }) => clipboard.read("NSFilenamesPboardType")));
    assert.match(clip, /Paper final\.docx<\/string>/);
    await row("Chapters").focus();
    await row("Chapters").dispatchEvent("paste");
    await until("the pasted copy", async () => readdirSync(path.join(linked, "Chapters")).includes("Paper final.docx"));
    // ⌘⌫ moves a linked file to the Trash (the run's own, in test mode).
    await finalRow.focus();
    await page.keyboard.press("Meta+Backspace");
    await until("the file in the Trash", async () => !readdirSync(linked).includes("Paper final.docx"));
    await page.locator(".kx-toast", { hasText: "Moved “Paper final.docx” to the Trash" }).waitFor();

    assert.deepEqual(errors, []);
    await app.close();

    // ── Open With on a Key that isn't running: before `ready`, then a tab once the window is up. ──
    const coldRun = path.join(temp, "run-cold");
    mkdirSync(coldRun, { recursive: true });
    app = await electron.launch({ args: [path.resolve(__dirname, "..")], env: { ...env, KEY_TEST_RUN_DIR: coldRun, KEY_TEST_OPEN_FILES: path.join(outside, "Outline.docx") } });
    const cold = await app.firstWindow();
    cold.setDefaultTimeout(30000);
    await cold.waitForFunction(() => window.key?.tabs);
    await until(
      "the cold-start document tab",
      async () => (await cold.evaluate(() => window.key.tabs().then((t) => t.tabs))).find((t) => t.views[0]?.kind === "document" && t.title.startsWith("Outline.docx")),
      30000,
    );
    const log = require("node:fs").readFileSync(path.join(coldRun, "test-mode.log"), "utf8");
    assert.match(log, /open-file before ready \(on time\)/, "the file arrived before the app was ready");
    console.log(`Workspace files smoke passed (${temp})`);
  } finally {
    await app.close().catch(() => {});
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
