// smoke-timeout: 240
// Round-trip mode in a document tab: a Word file with Zotero citations opens with them as Key
// citations (the Citations banner says "Zotero document — citations stay Zotero-compatible"),
// Key formats them in the document's own style (APA, from Zotero's preferences), File › Save
// writes them back as Zotero fields with no Key link or Key citation data in the file, File ›
// Export › Word Document with Word Citations writes a copy with Word's own, and "Switch to Key
// format" makes the next save Key's. Needs the host built: npm run build:backend.
const { electron } = require("./lib/launch.cjs");
const { execFileSync } = require("node:child_process");
const { copyFileSync, existsSync, mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const part = (file, name) => execFileSync("unzip", ["-p", file, name], { encoding: "utf8" });
const parts = (file) => execFileSync("unzip", ["-Z1", file], { encoding: "utf8" });

(async () => {
  const root = path.resolve(__dirname, "../../../../..");
  const host = process.env.KEY_OFFICE_HOST_EXECUTABLE ?? path.join(root, "target/backend/debug/key-office-host");
  if (!existsSync(host)) throw Error(`key-office-host is not built (${host}); run npm run build:backend`);
  const temp = mkdtempSync(path.join(tmpdir(), "key-docx-rt-"));
  const file = path.join(temp, "Chapter.docx");
  copyFileSync(path.join(root, "plugins/org.key.office/crates/key-office/docx/tests/fixtures/citations/zotero-intext.docx"), file);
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

    await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id }), { path: file, id: ws.id });
    const tab = () => page.evaluate(() => window.key.tabs().then((t) => t.tabs.find((x) => x.views[0]?.kind === "document")));
    const viewId = (await tab()).views[0].id;
    await page.waitForFunction((id) => !!window.__keyDocx?.[id], viewId, { timeout: 30000 });
    const editor = (fn, arg) => page.evaluate(({ fn, id, arg }) => new Function("editor", "arg", `return (${fn})(editor, arg)`)(window.__keyDocx[id], arg), { fn: fn.toString(), id: viewId, arg });

    // Zotero's citations are Key's while the document is open, saved back as Zotero's.
    const list = await editor((e) => e.client.run("cite.list", { doc: e.state.doc }));
    assert.ok(list.length >= 2 && list.every((c) => c.kind === "key" && c.origin === "Zotero"), JSON.stringify(list));
    const data = await editor((e) => e.client.run("cite.getData", { doc: e.state.doc }));
    assert.equal(data.roundTrip?.manager, "Zotero");
    assert.equal(data.style, "apa", "the document's own style drives Key's formatting");
    const banner = page.locator(".kd-cite-banner.is-roundtrip");
    await banner.waitFor();
    assert.match(await banner.innerText(), /Zotero document — citations stay Zotero-compatible/);
    await shot(page, "docx-roundtrip-banner");

    // An edit, then File › Save: the file's citations are Zotero fields again.
    await editor((e) => e.run("caret.docStart", {}));
    await editor((e) => e.client.run("input.text", { doc: e.state.doc, text: "Kilns. " }).then((r) => e.apply(r.patch)));
    await page.waitForFunction((id) => window.__keyDocx[id].state.dirty, viewId);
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
    await page.waitForFunction((id) => !window.__keyDocx[id].state.dirty, viewId, { timeout: 30000 });
    let xml = part(file, "word/document.xml");
    assert.match(xml, /Kilns\. /);
    assert.match(xml, /ZOTERO_ITEM CSL_CITATION/);
    assert.match(xml, /ZOTERO_BIBL/);
    assert.doesNotMatch(xml, /key:\/\//);
    // Nor Key's public reference links (docs/citation-links.md).
    assert.doesNotMatch(part(file, "word/_rels/document.xml.rels"), /\/r\/[^"?]+\?k=/);
    assert.doesNotMatch(parts(file), /keyCitations/);
    assert.match(part(file, "docProps/custom.xml"), /ZOTERO_PREF_1/);

    // An export for Word: Word's own citations and sources, the document untouched.
    const docId = await editor((e) => e.state.doc);
    const copy = path.join(temp, "Chapter for Word.docx");
    await page.evaluate(({ doc, path }) => window.key.officeAction("document.exportFor", { doc, target: "word", path }), { doc: docId, path: copy });
    assert.match(part(copy, "word/document.xml"), /CITATION /);
    assert.match(parts(copy), /customXml\/item\d+\.xml/);

    // Switch to Key format: the banner goes, and the next save is Key's.
    await banner.getByRole("button", { name: "Switch to Key format" }).click();
    await banner.waitFor({ state: "detached" });
    await editor((e) => e.client.run("input.text", { doc: e.state.doc, text: "Glazes. " }).then((r) => e.apply(r.patch)));
    await page.waitForFunction((id) => window.__keyDocx[id].state.dirty, viewId);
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
    await page.waitForFunction((id) => !window.__keyDocx[id].state.dirty, viewId, { timeout: 30000 });
    xml = part(file, "word/document.xml");
    assert.doesNotMatch(xml, /ZOTERO_ITEM/);
    // Key citations link to the public reference page (docs/citation-links.md).
    assert.match(part(file, "word/_rels/document.xml.rels"), /Target="https:\/\/[^"\/]+\/r\/[^"?]+\?k=[^"]*cite=/);
    assert.match(parts(file), /keyCitations/);

    await page.evaluate((id) => window.key.tabAction("close-view", { viewId: id }), viewId);
    assert.deepEqual(errors, []);
    console.log("docx round-trip smoke passed");
  } catch (error) {
    const open = app?.windows?.()[0];
    if (open) await shot(open, "docx-roundtrip-failure").catch(() => {});
    throw error;
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
