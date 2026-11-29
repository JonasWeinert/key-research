// smoke-timeout: 420
// Decks as part of Key: a PowerPoint deck in a linked folder is indexed by slide (title, body,
// speaker notes; key-office-host --extract) and found by search; the hit opens the deck in a
// tab of its own at that slide, with its slides drawn by the host; a title edited through the
// host (`slide.setTitle`) saves itself into the file (no Save, no prompt) and is found by
// search once the writing paused; a note links a slide from the [[ picker, the deck lists the
// note as a backlink, and following the link shows that slide; the library's thumbnail of a
// deck is the host's drawing of its first slide; and a new presentation saves itself into the
// workspace's Documents folder, named after its title.
// Needs the hosts built: npm run build:backend.
const { electron } = require("./lib/launch.cjs");
const { writePptx, slideTexts } = require("./lib/pptx.cjs");
const { existsSync, mkdtempSync, mkdirSync, readdirSync, utimesSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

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
  const temp = mkdtempSync(path.join(tmpdir(), "key-pptx-"));
  // A folder of the person's, outside the workspace, with a talk in it.
  const talks = path.join(temp, "Talks");
  mkdirSync(talks);
  const deckFile = path.join(talks, "Talk.pptx");
  writePptx(deckFile, [
    { title: "Malaria in Kenya", body: ["Bed nets cut cases in children."], notes: ["Mention the kingfisher survey here."] },
    { title: "Methods", body: ["We sampled zebrafinch villages along the coast."] },
    { title: "Results", body: ["Cases fell by a third."] },
  ]);
  // Written a while ago (a deck being edited waits until the writing pauses).
  const past = new Date(Date.now() - 60_000);
  utimesSync(deckFile, past, past);

  const app = await electron.launch({
    args: [path.resolve(__dirname, "..")],
    env: { ...process.env, KEY_OFFICE_HOST_EXECUTABLE: host, KEY_SKIP_ONBOARDING: "1", KEY_OPENALEX_ENABLED: "0", KEY_USER_DATA: path.join(temp, "profile"), KEY_WORKSPACE_PARENT: path.join(temp, "workspaces") },
  });
  const shot = (page, name) => page.screenshot({ path: path.join(temp, `${name}.png`) });
  let page;
  try {
    page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && console.error(`[renderer] ${m.text()}`));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 920));
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    const tabs = () => page.evaluate(() => window.key.tabs().then((t) => t.tabs));
    const deckTab = async (name) => (await tabs()).find((t) => t.views[0]?.kind === "presentation" && (!name || t.title.replace(/ •$/, "") === name));
    /** Runs `fn(editor, arg)` with a deck tab's editor (renderer/office/DocumentPane exposes it). */
    const deckOf = (id) => (fn, arg) => page.evaluate(({ fn, id, arg }) => new Function("editor", "arg", `return (${fn})(editor, arg)`)(window.__keyDeck[id], arg), { fn: fn.toString(), id, arg });

    // The folder is linked and indexed: the deck is a linked file, read slide by slide.
    const folder = await call("store_linked_link", { path: talks });
    await call("store_linked_set", { id: folder.id, indexed: true });
    const file = await until("the deck in the manifest", () => call("store_document_file", { path: deckFile }));
    assert.equal(file.kind, "document");
    const hit = await until(
      "the slide's text in search",
      async () => (await call("store_find", { text: "zebrafinch", limit: 8 })).text.find((f) => f.kind === "file" && f.id === file.id),
      60000,
    );
    assert.match(hit.anchor, /^slide:/, "a hit names its slide");
    assert.match(hit.where, /Talk\.pptx › Methods/);
    // Speaker notes are found too, at their slide.
    const notesHit = await until("the notes in search", async () => (await call("store_find", { text: "kingfisher", limit: 8 })).text.find((f) => f.kind === "file" && f.id === file.id));
    assert.notEqual(notesHit.anchor, hit.anchor);

    // The hit opens the deck in a tab of its own, at the slide; the host draws its slides.
    await page.evaluate(({ path, id, anchor }) => window.key.tabAction("open-document", { path, workspaceId: id, anchor }), { path: deckFile, id: ws.id, anchor: hit.anchor });
    const viewId = (await until("the deck's tab", () => deckTab("Talk.pptx"))).views[0].id;
    await page.waitForFunction((id) => !!window.__keyDeck?.[id], viewId, { timeout: 30000 });
    const deck = deckOf(viewId);
    assert.equal(await deck((e) => e.deck.slides.length), 3);
    await until("the hit's slide shown", async () => (await deck((e) => e.deck.current)) === 1);
    // The slide on the canvas and the rail's thumbnails, drawn by the host.
    await page.locator("[data-testid=kpx-slide]:visible .kdx-tile").first().waitFor();
    await page.locator(".kpx-rail:visible .kpx-thumb-img").nth(2).waitFor();
    await until("the tab to know its file", async () => (await deckTab("Talk.pptx")).views[0].content?.fileId === file.id);
    await shot(page, "1-deck");

    // A title edited through the host saves itself: no Save, no unsaved mark left.
    await deck((e) => e.run("slide.setTitle", { index: 0, text: "Malaria in East Africa" }));
    assert.equal(await deck((e) => e.state.dirty), true);
    await until("the autosave on disk", async () => slideTexts(deckFile)[0].includes("Malaria in East Africa"), 30000);
    await until("the tab to be saved", async () => !(await deckTab("Talk.pptx")).title.endsWith("•"));
    assert.equal(await deck((e) => e.state.dirty), false);
    // The slides keep their ids through the save (links stay good).
    const keys = await deck((e) => e.deck.slides.map((s) => s.key ?? null));
    // Read again once the writing paused: the [[ picker offers the slide by its new title.
    const retitled = await until(
      "the new title indexed",
      async () => (await call("store_link_targets", { text: "East Africa", kinds: ["file"], limit: 8 })).find((t) => t.id === file.id),
      120000,
    );
    assert.equal(retitled.anchor, notesHit.anchor, "the slide keeps its anchor");

    // A note links a slide from the [[ picker; the deck lists the note as a backlink.
    const sidebar = page.locator(".key-sidebar");
    await sidebar.getByRole("button", { name: "Create item" }).click();
    await sidebar.locator(".key-create-menu").getByRole("button", { name: "New note", exact: true }).click();
    await page.locator(".kx-note-title:visible").fill("Talk prep");
    await page.locator(".kx-note-page .ProseMirror:visible").click();
    await page.waitForFunction(() => document.activeElement?.closest(".kx-note-page"));
    await page.keyboard.type("See [[Results");
    const option = page.locator(".ne-menu-item", { hasText: "Talk.pptx" }).filter({ hasText: "Results" }).first();
    await option.waitFor();
    await shot(page, "2-picker");
    await option.click();
    const link = page.locator(`.kx-note-page:visible a[href^='key://file/${file.id}#slide%3A']`);
    await link.waitFor();
    const backlink = await until("the backlink", async () => (await call("store_links", { kind: "file", id: file.id })).backlinks[0]);
    assert.equal(backlink.from.title, "Talk prep");
    assert.match(backlink.to.anchor, /^slide:/);
    assert.equal(backlink.to.anchorLabel, "Results");
    if (keys[2]) assert.equal(backlink.to.anchor, `slide:${keys[2]}`, "the link names the slide's own id");

    // Following the link shows that slide in the deck's tab.
    await deck((e) => e.revealSlide(0));
    await page.evaluate(({ path, id, anchor }) => window.key.tabAction("open-document", { path, workspaceId: id, anchor }), { path: deckFile, id: ws.id, anchor: backlink.to.anchor });
    await until("the linked slide shown", async () => (await deck((e) => e.deck.current)) === 2);

    // The library's thumbnail of a deck: its first slide, drawn by the host.
    const thumb = await page.evaluate((p) => window.key.thumbnail(p, 200), deckFile);
    assert.match(thumb ?? "", /^data:image\/png;base64,/);

    // A new presentation saves itself into the Documents folder, named after its title.
    await page.evaluate((id) => window.key.tabAction("open-document", { workspaceId: id, format: "pptx" }), ws.id);
    const fresh = await until("the new presentation's tab", async () => (await tabs()).find((t) => t.views[0]?.kind === "presentation" && t.views[0].id !== viewId));
    const freshId = fresh.views[0].id;
    await page.waitForFunction((id) => !!window.__keyDeck?.[id], freshId, { timeout: 30000 });
    const freshDeck = deckOf(freshId);
    assert.ok((await freshDeck((e) => e.deck.slides.length)) >= 1);
    await freshDeck((e) => e.run("slide.setTitle", { index: 0, text: "Field trip plan" }));
    const documents = await call("store_documents_folder");
    const saved = path.join(documents.path, "Field trip plan.pptx");
    await until("the new presentation in Documents", async () => existsSync(saved) && slideTexts(saved)[0]?.includes("Field trip plan"), 30000);
    await until("its tab to follow the file", async () => (await deckTab("Field trip plan.pptx"))?.views[0].id === freshId);
    assert.deepEqual(readdirSync(documents.path).filter((n) => n.endsWith(".pptx")), ["Field trip plan.pptx"]);
    await shot(page, "3-new");

    // Decks are viewers like PDFs and documents: a third deck puts the least recently used one
    // away (its tiles are dropped; it draws again when shown).
    const spare = path.join(temp, "Spare.pptx");
    writePptx(spare, [{ title: "Spare", body: ["Nothing here."] }]);
    await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id }), { path: spare, id: ws.id });
    const spareId = (await until("the third deck's tab", () => deckTab("Spare.pptx"))).views[0].id;
    await page.waitForFunction((id) => !!window.__keyDeck?.[id], spareId, { timeout: 30000 });
    await until("the first deck put away", async () => (await deckTab("Talk.pptx")).views[0].suspended === true);
    await page.evaluate((id) => window.key.tabAction("close-view", { viewId: id }), spareId);
    // Shown again, it is warm and draws its slide.
    await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id }), { path: deckFile, id: ws.id });
    await until("the first deck warm again", async () => !(await deckTab("Talk.pptx")).views[0].suspended);
    await page.locator("[data-testid=kpx-slide]:visible .kdx-tile").first().waitFor();

    // Closing saves what is left, without asking.
    await page.evaluate((id) => window.key.tabAction("close-view", { viewId: id }), freshId);
    await page.evaluate((id) => window.key.tabAction("close-view", { viewId: id }), viewId);
    await until("the deck tabs to close", async () => !(await deckTab()));

    assert.deepEqual(errors, []);
    console.log("pptx smoke passed");
  } catch (error) {
    if (page) await shot(page, "failure").catch(() => undefined);
    console.error(`screenshots: ${temp}`);
    throw error;
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
