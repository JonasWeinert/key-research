// The first-party manifests (plugins/first-party, and the packages' plugins/org.key.*/
// manifest.json, docs/architecture/plugin-packages.md), bundled with the renderer so Settings ›
// Plugins can show each plugin's layer, publisher, version, permissions and dependencies. The
// kernel reads the same files (K1); the renderer only displays them.
import type { Manifest } from "@key/plugin-api";

export type PluginManifest = Pick<Manifest, "id" | "name" | "version" | "publisher" | "description" | "layer" | "dependencies" | "permissions" | "contributes" | "owns">;

const files = {
  ...import.meta.glob<PluginManifest>("../../../../../../../plugins/first-party/*.json", { eager: true, import: "default" }),
  ...import.meta.glob<PluginManifest>("../../../../../../../plugins/org.key.*/manifest.json", { eager: true, import: "default" }),
};

/** Every first-party plugin, kernel and shell first, then core and app plugins by name. */
export const pluginManifests: PluginManifest[] = Object.values(files).sort((a, b) => layerRank(a.layer) - layerRank(b.layer) || a.name.localeCompare(b.name));

function layerRank(layer: string) {
  return ["kernel", "shell", "core", "app", "user"].indexOf(layer);
}
