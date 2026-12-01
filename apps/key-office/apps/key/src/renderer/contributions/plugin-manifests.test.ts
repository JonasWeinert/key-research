// Settings › Plugins shows the source files each plugin owns: the manifest's `owns.paths` for the
// areas not moved yet, and for a plugin package every file in its folder (package-files.json,
// written by tools/plugin-packages.mjs and kept current by `check:layers`).
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ownedSources, packageFiles, pluginManifests } from "./plugin-manifests";
// @ts-expect-error: a plain ESM tool without types.
import { packageFilesJson } from "../../../../../tools/plugin-packages.mjs";

const packages = readdirSync(new URL("../../../../../../../plugins/", import.meta.url), { withFileTypes: true })
  .filter((e) => e.isDirectory() && e.name.startsWith("org.key.")).map((e) => e.name).sort();

describe("the source files a plugin owns", () => {
  it("lists every package's files from its package folder, and the index is current", () => {
    expect(Object.keys(packageFiles).sort()).toEqual(packages);
    expect(JSON.stringify(packageFiles, null, 2) + "\n").toBe(packageFilesJson());
  });

  it("shows the Local API's and the command line's files, which their manifests no longer name", () => {
    const manifest = (id: string) => pluginManifests.find((m) => m.id === id)!;
    expect(manifest("org.key.api").owns?.paths ?? []).toEqual([]);
    const api = ownedSources(manifest("org.key.api"));
    expect(api).toContain("plugins/org.key.api/main/server.ts");
    expect(api).toContain("plugins/org.key.api/ui/LocalApiSettings.tsx");
    const cli = ownedSources(manifest("org.key.cli"));
    expect(cli).toContain("plugins/org.key.cli/crates/key-cli/src/main.rs");
    expect(cli).toContain("plugins/org.key.cli/ui/CliSettings.tsx");
    expect(cli.some((file) => file.includes("/target/"))).toBe(false);
  });

  it("gives every plugin with code some source files, moved or not", () => {
    for (const manifest of pluginManifests) {
      const code = packages.includes(manifest.id) || (manifest.owns?.paths?.length ?? 0) > 0;
      if (code) expect(ownedSources(manifest).length, manifest.id).toBeGreaterThan(0);
    }
    for (const id of packages) expect(ownedSources(pluginManifests.find((m) => m.id === id)!).length, id).toBeGreaterThan(0);
  });
});
