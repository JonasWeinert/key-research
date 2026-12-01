#!/usr/bin/env node
// Builds the CASP checklists' packages (plugins/org.key.review/crates/key-review/rob-tools/casp-*.json)
// from CASP's official Word forms, with their wording verbatim: the checklist's title, the
// instructions, each section's heading, each question, its hints ("CONSIDER: …") and its answer
// options, exactly as the form has them (whitespace aside). Nothing is fetched and nothing is
// typed in by hand; CASP's licence (CC BY-NC-SA 4.0) allows sharing the wording unmodified.
//
//   node plugins/org.key.review/scripts/casp-packages.mjs [--check]
//
// Reads rob-tools/downloads/casp-<checklist>-<version>/checklist.docx (downloaded from
// casp-uk.net, see rob-tools/wording/VERSIONS.md for each file's address), writes one package
// per checklist, records each document's version and SHA-256 in VERSIONS.md and registers the
// packages in src/rob/mod.rs. Run it again when CASP publishes a new version (download the new
// form into its own folder first). With --check it writes nothing and fails if a package differs.
// Key applies no patches to the wording.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const crate = join(root, 'plugins/org.key.review/crates/key-review');
const downloads = join(crate, 'rob-tools/downloads');
const check = process.argv.includes('--check');
const LICENCE_URL = 'https://creativecommons.org/licenses/by-nc-sa/4.0/';

const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

const attr = (xml, tag, name) => xml.match(new RegExp(`<w:${tag}\\b[^>]*w:${name}="([^"]*)"`))?.[1];

/** The form's numbering: list → abstract list, and each abstract level's format, text and start. */
function numbering(file) {
  let xml = '';
  try {
    xml = execFileSync('unzip', ['-p', file, 'word/numbering.xml'], { maxBuffer: 16 << 20 }).toString('utf8');
  } catch {}
  const abstract = {};
  for (const a of xml.match(/<w:abstractNum\b[\s\S]*?<\/w:abstractNum>/g) ?? []) {
    const levels = {};
    for (const l of a.match(/<w:lvl\b[\s\S]*?<\/w:lvl>/g) ?? []) levels[attr(l, 'lvl', 'ilvl')] = { format: attr(l, 'numFmt', 'val') ?? 'decimal', text: attr(l, 'lvlText', 'val') ?? '', start: Number(attr(l, 'start', 'val') ?? 1) };
    abstract[attr(a, 'abstractNum', 'abstractNumId')] = levels;
  }
  const lists = {};
  for (const [, id, body] of xml.matchAll(/<w:num w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)) lists[id] = attr(body, 'abstractNumId', 'val');
  return { abstract, lists };
}

/** The form's paragraphs, in order: their text (whitespace collapsed, otherwise as written) and
 *  the number Word shows before a numbered one (`label`, e.g. "3.", "a)", "6.1"; bullets have none). */
export function paragraphs(file) {
  const xml = execFileSync('unzip', ['-p', file, 'word/document.xml'], { maxBuffer: 64 << 20 }).toString('utf8');
  const { abstract, lists } = numbering(file);
  const counters = {};
  const out = [];
  for (const p of xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? []) {
    const text = decode(p.replace(/<w:tab\/>/g, ' ').replace(/<w:br[^>]*>/g, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const numPr = p.match(/<w:numPr>([\s\S]*?)<\/w:numPr>/)?.[1];
    let label = null;
    let bullet = false;
    if (numPr) {
      const level = Number(attr(numPr, 'ilvl', 'val') ?? 0);
      const list = lists[attr(numPr, 'numId', 'val')];
      const levels = abstract[list] ?? {};
      const def = levels[level];
      if (def && def.format !== 'none') {
        if (def.format === 'bullet') bullet = true;
        else {
          const c = (counters[list] ??= {});
          c[level] = c[level] === undefined ? def.start : c[level] + 1;
          for (const deeper of Object.keys(c).map(Number).filter((k) => k > level)) delete c[deeper];
          const show = (k) => {
            const n = c[k] ?? levels[k]?.start ?? 1;
            const f = levels[k]?.format ?? 'decimal';
            return f === 'lowerLetter' ? String.fromCharCode(96 + n) : f === 'upperLetter' ? String.fromCharCode(64 + n) : f === 'lowerRoman' ? ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii'][n - 1] : String(n);
          };
          label = def.text.replace(/%(\d)/g, (_, k) => show(Number(k) - 1));
        }
      }
    }
    out.push({ text, label, bullet });
  }
  return out;
}

const isAnswers = (l) => /FORMCHECKBOX|^Yes\b/.test(l) && /\bNo\b/.test(l) && /Can.t Tell\s*$/i.test(l);
const answersOf = (l) => l.split('FORMCHECKBOX').map((s) => s.trim()).filter(Boolean);
const idOf = (label) => label.replace(/[’']/g, '').replace(/[^A-Za-z]+/g, ' ').trim().split(' ').map((w) => w[0]).join('').toUpperCase();
/** A number typed at the start of a paragraph ("b) …", "(a) …", "7.1 …", "8. …"). */
const typed = (t) => t.match(/^(\(?[a-z]\)|\d+(?:\.\d+)+\.?|\d+\.)\s+/);
/** The id a shown or typed number gives ("3." → "3", "a)" under 3 → "3a", "6.1" → "6.1"). */
function itemId(label, parent) {
  const l = label.replace(/[()]/g, '').replace(/\.$/, '').trim();
  return /^[a-z]$/.test(l) ? `${parent}${l}` : l;
}

/** A checklist's package from its form's paragraphs. */
export function parse(paras, { id, folder, version, url, document, retrieved }) {
  const lines = paras.map((p) => p.text);
  const start = lines.findIndex((l) => /CASP Checklist:/.test(l));
  if (start < 0) throw Error(`${folder}: no "CASP Checklist:" title`);
  // The title is the heading and the line under it ("CASP Checklist:" / "For Cohort Studies"); a
  // drawing anchor's digits may precede it in the XML.
  const title = `${lines[start].slice(lines[start].indexOf('CASP Checklist:'))} ${lines[start + 1]}`.trim();
  const stop = lines.findIndex((l) => /^APPRAISAL SUMMARY/.test(l));
  const refAt = lines.findIndex((l) => /^Referencing recommendation/.test(l));
  if (stop < 0 || refAt < 0) throw Error(`${folder}: no appraisal summary or referencing recommendation`);
  const body = paras.slice(start + 2, stop).filter((p) => !/^(Reviewer Name|Paper Title|Author|Web Link|Appraisal Date):?$/.test(p.text));
  const domains = [];
  const answerSets = {};
  const preface = [];
  let domain = null;
  let pending = []; // paragraphs since the last answer boxes
  let item = null;
  let parent = 0; // the last question number shown
  let stem = null;
  const place = (paras) => (item ? item.hints : domain.intro).push(...paras.map((p) => p.text));
  for (const p of body) {
    if (/^Section [A-Z]\b/.test(p.text)) {
      if (domain) place(pending);
      pending = [];
      const letter = p.text.match(/^Section ([A-Z])/)[1];
      domain = { id: letter.toLowerCase(), short: letter, label: p.text, algorithm: 'none', applicability: false, intro: [], items: [] };
      domains.push(domain);
      item = null;
      stem = null;
      continue;
    }
    if (!domain) {
      preface.push(p.text);
      continue;
    }
    if (!isAnswers(p.text)) {
      pending.push(p);
      continue;
    }
    // The question: from the last numbered (or typed-number) paragraph before its answer boxes,
    // with the unnumbered lines that continue it; a question with no number of its own starts
    // after the hints above it (bullets, CONSIDER:).
    let at = pending.length - 1;
    while (at > 0 && !pending[at].label && !typed(pending[at].text) && !pending[at - 1].bullet && !/:$/.test(pending[at - 1].text) && !/^CONSIDER/.test(pending[at - 1].text)) at -= 1;
    if (at < 0) throw Error(`${folder}: answer boxes with no question`);
    const head = pending[at];
    const text = pending.slice(at).map((q) => q.text).join(' ');
    // A numbered question just above with no answer boxes of its own is the stem of this one.
    const above = pending.slice(0, at).filter((q) => q.label && !q.bullet);
    if (above.length && /^\d+\.$/.test(above.at(-1).label)) {
      parent = Number(above.at(-1).label.replace('.', ''));
      stem = { id: String(parent), text: [above.at(-1), ...pending.slice(pending.indexOf(above.at(-1)) + 1, at).filter((q) => !q.label && !q.bullet && !/^CONSIDER/.test(q.text))].map((q) => q.text).join(' ') };
      place(pending.slice(0, pending.indexOf(above.at(-1))));
    } else {
      place(pending.slice(0, at));
    }
    let qid;
    const letter = typed(head.text)?.[1].match(/^\(?([a-z])\)$/)?.[1];
    if (letter) {
      // "5. (a) …", "b) …": a sub-question of the number shown (or of the last one).
      if (head.label && /^\d+\.?$/.test(head.label)) {
        parent = Number(head.label.replace('.', ''));
        stem = null;
      }
      qid = `${parent}${letter}`;
    } else if (head.label) {
      qid = itemId(head.label, parent);
      if (/^\d+\.$/.test(head.label)) {
        parent = Number(head.label.replace('.', ''));
        stem = null;
      }
    } else if (typed(head.text)) {
      qid = itemId(typed(head.text)[1], parent);
      if (/^\d+\.$/.test(typed(head.text)[1])) {
        parent = Number(typed(head.text)[1].replace('.', ''));
        stem = null;
      }
    } else {
      // Unnumbered in the form: it comes after the last number shown.
      parent += 1;
      qid = String(parent);
      stem = null;
    }
    while (domains.some((d) => d.items.some((i) => i.id === qid))) qid = `${qid}′`;
    const options = answersOf(p.text);
    const set = options.map(idOf).join('');
    answerSets[set] = options.map((label) => ({ id: idOf(label), label }));
    item = { id: qid, label: text, wording: text, answers: set, ...(head.label ? { number: head.label } : {}), ...(stem && /^\d+[a-z]$/.test(qid) ? { stem: stem.text } : {}), hints: [] };
    domain.items.push(item);
    pending = [];
  }
  if (domain) place(pending);
  if (!domains.length || domains.some((d) => !d.items.length)) throw Error(`${folder}: a section without questions`);
  const summary = lines.slice(stop, refAt);
  const licenceLine = lines.find((l) => l.startsWith('©CASP'));
  if (!licenceLine || !licenceLine.includes(LICENCE_URL.replace(/\/$/, ''))) throw Error(`${folder}: no CC BY-NC-SA statement`);
  const citeLine = lines.slice(refAt).find((l) => /^Critical Appraisal Skills Programme \(\d{4}\)/.test(l)) ?? '';
  const year = Number(version.match(/\d{4}/)[0]);
  const reference = `Critical Appraisal Skills Programme (${year}). ${title}. [online] Available at: ${url}.`;
  const design = lines[start + 1].replace(/^For\s+/i, '').trim();
  return {
    package: {
      id,
      name: title.replace(/^CASP Checklist:\s*For\s+/i, 'CASP: '),
      title,
      version,
      design,
      level: 'study',
      url,
      citation: { token: `[@${id}-${year}]`, reference, csl: { type: 'webpage', title, author: [{ family: 'Critical Appraisal Skills Programme' }], publisher: 'CASP UK', issued: { 'date-parts': [[year]] }, URL: url } },
      licence: { name: 'CC BY-NC-SA 4.0', url: LICENCE_URL, source: document, checked: retrieved, wording: 'verbatim', attribution: licenceLine },
      answers: answerSets,
      levels: [],
      domains: domains.map(({ intro, ...d }) => ({ ...d, ...(intro.length ? { intro } : {}) })),
      overall: 'none',
      scored: false,
      instructions: preface,
      summary,
    },
    // What the form's own citation example names (CASP's templates sometimes name another
    // checklist there; the package takes its name from the title).
    cites: citeLine.match(/i\.e\.\s*(.*?)(?:\s+Checklist)?\.?\)\s*\[online\]/)?.[1] ?? '',
  };
}

/** Whether a citation example's checklist name is the title's (each of its words in the title). */
export function names(cited, title) {
  const words = (t) => t.toLowerCase().replace(/[-/()]/g, ' ').split(/\s+/).filter((w) => w && !['checklist', 'i.e.', 'of', 'with', 'for'].includes(w)).map((w) => w.replace(/ies$/, 'y').replace(/s$/, ''));
  const have = new Set(words(title));
  return !cited || words(cited).every((w) => have.has(w));
}

/** Folder → (id, version): "casp-cohort-study-2024" → ("casp-cohort-study", "2024"). */
export function folderParts(folder) {
  const m = folder.match(/^(casp-.+?)(?:-checklist)?-((?:(?:january|february|march|april|may|june|july|august|september|october|november|december)-)?\d{4})$/);
  if (!m) throw Error(`${folder}: expected casp-<checklist>-<version>`);
  const version = m[2].replace(/^([a-z])([a-z]*)-/, (_, a, b) => `${a.toUpperCase()}${b} `);
  return { id: m[1], version };
}

function main() {
  // Where each form came from: its document and its page on casp-uk.net, and the day it was
  // downloaded (rob-tools/wording/casp-sources.json, updated with each new download).
  const sources = JSON.parse(readFileSync(join(crate, 'rob-tools/wording/casp-sources.json'), 'utf8'));
  const folders = readdirSync(downloads).filter((f) => f.startsWith('casp-') && existsSync(join(downloads, f, 'checklist.docx'))).sort();
  if (!folders.length) throw Error(`No CASP forms in ${downloads}`);
  const today = new Date().toISOString().slice(0, 10);
  const rows = [];
  const notes = [];
  const ids = [];
  let differs = false;
  for (const folder of folders) {
    const { id, version } = folderParts(folder);
    const source = sources.checklists[folder];
    if (!source?.document?.startsWith('https://casp-uk.net/') || !source.page?.startsWith('https://casp-uk.net/')) throw Error(`${folder}: its casp-uk.net addresses are not in casp-sources.json`);
    const url = source.page;
    const file = join(downloads, folder, 'checklist.docx');
    const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
    const out = join(crate, 'rob-tools', `${id}.json`);
      const retrieved = sources.retrieved ?? today;
    const { package: pkg, cites } = parse(paragraphs(file), { id, folder, version, url, document: source.document, retrieved });
    const text = JSON.stringify(pkg, null, 2) + '\n';
    if (check) {
      if (!existsSync(out) || readFileSync(out, 'utf8') !== text) {
        console.error(`${id}: the package differs from ${folder}/checklist.docx`);
        differs = true;
      }
    } else {
      writeFileSync(out, text);
    }
    ids.push(id);
    const mismatch = names(cites, pkg.title) ? '' : ` (its citation example names "${cites}")`;
    rows.push(`| ${pkg.title} | CC BY-NC-SA 4.0 | ${folder}/checklist.docx (${source.document}) | ${version} | ${retrieved} | \`${hash}\` |`);
    if (mismatch) notes.push(`- CASP: the form "${pkg.title}" names another checklist in its own citation example ("${cites}"); a template copy error at CASP. The package takes its name from the form's title.`);
    console.log(`${id}: ${pkg.domains.reduce((n, d) => n + d.items.length, 0)} questions in ${pkg.domains.length} sections${mismatch}`);
  }
  if (check) {
    if (differs) process.exit(1);
    return;
  }
  const versions = join(crate, 'rob-tools/wording/VERSIONS.md');
  // The CASP rows go at the end of the table, their notes under it.
  const kept = readFileSync(versions, 'utf8').split('\n').filter((l) => !l.startsWith('| CASP Checklist:') && !l.startsWith('- CASP:')).join('\n').replace(/\n*$/, '\n');
  writeFileSync(versions, kept + rows.join('\n') + '\n' + (notes.length ? `\n${notes.join('\n')}\n` : ''));
  const mod = join(crate, 'src/rob/mod.rs');
  let source = readFileSync(mod, 'utf8');
  for (const id of ids) {
    const entry = `include_str!("../../rob-tools/${id}.json")`;
    if (!source.includes(entry)) source = source.replace(/(const PACKAGES: &\[&str\] = &\[[\s\S]*?)(\n\];)/, (_, body, end) => `${body}\n    ${entry},${end}`);
  }
  writeFileSync(mod, source);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
