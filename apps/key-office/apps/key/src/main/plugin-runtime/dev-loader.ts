// The developer-mode loader (phase 3 brings real sideloading, the directory and the install
// sheet). Third-party plugins are off until the person allows them [Q10]; for now the only way
// in is the developer flag, `--key-plugin-dev=<folder>` or `KEY_PLUGIN_DEV=<folder>[:<folder>]`,
// naming plugin packages on disk: a manifest.json with `runtime: {kind: "jsWorker", entry}`
// and the built bundle at `entry`. They run in the `development` tier, each in a renderer of
// its own, with the permissions they declare.
import { readFile, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import type { Manifest } from "@key/plugin-api";
import schema from "../../../../../../../docs/architecture/plugin-interfaces/schema/key-plugin.schema.json";
import { packageFile } from "./webview";
import type { PluginPackage } from "./runtime";

export interface DevPlugin extends PluginPackage { root: string }

const validate = new Ajv2020({ allErrors: true, strict: false, validateFormats: false }).compile(schema);
const MAX_BUNDLE = 8 * 1024 * 1024;

/** The folders the developer flag names (none: third-party plugins stay off). */
export function devPluginFolders(argv: readonly string[] = process.argv, env: NodeJS.ProcessEnv = process.env): string[] {
  const flags = argv.filter((a) => a.startsWith("--key-plugin-dev=")).map((a) => a.slice("--key-plugin-dev=".length));
  const fromEnv = (env.KEY_PLUGIN_DEV ?? "").split(":");
  return [...flags, ...fromEnv].filter(Boolean).map((p) => (isAbsolute(p) ? p : resolve(p)));
}

/** Reads and checks one plugin package; throws with what is wrong. */
export async function loadDevPlugin(root: string): Promise<DevPlugin> {
  const manifest = JSON.parse(await readFile(resolve(root, "manifest.json"), "utf8")) as Manifest;
  if (!validate(manifest)) throw new Error(`${root}/manifest.json: ${(validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`).join("; ")}`);
  if (manifest.layer !== "user") throw new Error(`${manifest.id}: a third-party plugin's layer is "user"`);
  if (manifest.id.startsWith("org.key.")) throw new Error(`${manifest.id}: org.key.* is Key's own namespace`);
  if (manifest.runtime.kind !== "jsWorker") throw new Error(`${manifest.id}: the developer loader runs jsWorker plugins`);
  const entry = await packageFile(root, manifest.runtime.entry);
  if (!entry) throw new Error(`${manifest.id}: ${manifest.runtime.entry} is not a file in the package (build it first)`);
  if ((await stat(entry)).size > MAX_BUNDLE) throw new Error(`${manifest.id}: the bundle is over 8 MB`);
  return { manifest, root, tier: "development", bundle: await readFile(entry, "utf8") };
}
