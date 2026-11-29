// smoke-timeout: 300
// Key's one spelling and AutoCorrect setup (main/spelling.ts, docs/spelling.md), in both engines.
// The browser's engine is the default: Chromium's checker (in a hidden page) answers words for
// a Word document, whose text the editor draws itself, and the host marks them from its answers;
// the context menu over a note's misspelled word offers Chromium's corrections, Ignore All, Add
// to Dictionary and the Settings; AutoCorrect corrects as you type in a note and goes into the
// document's engine; Key's dictionary (Settings, or the note's Add to Dictionary) reaches the
// document and Chromium; Settings › Spelling & AutoCorrect switches to macOS's checker and the
// document is spelled by macOS in its language; the editor's Custom Dictionary and AutoCorrect
// Options open Key's Settings. Words given to Chromium are only noted in a test run (they would
// teach the Mac). Needs the host built: npm run build:backend.
const { electron } = require("./lib/launch.cjs");
const { execFileSync } = require("node:child_process");
const { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

/** A Word document with one paragraph of `text`, in US English. */
function writeDocx(file, text) {
  const dir = mkdtempSync(path.join(tmpdir(), "key-spelling-src-"));
  const put = (name, body) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), body);
  };
  put("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  put("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  put("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:lang w:val="en-US"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`);
  execFileSync("zip", ["-q", "-X", "-r", file, "[Content_Types].xml", "_rels", "word"], { cwd: dir });
}

async function until(what, check, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await check().catch((e) => e);
    if (last && !(last instanceof Error)) return last;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw Error(`Timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : last !== undefined ? `: ${JSON.stringify(last)}` : ""}`);
}

(async () => {
  const root = path.resolve(__dirname, "../../../../..");
  const host = process.env.KEY_OFFICE_HOST_EXECUTABLE ?? path.join(root, "apps/key/src-tauri/target/debug/key-office-host");
  if (!existsSync(host)) throw Error(`key-office-host is not built (${host}); run npm run build:backend`);
  const temp = mkdtempSync(path.join(tmpdir(), "key-spelling-"));
  const file = path.join(temp, "Spelling.docx");
  writeDocx(file, "We recieve the results, a mispeled word and a zorblaxq tomorrow.");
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
    const spelling = (action, payload) => page.evaluate(({ action, payload }) => window.key.spelling(action, payload), { action, payload });
    const taught = () => app.evaluate(() => globalThis.__keyTest.spellingWords ?? []);

    // The browser's checker is the default, and it answers many words at once from its hidden page.
    const setting = await spelling("get");
    assert.equal(setting.engine, "browser");
    assert.ok(setting.autocorrect.entries.some((e) => e.from === "teh" && e.to === "the"), "Key's AutoCorrect list");
    const checked = await spelling("check", { words: ["recieve", "results", "tomorrow", "zorblaxq"] });
    const bad = (w) => checked.find((c) => c.word === w);
    assert.equal(bad("recieve").misspelled, true, JSON.stringify(checked));
    assert.ok(bad("recieve").suggestions.includes("receive"), JSON.stringify(bad("recieve")));
    assert.equal(bad("results").misspelled, false);
    assert.equal(bad("zorblaxq").misspelled, true);

    // A Word document: the engine draws its text, the browser's checker spells it through the host.
    const [ws] = await page.evaluate(() => window.key.workspaces());
    await page.evaluate(({ path, id }) => window.key.tabAction("open-document", { path, workspaceId: id }), { path: file, id: ws.id });
    const tab = () => page.evaluate(() => window.key.tabs().then((t) => t.tabs.find((x) => x.views[0]?.kind === "document")));
    const viewId = (await until("the document tab", tab)).views[0].id;
    await page.waitForFunction((id) => !!window.__keyDocx?.[id], viewId, { timeout: 30000 });
    const editor = (fn, arg) => page.evaluate(({ fn, id, arg }) => new Function("editor", "arg", `return (${fn})(editor, arg)`)(window.__keyDocx[id], arg), { fn: fn.toString(), id: viewId, arg });
    await page.locator("[data-testid=kdx-document] canvas").first().waitFor();
    const languages = await editor((e) => e.client.run("proof.languages", { doc: e.state.doc }));
    assert.deepEqual(languages.languages[0], { tag: "en-US", check: "browser" });
    const issues = () => editor((e) => e.client.run("cmd.run", { doc: e.state.doc, id: "review.issues", params: {} }).then((r) => r.value.filter((i) => i.kind === "spelling").map((i) => i.text)));
    // Marked from Chromium's answers (as the squiggles: the status bar's count goes up too).
    await until("the browser's marks in the document", async () => {
      const words = await issues();
      return words.includes("recieve") && words.includes("mispeled") && words.includes("zorblaxq") ? words : undefined;
    });
    await until("the status bar's count", () => editor((e) => (e.state.format.extra?.proofingIssues ?? 0) >= 2 || undefined));
    await shot(page, "spelling-browser");

    // AutoCorrect: Key's list is the document engine's list (an entry added in Settings too).
    await spelling("set", { autocorrect: { ...setting.autocorrect, entries: [...setting.autocorrect.entries, { from: "kx", to: "Key" }] } });
    await until("Key's entry in the engine", () =>
      editor((e) => e.client.run("cmd.run", { doc: e.state.doc, id: "tools.autocorrect", params: {} }).then((r) => r.value.entries.some((x) => x.from === "kx" && x.to === "Key") || undefined)),
    );
    const engineList = await editor((e) => e.client.run("cmd.run", { doc: e.state.doc, id: "tools.autocorrect", params: {} }).then((r) => r.value.entries.map((x) => x.from)));
    const keyList = (await spelling("get")).autocorrect.entries.map((x) => x.from);
    assert.deepEqual([...engineList].sort(), [...keyList].sort(), "the engine's list is Key's");

    // Key's dictionary reaches the document (and Chromium, noted only in a test run).
    const dict = await spelling("dictionary", { add: ["zorblaxq"] });
    assert.ok(dict.words.includes("zorblaxq"));
    assert.ok(readFileSync(path.join(temp, "profile", "custom-dictionary.txt"), "utf8").split("\n").includes("zorblaxq"));
    await until("the added word unmarked", async () => (!(await issues()).includes("zorblaxq") ? true : undefined));
    await until("Chromium given the word", async () => ((await taught()).includes("+zorblaxq") ? true : undefined), 5000).catch(async (e) => {
      throw Error(`${e.message}: ${JSON.stringify(await taught())} ${JSON.stringify(await app.evaluate(() => Object.keys(globalThis.__keyTest ?? {})))}`);
    });

    // The editor's Custom Dictionary and AutoCorrect Options are Key's Settings.
    await editor((e) => e.openDialog("dictionary"));
    const settings = page.locator(".kx-settings");
    await settings.getByRole("combobox", { name: "Check spelling with" }).waitFor();
    await settings.getByRole("list", { name: "Words in Key's dictionary" }).getByText("zorblaxq").waitFor();
    await shot(page, "spelling-settings");

    // macOS's checker: chosen in Settings, the document is spelled by macOS in English.
    await settings.getByRole("combobox", { name: "Check spelling with" }).selectOption("system");
    await until("the system engine", async () => ((await spelling("get")).engine === "system" ? true : undefined));
    await until("macOS's marks", async () => {
      const l = await editor((e) => e.client.run("proof.languages", { doc: e.state.doc }));
      const words = await issues();
      return l.languages[0].check === "system" && words.includes("recieve") ? words : undefined;
    });
    assert.equal(await settings.getByRole("checkbox", { name: "Mark grammar as you type" }).isDisabled(), false, "grammar is offered with macOS's checker");
    await settings.getByRole("combobox", { name: "Check spelling with" }).selectOption("browser");
    await until("the browser's engine again", async () => {
      const l = await editor((e) => e.client.run("proof.languages", { doc: e.state.doc }));
      return l.languages[0].check === "browser" || undefined;
    });
    assert.equal(await settings.getByRole("checkbox", { name: "Mark grammar as you type" }).isDisabled(), true);
    await page.keyboard.press("Escape");

    // A note: AutoCorrect as you type, and the spelling menu over a misspelled word.
    const note = await page.evaluate(({ id }) => window.key.invoke("store_note_save", { id: null, sourceId: null, title: "Spelling", body: "" }, id), { id: ws.id });
    await page.evaluate(({ id, noteId }) => window.key.tabAction("open-content", { section: "note", workspaceId: id, noteId, title: "Spelling" }), { id: ws.id, noteId: note.id });
    const prose = page.locator(".ne-prose:visible").first();
    await prose.click();
    await page.keyboard.type("We kx teh plan and recieve a mispeled word ");
    await until("AutoCorrect in the note", async () => ((await prose.innerText()).includes("We Key the plan and receive a mispeled") ? true : undefined));
    // Chromium marks "mispeled" as you type; the context menu over it is Key's.
    const box = await prose.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.data.indexOf("mispeled");
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(n, i + 2);
        r.setEnd(n, i + 3);
        const b = r.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }
      return null;
    });
    assert.ok(box, "the word is in the note");
    const menu = await until("the spelling menu", async () => {
      await page.mouse.click(box.x, box.y, { button: "right" });
      const menus = await app.evaluate(() => globalThis.__keyTest.menus.map((m) => m.labels));
      return menus.find((labels) => labels.includes("Add to Dictionary"));
    });
    assert.ok(menu.includes("misspelled"), `Chromium's correction: ${menu}`);
    assert.ok(menu.includes("Ignore All") && menu.includes("Spelling & AutoCorrect Settings…"), String(menu));
    await app.evaluate(() => globalThis.__keyTest.menus.findLast((m) => m.labels.includes("Add to Dictionary")).pick("Add to Dictionary"));
    await until("the note's word in Key's dictionary", async () => ((await spelling("dictionary")).words.includes("mispeled") ? true : undefined));
    // The document follows: Key's dictionary is the one every editor reads.
    await until("the document's mark gone", async () => (!(await issues()).includes("mispeled") ? true : undefined));
    assert.ok((await taught()).includes("+mispeled"));
    await shot(page, "spelling-note");

    assert.deepEqual(errors, []);
    console.log(`smoke-spelling ok (screenshots in ${temp})`);
  } finally {
    await app.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
