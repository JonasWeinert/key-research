#!/usr/bin/env node
// Vendors a risk-of-bias tool's official signalling-question wording into org.key.review
// (plugins/org.key.review/crates/key-review/rob-tools/wording, docs/program/review-v2.md §2.4).
//
//   node plugins/org.key.review/scripts/rob-wording.mjs <tool> <official document> <version>
//
// <tool> is a package id whose licence allows verbatim wording (rob2, robins-i, robins-e,
// amstar2). The document is the official file as downloaded (a .docx template, or the paper's
// page saved as .html, or a .txt export); nothing is fetched. Items are matched by their
// numbers ("1.1 …" for RoB 2 and ROBINS, "1. …" for AMSTAR 2) and their text is kept exactly,
// whitespace aside. Every item of the package must be found, or nothing is written.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const crate = join(root, 'plugins/org.key.review/crates/key-review');
const [tool, file, version] = process.argv.slice(2);
if (!tool || !file || !version) {
  console.error('usage: node plugins/org.key.review/scripts/rob-wording.mjs <tool> <official document> <version>');
  process.exit(2);
}
const pkg = JSON.parse(readFileSync(join(crate, 'rob-tools', `${tool}.json`), 'utf8'));
if (pkg.licence.wording !== 'verbatim') throw Error(`${tool}'s licence (${pkg.licence.name}) does not allow shipping its wording`);
const bytes = readFileSync(file);
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
let text;
if (file.endsWith('.docx')) {
  const xml = execFileSync('unzip', ['-p', file, 'word/document.xml'], { maxBuffer: 64 << 20 }).toString('utf8');
  text = xml.split(/<\/w:p>/).map((p) => decode(p.replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, ''))).join('\n');
} else if (/\.html?$/.test(file)) {
  text = decode(bytes.toString('utf8').replace(/\s+/g, ' ').replace(/<br[^>]*>/gi, ' ').replace(/<(\/p|\/li|\/tr|\/td|\/th|\/div)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ''));
} else {
  text = bytes.toString('utf8');
}
const lines = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
const recordOnly = process.argv.includes('--record-only');
const items = pkg.domains.flatMap((d) => d.items.map((i) => i.id));
const wording = recordOnly ? JSON.parse(readFileSync(join(crate, 'rob-tools/wording', `${tool}.json`), 'utf8')) : {};
for (const id of recordOnly ? [] : items) {
  const pattern = id.includes('.') ? new RegExp(`^${id.replace('.', '\\.')}\\.?\\s+(.+)$`) : new RegExp(`^${id}\\.\\s+(.+)$`);
  const line = lines.find((l) => pattern.test(l));
  if (line) wording[id] = line.match(pattern)[1];
}
const missing = items.filter((id) => !wording[id]);
if (missing.length) {
  console.error(`Not found in ${basename(file)}: ${missing.join(', ')}. Nothing written.`);
  process.exit(1);
}
const out = join(crate, 'rob-tools/wording', `${tool}.json`);
if (!recordOnly) writeFileSync(out, JSON.stringify(wording, null, 2) + '\n');
const hash = createHash('sha256').update(bytes).digest('hex');
const versions = join(crate, 'rob-tools/wording/VERSIONS.md');
const kept = readFileSync(versions, 'utf8').split('\n').filter((l) => !l.startsWith(`| ${pkg.name} |`)).join('\n').replace(/\n*$/, '\n');
writeFileSync(versions, kept + `| ${pkg.name} | ${pkg.licence.name} | ${basename(file)} (${pkg.url}) | ${version} | ${new Date().toISOString().slice(0, 10)} | \`${hash}\` |\n`);
const mod = join(crate, 'src/rob/mod.rs');
const source = readFileSync(mod, 'utf8');
const entry = `("${tool}", include_str!("../../rob-tools/wording/${tool}.json"))`;
if (!source.includes(entry)) {
  writeFileSync(mod, source.replace(/const WORDING: &\[\(&str, &str\)\] = &\[(.*?)\];/s, (_, body) => `const WORDING: &[(&str, &str)] = &[${body.trim() ? body.trim().replace(/,?$/, ', ') : ''}${entry}];`));
}
console.log(`${pkg.name}: ${items.length} items vendored to ${out}`);
