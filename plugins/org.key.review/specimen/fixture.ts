// The review specimen's data: one review in progress (searches imported, screening under way with
// two blind reviewers, studies included, an extraction form, RoB 2, an analysis) served through
// the typed actions the review tab calls. The figures are the engine's own (key-review
// `tests::specimens`, copied into ./figures by the capture script); the RoB 2 tool is the shipped
// package with its official wording.
import rob2 from "../crates/key-review/rob-tools/rob2.json";
import rob2Wording from "../crates/key-review/rob-tools/wording/rob2.json";
import { ActionRunError } from "../../../apps/key-office/apps/key/src/shared/actions";
import engine from "./engine.json";
import type { Assessment, HistoryEntry, Prisma, ReviewSpec, Row, RobTool } from "../ui/v2/model";

const figures = import.meta.glob("./figures/*.svg", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const figure = (name: string) => figures[`./figures/${name}.svg`] ?? `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="200"></svg>`;

export const RECORDS = "db-records";
export const EXTRACTION = "specimen";
export const ROB = "db-rob2";
const NOW = Date.UTC(2026, 10, 28, 15, 30);

export const spec: ReviewSpec = {
  id: "rv_back_pain",
  title: "Exercise therapy for chronic low back pain",
  createdAt: Date.UTC(2026, 8, 14),
  databases: { records: RECORDS, extraction: [EXTRACTION], rob: { rob2: ROB } },
  team: [
    { id: "p_ana", name: "Ana Lima", role: "lead" },
    { id: "p_ben", name: "Ben Okafor", role: "reviewer" },
    { id: "p_chen", name: "Chen Wei", role: "arbiter" },
  ],
  protocol: {
    question: "In adults with chronic non-specific low back pain, does supervised exercise therapy reduce pain and disability compared with usual care or no treatment?",
    pico: {
      population: "Adults (18+) with non-specific low back pain lasting 12 weeks or more",
      intervention: "Supervised exercise therapy: motor control, strengthening, Pilates, yoga",
      comparator: "Usual care, waiting list or no treatment",
      outcomes: "Pain intensity and disability at 12 weeks; adverse events",
      designs: "Randomised controlled trials",
    },
    eligibility: [
      { id: "inc_rct", label: "Randomised controlled trial", kind: "include" },
      { id: "inc_adults", label: "Adults with chronic non-specific low back pain", kind: "include" },
      { id: "design", label: "Not a randomised controlled trial", kind: "exclude" },
      { id: "population", label: "Specific cause of pain (fracture, tumour, radiculopathy)", kind: "exclude" },
      { id: "intervention", label: "Exercise not supervised or not the main component", kind: "exclude" },
      { id: "outcome", label: "No pain or disability outcome", kind: "exclude" },
    ],
    registration: "PROSPERO CRD42026512345",
    reviewersPerRecord: 2,
    blind: true,
    kind: "systematic",
  },
  searches: [
    { id: "s1", label: "MEDLINE (PubMed)", kind: "database", runId: "run-1", connector: "pubmed", query: "(low back pain[MeSH] OR lumbago) AND exercise therapy[MeSH] AND randomized controlled trial[pt]", at: Date.UTC(2026, 9, 2), found: 1284, added: 1284 },
    { id: "s2", label: "Embase", kind: "database", runId: "run-2", connector: "embase", query: "'low back pain'/exp AND 'kinesiotherapy'/exp AND [randomized controlled trial]/lim", at: Date.UTC(2026, 9, 2), found: 1517, added: 806 },
    { id: "s3", label: "Cochrane CENTRAL", kind: "database", runId: "run-3", connector: "cochrane", query: "MeSH descriptor: [Low Back Pain] AND MeSH descriptor: [Exercise Therapy]", at: Date.UTC(2026, 9, 3), found: 642, added: 118 },
    { id: "s4", label: "ClinicalTrials.gov", kind: "register", runId: null, connector: "ctgov", query: "low back pain AND exercise", at: Date.UTC(2026, 9, 3), found: 96, added: 71 },
    { id: "s5", label: "Citation searching", kind: "citations", runId: null, connector: null, query: "Backward and forward from 18 included studies", at: Date.UTC(2026, 10, 20), found: 214, added: 9 },
  ],
  analyses: [
    { id: "a1", label: "Pain at 12 weeks", database: EXTRACTION, mapping: { columns: { m1: "m1", sd1: "sd1", n1: "n1", m2: "m2", sd2: "sd2", n2: "n2" }, ratio: false, subgroup: null, filter: null }, options: { measure: "SMD", method: "reml", hartungKnapp: false, level: 0.95 }, last: {} },
    { id: "a2", label: "Disability at 12 weeks", database: EXTRACTION, mapping: { columns: {}, ratio: false, subgroup: null, filter: null }, options: { measure: "SMD", method: "reml", hartungKnapp: true, level: 0.95 }, last: {} },
  ],
  outputs: [{ id: "prisma", kind: "prisma", options: { kind: "prisma" }, inserted: [{ target: "docx", anchor: "bookmark:_KeyReview_prisma", at: Date.UTC(2026, 10, 21) }] }],
};
export const otherReview: ReviewSpec = { ...spec, id: "rv_sleep", title: "Digital CBT for insomnia in adolescents", searches: spec.searches.slice(0, 2), analyses: [] };

export const prisma: Prisma = {
  databases: spec.searches.filter((s) => s.kind !== "citations").map((s) => ({ id: s.id, label: s.label, kind: s.kind, count: s.found })),
  other: [{ id: "s5", label: "Citation searching", kind: "citations", count: 214 }],
  identified: 3539,
  identifiedOther: 214,
  duplicates: 1460,
  screened: 2079,
  excludedScreening: 1874,
  sought: 205,
  notRetrieved: 6,
  assessed: 181,
  excludedReasons: [
    ["Not a randomised controlled trial", 61],
    ["Exercise not supervised or not the main component", 48],
    ["Specific cause of pain (fracture, tumour, radiculopathy)", 31],
    ["No pain or disability outcome", 18],
  ],
  excludedFulltext: 158,
  included: 23,
  pending: 214,
};

const FIRST = ["Hayden", "van Middelkoop", "Searle", "Owen", "Wewege", "Fernández-Rodríguez", "Macedo", "Costa", "Ferreira", "Saragiotto", "Wieland", "Yamato", "Kamper", "Lizier", "Shiri", "Mannion", "Steiger", "Kristensen", "Airaksinen", "Bello"];
const INTERVENTION = ["Motor control exercise", "Pilates", "Yoga", "Graded activity", "High-intensity strength training", "Aquatic exercise", "Walking programme", "McKenzie therapy", "Tai chi", "Core stabilisation"];
const COMPARE = ["usual care", "a waiting list", "general practitioner care", "education alone", "no treatment"];
const VENUE = ["Spine", "Pain", "BMJ", "J Orthop Sports Phys Ther", "Clin Rehabil", "Eur Spine J", "Ann Intern Med", "Physiotherapy", "Arthritis Care Res", "J Physiother"];
const titleOf = (i: number) => `${INTERVENTION[i % INTERVENTION.length]} compared with ${COMPARE[i % COMPARE.length]} for chronic non-specific low back pain: a randomised controlled trial`;
const abstractOf = (i: number) =>
  `Background: Chronic low back pain is a leading cause of disability worldwide. We assessed whether ${INTERVENTION[i % INTERVENTION.length].toLowerCase()} reduces pain and disability. ` +
  `Methods: ${120 + ((i * 37) % 180)} adults with non-specific low back pain for at least three months were randomised to ${8 + (i % 5) * 2} weeks of supervised sessions or ${COMPARE[i % COMPARE.length]}. ` +
  `The primary outcomes were pain intensity (0–10 numeric rating scale) and disability (Roland–Morris questionnaire) at 12 weeks. ` +
  `Results: Pain was lower in the exercise group (mean difference −${(0.6 + (i % 7) * 0.2).toFixed(1)} points, 95% CI −${(1.1 + (i % 7) * 0.2).toFixed(1)} to −${(0.1 + (i % 3) * 0.1).toFixed(1)}). No serious adverse events were reported. ` +
  `Conclusions: Supervised exercise produced a small to moderate reduction in pain at 12 weeks.`;

type Cells = Record<string, unknown>;
function record(i: number, stage: string, cells: Cells = {}): Row {
  const first = FIRST[i % FIRST.length];
  return {
    id: `r${i + 1}`,
    rank: String(i).padStart(4, "0"),
    subject: stage === "included" ? { kind: "source", id: `src-${i}` } : null,
    revision: 1,
    createdAt: Date.UTC(2026, 9, 3),
    updatedAt: NOW,
    cells: {
      title: titleOf(i),
      authors: `${first} J; ${FIRST[(i + 7) % FIRST.length]} M; ${FIRST[(i + 3) % FIRST.length]} R`,
      year: 2008 + (i % 18),
      venue: VENUE[i % VENUE.length],
      doi: `https://doi.org/10.1000/lbp.${2008 + (i % 18)}.${1000 + i}`,
      abstract: i % 11 === 5 ? "" : abstractOf(i),
      keywords: "low back pain; exercise therapy; randomised controlled trial; physiotherapy",
      found: [["s1"], ["s1", "s2"], ["s2"], ["s3"], ["s1", "s3"]][i % 5],
      stage,
      ...cells,
    },
  };
}
const rows: Row[] = [
  ...Array.from({ length: 16 }, (_, i) => record(i, "screening", i % 4 === 1 ? { tiab: { p_ben: "in" } } : i % 4 === 2 ? { tiab: { p_ana: "out", p_ben: "in" } } : {})),
  ...Array.from({ length: 8 }, (_, i) => record(16 + i, "fulltext", { tiab: { p_ana: "in", p_ben: "in" }, tiabFinal: "in", fulltext: i % 3 === 0 ? "found" : i % 3 === 1 ? "requested" : "", ...(i === 2 ? { ft: { p_ana: "out", p_ben: "in" }, ftReason: { p_ana: "intervention" } } : {}) })),
  ...Array.from({ length: 10 }, (_, i) => record(24 + i, "included", { tiab: { p_ana: "in", p_ben: "in" }, tiabFinal: "in", ft: { p_ana: "in", p_ben: "in" }, ftFinal: "in", fulltext: "found" })),
  ...Array.from({ length: 6 }, (_, i) => record(34 + i, "excluded", { tiab: { p_ana: "out", p_ben: "out" }, tiabFinal: "out" })),
  ...Array.from({ length: 3 }, (_, i) => record(40 + i, "duplicate", { duplicateOf: `r${i + 1}` })),
];

/** What a viewer sees of a person cell in a blind review (the engine's masking, views.rs). */
function masked(row: Row, viewer?: string): Row {
  if (!viewer || viewer === "p_ana" || viewer === "p_chen") return row;
  const cells = { ...row.cells };
  for (const col of ["tiab", "ft", "ftReason"]) {
    const v = cells[col] as Record<string, string> | undefined;
    if (!v) continue;
    const mine = v[viewer];
    const hidden = Object.keys(v).filter((k) => k !== viewer).length;
    cells[col] = { ...(mine ? { [viewer]: mine } : {}), ...(hidden ? { $hidden: hidden } : {}) };
  }
  return { ...row, cells };
}
type Filter = { kind: string; column?: string; op?: string; value?: unknown; filters?: Filter[] };
function matches(row: Row, f: Filter | null | undefined): boolean {
  if (!f) return true;
  if (f.kind === "all") return (f.filters ?? []).every((x) => matches(row, x));
  if (f.kind === "any") return (f.filters ?? []).some((x) => matches(row, x));
  const v = row.cells[f.column!];
  const entries = v && typeof v === "object" ? (v as Record<string, string>) : {};
  switch (f.op) {
    case "is":
      return v === f.value;
    case "isNot":
      return v !== f.value;
    case "mine":
      return !!entries[String(f.value)];
    case "notMine":
      return !entries[String(f.value)];
    case "conflict":
      return new Set(Object.values(entries)).size > 1;
    default:
      return true;
  }
}

const tool: RobTool = {
  ...(rob2 as unknown as RobTool),
  domains: (rob2 as unknown as RobTool).domains.map((d) => ({ ...d, applicability: false, items: d.items.map((i) => ({ ...i, ask: i.ask ?? null, critical: i.critical ?? false, wording: (rob2Wording as Record<string, string>)[i.id] ?? null })) })),
  scored: false,
  itemsPending: null,
  draft: false,
};
const LEVELS = ["low", "some", "high"];
function assessment(i: number): Assessment {
  const r = rows[24 + i];
  const answers: Record<string, string> = i < 6 ? { "1.1": "Y", "1.2": i % 2 ? "PY" : "Y", "1.3": "N", "2.1": "Y", "2.2": "Y", "2.3": i % 3 ? "PN" : "NI" } : {};
  const domains = tool.domains.map((d, n) => {
    const done = i < 6 && n < 2;
    const suggested = done ? LEVELS[(i + n) % 3 === 2 && n === 1 ? 1 : 0] : null;
    return { id: d.id, label: d.label, suggested, why: done ? (n === 0 ? "Random sequence and concealment; no baseline imbalance (1.1 Y, 1.2 Y, 1.3 N)." : "Participants aware, but no deviations arising from the trial context.") : "", judgement: done && i % 2 === 0 ? suggested : null, reason: null, support: done && n === 0 ? "“Randomisation was computer-generated by an independent statistician (p. 3).”" : null, stars: null, open: done ? [] : d.items.map((x) => x.id) };
  });
  return { rowId: r.id, study: `${FIRST[(24 + i) % FIRST.length]} ${r.cells.year}`, source: `src-${24 + i}`, answers, domains, overall: { id: "overall", label: "Overall", suggested: i < 6 ? LEVELS[i % 3] : null, why: i < 6 ? "The worst domain judgement." : "", judgement: i < 3 ? LEVELS[i % 3] : null, reason: null, support: null, stars: null, open: [] } };
}

const history: HistoryEntry[] = [
  { seq: 1, rowId: "r19", columnId: "tiab", person: "p_ana", actor: "p_ana", before: null, after: { p_ana: "in" }, at: Date.UTC(2026, 9, 12, 9, 4) },
  { seq: 2, rowId: "r19", columnId: "tiab", person: "p_ben", actor: "p_ben", before: { p_ana: "in" }, after: { p_ana: "in", p_ben: "in" }, at: Date.UTC(2026, 9, 13, 16, 41) },
  { seq: 3, rowId: "r19", columnId: "tiabFinal", person: null, actor: null, before: null, after: "in", at: Date.UTC(2026, 9, 13, 16, 41) },
  { seq: 4, rowId: "r19", columnId: "stage", person: null, actor: null, before: "screening", after: "fulltext", at: Date.UTC(2026, 9, 13, 16, 41) },
  { seq: 5, rowId: "r19", columnId: "ft", person: "p_ana", actor: "p_ana", before: null, after: { p_ana: "out" }, at: Date.UTC(2026, 10, 2, 11, 15) },
  { seq: 6, rowId: "r19", columnId: "ft", person: "p_ben", actor: "p_ben", before: { p_ana: "out" }, after: { p_ana: "out", p_ben: "in" }, at: Date.UTC(2026, 10, 4, 14, 2) },
];

const studyTable = `<table><thead><tr><th>Study</th><th>Year</th><th>Country</th><th>Participants</th><th>Intervention</th><th>Comparator</th></tr></thead><tbody>${Array.from({ length: 6 }, (_, i) => `<tr><td>${FIRST[(24 + i) % FIRST.length]} et al.</td><td>${rows[24 + i].cells.year}</td><td>${["Australia", "Netherlands", "Brazil", "United Kingdom", "Denmark", "Japan"][i]}</td><td>${120 + i * 31}</td><td>${INTERVENTION[(24 + i) % INTERVENTION.length]}</td><td>${COMPARE[(24 + i) % COMPARE.length]}</td></tr>`).join("")}</tbody></table>`;
const sof = `<table><thead><tr><th>Outcome</th><th>Studies (participants)</th><th>Effect (95% CI)</th><th>Certainty</th></tr></thead><tbody><tr><td>Pain at 12 weeks</td><td>18 (2,941)</td><td>SMD −0.42 (−0.58 to −0.26)</td><td>⊕⊕⊕◯ Moderate<sup>a</sup></td></tr><tr><td>Disability at 12 weeks</td><td>15 (2,412)</td><td>SMD −0.31 (−0.46 to −0.16)</td><td>⊕⊕◯◯ Low<sup>a,b</sup></td></tr></tbody></table><p><sup>a</sup> Most weight from trials with some concerns about blinding of participants. <sup>b</sup> I² = 64%: inconsistency not explained by subgroups.</p>`;
const tikz = String.raw`% key-review:rv_back_pain/prisma
\begin{figure}[t]
\centering
\begin{tikzpicture}[node distance=6mm and 10mm, box/.style={draw, rounded corners=1pt, align=center, text width=48mm, font=\small}]
\node[box] (id) {Records identified from databases ($n = 3539$)};
\node[box, below=of id] (dup) {Duplicates removed ($n = 1460$)};
\node[box, below=of dup] (scr) {Records screened ($n = 2079$)};
\end{tikzpicture}
\caption{PRISMA 2020 flow diagram.}
\end{figure}`;

/** The review's actions over the fixture; `database.*` for the extraction form go to the database specimen. */
export function reviewActions(databases: (name: string, params: Record<string, unknown>) => Promise<unknown>) {
  return async (name: string, p: Record<string, unknown>): Promise<unknown> => {
    const out = (o: Record<string, unknown>) => {
      const kind = String(o.kind);
      const id = String(o.id ?? kind);
      const payload = { target: p.target ?? "docx", marker: `key-review:${spec.id}/${id}`, bookmark: `_KeyReview_${id}`, link: `key://review/${spec.id}/output/${id}`, html: null as string | null, text: null as string | null, latex: null as string | null, preamble: [] as string[], figure: null as unknown, fileName: null, citations: [] as string[] };
      const fig = (svg: string, alt: string) => ({ format: o.format ?? "svg", svg, pngBase64: null, width: 640, height: 480, alt });
      if (kind === "prisma") {
        payload.figure = fig(figure("prisma"), "PRISMA 2020 flow diagram: 3,753 records identified, 23 studies included.");
        if (p.target === "latex") {
          payload.latex = o.latex === "tikz" ? tikz : `% key-review:${spec.id}/prisma\n\\begin{figure}[t]\n\\centering\n\\includegraphics[width=\\linewidth]{prisma.pdf}\n\\caption{PRISMA 2020 flow diagram.}\n\\end{figure}`;
          payload.preamble = o.latex === "tikz" ? ["\\usepackage{tikz}", "\\usetikzlibrary{positioning,arrows.meta,calc}"] : ["\\usepackage{graphicx}"];
        }
      } else if (kind === "forest" || kind === "funnel") payload.figure = fig(figure(kind), `${kind === "forest" ? "Forest" : "Funnel"} plot`);
      else if (kind === "rob") payload.figure = fig(figure(o.as === "summary" ? "rob-summary" : "rob-traffic"), "Risk of bias");
      else if (kind === "coverage") payload.figure = fig(figure("coverage"), "Full-text retrieval");
      else if (kind === "studyTable") payload.html = studyTable;
      else if (kind === "sof") payload.html = sof;
      else if (kind === "snippet") {
        payload.text = "Two reviewers (AL, BO) independently screened titles and abstracts and then full texts against the eligibility criteria, blind to each other’s decisions. Disagreements were resolved by a third reviewer (CW). Screening was done in Key [@key2026].";
        payload.html = `<p>${payload.text}</p>`;
      }
      return payload;
    };
    switch (name) {
      case "review.list":
        return [spec, otherReview];
      case "review.get":
        return spec;
      case "review.prisma":
        return prisma;
      case "review.conflicts":
        return rows.filter((r) => matches(r, { kind: "any", filters: [{ kind: "condition", column: "tiab", op: "conflict" }, { kind: "condition", column: "ft", op: "conflict" }] }));
      case "review.history":
        return history;
      case "review.decide":
      case "review.resolve":
        return { rowId: p.rowId, phase: p.phase, state: "pending", finalDecision: null, stage: "screening" };
      case "review.rob.tools":
        return [tool, { ...tool, id: "robins-i", name: "ROBINS-I", title: "Risk Of Bias In Non-randomised Studies of Interventions", design: "Non-randomised studies of interventions", version: "2016" }, { ...tool, id: "quadas2", name: "QUADAS-2", title: "Quality Assessment of Diagnostic Accuracy Studies", design: "Diagnostic accuracy" }, { ...tool, id: "amstar2", name: "AMSTAR 2", title: "A MeaSurement Tool to Assess systematic Reviews", design: "Systematic reviews" }];
      case "review.rob.tool":
        return tool;
      case "review.rob.assessments":
        return Array.from({ length: 10 }, (_, i) => assessment(i));
      case "review.rob.report":
        return { markdown: "", html: `<h3>Risk of bias (RoB 2)</h3><p>Ten trials assessed for the effect of assignment to the intervention. Three were at low risk of bias overall, four had some concerns (mostly from deviations from the intended intervention) and three were at high risk.</p>${studyTable}` };
      case "review.analysis.result":
      case "review.analysis.run": {
        const result = analysisResult();
        return name === "review.analysis.run" ? { result } : result;
      }
      case "review.runtime.detect":
        return p.runner === "r"
          ? { kind: "r", found: true, program: "/Library/Frameworks/R.framework/Resources/bin/Rscript", version: "4.5.2", manager: "renv 1.1.4", packages: [{ name: "metafor", version: "4.8-0" }, { name: "jsonlite", version: "1.8.9" }] }
          : { kind: "python", found: false, program: null, version: null, manager: null, packages: [] };
      case "review.grade":
        return { suggestions: [{ domain: "inconsistency", down: 1, why: "I² = 64% with τ² = 0.07; the prediction interval crosses no effect." }, { domain: "imprecision", down: 0, why: "2,941 participants; the confidence interval excludes no effect." }], certainty: { level: "moderate", label: "Moderate", start: "high", down: 1, up: 0 } };
      case "review.grade.list":
        return [{ analysisId: "a1", rating: { outcome: "Pain at 12 weeks", design: "randomised", down: { riskOfBias: 1 }, up: {}, reasons: { riskOfBias: "Most weight from trials with some concerns about blinding of participants." } } }];
      case "review.links.forSource":
        return [{ reviewId: spec.id, title: spec.title, rowId: "r25", stage: "included", decision: "in" }];
      case "review.output.render":
      case "review.output.insert":
        return out(p.output as Record<string, unknown>);
      case "database.window": {
        if (p.databaseId !== RECORDS) return databases(name, p);
        const view = (p.view ?? {}) as { filter?: Filter; viewer?: string; search?: string };
        const all = rows.filter((r) => matches(r, view.filter) && (!view.search || String(r.cells.title).toLowerCase().includes(view.search.toLowerCase()))).map((r) => masked(r, view.viewer));
        return { revision: 1, rows: all.slice(Number(p.offset), Number(p.offset) + Number(p.limit)), total: all.length, groups: [], resolvedRefs: [] };
      }
      case "database.row":
        return p.databaseId === RECORDS ? rows.find((r) => r.id === p.rowId) : databases(name, p);
      case "database.resolve":
        return (p.refs as { id: string }[]).map((r) => ({ kind: "database", id: r.id, title: r.id === EXTRACTION ? "Study characteristics and outcomes" : r.id, exists: true }));
      default: {
        // The ported engine's answers, recorded from a real review (scripts/ux-harness/seed.cjs
        // with UX_REVIEW_DUMP): what the full tool panels draw.
        const command = `review_${name.slice("review.".length).replace(/\./g, "_").replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`;
        if (name.startsWith("review.") && Object.hasOwn(engine, command)) return structuredClone((engine as Record<string, unknown>)[command]);
        if (name.startsWith("database.") || name === "library.item.view") return databases(name, p);
        if (name === "library.source.list") return { items: rows.slice(24, 34).map((r) => ({ id: `src-${r.id}`, title: r.cells.title, year: r.cells.year })), total: 10 };
        throw new ActionRunError({ action: name, code: "unknown_action", message: `unknown action ${name}` });
      }
    }
  };
}

function analysisResult() {
  const studies = Array.from({ length: 10 }, (_, i) => {
    const yi = -0.15 - ((i * 13) % 9) * 0.07;
    const se = 0.09 + (i % 4) * 0.035;
    return { id: `r${25 + i}`, label: `${FIRST[(24 + i) % FIRST.length]} ${rows[24 + i].cells.year}`, yi, vi: se * se, ciLow: yi - 1.96 * se, ciHigh: yi + 1.96 * se, weight: 6 + ((i * 7) % 8), subgroup: null };
  });
  return {
    shape: 1,
    runner: "key",
    engine: "Key 0.2 (key-review)",
    measure: "SMD",
    measureLabel: "Standardised mean difference",
    method: "reml",
    hartungKnapp: false,
    level: 0.95,
    transform: "none",
    pooled: { estimate: -0.42, se: 0.082, ciLow: -0.58, ciHigh: -0.26, piLow: -0.86, piHigh: 0.02, statistic: -5.12, p: 0.0000003, k: 10 },
    fixed: { estimate: -0.39, se: 0.04, ciLow: -0.47, ciHigh: -0.31, piLow: null, piHigh: null, statistic: -9.7, p: 0, k: 10 },
    heterogeneity: { q: 24.9, df: 9, pQ: 0.003, i2: 63.9, tau2: 0.041, tau: 0.2, h2: 2.77 },
    studies,
    skipped: [],
    subgroups: [],
    subgroupTest: null,
    egger: { intercept: -0.81, t: -1.42, df: 8, p: 0.19 },
    leaveOneOut: studies.slice(0, 4).map((s, i) => ({ id: s.id, label: s.label, estimate: -0.4 - i * 0.01, ciLow: -0.56, ciHigh: -0.24, i2: 60 - i * 3 })),
    warnings: [],
    log: null,
    scriptHash: null,
  };
}
