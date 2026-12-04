// Share (renderer/share, main/share.ts, docs/share.md): the tab strip's Share button for a PDF,
// a note and a Word document, each popover's sections, one action each (Copy link for the PDF,
// a note's Markdown file and a document's PDF copy to the share sheet, which test mode records
// in __keyTest.shared), File › Share… (⌥⌘S), the tab's menu offering Share… in place of its
// Export As / Print / Copy Link, and the ribbon leaving out its own Share in Key. Screenshots of
// each popover in light and dark go to KEY_SHARE_SHOTS (or the run's folder).
const { electron } = require("./lib/launch.cjs");
const { mkdtemp, mkdir, readFile } = require("node:fs/promises");
const { existsSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

(async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "key-share-"));
  const shots = process.env.KEY_SHARE_SHOTS || temp;
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({
    executablePath: process.env.KEY_ELECTRON_EXECUTABLE,
    args: process.env.KEY_ELECTRON_EXECUTABLE ? [] : [path.resolve(__dirname, "..")],
    env: { ...process.env, KEY_SKIP_ONBOARDING: "1", KEY_USER_DATA: path.join(temp, "profile"), KEY_WORKSPACE_PARENT: path.join(temp, "workspaces") },
  });
  const until = async (what, check, tries = 150) => {
    for (let i = 0; i < tries; i++) {
      const value = await check().catch(() => undefined);
      if (value) return value;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw Error(`Timed out: ${what}`);
  };
  let page;
  try {
    page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    const tabs = () => page.evaluate(() => window.key.tabs());
    const clip = () => app.evaluate(({ clipboard }) => clipboard.readText());
    const shared = () => app.evaluate(() => globalThis.__keyTest.shared);
    const popover = page.locator(".kx-share[data-share-ready]");
    const both = async (name) => {
      // The pointer off the popover, so no row shows its hover.
      await page.mouse.move(700, 880);
      for (const theme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme: theme });
        await page.evaluate((theme) => window.key.setAppSettings({ theme }), theme);
        await page.waitForTimeout(350);
        await page.screenshot({ path: path.join(shots, `share-${name}-${theme}.png`) });
      }
      await page.evaluate(() => window.key.setAppSettings({ theme: "system" }));
      await page.emulateMedia({ colorScheme: null });
    };
    /** The focused group's Share button, once it has something to share. */
    const shareButton = () => page.locator(".kx-share-button[data-share-focused]:not(:disabled)");
    const openFromButton = async (kind) => {
      await shareButton().click();
      await popover.waitFor();
      assert.equal(await popover.getAttribute("data-share-kind"), kind);
    };
    const sections = () => popover.locator("h3").allInnerTexts();
    const close = async () => {
      await page.keyboard.press("Escape");
      await popover.waitFor({ state: "detached" });
    };

    // ── A PDF: its file, highlights and reference; Copy link ──
    const pdfFile = path.resolve(__dirname, "../../../../../tests/fixtures/interaction.pdf");
    const info = await call("library_import_file", { path: pdfFile });
    await page.evaluate((s) => window.key.openSource(s), { ...info, documentHash: info.hash, workspaceId: ws.id });
    await until("the PDF tab", async () => (await tabs()).tabs.find((t) => t.views[0]?.kind === "pdf"));
    await until("Share for the PDF", async () => (await shareButton().count()) === 1 && (await shareButton().getAttribute("data-share-view"))?.startsWith("pdf:"));
    await openFromButton("pdf");
    assert.deepEqual(await sections(), ["Send a copy", "Export as", "Copy", "More"]);
    await popover.getByRole("button", { name: /PDF file/ }).waitFor();
    await popover.getByRole("button", { name: /Show in Finder/ }).waitFor();
    await both("pdf");
    // Keyboard: the first action has the focus, arrows move.
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-share-action")), "file");
    await popover.getByRole("button", { name: /^Copy link/ }).click();
    await popover.waitFor({ state: "detached" });
    // A source's link is the public reference page's (docs/citation-links.md), naming it in `k`.
    assert.match(await until("the link on the clipboard", async () => ((await clip()) || "").startsWith("https://") && clip()), /^https:\/\/[^/]+\/r\/[^?]+\?k=[^&]+&/);

    // ── A note: Markdown to the share sheet, through File › Share… (⌥⌘S) ──
    const note = await call("store_note_save", { id: null, sourceId: null, title: "Field notes", body: "# Field notes\n\nThe second visit went well." });
    await page.evaluate(({ id, ws }) => window.key.tabAction("open-content", { section: "note", workspaceId: ws, noteId: id, title: "Field notes" }), { id: note.id, ws: ws.id });
    const noteView = (await until("the note tab", async () => (await tabs()).tabs.find((t) => t.views[0]?.content?.noteId === note.id))).views[0].id;
    await until("Share for the note", async () => (await shareButton().getAttribute("data-share-view")) === noteView);
    const menuShare = () =>
      app.evaluate(({ Menu }) => {
        const file = Menu.getApplicationMenu().items.find((i) => i.label === "File");
        const item = file.submenu.items.find((i) => i.label === "Share…");
        if (!item || item.accelerator !== "Alt+CmdOrCtrl+S") throw Error("No File › Share… (⌥⌘S)");
        item.click();
      });
    await menuShare();
    await popover.waitFor();
    assert.equal(await popover.getAttribute("data-share-kind"), "note");
    assert.deepEqual(await sections(), ["Send a copy", "Export as", "Copy"]);
    await both("note");
    const before = (await shared()).length;
    await popover.getByRole("button", { name: /Markdown file/ }).click();
    const md = await until("the note's Markdown in the share sheet", async () => (await shared()).length > before && (await shared()).at(-1));
    assert.equal(md.filePaths.length, 1);
    assert.match(md.filePaths[0], /Field notes\.md$/);
    assert.match(await readFile(md.filePaths[0], "utf8"), /The second visit went well\./);

    // ── A Word document: no ribbon Share in Key; its PDF to the share sheet ──
    await page.evaluate((id) => window.key.tabAction("open-document", { workspaceId: id }), ws.id);
    const docTab = await until("the document tab", async () => (await tabs()).tabs.find((t) => t.views[0]?.content?.section === "document"));
    const viewId = docTab.views[0].id;
    await page.waitForFunction((id) => !!window.__keyDocx?.[id], viewId, { timeout: 30000 });
    await page.locator("textarea.kdx-input:visible").focus();
    await page.keyboard.type("Share this report");
    await page.waitForTimeout(600);
    await page.locator(".kr-strip-btn:visible").first().waitFor();
    assert.equal(await page.locator(".kr-strip-btn.is-primary:visible").count(), 0, "the ribbon has no Share of its own in Key");
    await until("Share for the document", async () => (await shareButton().getAttribute("data-share-view")) === viewId);
    await openFromButton("document");
    assert.deepEqual(await sections(), ["Send a copy", "Export as", "More"]);
    await popover.getByRole("button", { name: /^PDF…/ }).waitFor();
    // More formats: behind a disclosure, then shown.
    const more = popover.getByRole("button", { name: /More formats/ });
    await more.waitFor();
    await both("document");
    await more.click();
    await popover.getByRole("button", { name: /OpenDocument Text…/ }).waitFor();
    const beforeDoc = (await shared()).length;
    await popover.locator("button[data-share-action='pdf']").click();
    const pdf = await until("the document's PDF in the share sheet", async () => (await shared()).length > beforeDoc && (await shared()).at(-1), 200);
    assert.match(pdf.filePaths[0], /\.pdf$/);
    assert.ok(existsSync(pdf.filePaths[0]), "the PDF copy exists while it is shared");
    assert.equal((await readFile(pdf.filePaths[0])).subarray(0, 5).toString(), "%PDF-");

    // ── The tab's menu: Share… in place of Export As, Print, Copy Link ──
    await page.evaluate(({ tabId }) => window.key.tabAction("tab-context-menu", { tabId, x: 300, y: 20 }), { tabId: docTab.id });
    const menu = await until("the tab's menu", async () => (await app.evaluate(() => globalThis.__keyTest.menus.at(-1)?.labels)) || undefined);
    assert.ok(menu.includes("Share…") && menu.includes("Save As…"), menu.join(", "));
    assert.ok(!menu.includes("Export As") && !menu.includes("Copy Link") && !menu.includes("Print…"), menu.join(", "));
    await app.evaluate(() => globalThis.__keyTest.menus.at(-1).pick("Share…"));
    await popover.waitFor();
    assert.equal(await popover.getAttribute("data-share-kind"), "document");
    await close();

    assert.deepEqual(errors, []);
    console.log(`Share smoke passed (screenshots in ${shots})`);
  } catch (error) {
    if (page) await page.screenshot({ path: path.join(temp, "failure.png") }).catch(() => {});
    console.error(`Share smoke failed; see ${temp}`);
    throw error;
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
