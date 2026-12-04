#!/usr/bin/env node
// Builds a ROBINS-family package's signalling questions from its official template
// (docs/program/review-v2.md §2.4): item numbers, domain variants and the "If … to …:" conditions
// come from the document; the wording is kept exactly (rob-wording.mjs's rules) and goes to
// rob-tools/wording/<tool>.json; the package gets Key's neutral labels ("Signalling question 1.2").
//
//   node plugins/org.key.review/scripts/rob-structure.mjs <tool> <template.docx> <version>
//
// Variants (ROBINS-E, ROBINS-I V2: "Domain 1, Variant (a)/(b)", "Variant A/B") get item ids
// with the variant letter ("1a.2"); the reviewer answers the variant that applies. Conditions on
// preliminary considerations (C1…C8) are not modelled: those items are always asked.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const crate = join(root, 'plugins/org.key.review/crates/key-review');
const [tool, file, version] = process.argv.slice(2);
if (!tool || !file || !version) { console.error('usage: rob-structure.mjs <tool> <template.docx> <version>'); process.exit(2); }
const pkgPath = join(crate, 'rob-tools', `${tool}.json`);
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
if (pkg.licence.wording !== 'verbatim') throw Error(`${tool}'s licence does not allow shipping its wording`);
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
const xml = execFileSync('unzip', ['-p', file, 'word/document.xml'], { maxBuffer: 64 << 20 }).toString('utf8');
const clean = (p) => decode(p.replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
// The template's coloured response options (ROBINS-I 2016: "Responses underlined in green are
// potential markers for low risk of bias, and responses in red are potential markers for a risk
// of bias"): per paragraph, the answer codes in green (low) and red (risk) runs.
const COLOURS = { '00B050': 'low', FF0000: 'risk' };
const colours = (p) => {
  const marks = {};
  for (const run of p.match(/<w:r[ >][\s\S]*?<\/w:r>/g) ?? []) {
    const kind = COLOURS[run.match(/<w:color w:val="([0-9A-Fa-f]{6})"/)?.[1]?.toUpperCase()];
    if (!kind) continue;
    for (const code of clean(run).split('/').map((c) => c.trim()).filter((c) => /^[A-Z]{1,2}$/.test(c))) (marks[kind] ??= []).push(code);
  }
  return marks;
};
const paras = xml.split(/<\/w:p>/).map((p) => ({ text: clean(p), marks: colours(p) })).filter((p) => p.text);
const lines = paras.map((p) => p.text);
const items = new Map(); // domain number → [{id, number, wording}]
const wording = {};
let variant = '';
let domainOfVariant = 0;
// Questions wait for their response options' line (a table row may list two questions first).
const waiting = [];
const markers = {};
for (const [index, line] of lines.entries()) {
  if (/^(NA \/ )?Y \/ PY\b/.test(line)) {
    const id = waiting.shift();
    const marks = paras[index].marks;
    if (id && (marks.low || marks.risk)) markers[id] = marks;
    continue;
  }
  const v = line.match(/^Domain (\d+),? [Vv]ariant \(?([A-Ca-c])\)?/);
  if (v) { domainOfVariant = Number(v[1]); variant = v[2].toLowerCase(); continue; }
  if (/^Domain \d+:/.test(line)) { variant = ''; continue; }
  const m = line.match(/^(\d+)\.(\d+)\.?\s+(.+)$/);
  if (!m) continue;
  const domain = Number(m[1]);
  const v2 = domain === domainOfVariant ? variant : '';
  const id = `${domain}${v2}.${m[2]}`;
  if (wording[id]) continue; // the template repeats a domain's questions in its summary tables
  wording[id] = m[3];
  waiting.push(id);
  if (!items.has(domain)) items.set(domain, []);
  items.get(domain).push({ id, number: `${domain}.${m[2]}`, variant: v2, wording: m[3] });
}
// "If Y/PY/NI to 2.1 or 2.2:", "If N/PN to 4.3, 4.4 or 4.5:", "If Y/PY to 2.2 and 2.3, or N/PN to 2.4:".
const answers = (codes) => codes.split('/').map((c) => c.trim()).filter(Boolean);
function condition(text, domain, variant) {
  const m = text.match(/^\[?If ([^:]+):/);
  if (!m || /\bC\d/.test(m[1]) || /AND|OR|\(/.test(m[1])) return null;
  const any = [];
  for (const clause of m[1].split(/,?\s+or\s+(?=[A-Z]{1,2}(?:\/|\s+to))/)) {
    const c = clause.match(/^([A-Z/]+) to (.+)$/);
    if (!c) return null;
    const refs = c[2].split(/,\s*|\s+or\s+|\s+and\s+/).map((r) => r.trim()).filter((r) => /^\d+\.\d+$/.test(r));
    const all = c[2].includes(' and ');
    const conds = refs.map((r) => { const [d, n] = r.split('.'); return { item: Number(d) === domain ? `${d}${variant}.${n}` : r, in: answers(c[1]) }; });
    if (!conds.length) return null;
    any.push(all ? { all: conds } : conds.length === 1 ? conds[0] : { any: conds });
  }
  return any.length === 1 ? any[0] : { any };
}
const set = pkg.answers.ynsw ? 'ynsw' : 'yn5';
pkg.domains = pkg.domains.map((d, i) => {
  const list = items.get(i + 1) ?? [];
  const ids = new Set();
  return { ...d, items: list.map((it) => {
    const ask = condition(it.wording, i + 1, it.variant);
    const ok = ask && JSON.stringify(ask).match(/"item":"([^"]+)"/g).every((r) => ids.has(r.slice(8, -1)));
    ids.add(it.id);
    return { id: it.id, label: `Signalling question ${it.number}${it.variant ? ` (variant ${it.variant})` : ''}`, answers: set, ...(ok ? { ask } : {}), ...(markers[it.id] ? { markers: markers[it.id] } : {}) };
  }) };
});
delete pkg.itemsPending;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
writeFileSync(join(crate, 'rob-tools/wording', `${tool}.json`), JSON.stringify(wording, null, 2) + '\n');
console.log(`${pkg.name}: ${Object.keys(wording).length} items in ${pkg.domains.length} domains`);
// Record the source and register the wording, as rob-wording.mjs does.
execFileSync(process.execPath, [join(root, 'plugins/org.key.review/scripts/rob-wording.mjs'), tool, file, version, '--record-only'], { stdio: 'inherit' });
