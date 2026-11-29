// Run serially: native windows and focus are shared with other GUI checks.
// The search picker in one column (a window about 800 wide): a click on a result slides to
// its details inside the picker with "Back to search" on top, Esc and ⌘[ slide back with the
// focus on the row it came from, ⌘I opens the highlighted row's details, reduced motion turns
// the slide off; cite mode (⌃⌘C in a note) slides the same way and cites from the details.
// Screenshots of both modes, wide and narrow, light and dark go to KEY_PICKER_SHOTS (or a
// temp folder).
const { electron } = require("./lib/launch.cjs");
const { mkdtemp, mkdir, readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const fixtures = path.resolve(__dirname, "../../../../../crates/key-desktop-host/src/web_search/fixtures");

(async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "key-picker-narrow-"));
  const shots = process.env.KEY_PICKER_SHOTS || temp;
  await mkdir(shots, { recursive: true });
  const noOpenAlex = path.join(temp, "no-openalex");
  await mkdir(noOpenAlex);
  const openalexPage = JSON.parse(await readFile(path.join(fixtures, "openalex-search.json"), "utf8"));
  const s2Page = JSON.parse(await readFile(path.join(fixtures, "s2-search.json"), "utf8"));
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://mock");
    const json = (body) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/works") return json(url.searchParams.get("cursor") === "*" ? openalexPage : { meta: { count: 0, next_cursor: null }, results: [] });
    if (url.pathname === "/graph/v1/paper/search") return json(s2Page);
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const mock = `http://127.0.0.1:${server.address().port}`;

  const app = await electron.launch({
    executablePath: process.env.KEY_ELECTRON_EXECUTABLE,
    args: process.env.KEY_ELECTRON_EXECUTABLE ? [] : [path.resolve(__dirname, "..")],
    env: {
      ...process.env,
      KEY_SKIP_ONBOARDING: "1",
      KEY_USER_DATA: path.join(temp, "profile"),
      KEY_WORKSPACE_PARENT: path.join(temp, "workspaces"),
      KEY_OPENALEX_FIXTURES: noOpenAlex,
      KEY_WEB_OPENALEX_URL: mock,
      KEY_WEB_S2_URL: mock,
    },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const size = async (w, h) => {
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [w, h]);
      await page.waitForFunction((w) => Math.abs(window.outerWidth - w) < 40, w).catch(() => {});
      await page.waitForTimeout(250);
    };
    const theme = async (scheme) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(150);
    };
    // Settled: the window's own open animation and the slide are over.
    const shot = async (name) => {
      await page.waitForTimeout(450);
      await page.screenshot({ path: path.join(shots, `${name}.png`) });
    };
    await size(1440, 900);
    await theme("light");
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    const command = (name) => app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows()[0].webContents.send("command", name), name);

    await call("store_create", { source: { kind: "reference", itemType: "article-journal", title: "Interaction budgets in trials", creators: [{ family: "Doe", given: "Ann", role: "author" }], year: 2022, containerTitle: "Trials", abstract: "We study how interaction budgets are spent across randomised trials, and what that means for power." } });
    await call("store_create", { source: { kind: "reference", itemType: "book", title: "Interaction effects revisited", creators: [{ family: "Lee", given: "Kim", role: "author" }], year: 2018, publisher: "Elsewhere Press" } });
    await call("store_note_save", { id: null, sourceId: null, title: "Interaction notes", body: "Interaction effects need a second look." });

    // ── Search mode, wide: details beside the results.
    await command("search");
    const picker = page.locator(".kx-picker");
    const field = picker.getByRole("combobox");
    await field.waitFor();
    await page.keyboard.type("Interaction");
    await picker.locator('.kx-spot-group[data-group="source"] .kx-spot-row', { hasText: "Interaction budgets in trials" }).waitFor();
    await picker.locator(".kx-spot-preview .kx-item-head").waitFor();
    assert.equal(await picker.locator(".kx-picker-detail").count(), 0, "no slide when wide");
    await shot("search-wide-light");
    await theme("dark");
    await shot("search-wide-dark");
    await field.press("Tab");
    await picker.locator('.kx-spot-group[data-group="web"] .kx-spot-row--web').first().waitFor();
    await shot("search-wide-online-dark");
    await theme("light");
    await shot("search-wide-online-light");
    await picker.getByRole("tab", { name: "Library" }).click();

    // ── Narrow: one column; a click slides to the details.
    await size(800, 760);
    assert.equal(await picker.getAttribute("data-wide"), null, "one column at 800");
    assert.equal(await picker.locator(".kx-spot-preview").count(), 0, "no details beside the results");
    const stage = picker.locator(".kx-picker-stage");
    await shot("search-narrow-light");
    const rows = picker.locator(".kx-spot-row--item");
    const second = rows.nth(1);
    const secondIndex = await second.getAttribute("data-row");
    await second.locator(".kx-found-open").click();
    await picker.locator(".kx-picker-stage[data-detail]").waitFor();
    const detail = picker.locator(".kx-picker-detail");
    await detail.locator(".kx-item-head").waitFor();
    await page.waitForFunction(() => document.activeElement?.classList.contains("kx-picker-back-button"));
    // The slide is animated (and over): the track moved one pane to the left.
    const track = await picker.locator(".kx-picker-track").evaluate((el) => ({ duration: getComputedStyle(el).transitionDuration, x: new DOMMatrix(getComputedStyle(el).transform).m41, w: el.getBoundingClientRect().width }));
    assert.notEqual(track.duration, "0s", "the slide is animated");
    await page.waitForFunction(() => {
      const t = document.querySelector(".kx-picker-track");
      return t && Math.abs(new DOMMatrix(getComputedStyle(t).transform).m41 + t.getBoundingClientRect().width) < 2;
    });
    assert.equal(await picker.locator(".kx-picker-main").getAttribute("inert"), "", "the results are inert behind the details");
    await detail.getByRole("button", { name: /Open/ }).first().waitFor();
    await shot("search-narrow-detail-light");
    await theme("dark");
    await shot("search-narrow-detail-dark");
    await theme("light");
    // Esc slides back, the picker stays, and the row it came from has the focus.
    await page.keyboard.press("Escape");
    await picker.locator(".kx-picker-stage:not([data-detail])").waitFor();
    assert.equal(await picker.count(), 1, "Esc went back, not away");
    await page.waitForFunction((i) => document.activeElement?.getAttribute("data-row") === i, secondIndex);
    // ↓ from the row moves on; ⌘I opens the highlighted row; ⌘[ comes back.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Meta+i");
    await picker.locator(".kx-picker-stage[data-detail]").waitFor();
    await page.waitForFunction(() => document.activeElement?.classList.contains("kx-picker-back-button"));
    await page.keyboard.press("Meta+BracketLeft");
    await picker.locator(".kx-picker-stage:not([data-detail])").waitFor();
    // Reduced motion: no slide, straight there.
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await picker.locator(".kx-picker-track").evaluate((el) => getComputedStyle(el).transitionDuration), "0s", "no slide with reduced motion");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await theme("dark");
    await shot("search-narrow-dark");
    await theme("light");
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "detached" });

    // ── Cite mode (⌃⌘C in a note): the same picker with the citation under it.
    await size(1440, 900);
    const note = await call("store_note_save", { id: null, sourceId: null, title: "Draft", body: "Budgets matter." });
    await page.evaluate(({ id, noteId }) => window.key.tabAction("open-content", { section: "note", workspaceId: id, noteId, title: "Draft" }), { id: ws.id, noteId: note.id });
    const editor = page.locator(".kx-note-page .ProseMirror").last();
    await editor.waitFor();
    await editor.locator("p").first().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" ");
    await page.keyboard.press("Control+Meta+c");
    const finder = page.getByRole("dialog", { name: "Insert citation" });
    await finder.waitFor();
    const search = finder.getByRole("combobox", { name: "Search the library" });
    await search.fill("budgets p. 4");
    await finder.getByRole("option", { name: /Interaction budgets in trials/ }).waitFor();
    await finder.getByText("Cites p. 4").waitFor();
    await finder.locator(".kx-spot-preview .kx-item-head").waitFor();
    await shot("cite-wide-light");
    await theme("dark");
    await shot("cite-wide-dark");
    await theme("light");
    await size(800, 760);
    await finder.getByRole("option", { name: /Interaction budgets in trials/ }).click();
    await finder.locator(".kx-picker-stage[data-detail]").waitFor();
    await finder.locator(".kx-picker-detail .kx-item-head").waitFor();
    await shot("cite-narrow-detail-light");
    await theme("dark");
    await shot("cite-narrow-detail-dark");
    await theme("light");
    // From the details: Add to citation (the query's page with it), back, Insert.
    await finder.locator(".kx-picker-detail").getByRole("button", { name: "Add to citation" }).click();
    await finder.getByRole("button", { name: /^Interaction budgets in trials, p\. 4/ }).waitFor();
    await page.keyboard.press("Escape");
    await finder.locator(".kx-picker-stage:not([data-detail])").waitFor();
    assert.equal(await finder.count(), 1, "Esc in the details only went back");
    await shot("cite-narrow-light");
    await finder.getByRole("button", { name: "Insert", exact: true }).click();
    await finder.waitFor({ state: "detached" });
    await editor.locator("a", { hasText: /Doe/ }).waitFor();

    assert.deepEqual(errors, []);
    console.log(`smoke-picker-narrow ok — screenshots in ${shots}`);
  } finally {
    await app.close();
    server.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
