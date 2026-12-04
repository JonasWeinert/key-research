// Run serially: native windows and focus are shared with other GUI checks.
// Linked folders: a folder outside the workspace is linked from the sidebar (the folder
// picker answered by the test), its files show as a tree, a Markdown file opens editable and
// saves to disk, an edit made on disk shows up through the watcher, a Word file opens in the
// document editor, a note links the file with [[, the link survives a rename on disk, and
// once the folder is indexed its text is found by search.
const { electron } = require("./lib/launch.cjs");
const { mkdir, mkdtemp, readFile, rename, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

async function until(what, check, timeout = 15000) {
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
  const temp = await mkdtemp(path.join(tmpdir(), "key-linked-"));
  const outside = path.join(temp, "Field notes from the coastal survey villages, second season");
  await mkdir(path.join(outside, "data"), { recursive: true });
  await mkdir(path.join(outside, ".hidden"), { recursive: true });
  await writeFile(path.join(outside, "plan.md"), "# Plan\n\nVisit the clinic on Tuesday.\n");
  await writeFile(path.join(outside, "data", "survey.csv"), "village,nets\nA,12\n");
  await writeFile(path.join(outside, ".hidden", "secret.md"), "never listed");
  await writeFile(path.join(outside, "Interview guide.docx"), "not really a Word file");
  await writeFile(path.join(outside, "Interaction study.pdf"), await readFile(path.resolve(__dirname, "../../../../../tests/fixtures/interaction.pdf")));
  const app = await electron.launch({
    executablePath: process.env.KEY_ELECTRON_EXECUTABLE,
    args: process.env.KEY_ELECTRON_EXECUTABLE ? [] : [path.resolve(__dirname, "..")],
    env: { ...process.env, KEY_SKIP_ONBOARDING: "1", KEY_USER_DATA: path.join(temp, "profile"), KEY_WORKSPACE_PARENT: path.join(temp, "workspaces") },
  });
  const shot = (page, name) => page.screenshot({ path: path.join(temp, `${name}.png`) });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });

    // Link the folder from the sidebar; the open panel answers with the folder.
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, outside);
    const sidebar = page.locator(".key-sidebar");
    // Linked like anything else: from the workspace's + menu, listed among its items.
    await sidebar.getByRole("button", { name: "Create item" }).click();
    await sidebar.getByRole("button", { name: "Link a folder…" }).click();
    const tree = sidebar.getByRole("tree", { name: "Workspace" });
    const folderRow = tree.locator(".kx-tree-label", { hasText: "Field notes" });
    await folderRow.waitFor();
    const [folder] = await call("store_linked_folders");
    assert.equal(folder.tracked, true);
    assert.equal(folder.indexed, false, "tracked but not indexed by default");
    assert.equal(folder.files, 4, "hidden files are skipped");
    // Expanded on linking: the subfolder and the files, no hidden ones.
    await tree.locator(".kx-tree-label", { hasText: "data" }).waitFor();
    await tree.locator(".kx-linked-file-row", { hasText: "plan.md" }).waitFor();
    assert.equal(await tree.locator(".kx-linked-file-row", { hasText: "secret.md" }).count(), 0);
    await tree.locator(".kx-tree-label", { hasText: "data" }).click();
    await tree.locator(".kx-linked-file-row", { hasText: "survey.csv" }).waitFor();
    await shot(page, "1-linked-tree");
    // The folder's name sits right after its icon, on the same grid as the other rows.
    const gap = await folderRow.evaluate((label) => {
      const icon = label.querySelector(".kx-linked-icon").getBoundingClientRect();
      const name = label.querySelector(":scope > span:not(.kx-linked-icon)").getBoundingClientRect();
      const sub = [...document.querySelectorAll(".kx-workspace-tree .kx-tree-label")].find((l) => l.textContent === "data");
      const subIcon = sub.querySelector("svg").getBoundingClientRect();
      const subName = sub.querySelector("span").getBoundingClientRect();
      return { name: name.left - icon.right, sub: subName.left - subIcon.right, indent: subIcon.left - icon.left };
    });
    assert.ok(Math.abs(gap.name - gap.sub) <= 1, `the name follows the icon like other rows (${JSON.stringify(gap)})`);
    assert.ok(Math.abs(gap.indent - 12) <= 1, `a level in is 12px (${JSON.stringify(gap)})`);

    // Markdown opens in the source editor and offers its formatted (note) editor, which writes
    // back to the file (docs/files-and-terminal.md).
    await tree.locator(".kx-linked-file-row", { hasText: "plan.md" }).click();
    const view = page.locator(".kx-linked-file:visible");
    await view.locator(".cm-content", { hasText: "Visit the clinic on Tuesday." }).waitFor();
    await view.getByRole("toolbar", { name: "File view" }).getByRole("button", { name: "Formatted", exact: true }).click();
    await view.locator(".ProseMirror", { hasText: "Visit the clinic on Tuesday." }).waitFor();
    await view.locator(".ProseMirror p", { hasText: "Visit the clinic" }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Bring bed nets.");
    await until("the edit on disk", async () => (await readFile(path.join(outside, "plan.md"), "utf8")).includes("Bring bed nets."));
    await until("the save to finish", async () => (await view.locator(".kx-file-status").textContent()).startsWith("Saved to disk"));
    await view.locator(".ProseMirror").blur();
    await page.waitForTimeout(600);

    // An edit made in another app shows up through the watcher.
    await writeFile(path.join(outside, "plan.md"), "# Plan\n\nVisit the clinic on Wednesday instead.\n");
    await view.locator(".ProseMirror", { hasText: "Wednesday instead" }).waitFor();
    await shot(page, "2-markdown-file");

    // Other files: a preview and Open in default app; text files open in the source editor, and
    // CSV also as a table.
    await tree.locator(".kx-linked-file-row", { hasText: "survey.csv" }).click();
    await page.locator(".kx-linked-file:visible .cm-content", { hasText: "village,nets" }).waitFor();
    await page.locator(".kx-linked-file:visible").getByRole("toolbar", { name: "File view" }).getByRole("button", { name: "Table", exact: true }).click();
    await page.locator(".kx-linked-file:visible").getByRole("table", { name: "Delimited file preview" }).getByRole("cell", { name: "village", exact: true }).waitFor();
    // Word files open in Key's document editor, in place (this one is not really a Word file).
    await tree.locator(".kx-linked-file-row", { hasText: "Interview guide.docx" }).click();
    const wordTab = await until("the document tab", async () =>
      (await page.evaluate(() => window.key.tabs())).tabs.find((t) => t.views[0]?.kind === "document" && t.title.startsWith("Interview guide.docx")),
    );
    await page.locator(".kdx-editor-error:visible", { hasText: "Couldn't open the document" }).waitFor();
    await shot(page, "2b-word-file");
    await page.evaluate((id) => window.key.tabAction("close-view", { viewId: id }), wordTab.views[0].id);

    // A note links the file with [[ ; the file shows the backlink.
    const plan = (await call("store_linked_entries", { folderId: folder.id, dir: "" })).files.find((f) => f.name === "plan.md");
    await sidebar.getByRole("button", { name: "Create item" }).click();
    // The menu's item: an empty notes list has a New note button of its own.
    await sidebar.locator(".key-create-menu").getByRole("button", { name: "New note", exact: true }).click();
    await page.locator(".kx-note-title:visible").fill("Trip");
    await page.locator(".kx-note-page .ProseMirror:visible").click();
    await page.waitForFunction(() => document.activeElement?.closest(".kx-note-page"));
    await page.keyboard.type("See [[plan");
    await page.locator(".ne-menu-item", { hasText: "plan.md" }).first().waitFor();
    await page.keyboard.press("Enter");
    await page.locator(`.kx-note-page:visible a[href^='key://file/${plan.id}']`).waitFor();
    const backlinks = await until("the backlink", async () => {
      const links = await call("store_links", { kind: "file", id: plan.id });
      return links.backlinks.length ? links.backlinks : null;
    });
    assert.equal(backlinks[0].from.title, "Trip");

    // Renamed on disk: same id, the link follows and is not broken.
    await rename(path.join(outside, "plan.md"), path.join(outside, "data", "trip plan.md"));
    await until("the rename to be seen", async () => (await call("store_linked_file", { id: plan.id }))?.path === "data/trip plan.md");
    const outgoing = await until("the note's link", async () => {
      const links = await call("store_links", { kind: "note", id: backlinks[0].from.id });
      return links.outgoing.find((l) => l.to.id === plan.id);
    });
    assert.equal(outgoing.broken, false);
    assert.equal(outgoing.to.title, "trip plan.md");

    // Index the folder from its menu; its text is then found by search.
    await folderRow.click({ button: "right" });
    await page.locator("[role=menuitem]", { hasText: "Index for search" }).click();
    await until("the folder to be indexed", async () => (await call("store_linked_folders"))[0].indexedFiles >= 2, 30000);
    const found = await until("a search hit in the file", async () => {
      const result = await call("store_search", { text: "Wednesday", mode: "keyword" });
      return result.files?.find((f) => f.fileId === plan.id);
    });
    assert.match(found.passages[0].snippet, /\[\[Wednesday\]\]/);
    await shot(page, "3-indexed");

    assert.deepEqual(errors, []);
    console.log(`Linked folders smoke passed (${temp})`);
  } finally {
    await app.close().catch(() => {});
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
