// B1 item 19: every action, command, source file (component) and crate is owned by exactly one
// first-party manifest (plugins/first-party/*.json, `owns`). `node scripts/ownership.mjs` prints
// what is unowned or doubly owned; renderer/plugins/ownership.test.ts fails on either.
import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, relative, resolve } from 'node:path';

/** The repository root: from this file, or (where a test runner serves modules by URL) the
 *  nearest directory above the working directory that has plugins/first-party. */
function findRepo() {
  if (import.meta.url.startsWith('file:')) return resolve(dirname(fileURLToPath(import.meta.url)), '../../..') + '/';
  for (let dir = process.cwd(); dir !== dirname(dir); dir = dirname(dir)) if (existsSync(resolve(dir, 'plugins/first-party'))) return dir + '/';
  throw new Error('plugins/first-party not found above ' + process.cwd());
}
export const repo = findRepo();
export const manifestDir = resolve(repo, 'plugins/first-party');
/** Source roots whose files are components: the app's processes and the shared packages. */
export const sourceRoots = ['apps/key-office/apps/key/src', 'apps/key-office/packages/design-system/src', 'apps/key-office/packages/office-kit/src', 'apps/key-office/packages/docx-ui/src', 'apps/key-office/packages/pptx-ui/src'];
const slash = (value) => value.replaceAll('\\', '/');

/** First-party plugin packages (docs/architecture/plugin-packages.md): `plugins/org.key.<name>/`
 *  with a manifest.json; everything in the folder belongs to that plugin. */
export async function packageDirs(root = repo) {
  const dir = resolve(root, 'plugins');
  return (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory() && e.name.startsWith('org.key.') && existsSync(resolve(dir, e.name, 'manifest.json'))).map((e) => `plugins/${e.name}`).sort();
}

/** Every first-party manifest: the areas not yet moved (plugins/first-party/*.json) and the
 *  packages', each package owning its own folder. */
export async function loadManifests(dir = manifestDir) {
  const names = (await readdir(dir)).filter((n) => n.endsWith('.json')).sort();
  const flat = await Promise.all(names.map(async (name) => ({ file: `plugins/first-party/${name}`, ...JSON.parse(await readFile(resolve(dir, name), 'utf8')) })));
  const root = resolve(dir, '../..') + '/';
  const packages = await Promise.all((await packageDirs(root)).map(async (folder) => {
    const manifest = JSON.parse(await readFile(resolve(root, folder, 'manifest.json'), 'utf8'));
    return { file: `${folder}/manifest.json`, package: folder, ...manifest, owns: { ...manifest.owns, paths: [`${folder}/**`, ...(manifest.owns?.paths ?? [])] } };
  }));
  return [...flat, ...packages];
}

/** `a.b.*` matches names under `a.b.`; anything else matches exactly. */
export const nameMatches = (pattern, name) => (pattern.endsWith('.*') ? name.startsWith(pattern.slice(0, -1)) : pattern === name);

const globCache = new Map();
/** `*` within one path segment, `**` across segments. */
export function globMatches(glob, path) {
  let re = globCache.get(glob);
  if (!re) {
    const source = glob.split('**').map((part) => part.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*');
    globCache.set(glob, (re = new RegExp(`^${source}$`)));
  }
  return re.test(path);
}

async function walk(directory) {
  if (!existsSync(directory)) return [];
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((e) => (e.isDirectory() ? (e.name === 'node_modules' || e.name === 'dist' ? [] : walk(resolve(directory, e.name))) : [resolve(directory, e.name)])));
  return nested.flat();
}

/** Component files: non-test TS/TSX sources under the source roots and the packages' `ui/`
 *  and `main/` folders. */
export async function componentFiles(root = repo) {
  const packages = (await packageDirs(root)).flatMap((p) => [`${p}/ui`, `${p}/main`]);
  const all = (await Promise.all([...sourceRoots, ...packages].map((r) => walk(resolve(root, r))))).flat();
  return all.map((f) => slash(relative(root, f))).filter((f) => /\.(tsx?|mts)$/.test(f) && !/\.test\.|\.d\.ts$|\/__tests__\//.test(f)).sort();
}

/** The GPUI reader experiment's crates: outside the app (plugins.md §1, last row; M9 reuses
 *  key-extension-wasm and -package, which join a manifest then). */
export const OUTSIDE_THE_APP = ['key-editor-core', 'key-editor-gpui', 'key-extension-api', 'key-extension-gpui', 'key-extension-host', 'key-extension-package', 'key-extension-wasm', 'key-pdf-extension-api', 'key-pdf-gpui', 'key-ui-core', 'key-ui-gpui', 'key-workspace-core'];

/** Workspace crates: every crates/<name>/Cargo.toml, less the experiment's, and every package's
 *  plugins/<id>/crates/<name>. */
export async function crateNames(root = repo) {
  return (await crateDirs(root)).map((d) => d.split('/').pop()).sort();
}

/** Each crate's folder, repository-relative. */
export async function crateDirs(root = repo) {
  const list = async (folder) => {
    const dir = resolve(root, folder);
    if (!existsSync(dir)) return [];
    return (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory() && existsSync(resolve(dir, e.name, 'Cargo.toml'))).map((e) => `${folder}/${e.name}`);
  };
  const app = (await list('crates')).filter((d) => !OUTSIDE_THE_APP.includes(d.split('/').pop()));
  const packages = (await Promise.all((await packageDirs(root)).map((p) => list(`${p}/crates`)))).flat();
  return [...app, ...packages].sort();
}

/** Desktop catalogue, Office definitions and literal command registrations from the committed
 *  catalogue fixture and inventory (the TS-side ui.*, os.* and workspace.* specs are added by
 *  the caller, which can import them). */
export async function inventoried(root = repo) {
  const desktop = JSON.parse(await readFile(resolve(root, 'crates/key-actions/fixtures/desktop.json'), 'utf8'));
  const main = JSON.parse(await readFile(resolve(root, 'crates/key-actions/fixtures/main.json'), 'utf8'));
  const inventory = JSON.parse(await readFile(resolve(root, 'docs/program/b1-inventory.json'), 'utf8'));
  // Office's host names are listed in the register as office.* (crates/key-actions aliases).
  const { aliases } = JSON.parse(await readFile(resolve(root, 'crates/key-actions/fixtures/register.json'), 'utf8'));
  return {
    actions: [...desktop.actions.map((a) => a.name), ...main.actions.map((a) => a.name), ...inventory.officeDefinitions.map((d) => aliases[d.name] ?? `office.${d.name}`)],
    // Command-registry commands; the other registrations are local action ids (a share
    // section's, an action bar's), owned with the file that declares them.
    commands: inventory.registrations.filter((r) => r.id && r.kind === 'command').map((r) => r.id),
  };
}

function owners(manifests, kind, value, matches) {
  return manifests.filter((m) => (m.owns?.[kind] ?? []).some((p) => matches(p, value))).map((m) => m.id);
}

/** Every unowned or doubly owned action, command, file and crate. */
export function ownership(manifests, { actions, commands, paths, crates }) {
  const report = { unowned: {}, doubly: {} };
  const kinds = { actions: [actions, nameMatches], commands: [commands, nameMatches], paths: [paths, globMatches], crates: [crates, (p, v) => p === v] };
  for (const [kind, [values, matches]] of Object.entries(kinds)) {
    report.unowned[kind] = [];
    report.doubly[kind] = [];
    for (const value of [...new Set(values)].sort()) {
      const found = owners(manifests, kind, value, matches);
      if (!found.length) report.unowned[kind].push(value);
      else if (found.length > 1) report.doubly[kind].push(`${value}: ${found.join(', ')}`);
    }
  }
  return report;
}

/** The plugin that owns a file (the layer lint's map from file to layer). */
export function fileOwner(manifests, path) {
  return manifests.find((m) => (m.owns?.paths ?? []).some((g) => globMatches(g, path)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const manifests = await loadManifests();
  const { actions, commands } = await inventoried();
  const report = ownership(manifests, { actions, commands, paths: await componentFiles(), crates: await crateNames() });
  for (const side of ['unowned', 'doubly']) for (const [kind, list] of Object.entries(report[side])) if (list.length) console.log(`${side} ${kind} (${list.length}):\n  ${list.join('\n  ')}`);
}
