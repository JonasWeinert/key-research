import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const allowed = new Set(["MIT", "MIT OR Apache-2.0", "Unlicense OR MIT", "(MIT OR Apache-2.0) AND Unicode-3.0"]);
export function rustNotices() {
  const metadata = JSON.parse(execFileSync("cargo", ["metadata", "--offline", "--locked", "--format-version", "1", "--manifest-path", join(ROOT,"plugins/org.key.agent/crates/key-agent-core/Cargo.toml")], { encoding: "utf8" }));
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const seen = new Set([metadata.resolve.root]), queue = [...seen];
  while (queue.length) for (const dep of nodes.get(queue.pop()).deps) {
    if (!seen.has(dep.pkg) && dep.dep_kinds.some((kind) => kind.kind !== "dev")) { seen.add(dep.pkg); queue.push(dep.pkg); }
  }
  const packages = metadata.packages.filter((pkg) => seen.has(pkg.id) && pkg.id !== metadata.resolve.root).sort((a,b) => a.name.localeCompare(b.name));
  let text = "key-agent-core third-party notices\n\nNormal and build dependencies from Cargo.lock; test-only dependencies do not ship.\nRegenerate with node tools/key-agent/rust-notices.mjs.\n";
  for (const pkg of packages) {
    if (!allowed.has(pkg.license)) throw new Error(`Unreviewed Rust licence: ${pkg.name} ${pkg.license}`);
    const dir = dirname(pkg.manifest_path);
    const files = readdirSync(dir).filter((file) => /^(LICENSE|LICENCE|COPYING|NOTICE)([._-]|$)/i.test(file)).sort();
    if (!files.length) throw new Error(`Missing published licence text: ${pkg.name}`);
    text += `\n${"=".repeat(72)}\n${pkg.name} ${pkg.version}: ${pkg.license}\n${pkg.repository ?? "https://crates.io/crates/"+pkg.name}\n`;
    for (const file of files) text += `\n--- ${file}\n${readFileSync(join(dir,file),"utf8").trim()}\n`;
  }
  return { text, packages: packages.map(({name,version,license}) => ({name,version,license})) };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const {text, packages} = rustNotices(); const output = join(ROOT,"plugins/org.key.agent/crates/key-agent-core/THIRD-PARTY-NOTICES.txt");
    if (process.argv.includes("--check")) {
      if (!existsSync(output) || readFileSync(output,"utf8") !== text) throw new Error("Rust agent notices are stale");
    } else writeFileSync(output,text);
    console.log(`Verified ${packages.length} normal/build dependencies and their published licence texts`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
