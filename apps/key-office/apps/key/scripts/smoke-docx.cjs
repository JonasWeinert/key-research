// smoke-timeout: 240
// The DOCX editor in a document tab: a .docx opens from its file (main/office-host.ts starts
// key-office-host), typing reaches the engine, ⌃⌘C opens Key's citation finder, two works go
// into one citation (the second at a page the query names), the citation is formatted by
// key-cite in the library's style, Key's citations.cite office action cites a work and adds a
// bibliography, typing over a word inside a citation leaves it one citation, the status bar's
// Citations item and ⌃⌘⇧C show and hide the pane, its list scrolls and a click on a row puts its
// card away, a style change with a Zotero citation in the document asks to convert it first, the
// tab shows unsaved changes, File › Save writes the file (the tab's dot goes) and the saved document.xml holds
// the text and the public reference page's `…/r/…&cite=` link (docs/citation-links.md). Needs the host built: npm run build:backend.
const { electron } = require("./lib/launch.cjs");
const { execFileSync } = require("node:child_process");
const { existsSync, mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { checkProofing } = require("./lib/proofing.cjs");
const assert = require("node:assert/strict");

/** The smallest Word document: one empty paragraph. */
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
const documentXml = (file) => execFileSync("unzip", ["-p", file, "word/document.xml"], { encoding: "utf8" });

(async () => {
  const root = path.resolve(__dirname, "../../../../..");
  const host = process.env.KEY_OFFICE_HOST_EXECUTABLE ?? path.join(root, "target/backend/debug/key-office-host");
  if (!existsSync(host)) throw Error(`key-office-host is not built (${host}); run npm run build:backend`);
  const temp = mkdtempSync(path.join(tmpdir(), "key-docx-"));
  const file = path.join(temp, "Essay.docx");
  writeDocx(file);
  const app = await electron.launch({
    args: [path.resolve(__dirname, "..")],
    env: { ...process.env, KEY_OFFICE_HOST_EXECUTABLE: host, KEY_SKIP_ONBOARDING: "1", KEY_OPENALEX_ENABLED: "0", KEY_USER_DATA: path.join(temp, "profile"), KEY_WORKSPACE_PARENT: path.join(temp, "workspaces") },
  });
  const shot = (page, name) => page.screenshot({ path: path.join(temp, `${name}.png`) });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 920));
    await page.getByRole("region", { name: "Home", exact: true }).waitFor();
    const [ws] = await page.evaluate(() => window.key.workspaces());
    const call = (command, args = {}) => page.evaluate(({ command, args, id }) => window.key.invoke(command, args, id), { command, args, id: ws.id });
    await call("store_create", { source: { kind: "reference", itemType: "article", title: "Measuring attention in reading", creators: [{ family: "Doe", given: "Jane", role: "author" }], year: 2020, containerTitle: "Cognition", doi: "10.1016/j.cognition.2020.104118", abstract: "Attention shapes how fast adults read." } });
    await call("store_create", { source: { kind: "reference", itemType: "book", title: "Reading speed in adults", creators: [{ family: "Lee", given: "Min", role: "author" }], year: 2019, publisher: "Academic Press" } });

    // The document opens in a tab of its own, from its file.
    await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id }), { path: file, id: ws.id });
    const tab = () => page.evaluate(() => window.key.tabs().then((t) => t.tabs.find((x) => x.views[0]?.kind === "document")));
    assert.equal((await tab())?.title, "Essay.docx");
    const viewId = (await tab()).views[0].id;
    await page.waitForFunction((id) => !!window.__keyDocx?.[id], viewId, { timeout: 30000 });
    const editor = (fn, arg) => page.evaluate(({ fn, id, arg }) => new Function("editor", "arg", `return (${fn})(editor, arg)`)(window.__keyDocx[id], arg), { fn: fn.toString(), id: viewId, arg });
    // Its first page drew (tiles came over the port).
    await page.locator("[data-testid=kdx-document] canvas").first().waitFor();

    // Typing goes to the engine.
    await page.locator("textarea.kdx-input").focus();
    await page.keyboard.type("Attention shapes reading ");
    await page.waitForFunction((id) => window.__keyDocx[id].state.dirty, viewId);
    await page.waitForFunction(() => window.key.tabs().then((t) => t.tabs.some((x) => x.views[0]?.kind === "document" && x.title.endsWith("•"))));

    // ⌃⌘C: Key's citation finder. ↩ puts a work in the citation and clears the search; a
    // page in the query ("p. 4") is that work's locator; Insert writes both, in order.
    await page.keyboard.press("Control+Meta+c");
    const finder = page.getByRole("dialog", { name: "Insert citation" });
    await finder.waitFor();
    const search = finder.getByRole("combobox", { name: "Search the library" });
    await search.fill("Measuring attention");
    await finder.getByRole("option", { name: /Measuring attention in reading/ }).waitFor();
    await search.press("Enter");
    await finder.getByRole("button", { name: /^Measuring attention in reading/ }).waitFor();
    assert.equal(await search.inputValue(), "");
    await search.fill("Reading speed p. 4");
    await finder.getByText("Cites p. 4").waitFor();
    await finder.getByRole("option", { name: /Reading speed in adults/ }).click();
    await finder.getByRole("button", { name: /^Reading speed in adults, p\. 4/ }).waitFor();
    await finder.locator(".kx-cf-preview output").filter({ hasText: /Doe.*Lee/ }).waitFor();
    await shot(page, "docx-finder");
    await finder.getByRole("button", { name: "Insert", exact: true }).click();
    await finder.waitFor({ state: "detached" });
    // key-cite formats it in the library's style (one batch for the document).
    let cited;
    for (let i = 0; i < 100 && !cited; i++) {
      const list = await editor((e) => e.client.run("cite.list", { doc: e.state.doc }));
      cited = list.find((c) => c.kind === "key" && /Doe/.test(c.text) && /Lee/.test(c.text));
      if (!cited) await page.waitForTimeout(100);
    }
    assert.ok(cited, "the citation was formatted");
    assert.match(cited.href, /^https:\/\/[^/]+\/r\/[^?]+\?k=[^&]+&w=[^&]+&m=[^&]+&cite=/, "the public reference page's link (docs/citation-links.md)");
    assert.deepEqual(
      cited.items.map((i) => i.locator ?? null),
      [null, "4"],
    );
    await shot(page, "docx-cited");

    // The Citations pane is Key's: the readers' reference list, each work by its title and
    // details, its in-text form under them; In library for works the library has.
    await editor((e) => e.run("ui.cite.pane", { show: true }));
    const pane = page.locator(".kx-docx-refs");
    await pane.waitFor();
    const row = pane.locator(".key-ref-list li", { hasText: "Measuring attention in reading" });
    await row.waitFor();
    assert.match(await row.innerText(), /Doe · 2020 · Cognition/);
    assert.match(await row.innerText(), /\(Doe/);
    await row.getByRole("button", { name: "In library" }).waitFor();
    await pane.locator(".key-ref-list li", { hasText: "Reading speed in adults" }).waitFor();
    // Over a row: the readers' card, with the library's abstract.
    await row.locator(".key-ref-row > button").hover();
    const card = page.locator(".kx-docx-work-card");
    await card.getByText("Attention shapes how fast adults read.").waitFor();
    await card.getByRole("button", { name: "In library" }).waitFor();
    await shot(page, "docx-citations-pane");
    await page.mouse.move(700, 500);
    await card.waitFor({ state: "detached" });
    // In text: the citation, by its works.
    await pane.getByRole("tab", { name: /In text/ }).click();
    await pane.locator(".key-ref-list li", { hasText: "Measuring attention in reading; Reading speed in adults" }).waitFor();
    // The keyboard walks the rows: Space shows the row's card and hides it again.
    await pane.getByRole("tab", { name: /References/ }).click();
    await pane.locator(".key-ref-row > button").first().focus();
    await page.keyboard.press("ArrowDown");
    assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ""), /Reading speed in adults/);
    await page.keyboard.press(" ");
    await card.getByRole("heading", { name: "Reading speed in adults" }).waitFor();
    await page.keyboard.press(" ");
    await card.waitFor({ state: "detached" });

    // A click on the citation in the text: the readers' card over it, with Edit; ↩ edits it in
    // the bubble (as ⌃⌘C does).
    const at = await editor(async (e, id) => {
      const c = (await e.client.run("cite.list", { doc: e.state.doc })).find((x) => x.id === id);
      const b = e.toClient(c.where);
      return { x: b.left + Math.min(12, b.width / 2), y: b.top + b.height / 2 };
    }, cited.id);
    await page.mouse.click(at.x, at.y);
    await card.getByRole("button", { name: "Edit" }).waitFor();
    await card.getByRole("button", { name: "Open", exact: true }).waitFor();
    await page.keyboard.press("Enter");
    await page.locator(".kd-cite-bubble").waitFor();
    await card.waitFor({ state: "detached" });
    await page.waitForFunction(() => !!document.activeElement?.closest(".kd-cite-bubble"));
    await page.keyboard.press("Escape");
    await page.locator(".kd-cite-bubble").waitFor({ state: "detached" });
    // The card's Edit does the same (a click apart from the last, not a double click).
    await page.waitForTimeout(700);
    await page.mouse.click(at.x, at.y);
    await card.getByRole("button", { name: "Edit" }).click();
    await page.locator(".kd-cite-bubble").waitFor();
    await page.waitForFunction(() => !!document.activeElement?.closest(".kd-cite-bubble"));
    await page.keyboard.press("Escape");
    await page.locator(".kd-cite-bubble").waitFor({ state: "detached" });

    // Proofing as the deck editor has it (scripts/lib/proofing.cjs).
    await checkProofing({ app, page, editor, focus: () => page.locator("textarea.kdx-input").focus(), word: "Zwonkleword" });

    // Key's office action cites a library work at the document's end, formatted by key-cite, and
    // puts a bibliography in (main/office-actions.ts over the host's citations.* actions); the
    // editor follows (its citations list it).
    const docId = await editor((e) => e.state.doc);
    const work = (await editor((e) => e.client.run("cite.list", { doc: e.state.doc })))[0].items[0].id;
    const byAction = await page.evaluate(({ doc, workspaceId, id }) => window.key.officeAction("citations.cite", { doc, workspaceId, items: [{ id }], anchor: "end", bibliography: "ensure" }), { doc: docId, workspaceId: ws.id, id: work });
    assert.equal(byAction.bibliography, "inserted");
    assert.match(byAction.text, /Doe|Lee/);
    const listed = await page.evaluate((doc) => window.key.officeAction("citations.list", { doc }), docId);
    assert.ok(listed.hasBibliography && listed.citations.some((c) => c.id === byAction.id), "the action's citation and bibliography are in the document");
    await page.waitForFunction((id) => window.__keyDocx[id].state.dirty, viewId);

    // Typing over a word inside a citation's text (the user editing its display text) goes after
    // it: the citation stays one, and the next render doesn't write it twice.
    const keyCitations = () => editor((e) => e.client.run("cite.list", { doc: e.state.doc }).then((l) => l.filter((c) => c.kind === "key")));
    const before = (await keyCitations()).length;
    await editor((e) => e.run("select.range", { anchor: { block: 0, off: 26 }, focus: { block: 0, off: 29 } }));
    await page.locator("textarea.kdx-input").focus();
    await page.keyboard.type("Roe");
    await page.waitForTimeout(1600);
    await editor((e) => e.run("ui.cite.refresh", {}));
    await page.waitForTimeout(400);
    const after = await keyCitations();
    assert.equal(after.length, before, `one citation still: ${JSON.stringify(after.map((c) => c.text))}`);
    assert.equal(after.filter((c) => c.href === cited.href).length, 1);
    assert.match(after.find((c) => c.href === cited.href).after, /^Roe/, "the typing went after it");

    // The status bar's Citations item: the count, and the pane shown or hidden; ⌃⌘⇧C too.
    // The status items are in the window's bar (status-bar.tsx), not a bar of the editor's own.
    const status = page.locator("[data-status-item=\"office:citations\"]").getByRole("button", { name: /citations?$/ });
    await status.waitFor();
    assert.match(await status.innerText(), /^\d+ citations?$/);
    await status.click();
    await pane.waitFor({ state: "detached" });
    await page.locator("textarea.kdx-input").focus();
    await page.keyboard.press("Control+Meta+Shift+c");
    await pane.waitFor();
    await page.keyboard.press("Control+Meta+Shift+c");
    await pane.waitFor({ state: "detached" });
    await status.click();
    await pane.waitFor();

    // Many citations: the pane's list scrolls (the wheel over a row), and a click on a row puts
    // its card away (and jumps to it as before).
    await editor(async (e, href) => {
      await e.run("caret.docStart", {});
      for (let i = 0; i < 14; i++) {
        const { patch } = await e.client.run("cite.insert", { doc: e.state.doc, href, text: "(…)" });
        e.apply(patch);
        const space = await e.client.run("input.text", { doc: e.state.doc, text: " " });
        e.apply(space.patch);
      }
    }, cited.href);
    await pane.getByRole("tab", { name: /In text/ }).click();
    await page.waitForFunction(() => document.querySelectorAll(".kx-docx-refs .key-ref-list li").length >= 16);
    const scroller = pane.locator(".key-side-panel-body");
    const sbox = await scroller.boundingBox();
    await page.mouse.move(sbox.x + sbox.width / 2, sbox.y + sbox.height / 2);
    await page.mouse.wheel(0, 600);
    await page.waitForFunction(() => (document.querySelector(".kx-docx-refs .key-side-panel-body")?.scrollTop ?? 0) > 0);
    const lastRow = pane.locator(".key-ref-list li").last();
    await lastRow.scrollIntoViewIfNeeded();
    await lastRow.locator(".key-ref-row > button").hover();
    await card.waitFor();
    await lastRow.locator(".key-ref-row > button").click();
    await card.waitFor({ state: "detached" });
    await page.waitForTimeout(700);
    assert.equal(await card.count(), 0, "the card stays away after the click");

    // A style change while another manager's citation isn't a Key citation: the convert sheet says
    // why and asks first; Cancel keeps the style, Convert converts and then changes it.
    const zotero = `ADDIN ZOTERO_ITEM CSL_CITATION {"citationID":"z1","citationItems":[{"id":7,"uris":["http://zotero.org/users/1/items/ABCD"],"itemData":{"id":7,"type":"book","title":"Kilns and glazes","author":[{"family":"Roe","given":"Rita"}],"issued":{"date-parts":[[2019]]}}}],"properties":{"noteIndex":0}}`;
    await editor(async (e, instr) => {
      await e.run("caret.docStart", {});
      await e.run("insert.field", { instr, result: "(Roe 2019)" });
    }, zotero);
    await pane.getByRole("tab", { name: /In text/ }).click();
    await pane.locator(".key-ref-list li", { hasText: "Kilns and glazes" }).waitFor();
    const styleSelect = pane.getByRole("combobox", { name: "Citation style" });
    const styleWas = await styleSelect.inputValue();
    const otherStyle = (await styleSelect.locator("option").evaluateAll((o) => o.map((x) => x.value))).find((v) => v && v !== styleWas);
    await styleSelect.selectOption(otherStyle);
    const ask = page.getByRole("dialog", { name: "Convert citations to change the style" });
    await ask.getByText(/Only Key citations follow the document’s style/).waitFor();
    await ask.getByRole("button", { name: "Cancel" }).click();
    await ask.waitFor({ state: "detached" });
    assert.equal(await styleSelect.inputValue(), styleWas, "Cancel keeps the style");
    await styleSelect.selectOption(otherStyle);
    await ask.getByRole("button", { name: "Convert 1 and Change Style" }).click();
    await ask.waitFor({ state: "detached" });
    await page.waitForFunction((style) => document.querySelector(".kx-docx-refs select[aria-label='Citation style']")?.value === style, otherStyle);
    const converted = await editor((e) => e.client.run("cite.list", { doc: e.state.doc }));
    assert.ok(converted.every((c) => c.kind === "key"), "the Zotero citation is a Key citation now");

    // File › Save: written in place, the tab's unsaved mark goes.
    await app.evaluate(({ Menu }) => {
      const find = (items) => {
        for (const item of items) {
          if (item.label === "Save") return item;
          const inner = item.submenu && find(item.submenu.items);
          if (inner) return inner;
        }
      };
      find(Menu.getApplicationMenu().items).click();
    });
    await page.waitForFunction(() => window.key.tabs().then((t) => t.tabs.some((x) => x.views[0]?.kind === "document" && !x.title.endsWith("•"))));
    // The save's state reaches the editor over its port (main/office-host.ts forwards it).
    await page.waitForFunction((id) => !window.__keyDocx[id].state.dirty, viewId);
    const xml = documentXml(file);
    assert.match(xml, /Attention shapes reading/);
    assert.match(xml, /Doe/);
    const rels = execFileSync("unzip", ["-p", file, "word/_rels/document.xml.rels"], { encoding: "utf8" });
    // The citation links the public reference page (docs/citation-links.md).
    assert.match(rels, /Target="https:\/\/[^"\/]+\/r\/[^"?]+\?k=[^"]*cite=/);

    // Closing a saved document asks nothing; its document leaves the host.
    await page.evaluate((id) => window.key.tabAction("close-view", { viewId: id }), viewId);
    assert.equal(await tab(), undefined);
    assert.deepEqual(errors, []);
    console.log("docx smoke passed");
  } catch (error) {
    // A window to photograph only if one is still open: waiting for one would hide this error.
    const open = app?.windows?.()[0];
    if (open) await shot(open, "docx-failure").catch(() => {});
    throw error;
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
