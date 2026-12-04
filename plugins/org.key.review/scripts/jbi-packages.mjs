#!/usr/bin/env node
// Builds JBI's critical appraisal checklists as risk-of-bias packages
// (plugins/org.key.review/crates/key-review/rob-tools/jbi-*.json) and registers them in
// src/rob/mod.rs. JBI's checklists may be used for research but not redistributed, so Key ships
// only its own short labels for each question (written for Key, never JBI's wording) and points
// to the official forms for the questions and their guidance. The item counts and order follow
// JBI's current forms (the revised RCT and quasi-experimental tools of 2023).
//
//   node plugins/org.key.review/scripts/jbi-packages.mjs [--check]
//
// With --check it writes nothing and fails if a package differs.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const crate = join(root, 'plugins/org.key.review/crates/key-review');
const check = process.argv.includes('--check');
const URL = 'https://jbi.global/critical-appraisal-tools';
const CHECKED = '2026-12-04';

const ref = {
  barker2023: {
    key: 'barker2023jbirct',
    authors: [['Barker', 'Timothy Hugh'], ['Stone', 'Jennifer C.'], ['Sears', 'Kim'], ['Klugar', 'Miloslav'], ['Tufanaru', 'Catalin'], ['Leonardi-Bee', 'Jo'], ['Aromataris', 'Edoardo'], ['Munn', 'Zachary']],
    title: 'The revised JBI critical appraisal tool for the assessment of risk of bias for randomized controlled trials',
    journal: 'JBI Evidence Synthesis', short: 'JBI Evid Synth', year: 2023, volume: '21', issue: '3', page: '494-506', doi: '10.11124/JBIES-22-00430',
  },
  barker2024: {
    key: 'barker2024jbiqe',
    authors: [['Barker', 'Timothy Hugh'], ['Habibi', 'Nahal'], ['Aromataris', 'Edoardo'], ['Stone', 'Jennifer C.'], ['Leonardi-Bee', 'Jo'], ['Sears', 'Kim'], ['Hasanoff', 'Sabira'], ['Klugar', 'Miloslav'], ['Tufanaru', 'Catalin'], ['Moola', 'Sandeep'], ['Munn', 'Zachary']],
    title: 'The revised JBI critical appraisal tool for the assessment of risk of bias for quasi-experimental studies',
    journal: 'JBI Evidence Synthesis', short: 'JBI Evid Synth', year: 2024, volume: '22', issue: '3', page: '378-388', doi: '10.11124/JBIES-23-00268',
  },
  moola2020: {
    key: 'moola2020jbietiology',
    chapter: true,
    authors: [['Moola', 'Sandeep'], ['Munn', 'Zachary'], ['Tufanaru', 'Catalin'], ['Aromataris', 'Edoardo'], ['Sears', 'Kim'], ['Sfetcu', 'Raluca'], ['Currie', 'Marian'], ['Qureshi', 'Rubab'], ['Mattis', 'Patrick'], ['Lisy', 'Karolina'], ['Mu', 'Pei-Fan']],
    title: 'Chapter 7: Systematic reviews of etiology and risk',
    container: 'JBI Manual for Evidence Synthesis', editors: 'Aromataris E, Munn Z, editors', publisher: 'JBI', year: 2020, doi: '10.46658/JBIMES-20-08',
  },
  munn2020: {
    key: 'munn2020jbicaseseries',
    authors: [['Munn', 'Zachary'], ['Barker', 'Timothy Hugh'], ['Moola', 'Sandeep'], ['Tufanaru', 'Catalin'], ['Stern', 'Cindy'], ['McArthur', 'Alexa'], ['Stephenson', 'Matthew'], ['Aromataris', 'Edoardo']],
    title: 'Methodological quality of case series studies: an introduction to the JBI critical appraisal tool',
    journal: 'JBI Evidence Synthesis', short: 'JBI Evid Synth', year: 2020, volume: '18', issue: '10', page: '2127-2133', doi: '10.11124/JBISRIR-D-19-00099',
  },
  munn2015: {
    key: 'munn2015jbiprevalence',
    authors: [['Munn', 'Zachary'], ['Moola', 'Sandeep'], ['Lisy', 'Karolina'], ['Riitano', 'Dagmara'], ['Tufanaru', 'Catalin']],
    title: 'Methodological guidance for systematic reviews of observational epidemiological studies reporting prevalence and cumulative incidence data',
    journal: 'International Journal of Evidence-Based Healthcare', short: 'Int J Evid Based Healthc', year: 2015, volume: '13', issue: '3', page: '147-153', doi: '10.1097/XEB.0000000000000054',
  },
  lockwood2015: {
    key: 'lockwood2015jbiqualitative',
    authors: [['Lockwood', 'Craig'], ['Munn', 'Zachary'], ['Porritt', 'Kylie']],
    title: 'Qualitative research synthesis: methodological guidance for systematic reviewers utilizing meta-aggregation',
    journal: 'International Journal of Evidence-Based Healthcare', short: 'Int J Evid Based Healthc', year: 2015, volume: '13', issue: '3', page: '179-187', doi: '10.1097/XEB.0000000000000062',
  },
  campbell2015: {
    key: 'campbell2015jbidta',
    authors: [['Campbell', 'Jared M.'], ['Klugar', 'Miloslav'], ['Ding', 'Sandrine'], ['Carmody', 'Dennis P.'], ['Hakonsen', 'Sasja J.'], ['Jadotte', 'Yuri T.'], ['White', 'Sarahlouise'], ['Munn', 'Zachary']],
    title: 'Diagnostic test accuracy: methods for systematic review and meta-analysis',
    journal: 'International Journal of Evidence-Based Healthcare', short: 'Int J Evid Based Healthc', year: 2015, volume: '13', issue: '3', page: '154-162', doi: '10.1097/XEB.0000000000000061',
  },
  gomersall2015: {
    key: 'gomersall2015jbieconomic',
    authors: [['Gomersall', 'Judith Streak'], ['Jadotte', 'Yuri Tertilus'], ['Xue', 'Yifan'], ['Lockwood', 'Suzi'], ['Riddle', 'Dru'], ['Preda', 'Alin']],
    title: 'Conducting systematic reviews of economic evaluations',
    journal: 'International Journal of Evidence-Based Healthcare', short: 'Int J Evid Based Healthc', year: 2015, volume: '13', issue: '3', page: '170-178', doi: '10.1097/XEB.0000000000000063',
  },
  aromataris2015: {
    key: 'aromataris2015jbiumbrella',
    authors: [['Aromataris', 'Edoardo'], ['Fernandez', 'Ritin'], ['Godfrey', 'Christina M.'], ['Holly', 'Cheryl'], ['Khalil', 'Hanan'], ['Tungpunkom', 'Patraporn']],
    title: 'Summarizing systematic reviews: methodological development, conduct and reporting of an umbrella review approach',
    journal: 'International Journal of Evidence-Based Healthcare', short: 'Int J Evid Based Healthc', year: 2015, volume: '13', issue: '3', page: '132-140', doi: '10.1097/XEB.0000000000000055',
  },
  mcarthur2015: {
    key: 'mcarthur2015jbitext',
    authors: [['McArthur', 'Alexa'], ['Klugarova', 'Jitka'], ['Yan', 'Hu'], ['Florescu', 'Silvia']],
    title: 'Innovations in the systematic review of text and opinion',
    journal: 'International Journal of Evidence-Based Healthcare', short: 'Int J Evid Based Healthc', year: 2015, volume: '13', issue: '3', page: '188-195', doi: '10.1097/XEB.0000000000000060',
  },
};

const initials = (given) => given.split(/[\s-]+/).map((g) => g[0]).join('');
function citation(r) {
  const names = r.authors.slice(0, 6).map(([f, g]) => `${f} ${initials(g)}`).join(', ') + (r.authors.length > 6 ? ', et al' : '');
  const reference = r.chapter
    ? `${names}. ${r.title}. In: ${r.editors}. ${r.container}. ${r.publisher}; ${r.year}. doi:${r.doi}`
    : `${names}. ${r.title}. ${r.short}. ${r.year};${r.volume}(${r.issue}):${r.page.replace('-', '–')}. doi:${r.doi}`;
  const csl = r.chapter
    ? { id: r.key, type: 'chapter', title: r.title, author: r.authors.map(([family, given]) => ({ family, given })), 'container-title': r.container, publisher: r.publisher, issued: { 'date-parts': [[r.year]] }, DOI: r.doi }
    : { id: r.key, type: 'article-journal', title: r.title, author: r.authors.map(([family, given]) => ({ family, given })), 'container-title': r.journal, volume: r.volume, issue: r.issue, page: r.page, issued: { 'date-parts': [[r.year]] }, DOI: r.doi };
  return { token: `[@${r.key}]`, reference, csl };
}

// Each checklist: id, name, design, version, citation, and its sections of Key's labels.
const CHECKLISTS = [
  {
    id: 'rct', name: 'Randomized controlled trials', design: 'Randomised controlled trials', version: '2023 (revised)', cite: ref.barker2023, level: 'result',
    sections: [
      ['Selection and allocation', ['Truly random assignment', 'Allocation concealed', 'Groups similar at baseline']],
      ['Administering the intervention', ['Participants blind to assignment', 'Those delivering treatment blind to assignment', 'Groups treated alike apart from the intervention']],
      ['Measuring the outcome', ['Outcome assessors blind to assignment', 'Outcomes measured the same way in each group', 'Outcomes measured reliably']],
      ['Keeping participants', ['Follow-up complete, or losses described and analysed']],
      ['Statistical conclusions', ['Participants analysed in the groups they were randomized to', 'Appropriate statistical analysis', 'Trial design suitable, deviations accounted for']],
    ],
  },
  {
    id: 'quasi-experimental', name: 'Quasi-experimental studies', design: 'Quasi-experimental (non-randomised experimental) studies', version: '2023 (revised)', cite: ref.barker2024, level: 'result',
    sections: [
      ['Temporal precedence', ['Clear which is cause and which is effect']],
      ['Selection and allocation', ['Participants in comparisons similar']],
      ['Confounding factors', ['Groups given similar care apart from the intervention']],
      ['Administering the intervention', ['A control group was used']],
      ['Measuring the outcome', ['Outcome measured several times before and after', 'Outcomes measured the same way in each group', 'Outcomes measured reliably']],
      ['Keeping participants', ['Follow-up complete, or losses described and analysed']],
      ['Statistical conclusions', ['Appropriate statistical analysis']],
    ],
  },
  {
    id: 'analytical-cross-sectional', name: 'Analytical cross-sectional studies', design: 'Analytical cross-sectional studies', version: '2020', cite: ref.moola2020,
    sections: [[null, ['Inclusion criteria clearly defined', 'Participants and setting described in detail', 'Exposure measured validly and reliably', 'Objective, standard criteria for the condition', 'Confounding factors identified', 'Strategies to deal with confounding stated', 'Outcomes measured validly and reliably', 'Appropriate statistical analysis']]],
  },
  {
    id: 'case-control', name: 'Case-control studies', design: 'Case-control studies', version: '2020', cite: ref.moola2020,
    sections: [[null, ['Groups comparable apart from the disease', 'Cases and controls matched appropriately', 'Same criteria to identify cases and controls', 'Exposure measured in a standard, valid, reliable way', 'Exposure measured the same way for cases and controls', 'Confounding factors identified', 'Strategies to deal with confounding stated', 'Outcomes assessed in a standard, valid, reliable way', 'Exposure period long enough to matter', 'Appropriate statistical analysis']]],
  },
  {
    id: 'cohort', name: 'Cohort studies', design: 'Cohort studies', version: '2020', cite: ref.moola2020,
    sections: [[null, ['Groups similar and from the same population', 'Exposure measured the same way in each group', 'Exposure measured validly and reliably', 'Confounding factors identified', 'Strategies to deal with confounding stated', 'Free of the outcome at the start', 'Outcomes measured validly and reliably', 'Follow-up reported and long enough', 'Follow-up complete, or losses described', 'Strategies to address incomplete follow-up', 'Appropriate statistical analysis']]],
  },
  {
    id: 'case-series', name: 'Case series', design: 'Case series', version: '2020', cite: ref.munn2020,
    sections: [[null, ['Clear inclusion criteria', 'Condition measured in a standard, reliable way', 'Valid methods to identify the condition', 'Participants included consecutively', 'All eligible participants included', 'Demographics clearly reported', 'Clinical information clearly reported', 'Outcomes or follow-up clearly reported', 'Sites or clinics described', 'Appropriate statistical analysis']]],
  },
  {
    id: 'case-reports', name: 'Case reports', design: 'Case reports', version: '2020', cite: ref.moola2020,
    sections: [[null, ['Patient demographics described', 'History told as a timeline', 'Condition at presentation described', 'Diagnostic tests and results described', 'Intervention or treatment described', 'Condition after the intervention described', 'Adverse or unexpected events identified', 'Takeaway lessons given']]],
  },
  {
    id: 'prevalence', name: 'Prevalence studies', design: 'Studies reporting prevalence data', version: '2020', cite: ref.munn2015,
    sections: [[null, ['Sample frame suits the target population', 'Participants sampled appropriately', 'Sample size adequate', 'Participants and setting described in detail', 'Analysis covered the identified sample', 'Valid methods to identify the condition', 'Condition measured the same reliable way for all', 'Appropriate statistical analysis', 'Response rate adequate, or low response handled']]],
  },
  {
    id: 'qualitative', name: 'Qualitative research', design: 'Qualitative research', version: '2020', cite: ref.lockwood2015,
    sections: [[null, ['Philosophy fits the methodology', 'Methodology fits the question', 'Methodology fits data collection', 'Methodology fits analysis', 'Methodology fits interpretation', 'Researcher located culturally or theoretically', 'Researcher’s influence addressed', 'Participants’ voices represented', 'Ethical by current standards, approval stated', 'Conclusions flow from the analysis']]],
  },
  {
    id: 'diagnostic-test-accuracy', name: 'Diagnostic test accuracy studies', design: 'Diagnostic test accuracy studies', version: '2020', cite: ref.campbell2015,
    sections: [[null, ['Consecutive or random sample', 'Case-control design avoided', 'Inappropriate exclusions avoided', 'Index test read without the reference result', 'Threshold set in advance', 'Reference standard likely to classify correctly', 'Reference read without the index result', 'Suitable interval between the tests', 'Same reference standard for all', 'All patients in the analysis']]],
  },
  {
    id: 'economic-evaluations', name: 'Economic evaluations', design: 'Economic evaluations', version: '2020', cite: ref.gomersall2015,
    sections: [[null, ['Well-defined question', 'Alternatives fully described', 'All relevant costs and outcomes identified', 'Clinical effectiveness established', 'Costs and outcomes measured accurately', 'Costs and outcomes valued credibly', 'Adjusted for differential timing', 'Incremental analysis done', 'Sensitivity analysis of uncertainty', 'Results cover users’ concerns', 'Results generalise to the review’s setting']]],
  },
  {
    id: 'systematic-reviews', name: 'Systematic reviews and research syntheses', design: 'Systematic reviews and research syntheses', version: '2020', cite: ref.aromataris2015,
    sections: [[null, ['Question clearly stated', 'Inclusion criteria suit the question', 'Search strategy appropriate', 'Sources and resources adequate', 'Appraisal criteria appropriate', 'Appraised independently by two or more', 'Methods to reduce extraction errors', 'Studies combined appropriately', 'Publication bias assessed', 'Recommendations supported by the data', 'Directions for research appropriate']]],
  },
  {
    id: 'text-and-opinion', name: 'Text and opinion', design: 'Text and opinion papers', version: '2020', cite: ref.mcarthur2015,
    sections: [[null, ['Source of the opinion clearly identified', 'Source has standing in the field', 'Population’s interests are central', 'Position comes from reasoned analysis', 'Refers to the existing literature', 'Disagreement with the literature defended']]],
  },
];

const ANSWERS = {
  YNUNA: [{ id: 'Y', label: 'Yes' }, { id: 'N', label: 'No' }, { id: 'U', label: 'Unclear' }, { id: 'NA', label: 'Not applicable' }],
  appraisal: [{ id: 'include', label: 'Include' }, { id: 'exclude', label: 'Exclude' }, { id: 'seek', label: 'Seek further info' }],
};

function pkg(c) {
  let n = 0;
  const domains = c.sections.map(([label, items], s) => ({
    id: c.sections.length > 1 ? `d${s + 1}` : 'q',
    short: c.sections.length > 1 ? `D${s + 1}` : '',
    label: label ?? 'Questions',
    algorithm: 'none',
    applicability: false,
    items: items.map((l) => ({ id: String(++n), label: l, wording: null, answers: 'YNUNA', ask: null, critical: false })),
  }));
  domains.push({ id: 'appraisal', short: '', label: 'Overall appraisal', algorithm: 'none', applicability: false, items: [{ id: 'appraisal', label: 'Include, exclude or seek further info', wording: null, answers: 'appraisal', ask: null, critical: false }] });
  const name = `JBI checklist for ${c.name[0].toLowerCase()}${c.name.slice(1)}`;
  return {
    id: `jbi-${c.id}`,
    name: `JBI: ${c.name}`,
    title: `JBI critical appraisal checklist for ${c.name[0].toLowerCase()}${c.name.slice(1)}`,
    version: c.version,
    design: c.design,
    level: c.level ?? 'study',
    url: URL,
    citation: citation(c.cite),
    licence: {
      name: 'JBI: free for research use, not for redistribution',
      url: URL,
      source: URL,
      checked: CHECKED,
      wording: 'labels',
      attribution: `The official ${name} is JBI’s (jbi.global); Key shows only its own short labels. Use JBI’s form for each question’s wording and guidance.`,
    },
    answers: ANSWERS,
    levels: [],
    domains,
    overall: 'none',
    scored: false,
  };
}

let differ = 0;
const ids = [];
for (const c of CHECKLISTS) {
  const p = pkg(c);
  ids.push(p.id);
  const file = join(crate, 'rob-tools', `${p.id}.json`);
  const text = JSON.stringify(p, null, 2) + '\n';
  let old = '';
  try { old = readFileSync(file, 'utf8'); } catch {}
  if (old !== text) {
    differ++;
    if (!check) writeFileSync(file, text);
  }
}
// Register the packages in src/rob/mod.rs (after the CASP ones).
const mod = join(crate, 'src/rob/mod.rs');
const src = readFileSync(mod, 'utf8');
const lines = ids.map((id) => `    include_str!("../../rob-tools/${id}.json"),`);
const cleaned = src.replace(/\n {4}include_str!\("\.\.\/\.\.\/rob-tools\/jbi-[^"]+\.json"\),/g, '');
const next = cleaned.replace(/(\n {4}include_str!\("\.\.\/\.\.\/rob-tools\/casp-[^"]+\.json"\),)(?![\s\S]*include_str!\("\.\.\/\.\.\/rob-tools\/casp-)/, `$1\n${lines.join('\n')}`);
if (next !== src) {
  differ++;
  if (!check) writeFileSync(mod, next);
}
if (check && differ) {
  console.error(`${differ} JBI package file(s) differ; run without --check`);
  process.exit(1);
}
console.log(`${ids.length} JBI packages${check ? ' checked' : ' written'}`);
