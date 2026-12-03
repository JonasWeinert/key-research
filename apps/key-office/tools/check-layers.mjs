// The layer lint (docs/architecture/plugins.md §1, migration step M3). Each source file and
// crate belongs to the first-party manifest that owns it (plugins/first-party, `owns`), and so
// to its layer: kernel < shell < core < app. A violation is an import or crate dependency that
//   - goes up a layer (the kernel imports nothing above it; the shell imports no plugin), or
//   - crosses from one plugin into another's internals (plugins meet through seams and actions).
// Today's violations are warnings, recorded in tools/layer-baseline.json, which may only shrink:
// a new violation fails, and so does a baseline entry that no longer happens (remove it with
// `--update`, which never adds one).
//
//   node tools/check-layers.mjs            report; exit 1 on a new or a stale entry
//   node tools/check-layers.mjs --update   drop stale entries from the baseline
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { componentFiles, crateDirs, fileOwner, loadManifests, repo } from '../scripts/ownership.mjs';
import { stale as registrationStale } from './plugin-packages.mjs';

export const baselineFile = resolve(repo, 'apps/key-office/tools/layer-baseline.json');
const RANK = { kernel: 0, shell: 1, core: 2, app: 3, user: 4 };
const ALIASES = {
  '@key/docx-ui': 'plugins/org.key.office/ui/docx-ui/src/index.ts',
  '@key/office-kit': 'plugins/org.key.office/ui/office-kit/src/index.ts',
  '@key/pptx-ui': 'plugins/org.key.office/ui/pptx-ui/src/index.ts',
  '@key/design-system': 'apps/key-office/packages/design-system/src/index.ts',
};
const IMPORT = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;

function resolveImport(from, spec, known) {
  let base;
  if (spec.startsWith('.')) base = resolve(repo, dirname(from), spec).slice(repo.length);
  else {
    const alias = Object.keys(ALIASES).find((a) => spec === a || spec.startsWith(`${a}/`));
    if (!alias) return undefined;
    base = spec === alias ? ALIASES[alias].replace(/\.ts$/, '') : `${dirname(ALIASES[alias])}/${spec.slice(alias.length + 1)}`;
  }
  base = base.replace(/^\/+/, '');
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`, base.replace(/\.js$/, '.ts')]) if (known.has(candidate)) return candidate;
  return undefined;
}

/** A dependency breaks the layering when it goes up a layer or into another plugin. */
function breaks(from, to) {
  if (!from || !to || from.id === to.id) return false;
  if (RANK[to.layer] > RANK[from.layer]) return true;
  const plugin = (m) => m.layer === 'core' || m.layer === 'app' || m.layer === 'user';
  return plugin(from) && plugin(to);
}

async function tsViolations(manifests) {
  const files = await componentFiles();
  const known = new Set(files);
  const out = [];
  for (const file of files) {
    const text = await readFile(resolve(repo, file), 'utf8');
    const from = fileOwner(manifests, file);
    for (const match of text.matchAll(IMPORT)) {
      const spec = match[1] ?? match[2] ?? match[3];
      if (/^import\s+type\b|^export\s+type\b/.test(match[0])) continue; // types are not a runtime dependency
      const target = resolveImport(file, spec, known);
      const to = target && fileOwner(manifests, target);
      if (breaks(from, to)) out.push(`${file} -> ${target} (${from.id} -> ${to.id})`);
    }
  }
  return out;
}

/** The registration entry: the block of plugin package crates a host links, generated from
 *  the manifests (tools/plugin-packages.mjs). It is how the kernel loads packages, not an import. */
export const REGISTRATION_BLOCK = /# BEGIN plugin packages[^\n]*\n[\s\S]*?# END plugin packages/g;

const DEV_DEPENDENCIES = /^\[dev-dependencies\][^\n]*\n(?:(?!\[)[^\n]*\n?)*/gm;

async function crateViolations(manifests) {
  const owner = (crate) => manifests.find((m) => (m.owns?.crates ?? []).includes(crate));
  const dirs = await crateDirs();
  const where = new Map(dirs.map((d) => [d.split('/').pop(), d]));
  const out = [];
  for (const dir of dirs) {
    const crate = dir.split('/').pop();
    // Test-only crates are not a runtime dependency (as `import type` is not): a package's tests
    // may read files with another area's parsers, which it reaches through a seam at run time.
    const text = (await readFile(resolve(repo, dir, 'Cargo.toml'), 'utf8')).replace(REGISTRATION_BLOCK, '').replace(DEV_DEPENDENCIES, '');
    for (const [, dep] of text.matchAll(/path\s*=\s*"(?:\.\.\/)+(?:[a-zA-Z0-9._-]+\/)*?([a-z0-9-]+)"/g)) {
      const from = owner(crate), to = owner(dep);
      if (breaks(from, to)) out.push(`${dir} -> ${where.get(dep) ?? dep} (${from.id} -> ${to.id})`);
    }
  }
  return out;
}

/** Every current violation, sorted. */
export async function layerViolations() {
  const manifests = await loadManifests();
  return [...new Set([...(await tsViolations(manifests)), ...(await crateViolations(manifests))])].sort();
}

/** New violations (not in the baseline) and stale baseline entries (no longer happening). */
export async function checkLayers() {
  const now = await layerViolations();
  const file = existsSync(baselineFile) ? JSON.parse(await readFile(baselineFile, 'utf8')) : {};
  const baseline = file.violations ?? [];
  const reasons = file.reasons ?? [];
  // Every accepted entry says why it stays: a reason whose `match` is part of the entry.
  const unexplained = baseline.filter((v) => !reasons.some((r) => v.includes(r.match)));
  return { now, baseline, reasons, unexplained, added: now.filter((v) => !baseline.includes(v)), stale: baseline.filter((v) => !now.includes(v)) };
}
const NOTE = 'Layer violations accepted for now; this list may only shrink (tools/check-layers.mjs). Each entry needs a reason (`reasons`: `match` is part of the entry).';

if (process.argv[1] && resolve(process.argv[1]) === resolve(repo, 'apps/key-office/tools/check-layers.mjs')) {
  const { now, baseline, reasons, unexplained, added, stale } = await checkLayers();
  if (process.argv.includes('--init') && !existsSync(baselineFile)) {
    await writeFile(baselineFile, JSON.stringify({ note: NOTE, violations: now, reasons: [] }, null, 2) + '\n');
    console.log(`baseline written: ${now.length} violations`);
  } else if (process.argv.includes('--update')) {
    await writeFile(baselineFile, JSON.stringify({ note: NOTE, violations: baseline.filter((v) => now.includes(v)), reasons: reasons.filter((r) => now.some((v) => baseline.includes(v) && v.includes(r.match))) }, null, 2) + '\n');
    console.log(`baseline: ${baseline.length - stale.length} (removed ${stale.length})${added.length ? `; ${added.length} new violations are not added` : ''}`);
  } else {
    console.log(`layer lint: ${now.length} violations, baseline ${baseline.length} (warnings)`);
    for (const v of added) console.log(`NEW  ${v}`);
    for (const v of stale) console.log(`GONE ${v} (run with --update to shrink the baseline)`);
  }
  for (const v of unexplained) console.log(`UNEXPLAINED ${v} (add a reason to the baseline's reasons)`);
  // The packages' registration entry must match their manifests (tools/plugin-packages.mjs).
  const registration = registrationStale();
  for (const file of registration) console.log(`STALE ${file} (run node tools/plugin-packages.mjs)`);
  process.exitCode = added.length || unexplained.length || registration.length || (stale.length && !process.argv.includes('--update')) ? 1 : 0;
}
