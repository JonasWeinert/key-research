// Run serially: native windows and focus are shared with other GUI checks.
// Quick Look, one preview for every list: Space on a library row opens it grown from the
// row, ↑↓ move the library's selection and the preview follows, Esc closes it and the focus
// is back on the row; ⌘Y toggles it too. In the search picker (wide and in one column) and
// its cite mode a result previews, ↓ steps to the next one with the picker's row following,
// and Esc closes Quick Look before the picker. A Word file in a linked folder previews its first page and where it is;
// a note in the sidebar previews its text. A press outside the panel closes it.
// KEY_QL_SHOTS=<dir> also saves light and dark screenshots there.
const { electron } = require("./lib/launch.cjs");
const { mkdir, mkdtemp, readFile, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const until = async (what, check, timeout = 15000) => {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await check().catch((e) => e);
    if (last && !(last instanceof Error)) return last;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw Error(`Timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ""}`);
};

(async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "key-ql-"));
  const shots = process.env.KEY_QL_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  const fixture = path.join(temp, "Interaction study.pdf");
  await writeFile(fixture, await readFile(path.resolve(__dirname, "../../../../../tests/fixtures/interaction.pdf")));
  const folder = path.join(temp, "Project files");
  await mkdir(folder, { recursive: true });
  const root = path.resolve(__dirname, "../../../../..");
  const sample = await readFile(path.join(root, "plugins/org.key.office/crates/key-office/docx/tests/fixtures/citations/word-citations.docx"));
  const host = process.env.KEY_OFFICE_HOST_EXECUTABLE ?? path.join(root, "target/backend/debug/key-office-host");
  await writeFile(path.join(folder, "Interview guide.docx"), sample);
  await writeFile(path.join(folder, "plan.md"), "# Plan\n\nVisit the clinic on Tuesday.\n");
  const app = await electron.launch({
    executablePath: process.env.KEY_ELECTRON_EXECUTABLE,
    args: process.env.KEY_ELECTRON_EXECUTABLE ? [] : [path.resolve(__dirname, "..")],
    env: { ...process.env, KEY_OFFICE_HOST_EXECUTABLE: host, KEY_OPENALEX_ENABLED: "0", KEY_SKIP_ONBOARDING: "1", KEY_USER_DATA: path.join(temp, "profile"), KEY_WORKSPACE_PARENT: path.join(temp, "workspaces") },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    const command = (name) => app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows()[0].webContents.send("command", name), name);
    const look = page.locator(".kx-look");
    // Rests on a row as a person would, after any hover card from the last one has gone.
    const pointAt = async (row) => {
      await page.mouse.move(700, 880);
      await page.locator(".kx-hover-card").waitFor({ state: "detached" });
      await row.hover();
      await page.waitForTimeout(80);
    };
    const title = () => look.locator(".kx-item-title").first().textContent();
    const shot = async (name) => {
      if (!shots) return;
      await page.waitForTimeout(320);
      for (const theme of ["light", "dark"]) {
        await page.evaluate((theme) => document.documentElement.setAttribute("data-theme", theme), theme);
        await page.waitForTimeout(120);
        await page.screenshot({ path: path.join(shots, `${name}-${theme}.png`) });
      }
      await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
    };

    // A PDF with an abstract and authors, and two references.
    const [pdf] = await page.evaluate(({ id, files }) => window.key.importPaths(id, files), { id: ws.id, files: [fixture] });
    await call("store_update", {
      id: pdf.id,
      patch: {
        title: "Interaction effects in field trials",
        creators: [{ given: "Marco", family: "Palma" }, { given: "Shahid", family: "Huseynov" }],
        year: 2022,
        containerTitle: "Journal of Field Studies",
        doi: "10.5555/ql.1",
        abstract: "We estimate how interventions interact across three field trials.",
      },
    });
    await call("store_create", { source: { kind: "reference", itemType: "article", title: "Bednets and malaria in coastal villages", creators: [{ family: "Okafor", given: "Ada" }], year: 2019, abstract: "A cluster trial of bednet distribution." } });
    await call("store_create", { source: { kind: "reference", itemType: "book", title: "Counting what counts in the field", creators: [{ family: "Lind", given: "Per" }], year: 2015 } });
    await page.evaluate(() => window.dispatchEvent(new Event("key:library-changed")));

    // ── Library: Space on a row, arrows follow, Esc closes, focus back on the row ──
    await page.evaluate((id) => window.key.tabAction("open-content", { section: "sources", workspaceId: id }), ws.id);
    const library = page.locator(".kx-library:not([hidden])");
    const rows = library.locator(".kx-row[data-item]");
    await until("three library rows", async () => (await rows.count()) === 3).catch(async (e) => {
      console.log(await page.evaluate(() => [...document.querySelectorAll("[data-item]")].map((el) => `${el.tagName}.${el.className} ${el.getAttribute("data-item")}`).join("\n")));
      throw e;
    });
    await rows.first().click();
    const firstTitle = await rows.first().getAttribute("data-item-title");
    await page.keyboard.press("Space");
    await look.waitFor();
    assert.equal(await title(), firstTitle, "previews the selected row");
    assert.equal(await look.getAttribute("aria-modal"), "false", "a panel, not a modal: the list keeps the keyboard");
    await look.locator(".kx-look-place", { hasText: "1 of 3" }).waitFor();
    await look.getByRole("button", { name: /^Open/ }).first().waitFor();
    await look.getByRole("button", { name: "Share" }).waitFor();
    await shot("1-library");
    await page.keyboard.press("ArrowDown");
    const second = await rows.nth(1).getAttribute("data-item-title");
    await until("the preview to follow ↓", async () => (await title()) === second);
    await look.locator(".kx-look-place", { hasText: "2 of 3" }).waitFor();
    await page.keyboard.press("ArrowUp");
    await until("the preview to follow ↑", async () => (await title()) === firstTitle);
    // The PDF row: authors, where it was published, the abstract and its first page.
    for (let i = 0; i < 3 && (await title()) !== "Interaction effects in field trials"; i++) {
      await page.keyboard.press("ArrowDown");
      await page.waitForTimeout(150);
    }
    await until("the PDF in the preview", async () => (await title()) === "Interaction effects in field trials");
    await look.locator(".kx-detail-facts", { hasText: "Marco Palma, Shahid Huseynov" }).waitFor();
    await look.locator(".kx-detail-facts", { hasText: "Journal of Field Studies" }).waitFor();
    await look.locator(".kx-detail-abstract", { hasText: "three field trials" }).waitFor();
    await look.locator(".kx-detail-page img").waitFor();
    await look.getByRole("button", { name: "Copy citation" }).waitFor();
    await look.getByRole("button", { name: "Show in Finder" }).waitFor();
    await shot("2-library-pdf");
    await page.keyboard.press("Escape");
    await look.waitFor({ state: "detached" });
    // The list has the focus again, on the row the preview had moved to.
    assert.deepEqual(
      await page.evaluate(() => ({ inList: !!document.activeElement?.closest(".kx-library"), row: document.querySelector(".kx-library:not([hidden]) .kx-row[data-focused='true']")?.getAttribute("data-item-title") })),
      { inList: true, row: "Interaction effects in field trials" },
      "focus is back in the list, on the row",
    );
    // ⌘Y toggles it as well; Space closes.
    await page.keyboard.press("Meta+y");
    await look.waitFor();
    await page.keyboard.press("Space");
    await look.waitFor({ state: "detached" });
    // A press outside the panel and its list closes it.
    await page.keyboard.press("Space");
    await look.waitFor();
    await page.mouse.click(720, 14);
    await look.waitFor({ state: "detached" });

    // ── The search picker, wide and in one column: ⌘Y previews the highlighted result, ↓
    // steps to the next one with the picker's row following, Esc closes Quick Look first ──
    const size = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [w, h]);
    const activeTitle = () => page.locator(".kx-spot .kx-spot-row--item:has([aria-selected='true']), .kx-spot [role=option][aria-selected='true']").first().textContent();
    for (const [width, height, name] of [[1440, 900, "wide"], [800, 760, "narrow"]]) {
      await size(width, height);
      await command("quick-open");
      const field = page.locator(".kx-palette :is(input, textarea)");
      await field.fill("field");
      const found = page.locator(".kx-spot .kx-spot-group[data-group=source] .kx-spot-row");
      await until("two sources to match", async () => (await found.count()) > 1);
      await found.first().hover();
      await field.focus();
      await page.keyboard.press("Meta+y");
      await look.waitFor();
      const before = await title();
      // Only what it can show counts: the two sources, not the journal they share.
      await look.locator(".kx-look-place", { hasText: "of 2" }).waitFor();
      await page.keyboard.press("ArrowDown");
      await until("the preview to step to the next result", async () => (await title()) !== before);
      assert.ok((await activeTitle()).includes(await title()), `the picker's highlighted row follows (${name})`);
      if (name === "wide") await shot("3-search-result");
      await page.keyboard.press("Escape");
      await look.waitFor({ state: "detached" });
      assert.ok(await page.locator(".kx-spot").isVisible(), `Escape closes Quick Look first, the picker stays (${name})`);
      // The shortcut list says so.
      await page.keyboard.press("Meta+/");
      await page.locator(".kx-key-help-popover", { hasText: "Quick Look" }).waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".kx-key-help-popover").waitFor({ state: "detached" });
      await page.keyboard.press("Escape");
      await page.locator(".kx-spot").waitFor({ state: "detached" });
    }
    await size(1440, 900);

    // ── Cite mode (⌃⌘C in a note): ⌘Y previews a work with Add to the citation; ↓ steps ──
    const draft = await call("store_note_save", { id: null, sourceId: null, title: "Draft", body: "Fields matter." });
    await page.evaluate(({ id, noteId }) => window.key.tabAction("open-content", { section: "note", workspaceId: id, noteId, title: "Draft" }), { id: ws.id, noteId: draft.id });
    const editor = page.locator(".kx-note-page .ProseMirror").last();
    await editor.waitFor();
    await editor.locator("p").first().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" ");
    await page.keyboard.press("Control+Meta+c");
    const finder = page.getByRole("dialog", { name: "Insert citation" });
    await finder.waitFor();
    await finder.getByRole("combobox", { name: "Search the library" }).fill("field");
    await until("two works to match", async () => (await finder.locator(".kx-cf-row").count()) > 1);
    await finder.locator(".kx-cf-row[aria-selected='true']").waitFor();
    await page.keyboard.press("Meta+y");
    await look.waitFor();
    const cited = await title();
    await look.getByRole("button", { name: "Add to the citation" }).waitFor();
    await page.keyboard.press("ArrowDown");
    await until("the preview to step to the next work", async () => (await title()) !== cited);
    await look.getByRole("button", { name: "Add to the citation" }).click();
    await finder.getByRole("button", { name: new RegExp(`^${(await title()).slice(0, 12)}`) }).waitFor();
    await page.keyboard.press("Escape");
    await look.waitFor({ state: "detached" });
    assert.equal(await finder.count(), 1, "Escape closed Quick Look, not the citation picker");
    await page.keyboard.press("Escape");
    await finder.waitFor({ state: "detached" });

    // ── A linked folder: a Word file and a Markdown file ──
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, folder);
    const sidebar = page.locator(".key-sidebar");
    await sidebar.getByRole("button", { name: "Create item" }).click();
    await sidebar.getByRole("button", { name: "Link a folder…" }).click();
    const tree = sidebar.getByRole("tree", { name: "Workspace" });
    const planRow = tree.locator(".kx-linked-file-row", { hasText: "plan.md" });
    await planRow.waitFor();
    {
      const docRow = tree.locator(".kx-linked-file-row", { hasText: "Interview guide.docx" });
      await pointAt(docRow);
      await page.keyboard.press("Space");
      await look.waitFor();
      assert.equal(await title(), "Interview guide.docx");
      await look.locator(".kx-detail-facts", { hasText: "Project files" }).waitFor();
      await until("the document's first page", async () => (await look.locator(".kx-detail-page img").count()) > 0, 30000);
      await shot("4-linked-docx");
      await page.keyboard.press("Escape");
      await look.waitFor({ state: "detached" });
    }
    await pointAt(planRow);
    await page.keyboard.press("Space");
    await look.waitFor();
    await look.locator(".kx-detail", { hasText: "Visit the clinic" }).waitFor();
    await page.keyboard.press("Escape");
    await look.waitFor({ state: "detached" });

    // ── A note in the sidebar ──
    await call("store_note_save", { id: null, sourceId: null, title: "Field visit", body: "Nets were short in village **B**." });
    await page.evaluate(() => window.dispatchEvent(new Event("key:notes-changed")));
    const noteRow = sidebar.locator(".kx-nav-item", { hasText: "Field visit" }).first();
    await noteRow.waitFor();
    await pointAt(noteRow);
    await page.keyboard.press("Space");
    await look.waitFor();
    await look.locator(".kx-detail", { hasText: "Nets were short" }).waitFor();
    await shot("5-note");
    await page.keyboard.press("Space");
    await look.waitFor({ state: "detached" });

    assert.deepEqual(errors, []);
    console.log("quick look smoke ok");
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
