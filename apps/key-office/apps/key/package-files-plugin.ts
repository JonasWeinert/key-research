import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
// @ts-expect-error: a plain ESM tool without types.
import { packageFilesJson } from "../../tools/plugin-packages.mjs";

/** Where the index goes: beside the module that reads it, ignored by git. */
export const PACKAGE_FILES_INDEX = resolve(__dirname, "src/renderer/contributions/package-files.json");

/** Writes each plugin package's source files (tools/plugin-packages.mjs `packageFiles`: what
 *  git keeps in plugins/<id>/) before a build, dev server or test run, so Settings › Plugins
 *  counts them in the packaged app too and nobody regenerates a committed file. */
export function writePackageFilesIndex(): void {
  const json = (packageFilesJson as () => string)();
  if (!existsSync(PACKAGE_FILES_INDEX) || readFileSync(PACKAGE_FILES_INDEX, "utf8") !== json) writeFileSync(PACKAGE_FILES_INDEX, json);
}

/** The same as a Vite plugin, for the renderer's builds and dev server. */
export function packageFilesIndex(): Plugin {
  return { name: "key-package-files", buildStart: writePackageFilesIndex };
}
