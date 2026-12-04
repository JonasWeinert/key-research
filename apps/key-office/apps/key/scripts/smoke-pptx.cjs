// smoke-timeout: 420
// Decks as part of Key: a PowerPoint deck in a linked folder is indexed by slide (title, body,
// speaker notes; key-office-host --extract) and found by search; the hit opens the deck in a
// tab of its own at that slide, with its slides drawn by the host; a title edited through the
// host (`slide.setTitle`) saves itself into the file (no Save, no prompt) and is found by
// search once the writing paused; a note links a slide from the [[ picker, the deck lists the
// note as a backlink, and following the link shows that slide; the library's thumbnail of a
// deck is the host's drawing of its first slide; and a new presentation saves itself into the
// workspace's Documents folder, named after its title. Citations on slides are a document's:
// ⌃⌘C in a slide's text opens Key's finder, key-cite formats the citation, a click on it shows
// the readers' card, `@` in the notes cites there too, the Citations pane lists the deck's
// citations by slide, and Bibliography puts the references on a slide of their own. The slide
// show runs in its own windows (hidden in test mode): the show and the presenter view, moving
// next and back, ending at the slide it was on. The deck prints its slides, notes pages and
// handouts and exports as a PDF through Key's menus; the inspector shows its Info; the office
// actions list and run on the deck, and the editor follows an edit made through one. Quitting
// right after typing saves the last words, in a deck's notes and in the slide of a deck in
// front, and ends the engine cleanly.
// Needs the hosts built: npm run build:backend.
const { electron } = require("./lib/launch.cjs");
const { writePptx, slideTexts } = require("./lib/pptx.cjs");
const { execFileSync } = require("node:child_process");
const { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, utimesSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { checkProofing } = require("./lib/proofing.cjs");
const assert = require("node:assert/strict");

/** A deck's speaker notes as saved, slide by slide. */
function notesTexts(file) {
  const names = execFileSync("unzip", ["-Z1", file], { encoding: "utf8" })
    .split("\n")
    .filter((n) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n));
  return names.map((n) => [...execFileSync("unzip", ["-p", file, n], { encoding: "utf8" }).matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join(" "));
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
  let closed = false;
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

    // ── Citations on slides ──
    await call("store_create", { source: { kind: "reference", itemType: "article", title: "Bed nets and childhood malaria", creators: [{ family: "Doe", given: "Jane", role: "author" }], year: 2020, containerTitle: "The Lancet", abstract: "Insecticide-treated nets halve malaria in children." } });
    await deck((e) => e.revealSlide(0));
    await until("the first slide shown", async () => (await deck((e) => e.deck.current)) === 0);
    // The insertion point at the end of the slide's body text.
    await deck(async (e) => {
      const r = await e.client.run("query", { doc: e.state.doc, name: "slide.inspect", params: { index: 0 } });
      const body = r.shapes.find((sh) => JSON.stringify(sh).includes("Bed nets")) ?? r.shapes.find((sh) => sh.placeholder === "body");
      await e.run("text.edit", { id: body.id, end: true });
      e.focus();
    });
    await until("the caret in the text", async () => !!(await deck((e) => e.state.selection.caret)));
    await page.keyboard.press("Control+Meta+c");
    const finder = page.getByRole("dialog", { name: "Insert citation" });
    await finder.waitFor();
    const search = finder.getByRole("combobox", { name: "Search the library" });
    await search.fill("Bed nets");
    await finder.getByRole("option", { name: /Bed nets and childhood malaria/ }).click();
    await finder.getByRole("button", { name: /^Bed nets and childhood malaria/ }).waitFor();
    await finder.getByRole("button", { name: "Insert", exact: true }).click();
    await finder.waitFor({ state: "detached" });
    const cited = await until("the citation formatted on the slide", async () => (await deck((e) => e.client.run("cite.list", { doc: e.state.doc }))).find((c) => /Doe/.test(c.text) && !c.notes));
    assert.equal(cited.slide, 0);
    assert.match(cited.href, /^https:\/\/[^/]+\/r\/[^?]+\?k=[^&]+&w=[^&]+&m=[^&]+&cite=/, "the public reference page's link (docs/citation-links.md)");
    assert.ok(cited.where, "a citation on a slide has its place");
    await shot(page, "4-cited");
    // A click on it: the readers' card over it, with Edit and Open.
    const at = await deck(async (e, id) => {
      const c = (await e.client.run("cite.list", { doc: e.state.doc })).find((x) => x.id === id);
      const b = e.toClient(c.where);
      return { x: b.left + Math.min(10, b.width / 2), y: b.top + b.height / 2 };
    }, cited.id);
    await page.mouse.click(at.x, at.y);
    const card = page.locator(".kx-docx-work-card");
    await card.getByRole("button", { name: "Edit" }).waitFor();
    await card.getByText("Insecticide-treated nets halve malaria in children.").waitFor();
    await shot(page, "5-card");
    await page.keyboard.press("Escape");
    // `@` in the speaker notes: Key's finder, and the citation in the notes.
    const notes = page.locator(".kpx-notes-text:visible");
    await notes.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" @");
    // As in a slide's text: `@` suggests sources as it is typed; picking one cites it.
    await page.getByText("Open finder…").waitFor();
    await page.keyboard.type("Bed nets");
    await page.getByText("Bed nets and childhood malaria", { exact: true }).last().click();
    const inNotes = await until("the citation in the notes", async () => (await deck((e) => e.client.run("cite.list", { doc: e.state.doc }))).find((c) => c.notes && /Doe/.test(c.text)));
    assert.equal(inNotes.slide, 0);
    // The notes are the host's text story: their text comes back in the deck's patches.
    await until("the notes pane to show it", async () => /kingfisher survey here\.\s*\(Doe/.test((await deck((e) => e.deck.notes)) ?? ""));
    // Typing on in the notes keeps the citation a citation.
    await page.keyboard.press("End");
    await page.keyboard.type(" Thanks.");
    await page.locator("[data-testid=kpx-slide]").click({ position: { x: 4, y: 4 } });
    await until("the notes written", async () => (await deck((e) => e.client.run("query.text", { doc: e.state.doc }))).sections[0].notes.join("\n").includes("Thanks."));
    assert.ok((await deck((e) => e.client.run("cite.list", { doc: e.state.doc }))).some((c) => c.notes), "the notes' citation keeps its link");
    // The Citations pane: the work, and its citations by slide.
    await deck((e) => e.run("ui.cite.pane", { show: true }));
    const refs = page.locator(".kx-docx-refs");
    await refs.locator(".key-ref-list li", { hasText: "Bed nets and childhood malaria" }).getByRole("button", { name: "In library" }).waitFor();
    await refs.getByRole("tab", { name: /In text/ }).click();
    await refs.locator(".key-ref-list li", { hasText: "slide 1 · notes" }).waitFor();
    await refs.locator(".key-ref-list li", { hasText: "slide 1" }).first().waitFor();
    await refs.getByRole("tab", { name: /References/ }).click();
    await deck((e) => e.run("ui.cite.pane", { show: false }));
    // Bibliography: the references on a slide of their own at the end.
    await deck((e) => e.run("ui.cite.bibliography"));
    await until("the bibliography slide", async () => {
      const text = await deck((e) => e.client.run("query.text", { doc: e.state.doc }));
      const last = text.sections[text.sections.length - 1];
      return text.sections.length === 4 && last.heading === "References" && last.paragraphs.some((p) => /Doe/.test(p) && /Bed nets and childhood malaria/.test(p));
    });
    await shot(page, "6-bibliography");

    // ── Proofing as the document editor has it (scripts/lib/proofing.cjs) ──
    await checkProofing({ app, page, editor: deck, focus: () => page.locator("[data-testid=kpx-slide]:visible").click({ position: { x: 4, y: 4 } }), word: "Zebrafinch" });
    await deck((e) => e.run("text.exit").catch(() => undefined));

    // ── The slide show and the presenter view ──
    const showPages = () => app.windows().filter((w) => w.url().includes("#view/show"));
    await page.evaluate((id) => window.key.tabAction("start-show", { viewId: id, from: 0, presenter: true }), viewId);
    await until("the show's windows", async () => showPages().length === 2 || undefined);
    const [audience, presenter] = await until("the audience window", async () => {
      const pages = showPages();
      for (const p of pages) if (await p.evaluate(() => !!window.__keyShow).catch(() => false)) return [p, pages.find((x) => x !== p)];
    });
    const show = (fn, arg) => audience.evaluate(({ fn, arg }) => new Function("show", "arg", `return (${fn})(show, arg)`)(window.__keyShow, arg), { fn: fn.toString(), arg });
    await until("the first slide drawn", async () => (await show((s) => s.state())).drawn > 0);
    assert.equal((await show((s) => s.state())).slide, 0);
    assert.equal((await show((s) => s.state())).effects, true, "the host's show runs it (transitions and animations)");
    await presenter.getByText("Slide 1 of 4").waitFor();
    await presenter.getByText(/kingfisher survey/).waitFor();
    await show((s) => s.next());
    await until("the next slide", async () => (await show((s) => s.state())).slide === 1);
    await presenter.getByText("Slide 2 of 4").waitFor();
    // The presenter view drives the show too.
    await presenter.getByRole("button", { name: "Next", exact: true }).click();
    await until("the slide after", async () => (await show((s) => s.state())).slide === 2);
    await show((s) => s.prev());
    await until("back a slide", async () => (await show((s) => s.state())).slide === 1);
    await audience.screenshot({ path: path.join(temp, "7-show.png") }).catch(() => undefined);
    await presenter.screenshot({ path: path.join(temp, "8-presenter.png") }).catch(() => undefined);
    // Ending closes the window (the call has no answer to wait for).
    await show((s) => void s.end());
    await until("the show's windows to close", async () => showPages().length === 0 || undefined);
    assert.deepEqual(await app.evaluate(() => globalThis.__keyShows()), []);
    await until("the deck at the slide the show ended on", async () => (await deck((e) => e.deck.current)) === 1);

    // ── Print and export through Key's menus; the inspector's Info ──
    const printed = () => app.evaluate(() => globalThis.__keyTest.printed);
    for (const layout of [{ layout: "slides" }, { layout: "notes" }, { layout: "handouts", perPage: 3 }]) {
      const before = (await printed()).length;
      assert.deepEqual(await page.evaluate(({ id, layout }) => window.key.tabAction("print-document", { viewId: id, ...layout }), { id: viewId, layout }), { printed: true });
      const job = (await printed())[before];
      assert.ok(job && existsSync(job.output), `printed ${layout.layout}`);
    }
    const pdf = path.join(temp, "Talk export.pdf");
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, pdf);
    await page.evaluate((id) => window.key.tabAction("export-document", { viewId: id, format: "pdf" }), viewId);
    await until("the exported PDF", async () => existsSync(pdf) && readFileSync(pdf).subarray(0, 5).toString() === "%PDF-");
    await page.evaluate((id) => window.dispatchEvent(new CustomEvent("key:show-document-info", { detail: id })), viewId);
    const info = page.getByRole("region", { name: "Presentation info" });
    await info.waitFor();
    await info.getByText("Slides", { exact: true }).waitFor();
    await info.getByText("Words in notes").waitFor();
    await shot(page, "9-info");

    // The office actions (main/office-actions.ts over the host's catalogue): listed for decks
    // with Key's own beside the host's, run by name; an edit made through one reaches the open
    // editor (the host's doc.patch events), and one undo takes it back.
    const catalog = await page.evaluate(() => window.key.officeActions("pptx"));
    const names = catalog.map((a) => a.name);
    for (const n of ["slides.add", "document.info", "citations.cite"]) assert.ok(names.includes(n), `${n} is listed`);
    assert.ok(!names.includes("style.apply"), "Word-only actions aren't listed for decks");
    const deckDoc = await deck((e) => e.state.doc);
    const outline = await page.evaluate((doc) => window.key.officeAction("document.outline", { doc }), deckDoc);
    const slideKeys = await deck((e) => e.deck.slides.map((s) => s.key));
    assert.deepEqual(outline.items.map((i) => i.anchor), slideKeys.map((k) => `slide:${k}`));
    const slidesBefore = await deck((e) => e.deck.slides.length);
    const added = await page.evaluate((doc) => window.key.officeAction("slides.add", { doc, title: "Added by an action" }), deckDoc);
    assert.equal(added.index, slidesBefore);
    await until("the editor showing the action's slide", async () => (await deck((e) => e.deck.slides.length)) === slidesBefore + 1 || undefined);
    await page.evaluate((doc) => window.key.officeAction("engine.command", { doc, id: "edit.undo" }), deckDoc);
    await until("the action's slide undone in the editor", async () => (await deck((e) => e.deck.slides.length)) === slidesBefore || undefined);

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

    // Quitting right after typing saves the last words: in the notes of a deck gone to the
    // background, and in the slide of the deck in front, whose tab may not have heard of them yet.
    await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id }), { path: deckFile, id: ws.id });
    const talkId = (await until("the deck's tab again", () => deckTab("Talk.pptx"))).views[0].id;
    await page.waitForFunction((id) => !!window.__keyDeck?.[id], talkId, { timeout: 30000 });
    await page.locator(".kpx-notes-text:visible").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Notes before quitting.");
    await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id }), { path: spare, id: ws.id });
    const lastId = (await until("the spare deck's tab again", () => deckTab("Spare.pptx"))).views[0].id;
    await page.waitForFunction((id) => !!window.__keyDeck?.[id], lastId, { timeout: 30000 });
    const lastDeck = deckOf(lastId);
    await lastDeck(async (e) => {
      const r = await e.client.run("query", { doc: e.state.doc, name: "slide.inspect", params: { index: 0 } });
      const body = r.shapes.find((sh) => JSON.stringify(sh).includes("Nothing here")) ?? r.shapes.find((sh) => sh.placeholder === "body");
      await e.run("text.edit", { id: body.id, end: true });
      e.focus();
    });
    await until("the caret in the spare deck's text", async () => !!(await lastDeck((e) => e.state.selection.caret)));
    await page.keyboard.type(" Words before quitting.");
    assert.deepEqual(errors, []);
    const logFile = path.join(temp, "profile", "logs", "key.log");
    closed = true;
    await app.close();
    assert.match(slideTexts(spare)[0], /Words before quitting\./, "the slide saved on the way out");
    assert.match(notesTexts(deckFile).join("\n"), /Notes before quitting\./, "the background deck's notes saved on the way out");
    assert.match(readFileSync(logFile, "utf8"), /The document engine ended cleanly/);
    console.log("pptx smoke passed");
  } catch (error) {
    if (page) await shot(page, "failure").catch(() => undefined);
    console.error(`screenshots: ${temp}`);
    throw error;
  } finally {
    if (!closed) await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
