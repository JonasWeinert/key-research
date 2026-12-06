// Checks Key Cite for LibreOffice and packs src/ into dist/key-cite.oxt (a zip), which Key
// installs with LibreOffice's own `unopkg add` while LibreOffice is closed.
//   node integrations/libreoffice-key-cite/build.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const out = join(root, "dist", "key-cite.oxt");
const files = ["description.xml", "META-INF/manifest.xml", "Addons.xcu", "python/key_cite.py", "python/pythonpath/key_cite_core.py"];

for (const file of files.filter((f) => f.endsWith(".py"))) execFileSync("python3", ["-I", "-m", "py_compile", join(src, file)], { stdio: "inherit" });
const version = readFileSync(join(src, "description.xml"), "utf8").match(/<version value="([\d.]+)"/)?.[1];
if (!version) throw new Error("description.xml needs a version");
if (!readFileSync(join(src, "Addons.xcu"), "utf8").includes("key-cite.oxt|python|key_cite.py$insert_citation")) throw new Error("Addons.xcu must name key-cite.oxt's script");

mkdirSync(dirname(out), { recursive: true });
rmSync(out, { force: true });
// -X leaves out extended attributes; -D no directory entries; files in a fixed order.
execFileSync("zip", ["-q", "-X", "-D", out, ...files], { cwd: src, stdio: "inherit" });
rmSync(join(src, "python", "__pycache__"), { recursive: true, force: true });
rmSync(join(src, "python", "pythonpath", "__pycache__"), { recursive: true, force: true });
console.log(`Built ${out} (Key Cite for LibreOffice ${version})`);
