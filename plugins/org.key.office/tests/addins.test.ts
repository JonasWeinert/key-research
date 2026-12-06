// Key Cite's installs (main/addins.ts) against stand-in apps in a temporary folder: Word gets the
// manifest with the local API's address in its sideload folder, LibreOffice gets the package
// through (a stand-in for) its own unopkg, and the sheets offer Install and say where it shows.
// Neither Word nor LibreOffice is launched or touched.
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OfficeAddins, localApiState } from "../main/addins";

const repo = resolve(__dirname, "../../..");
let root: string;
const env = ["KEY_WORD_APP", "KEY_WORD_WEF", "KEY_LIBREOFFICE_APP", "KEY_LIBREOFFICE_PROFILE"] as const;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "key-cite-install-"));
  process.env.KEY_WORD_APP = join(root, "Microsoft Word.app");
  process.env.KEY_WORD_WEF = join(root, "wef");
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
    expect(addins.status("word")).toMatchObject({ state: "not-installed", bundledVersion: "1.0.0.0", running: false });
    expect(addins.install("word")).toMatchObject({ state: "installed", installedVersion: "1.0.0.0" });
    const manifest = readFileSync(join(process.env.KEY_WORD_WEF!, "key-cite.manifest.xml"), "utf8");
    expect(manifest).toContain('<SourceLocation DefaultValue="http://127.0.0.1:5555/addins/word-key-cite/taskpane.html"/>');
    expect(manifest).not.toContain("{{ORIGIN}}");
    expect(() => addins.status("pages")).toThrow(/word or libreoffice/);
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
  });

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
