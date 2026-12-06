#!/usr/bin/env node
// The merge gate: one script that must pass before a branch merges into main.
//
//   node scripts/merge-gate.mjs                 every step, in order
//   node scripts/merge-gate.mjs --ci            the headless steps GitHub CI runs (.github/workflows/gate.yml)
//   node scripts/merge-gate.mjs --only a,b      just these steps;  --skip a,b  all but these
//   node scripts/merge-gate.mjs --list          the steps
//
// Steps: typecheck, layers, ownership, ui-standards, theme-colors, build, rust (every Rust
// workspace), vitest, ledger (capability ledger: nothing removed without a deprecation),
// golden (the review surfaces' group in tests/golden/specimens, apps/key-office/scripts/golden-gate.mjs),
// behaviour-changes (this branch's section in docs/program/behaviour-changes.md), backend and
// smoke (the core-flows smoke in the real app, test mode). Red tests fail the gate unless
// tests/quarantine.json lists them (scripts/run-tests.mjs). Each step's log is kept in the
// gate's log folder (KEY_GATE_LOGS, default a fresh temp folder); the summary names them.
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
const office = resolve(repo, 'apps/key-office');
const electron = resolve(office, 'apps/key');
const node = process.execPath;
const npm = (script, ...rest) => ['npm', ['run', script, ...rest], office];
export const BEHAVIOUR_LOG = 'docs/program/behaviour-changes.md';

/** [name, command, args, cwd, { ci, check }]; `ci: false` steps need the real app. */
export const STEPS = [
  ['typecheck', ...npm('typecheck')],
  ['layers', ...npm('check:layers')],
  // ownership.mjs prints what is unowned or doubly owned and exits 0: any output fails.
  ['ownership', node, ['scripts/ownership.mjs'], office, { check: (out) => (out.trim() ? 'unowned or doubly owned entries' : null) }],
  ['ui-standards', ...npm('check:ui-standards')],
  ['theme-colors', ...npm('check:theme-colors')],
  ['build', ...npm('build')],
  ['rust', node, ['scripts/run-tests.mjs', 'cargo', '--all'], repo],
  // Timed tests (`#[ignore = "perf: …"]`), alone and one at a time: parallel load makes their
  // bounds flaky in the main run, not slower code.
  ['perf', 'cargo', ['test', '--manifest-path', 'crates/key-store/Cargo.toml', '--lib', '--', '--ignored', '--test-threads=1'], repo],
  ['vitest', node, ['scripts/run-tests.mjs', 'vitest'], repo],
  ['ledger', node, ['apps/key-office/scripts/capability-ledger.mjs', '--check'], repo],
  // The API clients (packages/clients) against a catalogue regenerated from the code.
  ['api-clients', node, ['apps/key-office/scripts/api-clients.mjs', '--regenerate', '--check'], repo],
  ['api-clients-tests', node, ['--test', 'apps/key-office/scripts/api-clients.test.mjs', 'apps/key-office/scripts/api-reference.test.mjs'], repo],
  // The add-ins Key installs into other apps (integrations/): Zotero's Key Sync and Key Cite for
  // Word in Node, Key Cite for LibreOffice's core in Python (no Zotero, Word or LibreOffice runs).
  ['addins-tests', node, ['--test', 'integrations/zotero-key-sync/test', 'integrations/word-key-cite/test'], repo],
  ['addins-python', 'python3', ['-I', '-B', '-m', 'unittest', 'discover', '-s', 'integrations/libreoffice-key-cite/test'], repo],
  // On-demand engines (key-models manifest `engines`): each pins a version, a mirror revision, a
  // licence and per platform its files' sizes and hashes (offline).
  ['engines', node, ['tools/engine-update.mjs', 'verify'], repo],
  // Golden screenshots: the review surfaces only (tests/golden/specimens/review; roadmap §2.9).
  ['golden', node, ['scripts/golden-gate.mjs', '--only', 'review'], office],
  ['behaviour-changes', null, [], repo, { inline: behaviourChanges }],
  ['backend', node, ['scripts/build-backend.mjs'], electron, { ci: false }],
  ['smoke', node, ['scripts/run-smokes.cjs', 'core-flows', '--jobs', '1'], electron, { ci: false }],
].map(([name, command, args, cwd, options = {}]) => ({ name, command, args, cwd, ci: options.ci !== false, ...options }));

function git(args) {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** The branch being merged: KEY_GATE_BRANCH (CI sets it from the pull request), else the checkout's. */
export function currentBranch(env = process.env) {
  return env.KEY_GATE_BRANCH || env.GITHUB_HEAD_REF || git(['rev-parse', '--abbrev-ref', 'HEAD']) || '';
}

/** The entry for `branch`: a `## <branch>` section with at least one line under it. */
export function behaviourEntry(text, branch) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^## /.test(l) && l.slice(3).trim().split(/\s+/)[0].replace(/`/g, '') === branch);
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  const body = lines.slice(start + 1, end < 0 ? undefined : end).map((l) => l.trim()).filter(Boolean);
  return body.length ? body : null;
}

/** Every branch merging into main says what users will notice, or "None.". */
function behaviourChanges() {
  const branch = currentBranch();
  if (!branch || branch === 'main' || branch === 'HEAD') return { ok: true, note: `on ${branch || 'a detached head'}: no branch to log` };
  const file = resolve(repo, BEHAVIOUR_LOG);
  if (!existsSync(file)) return { ok: false, note: `${BEHAVIOUR_LOG} is missing` };
  const entry = behaviourEntry(readFileSync(file, 'utf8'), branch);
  return entry ? { ok: true, note: `${branch}: ${entry.length} line(s)` } : { ok: false, note: `${BEHAVIOUR_LOG} has no "## ${branch}" section with its behaviour changes (or "None.")` };
}

function runStep(step, logs) {
  const log = join(logs, `${step.name}.log`);
  if (step.inline) {
    const { ok, note } = step.inline();
    return Promise.resolve({ ok, note, log: null });
  }
  return new Promise((done) => {
    const out = createWriteStream(log);
    let text = '';
    const child = spawn(step.command, step.args, { cwd: step.cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const keep = (chunk) => { out.write(chunk); text += chunk; if (text.length > 1e6) text = text.slice(-5e5); if (process.env.KEY_GATE_VERBOSE) process.stdout.write(chunk); };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    child.on('error', (error) => { out.end(); done({ ok: false, note: error.message, log }); });
    child.on('close', (code) => {
      out.end();
      const problem = code !== 0 ? `exit ${code}` : step.check?.(text) ?? null;
      done({ ok: !problem, note: problem ?? '', log, tail: problem ? text.split('\n').slice(-25).join('\n') : '' });
    });
  });
}

async function main(argv) {
  const list = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1].split(',').map((s) => s.trim()) : null; };
  if (argv.includes('--list')) { for (const s of STEPS) console.log(`${s.name}${s.ci ? '' : '  (real app; not in --ci)'}`); return 0; }
  const only = list('--only'), skip = list('--skip') ?? [];
  const unknown = [...(only ?? []), ...skip].filter((n) => !STEPS.some((s) => s.name === n));
  if (unknown.length) { console.error(`Unknown steps: ${unknown.join(', ')} (see --list)`); return 2; }
  const steps = STEPS.filter((s) => (only ? only.includes(s.name) : true) && !skip.includes(s.name) && (!argv.includes('--ci') || s.ci));
  const logs = process.env.KEY_GATE_LOGS ? resolve(process.env.KEY_GATE_LOGS) : mkdtempSync(join(tmpdir(), 'key-gate-'));
  mkdirSync(logs, { recursive: true });
  console.log(`Merge gate at ${git(['rev-parse', '--short', 'HEAD'])} on ${currentBranch()}: ${steps.map((s) => s.name).join(', ')}\nLogs: ${logs}`);
  const results = [];
  const keepGoing = argv.includes('--keep-going');
  for (const step of steps) {
    const started = Date.now();
    process.stdout.write(`- ${step.name} … `);
    const result = await runStep(step, logs);
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(`${result.ok ? 'pass' : 'FAIL'} (${seconds} s)${result.note ? ` ${result.note}` : ''}`);
    if (!result.ok && result.tail) console.log(result.tail.replace(/^/gm, '    '));
    results.push({ step: step.name, ...result, seconds });
    if (!result.ok && !keepGoing) break;
  }
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `Gate FAILED: ${failed.map((r) => `${r.step}${r.log ? ` (${r.log})` : ''}`).join(', ')}` : `Gate passed: ${results.length} steps.`);
  return failed.length || results.length < steps.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
