#!/usr/bin/env node
// Zero-tolerance test runner: any red test fails the run, unless tests/quarantine.json lists it
// (each entry has a reason and an owner). Listed tests that pass are reported so their entries
// can go. A build or compile error is always red.
//
//   node scripts/run-tests.mjs vitest [vitest args …]    the app's vitest (apps/key-office/apps/key)
//   node scripts/run-tests.mjs cargo [--manifest <Cargo.toml> …] [--all]
//                                                        Rust tests; --all: every Rust workspace
//
// Test ids: vitest `<repo-relative file> > <describe> > <test>`; cargo `<crate>::<test path>`.
// A quarantine id matches a test with that id or any test under it (a file, a module).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const QUARANTINE = 'tests/quarantine.json';

export function loadQuarantine(file = resolve(repo, QUARANTINE)) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const problems = [];
  if (data.version !== 1 || !Array.isArray(data.tests)) problems.push('version 1 with a tests list');
  for (const [i, t] of (data.tests ?? []).entries())
    for (const key of ['suite', 'id', 'reason', 'owner', 'since']) if (typeof t[key] !== 'string' || !t[key].trim()) problems.push(`entry ${i} (${t.id ?? '?'}): ${key} is missing`);
  if (problems.length) throw Error(`${QUARANTINE}: ${problems.join('; ')}`);
  return data.tests;
}

/** Whether a quarantine id covers a test id (equal, or a file/module above it). */
export const covers = (entry, id) => id === entry || id.startsWith(`${entry} > `) || id.startsWith(`${entry}::`);

/** Splits failures into quarantined and the rest; also lists entries whose tests all passed. */
export function judge(suite, failures, passed, quarantine) {
  const entries = quarantine.filter((q) => q.suite === suite);
  const quarantined = [], red = [];
  for (const f of failures) (entries.some((q) => covers(q.id, f)) ? quarantined : red).push(f);
  const healed = entries.filter((q) => !failures.some((f) => covers(q.id, f)) && passed.some((p) => covers(q.id, p))).map((q) => q.id);
  return { red, quarantined, healed };
}

/** `test <path> ... FAILED|ok` lines of `cargo test` output, by crate (from each "Running" line). */
export function parseCargo(output) {
  const failures = [], passed = [], broken = [];
  let crate = '?';
  for (const line of output.split('\n')) {
    const running = /^\s*Running (?:unittests )?\S+ \((?:.*\/)?deps\/([A-Za-z0-9_]+)-[0-9a-f]+\)/.exec(line);
    if (running) { crate = running[1].replaceAll('_', '-'); continue; }
    const doc = /^\s*Doc-tests (\S+)/.exec(line);
    if (doc) { crate = `${doc[1].replaceAll('_', '-')}(doc)`; continue; }
    const test = /^test (.+?) \.\.\. (ok|FAILED|ignored)/.exec(line);
    if (test) (test[2] === 'FAILED' ? failures : test[2] === 'ok' ? passed : []).push(`${crate}::${test[1].replace(/ - .*$/, '').trim()}`);
    if (/^error(\[E\d+\])?: /.test(line) && !/^error: test failed/.test(line) && !/^error: \d+ targets? failed/.test(line)) broken.push(line.trim());
  }
  return { failures, passed, broken };
}

/** Vitest's JSON report: failed and passed test ids, and files that failed to load. */
export function parseVitest(report, root = repo) {
  const failures = [], passed = [], broken = [];
  for (const file of report.testResults ?? []) {
    const path = relative(root, file.name).replaceAll('\\', '/');
    if (file.status === 'failed' && !(file.assertionResults ?? []).some((a) => a.status === 'failed')) broken.push(`${path}: ${String(file.message ?? 'failed to run').split('\n')[0]}`);
    for (const a of file.assertionResults ?? []) {
      const id = [path, ...(a.ancestorTitles ?? []), a.title].join(' > ');
      if (a.status === 'failed') failures.push(id);
      else if (a.status === 'passed') passed.push(id);
    }
  }
  // A file that failed to load is red unless the whole file is quarantined.
  return { failures: [...failures, ...broken.map((b) => b.split(': ')[0])], passed, broken };
}

function run(command, args, options) {
  return new Promise((done) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const keep = (chunk) => { output += chunk; if (process.env.KEY_TESTS_VERBOSE) process.stdout.write(chunk); };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    child.on('close', (code) => done({ code, output }));
  });
}

/** Every Rust workspace (a Cargo.toml with `[workspace]`), outside vendor/, node_modules and target dirs. */
export function rustWorkspaces(root = repo) {
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (['node_modules', 'vendor', '.git', 'dist'].includes(name) || name.startsWith('target') || name.startsWith('.')) continue;
      const path = join(dir, name);
      if (!statSync(path).isDirectory()) continue;
      const toml = join(path, 'Cargo.toml');
      if (existsSync(toml) && /^\[workspace\]/m.test(readFileSync(toml, 'utf8'))) found.push(relative(root, toml));
      walk(path);
    }
  };
  if (/^\[workspace\]/m.test(readFileSync(join(root, 'Cargo.toml'), 'utf8'))) found.push('Cargo.toml');
  walk(root);
  return found.sort();
}

function report(suite, verdict, extra = []) {
  for (const q of verdict.quarantined) console.log(`  quarantined (still red): ${q}`);
  for (const h of verdict.healed) console.log(`  passed while quarantined, remove from ${QUARANTINE}: ${h}`);
  for (const line of extra) console.error(`  ${line}`);
  for (const r of verdict.red) console.error(`  RED: ${r}`);
  const ok = !verdict.red.length && !extra.length;
  console.log(`${suite}: ${ok ? 'green' : 'RED'} (${verdict.red.length} red, ${verdict.quarantined.length} quarantined)`);
  return ok;
}

async function vitest(args) {
  const app = resolve(repo, 'apps/key-office/apps/key');
  const dir = mkdtempSync(join(tmpdir(), 'key-vitest-'));
  const out = join(dir, 'report.json');
  try {
    const { code, output } = await run(process.execPath, [resolve(repo, 'apps/key-office/node_modules/vitest/vitest.mjs'), 'run', '--reporter=dot', '--reporter=json', `--outputFile.json=${out}`, ...args], { cwd: app, env: process.env });
    if (!existsSync(out)) { console.error(output.slice(-4000)); console.error('vitest wrote no report'); return false; }
    const parsed = parseVitest(JSON.parse(readFileSync(out, 'utf8')));
    const verdict = judge('vitest', parsed.failures, parsed.passed, loadQuarantine());
    const extra = code !== 0 && !parsed.failures.length ? [`vitest exited ${code} without a failed test:\n${output.slice(-2000)}`] : [];
    return report('vitest', verdict, extra);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function cargo(args) {
  const manifests = [];
  for (let i = 0; i < args.length; i++) if (args[i] === '--manifest') manifests.push(args[++i]);
  if (args.includes('--all') || !manifests.length) manifests.push(...rustWorkspaces());
  const quarantine = loadQuarantine();
  let ok = true;
  for (const manifest of [...new Set(manifests)]) {
    const root = manifest === 'Cargo.toml';
    const { code, output } = await run('cargo', ['test', '--locked', '--manifest-path', resolve(repo, manifest), ...(root ? ['--workspace'] : []), '--no-fail-fast'], { cwd: repo, env: process.env });
    const parsed = parseCargo(output);
    const verdict = judge('cargo', parsed.failures, parsed.passed, quarantine);
    const extra = parsed.broken.length ? [`build errors in ${manifest}:`, ...parsed.broken.slice(0, 20)] : code !== 0 && !parsed.failures.length ? [`cargo test exited ${code} for ${manifest} without a failed test:\n${output.slice(-2000)}`] : [];
    ok = report(`cargo ${manifest}`, verdict, extra) && ok;
  }
  return ok;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [suite, ...args] = process.argv.slice(2);
  const ok = suite === 'vitest' ? await vitest(args) : suite === 'cargo' ? await cargo(args) : (console.error('usage: run-tests.mjs vitest|cargo …'), false);
  process.exitCode = ok ? 0 : 1;
}
