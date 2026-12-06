// The merge gate's golden step: every group folder tests/golden/specimens/<group>/ with a
// golden.json is captured fresh and compared with its baseline.json (specimen-diff's noise floor,
// zero changed pixels allowed). A group needs only its folder; this script lists none by name.
// Pixel goldens are kept only for the review surfaces (docs/program/roadmap-2026-12.md §2.9), so
// the one group is review/; other screens get specimens that are looked at, not goldens.
//
//   golden.json: { "capture": ["scripts/x.cjs", "--golden", "--out", "{out}"], "cwd": "apps/key-office" }
//     cwd is relative to the repo; "{out}" is the fresh folder the capture writes its PNGs into.
//   baseline.json: { "version": 1, "revision": "<sha>", "shots": [{ "file", "width", "height", "sha256" }] }
//
//   node scripts/golden-gate.mjs [--only review] [--keep DIR]
//   node scripts/golden-gate.mjs --capture review      write a new baseline into the group's folder
//   node scripts/golden-gate.mjs --list                print the groups and their image counts; captures nothing
import { spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, copyFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { comparePixels, decode, hash } from './specimen-diff.mjs';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const root = resolve(repo, 'tests/golden/specimens');
const argv = process.argv.slice(2);
const option = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const only = option('--only')?.split(',').filter(Boolean);
const capture = option('--capture');

export const groups = () => readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(root, d.name, 'golden.json')))
  .map((d) => d.name).sort();

function run(group, out) {
  const config = JSON.parse(readFileSync(join(root, group, 'golden.json'), 'utf8'));
  const [script, ...args] = config.capture.map((a) => a.replaceAll('{out}', out));
  const started = Date.now();
  const r = spawnSync(process.execPath, [script, ...args], { cwd: resolve(repo, config.cwd ?? '.'), stdio: 'inherit' });
  if (r.status !== 0) throw Error(`${group}: capture failed (${r.error?.message ?? `exit ${r.status}`})`);
  console.log(`${group}: captured in ${Math.round((Date.now() - started) / 1000)} s`);
}

function compare(group, out) {
  const manifest = JSON.parse(readFileSync(join(root, group, 'baseline.json'), 'utf8'));
  if (manifest.version !== 1 || !/^[a-f0-9]{40}$/.test(manifest.revision) || !Array.isArray(manifest.shots)) throw Error(`${group}: baseline provenance is missing or invalid`);
  const captured = readdirSync(out).filter((f) => f.endsWith('.png'));
  const expected = new Set(manifest.shots.map((s) => s.file));
  const problems = [];
  for (const f of captured) if (!expected.has(f)) problems.push(`${f}: captured but not in the baseline`);
  for (const entry of manifest.shots) {
    const file = join(root, group, entry.file);
    if (!existsSync(file)) { problems.push(`${entry.file}: baseline image missing`); continue; }
    if (!captured.includes(entry.file)) { problems.push(`${entry.file}: not captured`); continue; }
    const before = readFileSync(file);
    if (hash(before) !== entry.sha256) { problems.push(`${entry.file}: baseline was modified`); continue; }
    try {
      const result = comparePixels(decode(before), decode(readFileSync(join(out, entry.file))));
      if (result.changed) problems.push(`${entry.file}: ${result.changed} pixels changed (max ${result.maximumDelta}) in ${JSON.stringify(result.bounds)}`);
    } catch (error) { problems.push(`${entry.file}: ${error.message}`); }
  }
  console.log(`${group}: ${manifest.shots.length - problems.length} of ${manifest.shots.length} images match`);
  return problems.map((p) => `${group}/${p}`);
}

function record(group, out) {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  const shots = readdirSync(out).filter((f) => f.endsWith('.png')).sort().map((file) => {
    const bytes = readFileSync(join(out, file)), png = decode(bytes);
    copyFileSync(join(out, file), join(root, group, file));
    return { file, width: png.width, height: png.height, sha256: hash(bytes) };
  });
  writeFileSync(join(root, group, 'baseline.json'), JSON.stringify({ version: 1, revision, shots }, null, 2) + '\n');
  console.log(`${group}: recorded ${shots.length} images at ${revision}; inspect every image before committing.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (argv.includes('--list')) {
    for (const group of groups()) {
      const { shots } = JSON.parse(readFileSync(join(root, group, 'baseline.json'), 'utf8'));
      console.log(`${group}: ${shots.length} images`);
    }
    process.exit(0);
  }
  const keep = option('--keep');
  const fresh = (group) => { const dir = keep ? resolve(keep, group) : mkdtempSync(join(tmpdir(), `key-golden-${group}-`)); mkdirSync(dir, { recursive: true }); return dir; };
  if (capture) {
    if (!groups().includes(capture)) throw Error(`No group ${capture} (a folder in tests/golden/specimens with golden.json)`);
    const out = fresh(capture);
    run(capture, out);
    record(capture, out);
  } else {
    const failures = [];
    for (const group of groups().filter((g) => !only || only.includes(g))) {
      const out = fresh(group);
      try { run(group, out); failures.push(...compare(group, out)); } catch (error) { failures.push(error.message); }
    }
    if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
    else console.log('Golden groups match.');
  }
}
