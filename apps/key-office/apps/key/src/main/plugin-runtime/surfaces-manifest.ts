// What a plugin manifest lets the shell show: its summary and the components it may mount.
// Shared by JS plugins' IPC (ipc.ts) and WASM plugins' kit surfaces (wasm-surfaces.ts).
import type { Manifest, UiSource } from "@key/plugin-api";

/** What the shell is told about a running third-party plugin. */
export interface PluginSummary { id: string; name: string; version: string; contributes: Manifest["contributes"]; permissions: Manifest["permissions"] }

const tree = (ui: UiSource | null | undefined) => (ui?.kind === "tree" ? ui.render : undefined);
/** Every component name a manifest lets the shell mount. */
export function mountableComponents(manifest: Manifest): Set<string> {
  const c = manifest.contributes ?? {};
  const names = [...(c.panels ?? []).map((p) => tree(p.ui)), ...(c.inspectorSections ?? []).map((s) => tree(s.ui)), ...(c.views ?? []).map((v) => tree(v.ui)), ...(c.columnTypes ?? []).flatMap((t) => [tree(t.cell), tree(t.editor)])];
  return new Set(names.filter((n): n is string => !!n));
}
export function webviewEntries(manifest: Manifest): Set<string> {
  const c = manifest.contributes ?? {};
  return new Set([...(c.panels ?? []), ...(c.inspectorSections ?? []), ...(c.views ?? [])].flatMap((x) => (x.ui.kind === "webview" ? [x.ui.entry] : [])));
}
