// The proofing both office editors share, checked the same way in the DOCX and PPTX smokes: F7
// opens the office kit's Spelling & Grammar pane on the open document, the host lists the same
// proofing languages, and Add to Dictionary (`proof.dictionary`) writes Key's one user dictionary
// file in the profile (KEY_OFFICE_USER_DICTIONARY, main/index.ts), which every document and deck
// reads.
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

/** The number of proofing languages the kit lists (plugins/org.key.office/crates/key-office/kit/src/proof.rs `LANGUAGES`). */
const LANGUAGES = 41;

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

/** `editor(fn)` runs `fn(editor)` in the page; `focus` puts the keyboard in the document. */
async function checkProofing({ app, page, editor, focus, word }) {
  await focus();
  await page.keyboard.press("F7");
  const pane = page.locator('.kdxp-pane[data-pane="proofing"]:visible');
  await until("the Spelling & Grammar pane", async () => (await editor((e) => e.state.panes.includes("proofing"))) || undefined);
  await pane.waitFor();
  // An issue, or the check complete: either way the shared pane's own words.
  await until("the pane's check", async () => /Not in Dictionary|Grammar|check is complete/.test(await pane.innerText()) || undefined);
  const languages = await editor((e) => e.client.run("proof.languages", { doc: e.state.doc }));
  assert.equal(languages.languages.length, LANGUAGES, "the same languages in every editor");
  // Key spells with the browser's checker unless Settings say macOS (main/spelling.ts).
  assert.deepEqual(languages.languages[0], { tag: "en-US", check: "browser" });
  const added = await editor((e, w) => e.client.run("proof.dictionary", { doc: e.state.doc, add: [w] }), word);
  const userData = await app.evaluate(({ app }) => app.getPath("userData"));
  assert.equal(added.file, path.join(userData, "custom-dictionary.txt"));
  assert.ok(existsSync(added.file) && readFileSync(added.file, "utf8").split("\n").includes(word.toLowerCase()), "Add to Dictionary wrote Key's file");
  await editor((e) => e.togglePane("proofing", false));
}

module.exports = { checkProofing, LANGUAGES };
