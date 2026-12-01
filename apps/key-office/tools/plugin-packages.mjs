// The plugin packages' registration entry (docs/architecture/plugin-packages.md). A first-party
// package is a folder plugins/org.key.<name>/ with a manifest.json. This writes, from those
// manifests, what links each package's Rust crate (`runtime: {kind: "rust", crate}`) into the
// workspace host:
//   - crates/key-desktop-host/Cargo.toml, the block between `# BEGIN plugin packages` and
//     `# END plugin packages`: one path dependency per crate;
//   - crates/key-desktop-host/src/plugins.rs: `first_party()`, the list the host starts its
//     packages from, and each package's host tests (plugins/<id>/tests/host.rs);
//   - apps/key-office/apps/key/src/renderer/contributions/package-files.json: each package's
//     source files (its folder, without build output), which Settings › Plugins shows as the
//     files the plugin owns, as it shows `owns.paths` for areas not moved yet.
// The kernel reads the manifests themselves; the renderer and main find a package's ui/ and
// main/ modules by the bundler's glob. Nothing else names a package.
//
//   node tools/plugin-packages.mjs           write both
//   node tools/plugin-packages.mjs --check   exit 1 when either is out of date
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const cargoFile = resolve(repo, 'crates/key-desktop-host/Cargo.toml');
const listFile = resolve(repo, 'crates/key-desktop-host/src/plugins.rs');
const filesFile = resolve(repo, 'apps/key-office/apps/key/src/renderer/contributions/package-files.json');
/** Folders inside a package that hold build output or dependencies, not its sources. */
const NOT_SOURCES = new Set(['target', 'node_modules', 'dist', 'out']);

/** Every first-party package: folder, manifest and the Rust crate it registers, if any. */
export function packages(root = repo) {
  return readdirSync(resolve(root, 'plugins'), { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith('org.key.') && existsSync(resolve(root, 'plugins', e.name, 'manifest.json')))
    .map((e) => {
      const folder = `plugins/${e.name}`;
      const manifest = JSON.parse(readFileSync(resolve(root, folder, 'manifest.json'), 'utf8'));
      if (manifest.id !== e.name) throw Error(`${folder}: the folder must be named for the plugin id (${manifest.id})`);
      const crate = manifest.runtime?.kind === 'rust' ? manifest.runtime.crate : undefined;
      if (crate && !existsSync(resolve(root, folder, 'crates', crate, 'Cargo.toml'))) throw Error(`${folder}: runtime.crate ${crate} is not at crates/${crate}`);
      // A crate that runs as a process of its own (`[package.metadata.key-plugin] process = "<bin>"`,
      // like the agent's key-agent-host) is supervised by its main part, not linked into the host.
      const own = crate && /\[package\.metadata\.key-plugin\][^[]*\bprocess\s*=/.test(readFileSync(resolve(root, folder, 'crates', crate, 'Cargo.toml'), 'utf8'));
      return { id: manifest.id, folder, crate: own ? undefined : crate, hostTests: existsSync(resolve(root, folder, 'tests/host.rs')) };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

const BEGIN = '# BEGIN plugin packages (apps/key-office/tools/plugin-packages.mjs writes this block)';
const END = '# END plugin packages';

export function cargoBlock(list) {
  return [BEGIN, ...list.filter((p) => p.crate).map((p) => `${p.crate} = { path = "../../${p.folder}/crates/${p.crate}" }`), END].join('\n');
}

export function registrationList(list) {
  const rust = list.filter((p) => p.crate);
  const lines = [
    '// Written by apps/key-office/tools/plugin-packages.mjs from the plugin packages\' manifests',
    '// (plugins/org.key.*/manifest.json, `runtime.kind: "rust"`). Do not edit; run the tool.',
    '//',
    '// The one registration entry for compiled-in plugin packages (docs/architecture/plugin-packages.md):',
    '// the host starts each from this list (key_plugin::Plugins) and dispatches to it by command and',
    '// action, so nothing else in the host names a package.',
    '',
    '/// Every first-party Rust plugin package this host links.',
    'pub fn first_party() -> Vec<key_plugin::NativePlugin> {',
    `    vec![${rust.map((p) => `${p.crate.replaceAll('-', '_')}::plugin()`).join(', ')}]`,
    '}',
  ];
  for (const p of rust.filter((p) => p.hostTests)) {
    lines.push('', `/// ${p.id} over this host's real seams.`, '#[cfg(test)]', `#[path = "../../../${p.folder}/tests/host.rs"]`, `mod ${p.id.replaceAll('.', '_')}_host_tests;`);
  }
  return lines.join('\n') + '\n';
}

/** Each package's source files, relative to its folder, sorted: `{ "<id>": [...] }`. */
export function packageFiles(root = repo) {
  // Only files git would keep (tracked, or new and not ignored): ignored downloads and build output differ per machine.
  const listed = (dir) => execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', '--', '.'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0').filter(Boolean)
    .filter((f) => existsSync(resolve(dir, f)) && !f.split('/').some((part) => part.startsWith('.') || NOT_SOURCES.has(part)));
  return Object.fromEntries(packages(root).map((p) => [p.id, listed(resolve(root, p.folder)).sort()]));
}
export const packageFilesJson = (root = repo) => JSON.stringify(packageFiles(root), null, 2) + '\n';

/** What is out of date: [] when the generated files match the manifests and the packages. */
export function stale(root = repo) {
  const list = packages(root);
  const cargo = readFileSync(cargoFile, 'utf8');
  const out = [];
  if (!cargo.includes(cargoBlock(list))) out.push('crates/key-desktop-host/Cargo.toml (plugin packages block)');
  if (!existsSync(listFile) || readFileSync(listFile, 'utf8') !== registrationList(list)) out.push('crates/key-desktop-host/src/plugins.rs');
  if (!existsSync(filesFile) || readFileSync(filesFile, 'utf8') !== packageFilesJson(root)) out.push('apps/key-office/apps/key/src/renderer/contributions/package-files.json');
  return out;
}

function write() {
  const list = packages();
  let cargo = readFileSync(cargoFile, 'utf8');
  const block = cargoBlock(list);
  const at = cargo.indexOf('# BEGIN plugin packages');
  if (at >= 0) cargo = cargo.slice(0, at) + block + cargo.slice(cargo.indexOf(END, at) + END.length);
  else cargo = cargo.replace(/\[dependencies\]\n/, `[dependencies]\n${block}\n`);
  writeFileSync(cargoFile, cargo);
  writeFileSync(listFile, registrationList(list));
  writeFileSync(filesFile, packageFilesJson());
  console.log(`plugin packages: ${list.length} (${list.filter((p) => p.crate).map((p) => p.crate).join(', ') || 'no crates'})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const out = stale();
    for (const file of out) console.log(`STALE ${file} (run node tools/plugin-packages.mjs)`);
    process.exitCode = out.length ? 1 : 0;
  } else write();
}
