/** Review v2's shapes as the engine serialises them (crates/key-review: spec.rs, records.rs,
 *  prisma.rs, rob/, analysis/, outputs/) and the calls the panels make. No data logic: every
 *  decision, judgement, count and figure comes from Rust. Calls the engine has not ported yet
 *  (docs/program/review-v2-parity.md, "port") are made by their planned names through `planned`,
 *  and a panel shows "Not available yet" when the kernel answers that the action is unknown. */
import { ActionRunError } from "../../../../apps/key-office/apps/key/src/shared/actions";
import { bridge } from "../../../../apps/key-office/apps/key/src/renderer/library-api";
import { reviewV2, type Output, type Payload, type Phase, type Runner, type Target } from "../review-v2";

export type { Output, Payload, Phase, Runner, Target };
export type Role = "lead" | "reviewer" | "arbiter";
export type Person = { id: string; name: string; role: Role };
export type Criterion = { id: string; label: string; kind: "include" | "exclude" };
export type Protocol = {
  question: string;
  pico: Record<string, string>;
  eligibility: Criterion[];
  registration: string;
  reviewersPerRecord: number;
  blind: boolean;
  kind: string;
  /** Review settings the UI keeps with the protocol (v1's per-review settings). The engine keeps
   *  unknown protocol keys through `review.update` once ported; until then they live locally. */
  settings?: ReviewSettings;
};
export type ReviewSettings = {
  maybe?: { tiab: boolean; ft: boolean };
  autoAdvance?: boolean;
  keys?: { in: string; out: string; maybe: string };
  anyReviewerResolves?: boolean;
  reviewersFt?: number;
};
export type Search = { id: string; label: string; kind: string; runId: string | null; connector: string | null; query: string; at: number; found: number; added: number };
export type EffectMapping = { columns: Partial<Record<string, string>>; ratio: boolean; subgroup: string | null; filter: [string, unknown] | null };
export type ModelOptions = { measure: string; method: "fe" | "dl" | "reml"; hartungKnapp: boolean; level: number };
export type AnalysisSpec = { id: string; label: string; database: string; mapping: EffectMapping; options: ModelOptions; last: Record<string, unknown> };
export type OutputRecord = { id: string; kind: string; options: Output; inserted: { target: Target; anchor: string | null; at: number }[] };
export type ReviewSpec = {
  id: string;
  title: string;
  createdAt: number;
  archived?: boolean;
  databases: { records: string; extraction: string[]; rob: Record<string, string>; /** GRADE ratings, once an outcome is rated. */ grade?: string; /** The protocol's extraction forms (form id → database; each also in `extraction`). */ forms?: Record<string, string> };
  team: Person[];
  protocol: Protocol;
  searches: Search[];
  analyses: AnalysisSpec[];
  outputs: OutputRecord[];
};

export type ImportReport = { search: string; found: number; added: number; duplicates: number; inLibrary: number };
export type Decision = "in" | "out" | "maybe";
export type Decided = { rowId: string; phase: Phase; state: "empty" | "pending" | "agree" | "conflict"; finalDecision: string | null; stage: Stage };
export type Stage = "identified" | "duplicate" | "screening" | "fulltext" | "included" | "excluded";
export type Ref = { kind: string; id: string; anchor?: string };
export type Row = { id: string; parentId?: string | null; rank: string; subject: Ref | null; cells: Record<string, unknown>; revision: number; createdAt: number; updatedAt: number };
export type HistoryEntry = { seq: number; rowId: string; columnId: string; person: string | null; actor: string | null; before: unknown; after: unknown; at: number };
export type SourceCount = { id: string; label: string; kind: string; count: number };
export type Prisma = {
  databases: SourceCount[];
  other: SourceCount[];
  identified: number;
  identifiedOther: number;
  duplicates: number;
  screened: number;
  excludedScreening: number;
  sought: number;
  notRetrieved: number;
  assessed: number;
  excludedReasons: [string, number][];
  excludedFulltext: number;
  included: number;
  pending: number;
  /** PRISMA 2020's separate column: reports of records identified via other methods. */
  otherFlow?: OtherFlow;
};
export type OtherFlow = { screenedOut: number; sought: number; notRetrieved: number; assessed: number; excludedReasons: [string, number][]; excludedFulltext: number; included: number };
/** Both columns: records screened, full texts assessed, and full texts still to assess. */
export const screenedAll = (p: Prisma) => p.screened + (p.otherFlow ? p.otherFlow.sought + p.otherFlow.screenedOut : 0);
export const assessedAll = (p: Prisma) => p.assessed + (p.otherFlow?.assessed ?? 0);
export const fullTextsWaiting = (p: Prisma) => p.sought - p.notRetrieved - p.assessed + (p.otherFlow ? p.otherFlow.sought - p.otherFlow.notRetrieved - p.otherFlow.assessed : 0);

export type Choice = { id: string; label: string };
export type Level = { id: string; label: string; tone: string; symbol: string };
export type Condition = { item: string; in: string[] } | { any: Condition[] } | { all: Condition[] };
export type RobItem = { id: string; label: string; wording: string | null; answers: string; ask: Condition | null; critical: boolean };
export type RobDomain = { id: string; short: string; label: string; algorithm: string; applicability: boolean; items: RobItem[] };
export type Licence = { name: string; url: string; source: string; checked: string; wording: "verbatim" | "labels"; attribution: string };
export type Citation = { token: string; reference: string };
export type RobTool = {
  id: string;
  name: string;
  title: string;
  version: string;
  design: string;
  level: "result" | "study";
  url: string;
  citation: Citation;
  licence: Licence;
  answers: Record<string, Choice[]>;
  levels: Level[];
  domains: RobDomain[];
  overall: string;
  scored: boolean;
  itemsPending: string | null;
  draft: boolean;
};
export type RobToolSummary = Pick<RobTool, "id" | "name" | "title" | "version" | "design" | "licence" | "citation" | "url" | "itemsPending"> & { draft?: boolean; custom?: boolean };
export type DomainState = { id: string; label: string; suggested: string | null; why: string; judgement: string | null; reason: string | null; support: string | null; stars: number | null; open: string[] };
export type Assessment = { rowId: string; study: string; source: string | null; answers: Record<string, string>; domains: DomainState[]; overall: DomainState };

export type Pooled = { estimate: number; se: number; ciLow: number; ciHigh: number; piLow: number | null; piHigh: number | null; statistic: number; p: number; k: number };
export type Heterogeneity = { q: number; df: number; pQ: number; i2: number; tau2: number; tau: number; h2: number };
export type StudyEffect = { id: string; label: string; yi: number; vi: number; ciLow: number; ciHigh: number; weight: number; subgroup: string | null };
export type AnalysisResult = {
  shape: 1;
  runner: Runner;
  engine: string;
  measure: string;
  measureLabel: string;
  method: string;
  hartungKnapp: boolean;
  level: number;
  transform: string;
  pooled: Pooled;
  fixed: Pooled;
  heterogeneity: Heterogeneity;
  studies: StudyEffect[];
  skipped: [string, string][];
  subgroups: { name: string; pooled: Pooled; heterogeneity: Heterogeneity }[];
  subgroupTest: { statistic: number; df: number; p: number } | null;
  egger: { intercept: number; t: number; df: number; p: number } | null;
  leaveOneOut: { id: string; label: string; estimate: number; ciLow: number; ciHigh: number; i2: number }[];
  warnings: string[];
  log: string | null;
  scriptHash: string | null;
};
export type Runtime = { kind: Runner; found: boolean; program: string | null; version: string | null; manager: string | null; packages: { name: string; version: string | null }[] };
export type Plan = { kind: Runner; network: boolean; install: string[]; steps: string[] };
export type JobPoll = { id: string; output: string; done: boolean; ok: boolean; error: string | null; result: AnalysisResult | null };
export type GradeDomain = "riskOfBias" | "inconsistency" | "indirectness" | "imprecision" | "publicationBias";
export type GradeUp = "largeEffect" | "doseResponse" | "confounding";
export type Rating = { outcome: string; design: "randomised" | "observational"; down: Partial<Record<GradeDomain, 0 | 1 | 2>>; up: Partial<Record<GradeUp, 0 | 1 | 2>>; reasons: Record<string, string> };
export type Certainty = { level: "veryLow" | "low" | "moderate" | "high"; label: string; start: "low" | "high"; down: number; up: number };
export type Suggestion = { domain: GradeDomain; down: 0 | 1; why: string };
export type Snippet = { section: string; text: string; html: string; latex: string; citations: string[] };
/** A library source's place in reviews (`review.links.forSource`, planned). */
export type SourceLink = { reviewId: string; title: string; rowId: string; stage: Stage; decision: string | null };
export type ExportFile = { filename: string; content: string; mime: string };

export const SNIPPETS: [string, string][] = [
  ["methods.eligibility", "Methods · Eligibility criteria"],
  ["methods.sources", "Methods · Information sources and search"],
  ["methods.selection", "Methods · Selection process"],
  ["methods.riskOfBias", "Methods · Risk of bias"],
  ["methods.synthesis", "Methods · Synthesis"],
  ["methods.certainty", "Methods · Certainty of evidence"],
  ["results.selection", "Results · Study selection"],
  ["results.riskOfBias", "Results · Risk of bias"],
  ["results.synthesis", "Results · Synthesis"],
  ["results.certainty", "Results · Certainty of evidence"],
];

/** True when the kernel does not know the action: the engine has not ported it yet. */
export const isPlanned = (e: unknown) => e instanceof ActionRunError && (e.failure.code === "unknown_action" || /unknown (action|command)/i.test(e.failure.message));
export const errorText = (e: unknown) =>
  isPlanned(e) ? "Not available yet: the review engine has not ported this step." : e instanceof ActionRunError ? e.failure.message : String((e as Error)?.message ?? e).replace(/^Error: /, "");

/** The review's calls: the engine's typed ones (`review-v2.ts`) and the planned ports. */
export function reviewCalls(workspaceId: string) {
  const v2 = reviewV2(workspaceId);
  const planned = <T,>(action: string, params: Record<string, unknown> = {}) => bridge().action<T>(action, { workspaceId, ...params });
  const db = <T,>(action: string, params: Record<string, unknown>) => bridge().action<T>(action, { workspaceId, ...params });
  return {
    ...v2,
    list: () => v2.list() as Promise<ReviewSpec[]>,
    get: (reviewId: string) => v2.get(reviewId) as unknown as Promise<ReviewSpec>,
    create: (title: string, options: { ownerName?: string; team?: Person[]; protocol?: Partial<Protocol> } = {}) => v2.create(title, options as never) as unknown as Promise<ReviewSpec>,
    update: (reviewId: string, change: { title?: string; team?: Person[]; protocol?: Protocol }) => v2.update(reviewId, change as never) as unknown as Promise<ReviewSpec>,
    prisma: (reviewId: string) => v2.prisma(reviewId) as Promise<Prisma>,
    history: (reviewId: string, rowId?: string, toolId?: string) => v2.history(reviewId, rowId, toolId) as Promise<HistoryEntry[]>,
    conflicts: (reviewId: string, person: string) => v2.conflicts(reviewId, person) as Promise<Row[]>,
    importRun: (reviewId: string, runId: string, label?: string) => v2.importRun(reviewId, runId, label) as Promise<ImportReport>,
    addFromLibrary: (reviewId: string, sourceIds: string[], label?: string) => v2.addFromLibrary(reviewId, sourceIds, label) as Promise<ImportReport>,
    /** Inbox works (not in the library) as records, under PRISMA's other methods. */
    importInbox: (reviewId: string, person: string, itemIds: string[]) =>
      (v2.recordsImportInbox(reviewId, person, { ids: itemIds }) as Promise<{ report: { added: number; duplicates: number } }>).then(({ report }) => ({ search: "", found: itemIds.length, added: report.added, duplicates: report.duplicates, inLibrary: 0 }) as ImportReport),
    /** The shipped tools and the review's own (saved under Assessors and tools). */
    robTools: (reviewId?: string) => v2.robTools(reviewId) as Promise<RobToolSummary[]>,
    robTool: (toolId: string, reviewId?: string) => v2.robTool(toolId, reviewId) as Promise<RobTool>,
    robSetup: (reviewId: string, toolId: string) => v2.robSetup(reviewId, toolId) as Promise<{ databaseId: string; added: number }>,
    robAssessments: (reviewId: string, toolId: string) => v2.robAssessments(reviewId, toolId) as Promise<Assessment[]>,
    robAnswer: (...a: Parameters<typeof v2.robAnswer>) => v2.robAnswer(...a) as Promise<Assessment>,
    robJudge: (...a: Parameters<typeof v2.robJudge>) => v2.robJudge(...a) as Promise<Assessment>,
    saveAnalysis: (reviewId: string, analysis: Partial<AnalysisSpec>) => v2.saveAnalysis(reviewId, analysis) as Promise<AnalysisSpec[]>,
    exportAnalysis: (reviewId: string, analysisId: string, runner: Runner, overwrite?: boolean) => v2.exportAnalysis(reviewId, analysisId, runner, overwrite) as Promise<{ folder: string; written: string[] }>,
    runAnalysis: (reviewId: string, analysisId: string, runner?: Runner) => v2.runAnalysis(reviewId, analysisId, runner) as Promise<{ result?: AnalysisResult; jobId?: string }>,
    pollJob: (jobId: string) => v2.pollJob(jobId) as Promise<JobPoll>,
    analysisResult: (reviewId: string, analysisId: string, runner?: Runner) => v2.analysisResult(reviewId, analysisId, runner) as Promise<AnalysisResult>,
    detectRuntime: (runner: Runner) => v2.detectRuntime(runner) as Promise<Runtime>,
    prepareRuntime: (reviewId: string, analysisId: string, runner: Runner, confirm?: boolean) =>
      v2.prepareRuntime(reviewId, analysisId, runner, confirm) as Promise<{ plan: Plan; prepared?: boolean; folder: string; jobId?: string }>,
    grade: (reviewId: string, analysisId: string, rating?: Rating, runner?: Runner, highRiskWeight?: number) =>
      v2.grade(reviewId, analysisId, rating, runner, highRiskWeight) as Promise<{ suggestions: Suggestion[]; certainty: Certainty | null }>,
    snippet: (reviewId: string, section: string) => v2.snippet(reviewId, section) as Promise<Snippet>,
    /** A window of a review database (the records database, masked for `viewer`). */
    window: (databaseId: string, view: Record<string, unknown>, offset: number, limit: number) =>
      db<{ revision: number; rows: Row[]; total: number }>("database.window", { databaseId, view, offset, limit }),
    /** One row as `viewer` may see it (blind person cells masked, as in windows). */
    row: (databaseId: string, rowId: string, viewer: string) => db<Row>("database.row", { databaseId, rowId, viewer }),

    // Planned ports (docs/program/review-v2-parity.md). Names agreed with the engine agent.
    archive: (reviewId: string, archived: boolean, person: string) => planned<ReviewSpec>("review.archive", { reviewId, archived, person }),
    exportFile: (reviewId: string, kind: string, person?: string) => planned<ExportFile>("review.export", { reviewId, kind, person }),
    importReview: (text: string) => planned<{ reviewId: string; added: number }>("review.import", { text }),
    importFile: (reviewId: string, path: string, person: string, label?: string) => planned<ImportReport>("review.records.importFile", { reviewId, path, person, batch: label ? { name: label } : undefined }),
    saveSearch: (reviewId: string, search: Record<string, unknown>, person: string) => planned<ReviewSpec>("review.search.save", { reviewId, search, person }),
    undoDecision: (reviewId: string, person: string) => planned<Decided | null>("review.undo", { reviewId, person }),
    note: (reviewId: string, rowId: string, person: string, text: string) => planned("review.records.note", { reviewId, rowId, person, text }),
    unfold: (reviewId: string, rowId: string, person: string) => planned("review.duplicates.unfold", { reviewId, rowId, person }),
    attachFullText: (reviewId: string, rowId: string, path: string) => planned<{ sourceId: string }>("review.fulltext.attach", { reviewId, rowId, path }),
    findFullTexts: (reviewId: string, rowIds: string[] | undefined, person: string) => planned<{ jobId: string }>("review.fulltext.find", { reviewId, rowIds, person }),
    findStatus: (jobId: string) => planned<{ done: number; total: number; found: number; finished?: boolean; pages?: Record<string, string>; failed?: string[] }>("review.fulltext.findStatus", { jobId }),
    findCancel: (jobId: string) => planned("review.fulltext.findCancel", { jobId }),
    linksForSource: (sourceId: string) => planned<SourceLink[]>("review.links.forSource", { sourceId }),
    undoLast: (reviewId: string, person: string) => planned<unknown>("review.undo", { reviewId, person }),
    gradeSave: (reviewId: string, analysisId: string, rating: Rating, person: string) => planned<unknown>("review.grade.save", { reviewId, rating: { ...rating, analysisId }, person }),
    gradeList: (reviewId: string) => planned<unknown>("review.grade.list", { reviewId }),
    checklist: (reviewId: string) => planned<{ items: { id: string; section: string; label: string; status: string; where?: string }[] }>("review.checklist", { reviewId }),
    migratePreview: (reviewId: string, path: string) => planned("review.migrate.preview", { reviewId, path }),
    /** The browser bridge's outbox (main/plugin.ts): the paired extension takes the block and
     *  inserts it into the open Overleaf or Google Docs document. */
    outboxPut: (block: Record<string, unknown>, target: { editor: "overleaf" | "googleDocs" | "generic"; url?: string }) =>
      planned<{ id: string; queued: boolean; connected: boolean }>("review.outbox.put", { block, target }),
    outboxStatus: (id: string) => planned<{ id: string; state: "pending" | "inserted" | "failed" | "expired"; detail?: string }>("review.outbox.status", { id }),
    revman: (reviewId: string) => planned<unknown>("review.revman", { reviewId }),
    studiesExport: (reviewId: string, format: "ris" | "bibtex" | "csv", which = "included") => planned<unknown>("review.studies.export", { reviewId, format, which }),
    bundle: (reviewId: string, person?: string) => planned<unknown>("review.bundle", { reviewId, person }),
  };
}
export type ReviewCalls = ReturnType<typeof reviewCalls>;

/** Who the window acts as in a review: kept per review on this Mac. */
const actorKey = (reviewId: string) => `key.review.actor:${reviewId}`;
export function savedActor(reviewId: string) {
  try {
    return localStorage.getItem(actorKey(reviewId)) ?? undefined;
  } catch {
    return undefined;
  }
}
export function saveActor(reviewId: string, personId: string) {
  try {
    localStorage.setItem(actorKey(reviewId), personId);
  } catch {}
}
export const actorFor = (spec: ReviewSpec, saved = savedActor(spec.id)) => spec.team.find((p) => p.id === saved) ?? spec.team.find((p) => p.role === "lead") ?? spec.team[0];

/** A record's display cells (the records database's column ids, records.rs). */
export function recordOf(row: Row) {
  const c = row.cells;
  const text = (k: string) => (typeof c[k] === "string" ? (c[k] as string) : "");
  const year = typeof c.year === "number" ? c.year : null;
  return {
    id: row.id,
    title: text("title") || "Untitled record",
    authors: text("authors"),
    year,
    venue: text("venue"),
    abstract: text("abstract"),
    keywords: text("keywords"),
    doi: text("doi"),
    stage: (text("stage") || "screening") as Stage,
    found: Array.isArray(c.found) ? (c.found as string[]) : [],
    tiab: personCell(c.tiab),
    ft: personCell(c.ft),
    ftReason: personCell(c.ftReason),
    tiabFinal: text("tiabFinal") || null,
    ftFinal: text("ftFinal") || null,
    reason: text("reason") || null,
    fulltext: text("fulltext") || null,
    duplicateOf: text("duplicateOf") || null,
    source: row.subject?.kind === "source" ? row.subject.id : null,
  };
}
export type RecordView = ReturnType<typeof recordOf>;
/** A person cell as the viewer may see it: their own entries and how many are hidden. */
export function personCell(value: unknown): { entries: Record<string, string>; hidden: number } {
  if (!value || typeof value !== "object") return { entries: {}, hidden: 0 };
  const entries: Record<string, string> = {};
  let hidden = 0;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "$hidden") hidden = Number(v) || 0;
    else if (typeof v === "string") entries[k] = v;
  }
  return { entries, hidden };
}

export const DECISION_LABEL: Record<Decision, string> = { in: "Include", out: "Exclude", maybe: "Maybe" };
export const STAGE_LABEL: Record<Stage, string> = { identified: "Identified", duplicate: "Duplicate", screening: "Title & abstract", fulltext: "Full text", included: "Included", excluded: "Excluded" };
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const formatDate = (ms: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");
export const formatTime = (ms: number) => (ms ? new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
/** A number for tables: three significant decimals, a true minus sign. */
export const num = (x: number | null | undefined, digits = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(digits).replace("-", "−"));
export const pValue = (p: number) => (p < 0.001 ? "< 0.001" : p.toFixed(3));
/** The pooled estimate on its reporting scale (ratios are exponentiated). */
export const onScale = (x: number, transform: string) => (transform === "exp" ? Math.exp(x) : transform === "tanh" ? Math.tanh(x) : transform === "expit" ? 1 / (1 + Math.exp(-x)) : x);

/** The default review settings (v1's defaults). */
export const settingsOf = (p: Protocol): Required<ReviewSettings> => ({
  maybe: p.settings?.maybe ?? { tiab: true, ft: false },
  autoAdvance: p.settings?.autoAdvance ?? true,
  keys: p.settings?.keys ?? { in: "i", out: "e", maybe: "m" },
  anyReviewerResolves: p.settings?.anyReviewerResolves ?? false,
  reviewersFt: p.settings?.reviewersFt ?? p.reviewersPerRecord,
});

/** A file from an export action, whichever way it answers: `{filename, content, mime}`, a
 *  `{text | markdown | content}` body, or the text itself. */
export function asFile(answer: unknown, fallbackName: string, mime = "text/plain"): ExportFile {
  if (typeof answer === "string") return { filename: fallbackName, content: answer, mime };
  const a = (answer ?? {}) as Record<string, unknown>;
  const content = [a.content, a.text, a.markdown, a.xml, a.csv].find((v) => typeof v === "string") as string | undefined;
  if (content === undefined) return { filename: fallbackName.replace(/\.[a-z0-9]+$/, ".json"), content: JSON.stringify(answer, null, 2), mime: "application/json" };
  return { filename: typeof a.filename === "string" ? a.filename : fallbackName, content, mime: typeof a.mime === "string" ? a.mime : mime };
}
