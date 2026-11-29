// smoke-timeout: 240
// The office editors' status items in Key's one window bar (status-bar.tsx useStatusSlot,
// office-kit HostIntegration.statusBar): a document tab draws no bar of its own; its page and
// word count follow the shell's workspace and Zotero items, its view buttons and zoom close the
// right side; the word count follows typing, the view buttons and zoom act on the editor and
// show it; right-click customizes; a narrow window hides the least important cells and nothing
// spills; a deck's tab shows its slide instead, switching back swaps the document's in again,
// and a library view shows none. Screenshots (light, dark, 1440 and 1024 wide) go to
// KEY_SHOTS_DIR when it is set. Needs key-office-host: npm run build:backend.
const { electron } = require("./lib/launch.cjs");
const { writePptx } = require("./lib/pptx.cjs");
const { execFileSync } = require("node:child_process");
const { existsSync, mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

function writeDocx(file) {
  const dir = mkdtempSync(path.join(tmpdir(), "key-docx-src-"));
  const put = (name, text) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  };
  put("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  put("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  put("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve"></w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`);
  execFileSync("zip", ["-q", "-X", "-r", file, "[Content_Types].xml", "_rels", "word"], { cwd: dir });
}

(async () => {
  const root = path.resolve(__dirname, "../../../../..");
  const host = process.env.KEY_OFFICE_HOST_EXECUTABLE ?? path.join(root, "apps/key/src-tauri/target/debug/key-office-host");
  if (!existsSync(host)) throw Error(`key-office-host is not built (${host}); run npm run build:backend`);
  const temp = mkdtempSync(path.join(tmpdir(), "key-status-"));
  const shots = process.env.KEY_SHOTS_DIR;
  if (shots) mkdirSync(shots, { recursive: true });
  const docFile = path.join(temp, "Essay.docx");
  writeDocx(docFile);
  const deckFile = path.join(temp, "Talk.pptx");
  writePptx(deckFile, [
    { title: "Malaria in Kenya", body: ["Bed nets cut cases in children."] },
    { title: "Methods", body: ["We sampled villages along the coast."] },
    { title: "Results", body: ["Cases fell by a third."] },
  ]);
  const app = await electron.launch({
    args: [path.resolve(__dirname, "..")],
    env: { ...process.env, KEY_OFFICE_HOST_EXECUTABLE: host, KEY_SKIP_ONBOARDING: "1", KEY_OPENALEX_ENABLED: "0", KEY_USER_DATA: path.join(temp, "profile"), KEY_WORKSPACE_PARENT: path.join(temp, "workspaces") },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const size = (width) => app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 860), width);
    await size(1440);
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const bar = page.locator("footer.kx-status-bar");
    const cell = (key) => bar.locator(`[data-status-item="office:${key}"]`);
    const shoot = async (name) => {
      await page.waitForTimeout(250);
      if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) });
    };
    const themed = async (theme, fn) => {
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      try {
        await fn();
      } finally {
        await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
      }
    };
    const tabs = () => page.evaluate(() => window.key.tabs());
    const viewOf = async (title) => (await tabs()).tabs.find((t) => t.title.replace(/ •$/, "") === title)?.views[0]?.id;

    // A document: its items are in the window's bar, and it draws no bar of its own.
    await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id }), { path: docFile, id: ws.id });
    await page.waitForFunction(() => window.key.tabs().then((t) => t.tabs.some((x) => x.views[0]?.kind === "document")));
    const docView = await viewOf("Essay.docx");
    await page.waitForFunction((id) => !!window.__keyDocx?.[id], docView, { timeout: 30000 });
    await page.locator("[data-testid=kdx-document] canvas").first().waitFor();
    await cell("page").filter({ hasText: "Page 1 of 1" }).waitFor();
    assert.equal(await page.locator(".kr-status").count(), 0, "the editor draws no bar of its own");
    assert.equal(await page.locator(".kdx-editor-status").evaluate((el) => el.childElementCount), 0);
    // Shell first, then the document's; the view's at the right end.
    const order = await bar.evaluate((el) => [...el.querySelectorAll("[data-status-item]")].filter((n) => !n.hidden && n.offsetWidth).map((n) => n.dataset.statusItem));
    assert.ok(order.indexOf("workspace") < order.indexOf("office:page"), order.join());
    assert.ok(order.indexOf("zotero") < order.indexOf("office:page"), order.join());
    assert.ok(order.indexOf("office:words") < order.indexOf("office:views"), order.join());
    assert.equal(order.at(-1), "office:zoomPct", order.join());
    const zoomBox = await cell("zoom").boundingBox();
    const barBox = await bar.boundingBox();
    assert.ok(zoomBox.x > barBox.x + barBox.width / 2, "the zoom slider is on the right");

    // The word count follows the typing.
    await page.locator("textarea.kdx-input").focus();
    await page.keyboard.type("Attention shapes how fast adults read ");
    await cell("words").filter({ hasText: /^6 words$/ }).waitFor();
    // The view buttons and the zoom act on the editor and stay with the document's focus.
    const editor = (fn) => page.evaluate(({ fn, id }) => new Function("editor", `return (${fn})(editor)`)(window.__keyDocx[id]), { fn: fn.toString(), id: docView });
    await cell("views").getByRole("button", { name: "Web Layout" }).click();
    await page.waitForFunction((id) => window.__keyDocx[id].state.view.mode === "web", docView);
    assert.equal(await cell("views").getByRole("button", { name: "Web Layout" }).getAttribute("aria-pressed"), "true");
    assert.equal(await page.evaluate(() => document.activeElement?.className), "kdx-input", "the bar keeps the focus in the document");
    await cell("views").getByRole("button", { name: "Print Layout" }).click();
    await page.waitForFunction((id) => window.__keyDocx[id].state.view.mode === "print", docView);
    const zoom = await editor((e) => Math.round(e.state.view.zoom * 100));
    await cell("zoom").getByRole("button", { name: "Zoom In" }).click();
    await cell("zoomPct").filter({ hasText: `${zoom + 10}%` }).waitFor();
    await cell("zoom").getByRole("button", { name: "Zoom Out" }).click();
    await cell("zoomPct").filter({ hasText: `${zoom}%` }).waitFor();
    // Track Changes from the bar.
    await cell("track").getByRole("button").click();
    await cell("track").filter({ hasText: "Track Changes: On" }).waitFor();
    await shoot("docx-1440-light");
    await themed("dark", () => shoot("docx-1440-dark"));
    // Right-click: Customize Status Bar, as in the editor's own bar.
    await cell("words").click({ button: "right" });
    const menu = page.getByRole("dialog", { name: "Status Bar" });
    await menu.waitFor();
    await menu.getByText("Word Count", { exact: true }).click();
    await page.keyboard.press("Escape");
    await cell("words").waitFor({ state: "detached" });
    await cell("page").click({ button: "right" });
    await menu.getByText("Word Count", { exact: true }).click();
    await page.keyboard.press("Escape");
    await cell("words").waitFor();
    await cell("track").getByRole("button").click();
    await cell("track").filter({ hasText: "Track Changes: Off" }).waitFor();

    // A narrow window: the least important cells go, the page and the zoom stay, nothing spills.
    await size(1024);
    await page.waitForFunction(() => innerWidth <= 1024);
    await page.waitForTimeout(300);
    const fit = () =>
      bar.evaluate((el) => ({
        spill: [...el.querySelectorAll(".kx-status-side")].some((side) => side.scrollWidth > side.clientWidth + 1),
        hidden: [...el.querySelectorAll("[data-status-item^='office:']")].filter((n) => n.hidden).map((n) => n.dataset.statusItem),
      }));
    const narrow = await fit();
    assert.equal(narrow.spill, false, "nothing spills at 1024");
    assert.ok(await cell("page").isVisible());
    assert.ok(await cell("zoomPct").isVisible());
    await shoot("docx-1024-light");
    await themed("dark", () => shoot("docx-1024-dark"));
    await size(760);
    await page.waitForTimeout(400);
    const tiny = await fit();
    assert.equal(tiny.spill, false, "nothing spills at 760");
    assert.ok(tiny.hidden.length > narrow.hidden.length, `more cells hidden when narrower (${tiny.hidden})`);
    assert.ok(await cell("page").isVisible());
    await size(1440);
    await page.waitForTimeout(400);
    assert.equal((await fit()).hidden.length, 0, "all cells back at 1440");

    // A deck: its slide instead of the document's page.
    await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id }), { path: deckFile, id: ws.id });
    await page.waitForFunction(() => window.key.tabs().then((t) => t.tabs.some((x) => x.title.startsWith("Talk.pptx"))));
    const deckView = await viewOf("Talk.pptx");
    await page.waitForFunction((id) => !!window.__keyDeck?.[id], deckView, { timeout: 30000 });
    await cell("slide").filter({ hasText: "Slide 1 of 3" }).waitFor();
    assert.equal(await cell("page").count(), 0);
    assert.equal(await page.locator(".kr-status").count(), 0);
    await cell("views").getByRole("button", { name: "Slide Sorter" }).click();
    await page.locator(".kpx-editor[data-mode=sorter]").waitFor();
    await cell("views").getByRole("button", { name: "Normal" }).click();
    await page.locator(".kpx-editor[data-mode=normal]").waitFor();
    await shoot("pptx-1440-light");
    await themed("dark", () => shoot("pptx-1440-dark"));
    await size(1024);
    await page.waitForTimeout(400);
    assert.equal((await fit()).spill, false, "nothing spills for a deck at 1024");
    await shoot("pptx-1024-light");
    await themed("dark", () => shoot("pptx-1024-dark"));
    await size(1440);

    // Back to the document: its items swap in again, live as before.
    await page.evaluate((id) => window.key.tabAction("focus", { viewId: id }), docView);
    await cell("page").filter({ hasText: "Page 1 of 1" }).waitFor();
    assert.equal(await cell("slide").count(), 0);
    await cell("words").filter({ hasText: /^6 words$/ }).waitFor();

    // The library: no document items.
    await page.evaluate((id) => window.key.tabAction("open-content", { section: "sources", workspaceId: id }), ws.id);
    await page.waitForFunction(() => !document.querySelector("footer.kx-status-bar [data-status-item^='office:']"));
    await bar.locator('[data-status-item="workspace"]').waitFor();
    await shoot("library-1440-light");

    assert.deepEqual(errors, []);
    console.log("office status bar smoke passed");
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
