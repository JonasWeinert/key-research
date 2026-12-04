// The capability ledger (docs/program/capability-ledger.json): every action, API action, MCP
// tool, host command, command, contribution, setting and manifest Key has, by id, with its owner.
// It enforces "nothing may be lost" mechanically: anything the base ledger (main's) lists that the
// current tree no longer has must have an entry in docs/program/capability-deprecations.json
// (or, for an action, a deprecated alias in crates/key-actions' register).
//
//   node scripts/capability-ledger.mjs --write          regenerate the checked-in ledger
//   node scripts/capability-ledger.mjs --check          stale ledger or unrecorded removal fails
//   node scripts/capability-ledger.mjs --check --base <ref>   compare with that ref's ledger
//
// The static half reads the generated catalogues (docs/api, crates/key-actions/fixtures), the
// manifests, the action inventory (scripts/action-inventory.mjs) and the app settings type. The
// runtime half (every renderer contribution point, the UI action specs, the shell's commands)
// comes from a vitest run of src/renderer/contributions/capability-ledger.test.ts, which loads
// every first-party plugin module as the ownership test does.
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { inventory } from './action-inventory.mjs';
import { loadManifests, repo } from './ownership.mjs';

export const LEDGER = 'docs/program/capability-ledger.json';
export const DEPRECATIONS = 'docs/program/capability-deprecations.json';
const office = resolve(repo, 'apps/key-office');
const json = async (path) => JSON.parse(await readFile(resolve(repo, path), 'utf8'));
const toolName = (name) => name.replaceAll('.', '_');

/** `{ id: owner }`, sorted by id, so the file diffs line by line. */
function section(pairs) {
  const out = {};
  for (const [id, owner] of [...pairs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) if (id) out[id] = out[id] && out[id] !== owner ? [...new Set([out[id], owner].flat())].sort().join(', ') : owner ?? '';
  return out;
}

/** The keys of `interface <name>` in a TypeScript file. */
function interfaceKeys(text, path, name) {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found = source.statements.find((s) => ts.isInterfaceDeclaration(s) && s.name.text === name);
  if (!found) throw Error(`${path}: no interface ${name}`);
  return found.members.filter((m) => m.name).map((m) => m.name.getText(source));
}

/** The members of a string-literal union `type <name> = "a" | "b" | ...`. */
function unionMembers(text, path, name) {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found = source.statements.find((s) => ts.isTypeAliasDeclaration(s) && s.name.text === name);
  if (!found || !ts.isUnionTypeNode(found.type)) throw Error(`${path}: no union type ${name}`);
  return found.type.types.filter((t) => ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal)).map((t) => t.literal.text);
}

/** What the files say, without running the app. */
export async function staticLedger() {
  const manifests = await loadManifests();
  const packaged = ['plugins/packages'].flatMap((dir) => {
    const root = resolve(repo, dir);
    return existsSync(root) ? execFileSync('ls', [root], { encoding: 'utf8' }).split('\n').filter((n) => n && existsSync(resolve(root, n, 'manifest.json'))).map((n) => `${dir}/${n}/manifest.json`) : [];
  });
  const extra = await Promise.all(packaged.map(async (file) => ({ file, ...(await json(file)) })));
  const all = [...manifests, ...extra];
  const owner = (name) => {
    // The most specific `owns.actions`/`owns.commands` pattern, as ownership.mjs decides.
    let best = '', score = -1;
    for (const m of manifests) for (const p of [...(m.owns?.actions ?? []), ...(m.owns?.commands ?? [])]) {
      const hit = p.endsWith('.*') ? name.startsWith(p.slice(0, -1)) : p === name;
      const s = p.length * 2 + (p.endsWith('.*') ? 0 : 1);
      if (hit && s > score) { best = m.id; score = s; }
    }
    return best;
  };

  const desktop = await json('crates/key-actions/fixtures/desktop.json');
  const main = await json('crates/key-actions/fixtures/main.json');
  const register = await json('crates/key-actions/fixtures/register.json');
  const catalogue = await json('docs/api/catalogue.json');
  const tools = await json('docs/api/mcp-tools.json');
  const inv = await inventory(repo);

  const actions = [
    ...desktop.actions.map((a) => a.name), ...main.actions.map((a) => a.name),
    ...inv.officeDefinitions.map((d) => register.aliases[d.name] ?? `office.${d.name}`),
    ...all.flatMap((m) => (m.contributes?.actions ?? []).map((a) => a.name)),
  ];
  // A point is a list of entries, or an object of named lists (`browser.sites`). An entry is
  // known by its id (a keybinding by the command it binds, a site rule by its matches), so a
  // changed default key or title is not a removal.
  const entryId = (e) => e.id ?? e.command ?? e.action ?? e.name ?? (Array.isArray(e.matches) ? e.matches.join(' ') : JSON.stringify(e));
  const lists = (point, value) => (Array.isArray(value) ? [[point, value]] : Object.entries(value ?? {}).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [`${point}.${k}`, v]));
  const manifestContributions = all.flatMap((m) => Object.entries(m.contributes ?? {}).filter(([point]) => point !== 'actions').flatMap(([point, value]) =>
    lists(point, value).flatMap(([name, entries]) => entries.map((e) => [`${name}:${entryId(e)}`, m.id]))));

  const settingsFile = 'apps/key-office/apps/key/src/main/app-settings.ts';
  const catalogFile = 'apps/key-office/apps/key/src/renderer/settings-catalog.ts';
  const settingsText = await readFile(resolve(repo, settingsFile), 'utf8');
  const catalogText = await readFile(resolve(repo, catalogFile), 'utf8');

  return {
    actions: section(actions.map((a) => [a, owner(a)])),
    actionAliases: section(Object.entries(register.aliases).map(([old, current]) => [old, current])),
    apiActions: section(catalogue.actions.map((a) => [a.name, owner(a.name)])),
    mcpTools: section(tools.tools.map((t) => [t.name, ''])),
    hostCommands: section(inv.hostDispatch.map((d) => [d.name, d.path.split('/src/')[0]])),
    manifests: section(all.map((m) => [m.id, `${m.layer ?? ''} ${m.file}`.trim()])),
    manifestContributions: section(manifestContributions),
    appSettings: section(interfaceKeys(settingsText, settingsFile, 'AppSettings').map((k) => [k, 'org.key.shell'])),
    workspaceSettingsSections: section(unionMembers(catalogText, catalogFile, 'WorkspaceSettingsSection').map((k) => [k, ''])),
  };
}

/** The runtime half, from the vitest collector. */
export async function runtimeLedger() {
  const dir = await mkdtemp(join(tmpdir(), 'key-ledger-'));
  const out = join(dir, 'runtime.json');
  try {
    const electron = resolve(office, 'apps/key');
    const result = spawnSync(process.execPath, [resolve(office, 'node_modules/vitest/vitest.mjs'), 'run', 'src/renderer/contributions/capability-ledger.test.ts'], { cwd: electron, env: { ...process.env, KEY_LEDGER_RUNTIME_OUT: out }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (!existsSync(out)) { process.stderr.write(result.stdout + result.stderr); throw Error('The ledger collector (capability-ledger.test.ts) wrote nothing'); }
    return JSON.parse(await readFile(out, 'utf8'));
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export function assemble(staticPart, runtimePart) {
  const sections = { ...staticPart, ...runtimePart };
  // The command ids the inventory found statically join the runtime ones.
  return { version: 1, note: `Generated by node apps/key-office/scripts/capability-ledger.mjs --write. Do not edit by hand. A removal needs an entry in ${DEPRECATIONS}.`, sections: Object.fromEntries(Object.keys(sections).sort().map((k) => [k, sections[k]])) };
}

export async function buildLedger() {
  const [s, r] = await Promise.all([staticLedger(), runtimeLedger()]);
  const inv = await inventory(repo);
  r.commands = section([...Object.entries(r.commands ?? {}), ...inv.registrations.filter((x) => x.id && x.kind === 'command').map((x) => [x.id, r.commands?.[x.id] ?? ''])]);
  return assemble(s, r);
}

export const serialize = (ledger) => JSON.stringify(ledger, null, 2) + '\n';

/** Entries the base lists that the current ledger lacks and no deprecation explains. */
export function unrecordedRemovals(base, current, deprecations, aliases = {}) {
  const recorded = new Set((deprecations.entries ?? []).map((e) => `${e.section}\u0000${e.id}`));
  const aliasNames = new Set(Object.keys(aliases));
  const aliasTools = new Set(Object.keys(aliases).map(toolName));
  const missing = [];
  for (const [name, entries] of Object.entries(base.sections ?? {})) {
    const now = current.sections?.[name] ?? {};
    for (const id of Object.keys(entries)) {
      if (id in now || recorded.has(`${name}\u0000${id}`)) continue;
      // A renamed action keeps its old name as a deprecated alias (docs/api/README.md).
      if ((name === 'actions' || name === 'apiActions') && aliasNames.has(id)) continue;
      if (name === 'mcpTools' && aliasTools.has(id)) continue;
      missing.push({ section: name, id, owner: entries[id] });
    }
  }
  return missing;
}

/** Every deprecation needs a section, an id, a reason and a date. */
export function invalidDeprecations(deprecations) {
  if (deprecations.version !== 1 || !Array.isArray(deprecations.entries)) return ['version 1 with an entries list'];
  return deprecations.entries.flatMap((e, i) => ['section', 'id', 'reason', 'date'].filter((k) => typeof e[k] !== 'string' || !e[k].trim()).map((k) => `entry ${i} (${e.id ?? '?'}): ${k} is missing`))
    .concat(deprecations.entries.filter((e) => e.date && !/^\d{4}-\d{2}-\d{2}$/.test(e.date)).map((e) => `${e.id}: date is not YYYY-MM-DD`));
}

function git(args) {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** The ref to compare with: `--base`, KEY_LEDGER_BASE, else where this branch left main. */
export function baseRef(argv = process.argv, env = process.env) {
  const i = argv.indexOf('--base');
  if (i >= 0 && argv[i + 1]) return argv[i + 1];
  if (env.KEY_LEDGER_BASE) return env.KEY_LEDGER_BASE;
  return git(['merge-base', 'HEAD', 'main']) ?? git(['merge-base', 'HEAD', 'origin/main']) ?? 'HEAD';
}

async function check(argv) {
  const ledger = await buildLedger();
  const failures = [];
  const file = resolve(repo, LEDGER);
  const stored = existsSync(file) ? await readFile(file, 'utf8') : '';
  if (stored !== serialize(ledger)) failures.push(`${LEDGER} is stale: run node apps/key-office/scripts/capability-ledger.mjs --write and commit it (review the diff: every line gone is a removal)`);
  const deprecations = existsSync(resolve(repo, DEPRECATIONS)) ? await json(DEPRECATIONS) : { version: 1, entries: [] };
  failures.push(...invalidDeprecations(deprecations).map((m) => `${DEPRECATIONS}: ${m}`));
  const ref = baseRef(argv);
  const baseText = git(['show', `${ref}:${LEDGER}`]);
  if (baseText === null) console.log(`No ledger at ${ref}: nothing to compare removals with yet.`);
  else {
    const { aliases } = await json('crates/key-actions/fixtures/register.json');
    const missing = unrecordedRemovals(JSON.parse(baseText), ledger, deprecations, aliases);
    for (const m of missing) failures.push(`removed without a deprecation: ${m.section} "${m.id}"${m.owner ? ` (${m.owner})` : ''}`);
    if (!missing.length) console.log(`Nothing removed since ${ref.slice(0, 12)} without a deprecation.`);
  }
  const counts = Object.entries(ledger.sections).map(([k, v]) => `${k} ${Object.keys(v).length}`).join(', ');
  if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
  else console.log(`Capability ledger matches the tree: ${counts}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--write')) {
    await writeFile(resolve(repo, LEDGER), serialize(await buildLedger()));
    console.log(`Wrote ${LEDGER}`);
  } else await check(process.argv);
}
