// The first-party manifests (plugins/first-party, and the packages' plugins/org.key.*/
// manifest.json, docs/architecture/plugin-packages.md), bundled with the renderer so Settings ›
// Plugins can show each plugin's layer, publisher, version, permissions and dependencies. The
// kernel reads the same files (K1); the renderer only displays them.
import type { Manifest } from "@key/plugin-api";

export type PluginManifest = Pick<Manifest, "id" | "name" | "version" | "publisher" | "description" | "layer" | "dependencies" | "permissions" | "contributes" | "owns">;

const packages = import.meta.glob<PluginManifest>("../../../../../../../plugins/org.key.*/manifest.json", { eager: true, import: "default" });
const files = {
  ...import.meta.glob<PluginManifest>("../../../../../../../plugins/first-party/*.json", { eager: true, import: "default" }),
  ...packages,
};
/** The plugins moved into packages (plugins/<id>/): a core one among them can be switched off. */
export const packagedPlugins: ReadonlySet<string> = new Set(Object.values(packages).map((m) => m.id));

/** A plugin package's source files, relative to plugins/<id>/: what the package owns, as
 *  `owns.paths` names it for the areas not moved yet. The builds, dev server and test runs write
 *  the index first (package-files-plugin.ts); nothing commits it. A build that skipped it (a
 *  specimen of another surface) counts none. */
const generatedPackageFiles = Object.values(import.meta.glob<Record<string, string[]>>("./package-files.json", { eager: true, import: "default" }))[0];
export const packageFiles: Readonly<Record<string, readonly string[]>> = generatedPackageFiles ?? {};

/** The source files and folders a plugin owns: its manifest's `owns.paths`, and for a package
 *  every file in its folder. */
export function ownedSources(plugin: Pick<PluginManifest, "id" | "owns">): string[] {
  return [...(plugin.owns?.paths ?? []), ...(packageFiles[plugin.id] ?? []).map((file) => `plugins/${plugin.id}/${file}`)];
}

/** Every first-party plugin, kernel and shell first, then core and app plugins by name. */
export const pluginManifests: PluginManifest[] = Object.values(files).sort((a, b) => layerRank(a.layer) - layerRank(b.layer) || a.name.localeCompare(b.name));

function layerRank(layer: string) {
  return ["kernel", "shell", "core", "app", "user"].indexOf(layer);
}
