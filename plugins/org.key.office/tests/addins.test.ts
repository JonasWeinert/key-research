// Key Cite's installs (main/addins.ts) against stand-in apps in a temporary folder: Word gets the
// manifest with the local API's address in its sideload folder, LibreOffice gets the package
// through (a stand-in for) its own unopkg, and the sheets offer Install and say where it shows.
// Neither Word nor LibreOffice is launched or touched.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OfficeAddins, localApiState } from "../main/addins";

const repo = resolve(__dirname, "../../..");
let root: string;
const env = ["KEY_WORD_APP", "KEY_WORD_WEF", "KEY_WORD_NORMAL", "KEY_LIBREOFFICE_APP", "KEY_LIBREOFFICE_PROFILE"] as const;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "key-cite-install-"));
  process.env.KEY_WORD_APP = join(root, "Microsoft Word.app");
  process.env.KEY_WORD_WEF = join(root, "wef");
  // Never the real Normal.dotm: a stand-in, made by normalDotm() where a test needs one.
  process.env.KEY_WORD_NORMAL = join(root, "Normal.dotm");
  process.env.KEY_LIBREOFFICE_APP = join(root, "LibreOffice.app");
  process.env.KEY_LIBREOFFICE_PROFILE = join(root, "lo-user");
});
afterEach(() => {
  for (const name of env) delete process.env[name];
  rmSync(root, { recursive: true, force: true });
});

function bundles() {
  const word = join(root, "bundle-word");
  mkdirSync(word, { recursive: true });
  copyFileSync(join(repo, "integrations/word-key-cite/src/manifest.xml"), join(word, "manifest.xml"));
  const lo = join(root, "bundle-lo");
  mkdirSync(lo, { recursive: true });
  writeFileSync(join(lo, "description.xml"), '<description><version value="1.0.0"/></description>');
  const oxt = join(root, "key-cite.oxt");
  rmSync(oxt, { force: true });
  execFileSync("zip", ["-q", "-j", oxt, join(lo, "description.xml")]);
  return { word, oxt };
}

/** A stand-in Normal.dotm (a minimal package), optionally with another add-in in it already. */
function normalDotm(otherAddin = false): string {
  const dir = join(root, "normal-parts");
  const files: Record<string, string> = {
    "[Content_Types].xml": '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
    "_rels/.rels": '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/document.xml": "<w:document/>",
  };
  if (otherAddin) {
    files["word/webextensions/taskpanes.xml"] = '<wetp:taskpanes xmlns:wetp="http://schemas.microsoft.com/office/webextensions/taskpanes/2010/11"><wetp:taskpane visibility="1"><wetp:webextensionref r:id="rId1"/></wetp:taskpane></wetp:taskpanes>';
    files["word/webextensions/_rels/taskpanes.xml.rels"] = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2011/relationships/webextension" Target="webextension1.xml"/></Relationships>';
    files["word/webextensions/webextension1.xml"] = '<we:webextension><we:reference id="other-addin"/></we:webextension>';
  }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const file = process.env.KEY_WORD_NORMAL!;
  rmSync(file, { force: true });
  execFileSync("zip", ["-q", "-X", "-r", file, "."], { cwd: dir });
  rmSync(dir, { recursive: true, force: true });
  return file;
}
const part = (file: string, name: string) => execFileSync("unzip", ["-p", file, name.replace(/[[\]]/g, "\\$&")], { encoding: "utf8" });
const parts = (file: string) => execFileSync("unzip", ["-Z1", file], { encoding: "utf8" }).split("\n").filter(Boolean).sort();

function setup(ask?: (p: { message: string; buttons: string[] }) => number | undefined) {
  const { word, oxt } = bundles();
  const plugins = join(root, "plugins");
  mkdirSync(join(plugins, "org.key.api"), { recursive: true });
  writeFileSync(join(plugins, "org.key.api", "settings.json"), JSON.stringify({ enabled: true, port: 5555 }));
  const prompts: { message: string; buttons: string[] }[] = [];
  const addins = new OfficeAddins({
    bundle: (app) => (app === "word" ? word : oxt),
    pluginsDir: plugins,
    directory: join(plugins, "org.key.office"),
    ask: ask && (async (p) => (prompts.push(p), ask(p))),
  });
  return { addins, prompts, plugins };
}

describe("Key Cite's installs", () => {
  it("writes Word's manifest with the local API's address into its sideload folder", () => {
    const { addins } = setup();
    expect(addins.status("word")).toMatchObject({ app: "word", state: "no-app", localApi: { enabled: true, port: 5555 } });
    mkdirSync(process.env.KEY_WORD_APP!);
    expect(addins.status("word")).toMatchObject({ state: "not-installed", bundledVersion: "2.0.1.3", running: false });
    expect(addins.install("word")).toMatchObject({ state: "installed", installedVersion: "2.0.1.3" });
    const manifest = readFileSync(join(process.env.KEY_WORD_WEF!, "key-cite.manifest.xml"), "utf8");
    expect(manifest).toContain('<SourceLocation DefaultValue="http://127.0.0.1:5555/addins/word-key-cite/taskpane.html"/>');
    expect(manifest).not.toContain("{{ORIGIN}}");
    // The Key tab's buttons; their pictures come from the citation site (HTTPS, as Word wants).
    expect(manifest).toContain('<CustomTab id="Key.Tab">');
    expect(manifest).toContain('DefaultValue="https://key-cite.jonas-weinert.workers.dev/addin/word/insert-32.png"');
    expect(() => addins.status("pages")).toThrow(/word or libreoffice/);
  });

  it("adds Key Cite to Word's Normal template while Word is closed, and takes it out again", () => {
    const { addins, plugins } = setup();
    mkdirSync(process.env.KEY_WORD_APP!);
    const normal = normalDotm();
    const before = parts(normal);
    // Word is closed: the manifest goes in, then Key Cite joins the template, loaded in the background.
    expect(addins.install("word")).toMatchObject({ state: "pending" });
    expect(addins.status("word")).toMatchObject({ state: "installed" });
    expect(parts(normal)).toEqual([...before, "word/webextensions/_rels/taskpanes.xml.rels", "word/webextensions/key-cite.xml", "word/webextensions/taskpanes.xml"].sort());
    expect(part(normal, "word/webextensions/key-cite.xml")).toContain('<we:reference id="9f8d6ca0-6ba5-42bc-a63b-f2f2dc8b2084" version="2.0.1.3"');
    expect(part(normal, "word/webextensions/key-cite.xml")).toContain('<we:backgroundApp state="1" runtimeId="Taskpane.Url"/>');
    expect(part(normal, "word/webextensions/taskpanes.xml")).toContain('visibility="0"');
    expect(part(normal, "_rels/.rels")).toContain('Target="word/webextensions/taskpanes.xml"');
    expect(part(normal, "[Content_Types].xml")).toContain('PartName="/word/webextensions/key-cite.xml"');
    // A copy of the template as it was, in Key's folder.
    const backups = join(plugins, "org.key.office", "word-normal-template");
    expect(readdirSync(backups)).toHaveLength(1);
    // Removing takes out Key Cite's parts and the manifest, and keeps another copy first.
    expect(addins.uninstall("word")).toMatchObject({ state: "not-installed" });
    expect(parts(normal)).toEqual(before);
    expect(part(normal, "_rels/.rels")).not.toContain("taskpanes");
    expect(part(normal, "[Content_Types].xml")).not.toContain("webextension");
    expect(existsSync(join(process.env.KEY_WORD_WEF!, "key-cite.manifest.xml"))).toBe(false);
    expect(readdirSync(backups)).toHaveLength(2);
  });

  it("does not count a template it can't read as waiting for Key Cite, and does not hang on it", () => {
    const { addins } = setup();
    mkdirSync(process.env.KEY_WORD_APP!);
    // Not a zip (as good as a template macOS won't let Key read): Key can't tell, so it leaves it.
    writeFileSync(process.env.KEY_WORD_NORMAL!, "not a zip");
    expect(addins.install("word")).toMatchObject({ state: "installed" });
    expect(addins.status("word")).toMatchObject({ state: "installed" });
    expect(readFileSync(process.env.KEY_WORD_NORMAL!, "utf8")).toBe("not a zip");
  });

  it("leaves the Mac's own Word and LibreOffice alone in a test run", () => {
    const { addins } = setup();
    for (const name of ["KEY_WORD_APP", "KEY_LIBREOFFICE_APP"] as const) delete process.env[name];
    process.env.KEY_TEST_RUN_DIR = root;
    try {
      expect(addins.status("word")).toMatchObject({ state: "no-app" });
      expect(addins.status("libreoffice")).toMatchObject({ state: "no-app" });
    } finally {
      delete process.env.KEY_TEST_RUN_DIR;
    }
  });

  it("keeps the template's other add-ins when Key Cite comes and goes", () => {
    const { addins } = setup();
    mkdirSync(process.env.KEY_WORD_APP!);
    const normal = normalDotm(true);
    addins.install("word");
    const panes = part(normal, "word/webextensions/taskpanes.xml");
    expect(panes.match(/<wetp:taskpane\b/g)).toHaveLength(2);
    expect(part(normal, "word/webextensions/_rels/taskpanes.xml.rels")).toContain('Target="webextension1.xml"');
    addins.uninstall("word");
    expect(part(normal, "word/webextensions/taskpanes.xml").match(/<wetp:taskpane\b/g)).toHaveLength(1);
    expect(part(normal, "word/webextensions/_rels/taskpanes.xml.rels")).toContain('Target="webextension1.xml"');
    expect(part(normal, "word/webextensions/_rels/taskpanes.xml.rels")).not.toContain("key-cite.xml");
    expect(parts(normal)).toContain("word/webextensions/webextension1.xml");
    expect(parts(normal)).not.toContain("word/webextensions/key-cite.xml");
  });

  it("installs LibreOffice's package with its own unopkg while it is closed", () => {
    const { addins } = setup();
    const macos = join(process.env.KEY_LIBREOFFICE_APP!, "Contents/MacOS");
    mkdirSync(macos, { recursive: true });
    // A stand-in for unopkg: `add --force --suppress-license <file>` puts it in the package cache.
    const cache = join(process.env.KEY_LIBREOFFICE_PROFILE!, "uno_packages/cache/uno_packages/abc_");
    writeFileSync(join(macos, "unopkg"), `#!/bin/sh\n[ "$1" = add ] || exit 2\nmkdir -p "${cache}" && cp "$4" "${cache}/key-cite.oxt"\n`);
    chmodSync(join(macos, "unopkg"), 0o755);
    expect(addins.status("libreoffice")).toMatchObject({ state: "not-installed", bundledVersion: "1.0.0" });
    expect(addins.install("libreoffice")).toMatchObject({ state: "installed", installedVersion: "1.0.0" });
    expect(existsSync(join(cache, "key-cite.oxt"))).toBe(true);
    expect(existsSync(join(root, "plugins/org.key.office/addins/key-cite.oxt"))).toBe(false);
  }, 30_000); // real processes: slow when the whole suite runs at once

  it("offers Install in a sheet and says where Key Cite shows", async () => {
    mkdirSync(process.env.KEY_WORD_APP!);
    const { addins, prompts } = setup(() => 0);
    expect(await addins.setup("word")).toMatchObject({ state: "installed" });
    expect(prompts.map((p) => p.message)).toEqual(["Install Key Cite in Word?", "Key Cite is ready in Word"]);
    expect(await addins.setup("word")).toMatchObject({ state: "installed" });
    expect(prompts.at(-1)!.message).toBe("Key Cite is installed in Word");
    const declined = setup(() => 1);
    rmSync(join(process.env.KEY_WORD_WEF!, "key-cite.manifest.xml"));
    expect(await declined.addins.setup("word")).toMatchObject({ state: "not-installed" });
  });

  it("reads the local API's port from its connection file first, and off when there is none", () => {
    const plugins = join(root, "p");
    expect(localApiState(plugins)).toEqual({ enabled: false, port: 47616 });
    mkdirSync(join(plugins, "org.key.api"), { recursive: true });
    writeFileSync(join(plugins, "org.key.api", "settings.json"), JSON.stringify({ enabled: false, port: 6000 }));
    expect(localApiState(plugins)).toEqual({ enabled: false, port: 6000 });
    writeFileSync(join(plugins, "org.key.api", "connection.json"), JSON.stringify({ version: 1, port: 6001 }));
    expect(localApiState(plugins)).toEqual({ enabled: true, port: 6001 });
  });
});
