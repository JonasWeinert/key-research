// The developer-mode loader, and the loader of installed packages. Third-party plugins are off
// until the person allows them [Q10]. They come in two ways: the install sheet (Settings ›
// Plugins › Install Plugin…, the kernel's `plugin.install`, M2), which copies a package into
// `<userData>/kernel/installed-plugins/<id>` turned off, run here in the `sideloaded` tier; and
// the developer flag, `--key-plugin-dev=<folder>` or `KEY_PLUGIN_DEV=<folder>[:<folder>]`,
// naming plugin packages on disk: a manifest.json with `runtime: {kind: "jsWorker", entry}`
// and the built bundle at `entry`, or with `runtime: {kind: "wasm", component, world}` and the
// component. JS ones run in the `development` tier, each in a renderer of its own; WASM ones in
// key-plugin-host. Both have the permissions they declare.
//
// An installed package is loaded only while its files are what was installed: the kernel
// recorded their SHA-256 at install and checks it first (`verifiedInstalledFolders`, M2).
//
// A WASM package is pinned the first time Key loads it (K7): its content digest
// (`key-plugin-host digest <dir>`) becomes its pin in the kernel (`packages.pin`), and the host
// loads it only with that digest. A package whose files changed since is refused with a notice
// until the person pins it again: `--key-plugin-repin=<id>` or `KEY_PLUGIN_REPIN=<id>[:<id>]`.
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import type { Manifest } from "@key/plugin-api";
import schema from "../../../../../../../docs/architecture/plugin-interfaces/schema/key-plugin.schema.json";
import { packageFile } from "./webview";
import type { PluginPackage } from "./runtime";
import type { Tier } from "./pool";

export interface DevPlugin extends PluginPackage { root: string }
/** A WASM package from a developer folder, for key-plugin-host. */
export interface DevWasmPackage { manifest: Manifest; root: string }
export type DevPackage = { kind: "jsWorker"; plugin: DevPlugin } | { kind: "wasm"; package: DevWasmPackage };

const validate = new Ajv2020({ allErrors: true, strict: false, validateFormats: false }).compile(schema);
const MAX_BUNDLE = 8 * 1024 * 1024;

/** The folders the developer flag names (none: third-party plugins stay off). */
export function devPluginFolders(argv: readonly string[] = process.argv, env: NodeJS.ProcessEnv = process.env): string[] {
  const flags = argv.filter((a) => a.startsWith("--key-plugin-dev=")).map((a) => a.slice("--key-plugin-dev=".length));
  const fromEnv = (env.KEY_PLUGIN_DEV ?? "").split(":");
  return [...flags, ...fromEnv].filter(Boolean).map((p) => (isAbsolute(p) ? p : resolve(p)));
}

/** The kernel's folder of installed packages (crates/key-kernel/src/install.rs). */
export const INSTALLED_PLUGINS = "installed-plugins";

/** The packages the person installed, under the kernel's data folder: each folder with a
 *  manifest.json (a half-copied `.<id>.installing` folder is skipped). */
export function installedPluginFolders(kernelDataDir: string): string[] {
  const dir = join(kernelDataDir, INSTALLED_PLUGINS);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith(".") && existsSync(join(dir, e.name, "manifest.json")))
    .map((e) => join(dir, e.name))
    .sort();
}

/** M2: the installed packages Key may load: the kernel checks each against the SHA-256 it
 *  recorded at install (`plugins.verifyInstalled`, crates/key-kernel/src/install.rs) before main
 *  reads its code. A package whose files changed is not loaded; the kernel keeps it listed, off,
 *  with the reason Settings › Plugins shows, and the reason is returned here too. A folder is
 *  named after its plugin's id. */
export async function verifiedInstalledFolders(folders: readonly string[], verify: (id: string) => Promise<{ ok: true } | { ok: false; reason: string }>): Promise<{ load: string[]; issues: string[] }> {
  const load: string[] = [];
  const issues: string[] = [];
  for (const folder of folders) {
    const id = basename(folder);
    try {
      const answer = await verify(id);
      if (answer.ok) load.push(folder);
      else issues.push(answer.reason);
    } catch (error) {
      issues.push(`${id} was not loaded: Key could not check its files (${error instanceof Error ? error.message : String(error)}).`);
    }
  }
  return { load, issues };
}

/** The plugin ids the developer flag says to pin again (their package changed on purpose). */
export function devRepinIds(argv: readonly string[] = process.argv, env: NodeJS.ProcessEnv = process.env): Set<string> {
  const flags = argv.filter((a) => a.startsWith("--key-plugin-repin=")).map((a) => a.slice("--key-plugin-repin=".length));
  return new Set([...flags, ...(env.KEY_PLUGIN_REPIN ?? "").split(":")].filter(Boolean));
}

/** Reads and checks one plugin package of either runtime; throws with what is wrong. */
export async function loadDevPackage(root: string, tier: Tier = "development"): Promise<DevPackage> {
  const manifest = JSON.parse(await readFile(resolve(root, "manifest.json"), "utf8")) as Manifest;
  if (!validate(manifest)) throw new Error(`${root}/manifest.json: ${(validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`).join("; ")}`);
  if (manifest.layer !== "user") throw new Error(`${manifest.id}: a third-party plugin's layer is "user"`);
  if (manifest.id.startsWith("org.key.")) throw new Error(`${manifest.id}: org.key.* is Key's own namespace`);
  if (manifest.runtime.kind === "wasm") {
    const component = await packageFile(root, manifest.runtime.component);
    if (!component) throw new Error(`${manifest.id}: ${manifest.runtime.component} is not a file in the package (build it first)`);
    return { kind: "wasm", package: { manifest, root } };
  }
  if (manifest.runtime.kind !== "jsWorker") throw new Error(`${manifest.id}: the developer loader runs jsWorker and wasm plugins`);
  const entry = await packageFile(root, manifest.runtime.entry);
  if (!entry) throw new Error(`${manifest.id}: ${manifest.runtime.entry} is not a file in the package (build it first)`);
  if ((await stat(entry)).size > MAX_BUNDLE) throw new Error(`${manifest.id}: the bundle is over 8 MB`);
  return { kind: "jsWorker", plugin: { manifest, root, tier, bundle: await readFile(entry, "utf8") } };
}

/** Reads and checks one JS plugin package; throws with what is wrong (a WASM one included). */
export async function loadDevPlugin(root: string): Promise<DevPlugin> {
  const loaded = await loadDevPackage(root);
  if (loaded.kind !== "jsWorker") throw new Error(`${loaded.package.manifest.id}: a WASM package runs in the plugin host, not a worker`);
  return loaded.plugin;
}

/** What pinning needs: the package's digest (computed by key-plugin-host) and the kernel. */
export interface PinDeps {
  digest(root: string): Promise<string>;
  pin(id: string, sha256: string, repin: boolean): Promise<{ status: "pinned" | "verified" | "repinned"; sha256: string } | { status: "changed"; pinned: string; found: string }>;
  repin?: Set<string>;
}

/** Checks developer WASM packages against their install-time pins (K7): the ones the host may
 *  load, with their pins, and a message for each one it may not. */
export async function pinDevPackages(packages: DevWasmPackage[], deps: PinDeps): Promise<{ load: { root: string; pin: string; id: string }[]; issues: string[] }> {
  const load: { root: string; pin: string; id: string }[] = [];
  const issues: string[] = [];
  for (const p of packages) {
    const id = p.manifest.id;
    try {
      const answer = await deps.pin(id, await deps.digest(p.root), deps.repin?.has(id) ?? false);
      if (answer.status === "changed") issues.push(`${id} changed since it was first loaded, so Key did not load it. If you rebuilt it, start Key with --key-plugin-repin=${id} to trust the new build.`);
      else load.push({ root: p.root, pin: answer.sha256, id });
    } catch (error) {
      issues.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { load, issues };
}

/** A package folder's content digest, as key-plugin-host computes it. */
export function hostDigest(executable: string): (root: string) => Promise<string> {
  return (root) => new Promise((done, fail) => execFile(executable, ["digest", root], { timeout: 60_000 }, (error, stdout) => (error ? fail(error) : done(String(stdout).trim()))));
}
