// Build-only debug generator: discovery exports never start an engine, app or server.
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { packages } from '../tools/plugin-packages.mjs';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), 'key-b2-catalogue-'));
try {
  // Plugin packages' actions (their manifests' specs, docs/architecture/plugin-packages.md) are
  // desktop actions too, as the host lists them.
  const crates = packages(root).filter((p) => p.crate);
  const packageDeps = crates.map((p) => `${p.crate} = { path = ${JSON.stringify(join(root, p.folder, 'crates', p.crate))} }\n`).join('');
  await writeFile(join(temporary, 'Cargo.toml'), `[package]\nname = "key-b2-catalogue"\nversion = "0.1.0"\nedition = "2024"\nlicense = "MIT"\n[[bin]]\nname = "key-b2-catalogue"\npath = "main.rs"\n[dependencies]\nkey-actions = { path = ${JSON.stringify(join(root, 'crates/key-actions'))} }\nkey-office-actions = { path = ${JSON.stringify(join(root, 'plugins/org.key.office/crates/key-office/actions'))} }\n${packageDeps}serde_json = "1"\n[workspace]\n# PDF's engine links Key's patched pdfium-render, as the root workspace does.\n[patch.crates-io]\npdfium-render = { path = ${JSON.stringify(join(root, 'vendor/pdfium-render-tile'))} }\n`);
  const plugins = crates.map((p) => `${p.crate.replaceAll('-', '_')}::plugin()`).join(', ');
  await writeFile(join(temporary, 'main.rs'), `fn main() { let mut desktop = serde_json::to_value(key_actions::desktop_catalogue()).unwrap(); let packages: Vec<serde_json::Value> = [${plugins}].iter().flat_map(|p| p.specs()).collect(); desktop["actions"].as_array_mut().unwrap().extend(packages); println!("{}", serde_json::json!({"desktop": desktop, "main": key_actions::main_catalogue(), "office": key_office_actions::specs().iter().map(|s| s.describe()).collect::<Vec<_>>() })); }\n`);
  const built = spawnSync('cargo', ['run', '--offline', '--quiet', '--manifest-path', join(temporary, 'Cargo.toml')], { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (built.stderr) process.stderr.write(built.stderr);
  if (built.status !== 0) throw Error('Could not generate the Rust action catalogue');
  // Package actions their main part runs (`"target": "main"`) are main's, as main lists them.
  const rust = JSON.parse(built.stdout);
  rust.packageMain = [];
  for (const p of packages(root)) {
    const manifest = JSON.parse(await readFile(join(root, p.folder, 'manifest.json'), 'utf8'));
    // Every action is published (2026-12-04); a third-party action may opt out (`expose: false`).
    for (const { target, ...a } of manifest.contributes?.actions ?? []) if (target === 'main' && a.expose !== false) { rust.main.actions.push({ ...a, destructive: a.destructive ?? false, kinds: ['library'], contexts: ['workspace'], target: 'main' }); rust.packageMain.push(a.name); }
  }
  const input = join(temporary, 'rust.json'); await writeFile(input, JSON.stringify(rust));
  const bundle = join(temporary, 'assemble.mjs');
  const bundled = spawnSync(join(root, 'apps/key-office/node_modules/esbuild/bin/esbuild'), [fileURLToPath(new URL('./assemble-api-reference.ts', import.meta.url)), '--bundle', '--platform=node', '--format=esm', `--outfile=${bundle}`], { cwd: root, stdio: 'inherit' });
  if (bundled.status !== 0) throw Error('Could not bundle the reference generator');
  const result = spawnSync(process.execPath, [bundle, input, resolve(root, 'docs/api'), ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) process.exitCode = result.status ?? 1;
  // WASM plugins' typed `key:api` interfaces follow the same catalogue (tools/regen-plugin-wit.mjs).
  else {
    const wit = spawnSync(process.execPath, [join(root, 'tools/regen-plugin-wit.mjs'), ...(process.argv.includes('--check') ? ['--check'] : [])], { cwd: root, stdio: 'inherit' });
    if (wit.status !== 0) process.exitCode = wit.status ?? 1;
  }
} finally { await rm(temporary, { recursive: true, force: true }); }
