// Key Sync's install through the shared add-in installer (integrations/installer): the same
// states as before, the plugin copied into the profile, prefs.js prepared while Zotero is closed
// and put back once Zotero knows the plugin. A fixture profile; no Zotero runs.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installPlugin, installStatus, PLUGIN_ID, settleInstall } from "../main/install";

let root: string;
const xpi = (dir: string, version: string) => {
  const src = join(dir, `src-${version}`);
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "manifest.json"), JSON.stringify({ version }));
  const file = join(dir, `key-sync-${version}.xpi`);
  execFileSync("zip", ["-q", "-j", file, join(src, "manifest.json")]);
  return file;
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "key-zotero-install-"));
  process.env.KEY_ZOTERO_PROFILE_ROOT = join(root, "Zotero");
  process.env.KEY_ZOTERO_APP = join(root, "NoZotero.app");
});
afterEach(() => {
  delete process.env.KEY_ZOTERO_PROFILE_ROOT;
  delete process.env.KEY_ZOTERO_APP;
  rmSync(root, { recursive: true, force: true });
});

describe("installing Key Sync into Zotero", () => {
  it("tells the states apart, copies the plugin and prepares the closed profile", () => {
    const bundle = xpi(root, "1.2.0");
    expect(installStatus(bundle)).toMatchObject({ state: "no-zotero", profile: null, bundledVersion: "1.2.0" });
    expect(() => installPlugin(bundle)).toThrow(/Zotero profile/);

    const profile = join(root, "Zotero/Profiles/abc.default");
    mkdirSync(profile, { recursive: true });
    writeFileSync(join(profile, "prefs.js"), 'user_pref("extensions.lastAppBuildId", "2025");\nuser_pref("other", 1);\n');
    expect(installStatus(bundle)).toMatchObject({ state: "not-installed", profile, running: false });

    expect(installPlugin(bundle)).toMatchObject({ state: "pending", installedVersion: null });
    expect(existsSync(join(profile, "extensions", `${PLUGIN_ID}.xpi`))).toBe(true);
    const prefs = readFileSync(join(profile, "prefs.js"), "utf8");
    expect(prefs).not.toContain("lastAppBuildId");
    expect(prefs).toContain('user_pref("extensions.autoDisableScopes", 14);');

    // Zotero started and registered it: installed, and the profile's pref goes back.
    writeFileSync(join(profile, "extensions.json"), JSON.stringify({ addons: [{ id: PLUGIN_ID, version: "1.2.0" }] }));
    expect(settleInstall(bundle)).toMatchObject({ state: "installed", installedVersion: "1.2.0" });
    expect(readFileSync(join(profile, "prefs.js"), "utf8")).not.toContain("autoDisableScopes");

    expect(installStatus(xpi(root, "1.3.0"))).toMatchObject({ state: "outdated" });
    writeFileSync(join(profile, "extensions.json"), JSON.stringify({ addons: [{ id: PLUGIN_ID, version: "1.2.0", userDisabled: true }] }));
    expect(installStatus(bundle).state).toBe("disabled");
    writeFileSync(join(profile, "extensions.json"), JSON.stringify({ addons: [{ id: PLUGIN_ID, version: "1.2.0", appDisabled: true }] }));
    expect(installStatus(bundle).state).toBe("incompatible");
  });
});
