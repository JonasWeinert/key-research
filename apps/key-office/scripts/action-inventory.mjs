// Read-only, deterministic inventory. Dynamic calls are recorded, never guessed.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, relative } from 'node:path';
import ts from 'typescript';

export const repo = fileURLToPath(new URL('../../../', import.meta.url));
const slash = value => value.replaceAll('\\', '/');
const position = (source, node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
const literal = node => node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
const methods = new Set(['invoke', 'officeAction', 'runViewCommand', 'tabAction', 'action', 'libraryAction', 'workspaceAction', 'databaseAction']);

export function inspectTypeScript(text, path) {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const calls = [], registrations = [];
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const method = ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : '';
      if (methods.has(method)) calls.push({ path, line: position(source, node), method, name: literal(node.arguments[0]), dynamic: literal(node.arguments[0]) === null });
    }
    if (ts.isObjectLiteralExpression(node)) {
      const props = Object.fromEntries(node.properties.filter(ts.isPropertyAssignment).map(p => [p.name.getText(source).replace(/^['"]|['"]$/g, ''), p.initializer]));
      if (props.id && props.run && (props.category || props.label)) registrations.push({ path, line: position(source, node), kind: props.category ? 'command' : 'selection', id: literal(props.id), dynamic: literal(props.id) === null });
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return { calls, registrations };
}

export function inspectRust(text, path) {
  const production = text.split('#[cfg(test)]')[0];
  const dispatch = [], office = [];
  const commands = /"((?:store|library|review|db|file|web|feeds|inbox|workspace|source|model|terminal)_[a-zA-Z0-9_]+)"\s*(?=\||=>)/g;
  for (const match of production.matchAll(commands)) dispatch.push({ path, line: production.slice(0, match.index).split('\n').length, name: match[1] });
  for (const match of production.matchAll(/\bname:\s*"([a-zA-Z][\w.-]+)"/g)) office.push({ path, line: production.slice(0, match.index).split('\n').length, name: match[1] });
  return { dispatch, office };
}

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.sort((a, b) => a.name.localeCompare(b.name, 'en')).map(entry => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  }));
  return nested.flat();
}

export async function inventory(root = repo) {
  const roots = ['crates/key-desktop-host/src', 'plugins/org.key.office/crates/key-office/actions/src', 'apps/key-office/apps/key/src'];
  const all = (await Promise.all(roots.map(path => files(resolve(root, path))))).flat().sort();
  const output = { version: 1, limitations: ['Static literal inventory, not a completeness claim.', 'Dynamic action names and computed command IDs require manual review.', 'Rust dispatch arms can repeat across modules; owner paths are retained.', 'Invocation counts are call sites, not runtime calls.', 'Action-named callbacks can be local UI adapters; inspect the recorded owner path.'], hostDispatch: [], officeDefinitions: [], calls: [], registrations: [] };
  for (const file of all) {
    if (!/\.(rs|tsx?)$/.test(file) || /(?:\.test\.|specimen|\/__tests__\/)/.test(file)) continue;
    const path = slash(relative(root, file)), text = await readFile(file, 'utf8');
    if (file.endsWith('.rs')) {
      const { dispatch, office } = inspectRust(text, path);
      output.hostDispatch.push(...dispatch);
      if (path.startsWith('plugins/org.key.office/crates/key-office/actions/')) output.officeDefinitions.push(...office);
    } else {
      const { calls, registrations } = inspectTypeScript(text, path);
      output.calls.push(...calls); output.registrations.push(...registrations);
    }
  }
  output.counts = { hostDispatchArms: output.hostDispatch.length, uniqueHostCommands: new Set(output.hostDispatch.map(x => x.name)).size, officeDefinitions: output.officeDefinitions.length, invocationSites: output.calls.length, dynamicInvocations: output.calls.filter(x => x.dynamic).length, registrationSites: output.registrations.length, dynamicRegistrations: output.registrations.filter(x => x.dynamic).length };
  return output;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = JSON.stringify(await inventory(), null, 2) + '\n';
  const destination = resolve(repo, 'docs/program/b1-inventory.json');
  if (process.argv.includes('--check')) {
    if (await readFile(destination, 'utf8') !== output) throw Error('Action inventory is stale; regenerate with node scripts/action-inventory.mjs');
    console.log('Action inventory matches the source tree');
  } else { await writeFile(destination, output); console.log(`Wrote ${destination}`); }
}
