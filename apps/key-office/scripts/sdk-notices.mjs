// Add exact installed SDK dependency licence texts without rewriting other streams' notices.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../../', import.meta.url)), workspace = join(root, 'apps/key-office');
const ledger = JSON.parse(await readFile(join(root, 'docs/api/sdk-dependencies.json'), 'utf8'));
const lock = JSON.parse(await readFile(join(workspace, 'package-lock.json'), 'utf8'));
const rule = '-'.repeat(72), line = '='.repeat(72), heading = 'Additional MCP dependencies (B2, SDK 1.32.2)';
const blocks = [];
for (const entry of ledger.dependencies) {
  const path = Object.keys(lock.packages).find(path => path.split('node_modules/').at(-1) === entry.name && lock.packages[path].version === entry.version);
  if (!path) throw Error(`Missing locked SDK dependency: ${entry.name}@${entry.version}`);
  const directory = join(workspace, path), manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
  if (manifest.name !== entry.name || manifest.version !== entry.version || manifest.license !== entry.license) throw Error(`SDK licence metadata mismatch: ${entry.name}`);
  const files = (await readdir(directory)).filter(file => /^(licen[cs]e|copying|copyright)(\.|$|-)/i.test(file)).sort();
  if (!files.length) throw Error(`Missing published licence text: ${entry.name}`);
  const texts = await Promise.all(files.map(file => readFile(join(directory, file), 'utf8')));
  blocks.push(`${rule}\n${entry.name} ${entry.version}: ${entry.license}\n${rule}\n${texts.join('\n').split('\n').map(line => line.replace(/[ \t\r]+$/, '')).join('\n').trim()}\n\n`);
}
const destination = join(workspace, 'apps/key/build/THIRD-PARTY-NOTICES.txt');
const base = (await readFile(destination, 'utf8')).split(`\n${line}\nAdditional MCP dependencies (B2,`)[0];
await writeFile(destination, `${base.trimEnd()}\n\n${line}\n${heading}\n${line}\n\n${blocks.join('').trimEnd()}\n`);
console.log(`SDK notices: ${blocks.length} exact dependency versions and full published licence texts verified.`);
