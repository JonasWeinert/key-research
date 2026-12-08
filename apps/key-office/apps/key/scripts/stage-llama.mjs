// Stages what Key.app ships of llama.cpp: `llama-server` (the only program Key starts,
// key-embed's `server_binary`), every library it loads, and the licence. The fetched release
// (fetch-llama.mjs) also holds some twenty other tools and their libraries, which stay out.
// The list is read from the binaries themselves, so a new llama.cpp release needs no edit here.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/** The `@rpath/` libraries a Mach-O file names. */
function rpathLibraries(file) {
  const lines = execFileSync("otool", ["-L", file], { encoding: "utf8" }).split("\n").slice(1);
  return lines.map((line) => line.trim().split(" ")[0]).filter((name) => name.startsWith("@rpath/")).map((name) => name.slice("@rpath/".length));
}

/** The file names in `from` that `llama-server` needs: itself, its libraries, and each link on the way to them. */
export function llamaRuntimeFiles(from) {
  const names = new Set();
  const queue = ["llama-server"];
  while (queue.length) {
    const name = queue.pop();
    if (names.has(name)) continue;
    const path = join(from, name);
    if (!existsSync(path)) throw new Error(`llama.cpp: ${name} is needed by llama-server and missing from ${from}`);
    names.add(name);
    // A versioned library is a chain of links (libllama.0.dylib -> libllama.0.8.0.dylib).
    if (lstatSync(path).isSymbolicLink()) {
      const target = readlinkSync(path);
      if (dirname(resolve(from, target)) !== resolve(from)) throw new Error(`llama.cpp: ${name} links outside its folder (${target})`);
      queue.push(basename(target));
    } else queue.push(...rpathLibraries(path));
  }
  for (const name of readdirSync(from)) if (/^LICEN[CS]E/i.test(name)) names.add(name);
  return [...names].sort();
}

/** Copies the runtime from the fetched release `from` into `to` (emptied first). */
export function stageLlama(from, to) {
  if (process.platform !== "darwin") throw new Error("stage-llama reads Mach-O files; packaging on this platform needs its own list");
  const files = llamaRuntimeFiles(from);
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  for (const name of files) cpSync(join(from, name), join(to, name), { verbatimSymlinks: true });
  return files;
}
