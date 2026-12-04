// The classic panels' review calls, typed. Each goes to a typed v2 action (review-actions.ts): the
// engine's (crates/key-review) or main's (main/plugin.ts). This file only names calls and shapes.
import { reviewAction, type ReviewAction } from "./review-actions";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

export type Stage = "ta" | "ft";
export type Choice = "include" | "exclude" | "maybe";

/** Whether a decision must name the criterion not met: no, the first one, all that apply. */
export type ReasonRule = "none" | "first" | "all";
export interface StageRule {
  reviewers: number;
  /** When excluding. */
  reasons: ReasonRule;
  /** When choosing Maybe. */
  maybeReasons: ReasonRule;
  maybe: boolean;
}
export const asks = (rule: StageRule, value: Choice): ReasonRule => (value === "exclude" ? (rule.reasons === ("one" as ReasonRule) ? "first" : rule.reasons) : value === "maybe" ? rule.maybeReasons || "none" : "none");
export interface Rules {
  ta: StageRule;
  ft: StageRule;
  blind: boolean;
  conflicts: "consensus" | "third";
  quoteRequired: boolean;
  extractors: number;
  aiAssist: boolean;
  suggestions: boolean;
  /** After a decision that needs nothing more, go to the next record. */
  autoAdvance: boolean;
  /** The default for fields: whether a value's place in the document is needed. */
  sourceDefault: SourceRule;
  /** Also keep the review's marks as highlights on library copies of the full texts. */
  mirrorMarks?: boolean;
  /** Linked records whose details differ from the library: ask | library | review. */
  linkedSync?: "ask" | "library" | "review";
}
export type SourceRule = "none" | "encouraged" | "required";
/** When a field or section is shown: conditions on other answers (all or any). */
export interface ShowWhen {
  conditions: Condition[];
  all: boolean;
}
export interface FieldCheck {
  op: string;
  other?: string | null;
  value?: unknown;
  message: string;
}
export interface Condition {
  field: string;
  op: string;
  value: unknown;
}
export interface MetadataLink {
  conditions: Condition[];
  all: boolean;
  effect: "suggest" | "auto";
  /** The conditions say when the criterion is not met (criteria that were exclusion criteria). */
  failsWhen?: boolean;
}
/** A rule a study must meet. Excluding a study means choosing the criteria it fails: the
 * criterion is the reason PRISMA reports. The list's order is the reason hierarchy. */
export interface Criterion {
  id: string;
  /** The part of the question it belongs to: population, intervention … other. */
  element: string;
  /** What a study must meet. */
  label: string;
  /** The reason's wording in reports ("Wrong population"); empty: derived from the label. */
  reason: string;
  guidance: string;
  stages: Stage[];
  link?: MetadataLink | null;
}
/** The reason as reports show it. */
export const reasonText = (c: Pick<Criterion, "reason" | "label">) => c.reason.trim() || `Not met: ${c.label.trim().replace(/^./, (x, i, all) => (all.length > 1 && /[A-Z]/.test(all[1]) ? x : x.toLowerCase()))}`;
export const ELEMENT_LABEL: Record<string, string> = {
  population: "Population",
  intervention: "Intervention",
  exposure: "Exposure",
  comparator: "Comparator",
  outcome: "Outcome",
  sample: "Sample",
  phenomenon: "Phenomenon of interest",
  evaluation: "Evaluation",
  research: "Research type",
  design: "Study design",
  other: "Other",
};
/** The question part each element's words come from. */
export const ELEMENT_PART: Record<string, Record<string, string>> = {
  pico: { population: "p", intervention: "i", comparator: "c", outcome: "o" },
  peco: { population: "p", exposure: "e", comparator: "c", outcome: "o" },
  spider: { sample: "s", phenomenon: "pi", design: "d", evaluation: "e", research: "r" },
};
export interface Field {
  id: string;
  label: string;
  kind: "text" | "longtext" | "number" | "choice" | "multi" | "date" | "yesno" | "table";
  guidance: string;
  required: boolean;
  quote: boolean;
  options: string[];
  unit: string;
  columns: Field[];
  role: string;
  /** "" (the review's default) | none | encouraged | required */
  source: "" | SourceRule;
  showWhen?: ShowWhen | null;
  checks?: FieldCheck[];
}
export interface Section {
  id: string;
  title: string;
  guidance: string;
  fields: Field[];
  showWhen?: ShowWhen | null;
}
export interface Form {
  id: string;
  name: string;
  kind: string;
  sections: Section[];
}
export interface Protocol {
  question: { framework: string; parts: Record<string, string>; text: string };
  registration: string;
  notes: string;
  rules: Rules;
  criteria: Criterion[];
  keywords: { include: string[]; exclude: string[] };
  labels: string[];
  forms: Form[];
  shortcuts: Record<string, string>;
  /** label → one-letter key */
  labelKeys: Record<string, string>;
  /** std-A: the protocol document's plan (review-reporting-api.ts). */
  plan?: import("./review-reporting-api").Plan;
}
export interface Member {
  id: string;
  name: string;
  roles: string[];
  initials: string;
}
export interface Batch {
  id: string;
  kind: "file" | "library" | "database" | "other";
  group: "databases" | "registers" | "other";
  name: string;
  fileName: string;
  strategy: string;
  searchedAt: string;
  count: number;
  perSource: Record<string, number>;
  dbRunId: string;
  duplicatesRemoved: number;
  note: string;
  at: number;
  actor: string;
}
export interface StageCounts {
  eligible: number;
  done: number;
  mine: number;
  flagged: number;
  awaiting: number;
  undecided: number;
  partial: number;
  conflicts: number;
  included: number;
  excluded: number;
  maybe: number;
  notRetrieved: number;
}
export interface Agreement {
  n: number;
  percent: number | null;
  kappa: number | null;
  method: string;
  band: string;
}
export interface AgreementReport {
  overall: Agreement;
  pairs: { a: string; b: string; aName: string; bName: string; agreement: Agreement }[];
  disagreements: string[];
  records: number;
}
export interface Pilot {
  id: string;
  name: string;
  stage: Stage;
  records: string[];
  reviewers: string[];
  open: boolean;
  seed: number;
  at: number;
}
export interface Summary {
  review: { id: string; name: string; createdAt: number; createdBy: string; archived: boolean; updatedAt: number };
  protocol: Protocol;
  version: string;
  versionNumber: number;
  versionHasDecisions: boolean;
  versions: { id: string; number: number; at: number; actor: string; actorName: string; note: string; decisions: number }[];
  team: Member[];
  viewer: Member | null;
  canResolve: boolean;
  batches: { batch: Batch; records: number; duplicates: number; removed: boolean; actorName: string }[];
  records: number;
  active: number;
  duplicates: number;
  openPairs: number;
  stages: { ta: StageCounts; ft: StageCounts };
  included: number;
  extraction: { studies: number; started: number; mine: number };
  pilots: { pilot: Pilot; done: number; agreement: AgreementReport }[];
  assignments: { stage: Stage; assignment: { mode: string; reviewers: { id: string; share: number }[]; double: number; at: number } | null; counts: Record<string, number> }[];
  analyses: unknown[];
  events: number;
  labelsInUse: string[];
  labelCounts: Record<string, number>;
  labelKeys: Record<string, string>;
  removedByHand: number;
  missingAbstracts: number;
  filledAbstracts: number;
  /** Recurring "Other" texts (offered as criteria). */
  otherReasons: { text: string; count: number }[];
  fulltexts: { need: number; have: number };
  /** Imports PRISMA cannot report as they stand (an unnamed database, "Manual"). */
  originsToCheck: { batchId: string; name: string; group: string; kind: string; records: number; why: string }[];
  /** std-A: registration lock and review type. */
  reporting?: { locked: boolean; registration: import("./review-reporting-api").Registration | null; reviewType: string; deviations: number };
}
export interface RecordMeta {
  id: string;
  title: string;
  abstractText?: string;
  authors: string[];
  year?: number | null;
  journal?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  pmid?: string;
  url?: string;
  itemType?: string;
  language?: string;
  keywords?: string[];
  sourceId?: string | null;
  extra?: Record<string, unknown>;
}
export interface StatusInfo {
  state: string;
  name: "notEligible" | "notRetrieved" | "undecided" | "partial" | "conflict" | "included" | "excluded" | "maybe";
  have?: number;
  need?: number;
  value?: Choice;
  resolved?: boolean;
  auto?: boolean;
}
export interface DecisionInfo {
  event: string;
  at: number;
  reviewer: string;
  reviewerName: string;
  value: Choice;
  reasons: string[];
  /** "Other": the reason in the reviewer's words. */
  other?: string;
  note: string;
  version: string;
  versionNumber: number | null;
  evidence: Evidence[];
  auto?: string;
}
/** A passage of the full text behind a decision: for include, or the criterion it does not
 * meet. page is 0-based (-1 on a web page); rects are 0–65535 page coordinates. */
export interface Evidence {
  quote: string;
  page?: number | null;
  annotationId?: string;
  kind?: "include" | "notMet" | "met" | "note";
  criterion?: string;
  rects?: number[][];
  text?: string;
  note?: string;
}
/** A full text the review keeps itself (not a library source). */
export interface FileRef {
  hash: string;
  name: string;
  mime: string;
  size: number;
  origin: string;
}
export interface Suggestion {
  criterionId: string;
  label: string;
  value: Choice;
  reasonId?: string | null;
  rule: string;
  auto: boolean;
}
export interface RecordView {
  meta: RecordMeta;
  batch: { id: string; name: string; kind: string; group: string } | null;
  status: StatusInfo;
  statuses: { ta: StatusInfo; ft: StatusInfo };
  mine: DecisionInfo | null;
  others: DecisionInfo[];
  unblinded: boolean;
  /** Reviewers excluded it for different criteria (not a conflict). */
  reasonsDiffer: boolean;
  needed: number;
  resolution: DecisionInfo | null;
  earlier: { resolution: DecisionInfo | null; decisions: DecisionInfo[]; mine: DecisionInfo | null } | null;
  notes: { id: string; event: string; reviewer: string; at: number; text: string }[];
  labels: string[];
  fulltext: { status: string; reason: string; sourceId: string | null; file: FileRef | null; at: number };
  sourceId: string | null;
  hasFullText: boolean;
  removed: string | null;
  studyOf: string | null;
  origin: Origin | null;
  reports: string[];
  filled: Record<string, string>;
  flagged: boolean;
  suggestions: Suggestion[];
  checks: { criterionId: string; label: string; met: boolean | null; rule: string }[];
  ai: { value: Choice; rationale: string; score: number | null; model: string; at: number } | null;
  pilot: { id: string; name: string; open: boolean } | null;
  assigned: { id: string; name: string }[];
  duplicateOf: string | null;
}
export interface ListRow {
  id: string;
  title: string;
  byline: string;
  journal: string;
  year: number | null;
  hasAbstract: boolean;
  status: StatusInfo;
  mine: Choice | null;
  others: { value: Choice; reviewerName: string }[];
  count: number;
  needed: number;
  reasons: string[];
  labels: string[];
  flagged: boolean;
  fulltext: string;
  sourceId: string | null;
  suggestion: Suggestion | null;
  ai: { value: Choice; score: number | null } | null;
  duplicateOf: string | null;
  batch: string;
  batchName?: string | null;
  doi?: string;
  pmid?: string;
  authors?: string[];
  removed?: string | null;
  active?: boolean;
  studyOf?: string | null;
  origin?: Origin | null;
  filled?: Record<string, string>;
  hasFullText?: boolean;
  statuses?: { ta: StatusInfo; ft: StatusInfo } | null;
}
export interface ListQuery {
  stage: Stage;
  filter?: string;
  text?: string;
  label?: string;
  batch?: string;
  reason?: string;
  hasAbstract?: "" | "yes" | "no";
  hasFullText?: "" | "yes" | "no";
  group?: string;
  /** "sources": every record, whatever its stage. */
  scope?: "" | "sources";
  sort?: string;
  offset?: number;
  limit?: number;
}
export interface DuplicateGroup {
  kept: RecordMeta | null;
  keptBatch: string | null;
  keptActive: boolean;
  merged: { record: RecordMeta | null; batch: string | null; auto: boolean; why: string; by: string; at: number }[];
}
export interface DroppedFile {
  name: string;
  path: string;
  title?: string;
  doi?: string;
  text?: string;
}
export interface MatchProposal {
  file: string;
  path: string;
  record: string | null;
  score: number;
  level: "confident" | "uncertain" | "unmatched";
  why: string;
}
export interface CsvRow {
  line: number;
  record: string;
  file: string;
  path: string | null;
  state: "ok" | "error" | "skipped";
  message: string;
}
export interface FullTextRow {
  id: string;
  title: string | null;
  byline: string | null;
  doi: string | null;
  state: "have" | "need" | "notRetrievable";
  reason: string;
  file: FileRef | null;
  sourceId: string | null;
  status: string;
}
export interface Issue {
  formId: string;
  fieldId: string;
  row: number | null;
  kind: "required" | "quote" | "source" | "check";
  message: string;
}
/** Where a value was taken from in the document. */
export interface SourcePos {
  hash?: string;
  page: number;
  rects: number[][];
  text: string;
}
export interface ImportReport {
  batchId: string;
  added: number;
  duplicates: number;
  possibleDuplicates: number;
  autoExcluded: number;
}
export interface Named {
  name: string;
  count: number;
}
export interface PrismaColumn {
  identified: number;
  /** Other methods: excluded at title/abstract in Key, still to screen, and removed. */
  screenedOut: number;
  screeningPending: number;
  removed: number;
  sought: number;
  notRetrieved: number;
  assessed: number;
  excluded: number;
  excludedReasons: Named[];
  otherReasons: Named[];
  included: number;
  pending: number;
}
export interface Prisma {
  databases: Named[];
  registers: Named[];
  otherMethods: Named[];
  identified: number;
  duplicates: number;
  automation: number;
  removedOther: number;
  screened: number;
  screeningExcluded: number;
  screeningPending: number;
  main: PrismaColumn;
  other: PrismaColumn;
  studiesIncluded: number;
  reportsIncluded: number;
  /** Nothing still to screen or assess. */
  complete: boolean;
  /** Records under a database whose name was not given. */
  unnamed: number;
}
/** PRISMA 2020's other methods. */
export const OTHER_METHODS = ["Citation searching", "Websites", "Organisations", "Contact with authors or experts", "Hand searching", "Other"];
export type Origin = { group: "databases" | "registers" | "other"; name: string };
export interface Extracted {
  event: string;
  at: number;
  reviewer: string;
  value: unknown;
  quote: string;
  page: number | null;
  sourceId: string | null;
  suggested: boolean;
  sourcePos?: SourcePos | null;
}
export interface ExtractionView {
  forms: Form[];
  values: Record<
    string,
    {
      mine: Extracted | null;
      others: { reviewer: string; reviewerName: string; value: unknown; quote: string; page: number | null; sourcePos?: SourcePos | null }[];
      othersCount: number;
      final: Extracted | null;
      differs: boolean;
      suggestion: Extracted | null;
      /** Kept but hidden by the answers (Show when). */
      inactive: boolean;
      source: SourceRule;
    }
  >;
  extractors: number;
  formState: Record<string, { visible: string[]; issues: Issue[]; completed: boolean; shownWhen: Record<string, string> }>;
}
/** A place a selected passage can go (key-review selection.rs `Target`). */
export interface SelectionTarget {
  id: string;
  formId: string;
  fieldId: string;
  form: string;
  section: string;
  label: string;
  kind: string;
  fills: { fieldId: string; label: string; value: unknown; display: string }[];
  preview: string;
  focused: boolean;
  row: number | null;
  newRow: boolean;
  /** Nothing in the passage fits the field: choosing it adds the passage as its source only. */
  sourceOnly: boolean;
  score: number;
}
export interface StudyRow {
  id: string;
  title: string;
  byline: string;
  sourceId: string | null;
  mine: number;
  fields: number;
  extractors: number;
  conflicts: number;
  missingRequired: number;
}
export interface Pooled {
  estimate: number;
  se: number;
  lower: number;
  upper: number;
  statistic: number;
  p: number;
  tau2: number;
  tau: number;
  q: number;
  df: number;
  qP: number;
  i2: number;
  h2: number;
  piLower: number | null;
  piUpper: number | null;
  k: number;
  method: "fe" | "dl" | "reml";
  hartungKnapp: boolean;
}
export interface Analysis {
  measure: string;
  measureLabel: string;
  ratio: boolean;
  studies: { id: string; label: string; yi: number; vi: number; lower: number; upper: number; weight: number; subgroup: string | null }[];
  skipped: [string, string][];
  fixed: Pooled;
  random: Pooled | null;
  main: Pooled;
  subgroups: { name: string; pooled: Pooled; studies: string[] }[];
  subgroupTest: { q: number; df: number; p: number } | null;
  leaveOneOut: { id: string; label: string; estimate: number; lower: number; upper: number; tau2: number; i2: number }[];
  egger: { t: number; df: number; p: number; limit: number } | null;
}
export interface ExportFile {
  filename: string;
  content: string;
  mime: string;
}

/** Calls bound to one workspace and review. */
export function reviewApi(invoke: Invoke, workspaceId: string, reviewId: string) {
  const call = <T>(action: ReviewAction, args: Record<string, unknown> = {}) => reviewAction<T>(workspaceId, action, { reviewId, ...args });
  return {
    reviewId,
    workspaceId,
    summary: (viewer: string) => call<Summary>("library.review.get", { viewer }),
    rename: (name: string, actor: string) => call("library.review.rename", { name, actor }),
    archive: (archived: boolean, actor: string) => call("library.review.archive", { archived, actor }),
    remove: () => call("library.review.delete"),
    saveTeam: (members: Member[], actor: string) => call("library.review.teamSave", { members, actor }),
    impact: (protocol: Protocol) => call<{ newVersion: boolean; ta: number; ft: number; basis: string }>("library.review.protocolImpact", { protocol }),
    saveProtocol: (protocol: Protocol, note: string, actor: string, rescreen: boolean) =>
      call<{ version: string; number: number; newVersion: boolean; flagged: number; autoApplied: number }>("library.review.protocolSave", { protocol, note, actor, rescreen }),
    readTemplate: (text: string) => call<Protocol>("library.review.templateRead", { text }),
    formTemplates: () => call<Form[]>("library.review.formTemplates"),
    criteriaSuggestions: (question: Protocol["question"]) => call<{ criteria: Criterion[]; elements: { id: string; label: string }[] }>("library.review.criteriaSuggestions", { question }),
    previewFile: (text: string, fileName: string) => call<{ format: string; count: number; sample: { title: string; byline: string }[]; warnings: number }>("library.review.previewFile", { text, fileName }),
    importFile: (text: string, fileName: string, batch: Partial<Batch>, actor: string) => call<{ report: ImportReport; format: string; warnings: string[] }>("library.review.importFile", { text, fileName, batch, actor }),
    importLibrary: (args: { ids?: string[]; query?: Record<string, unknown> }, batch: Partial<Batch>, actor: string) => call<{ report: ImportReport }>("library.review.importLibrary", { ...args, batch, actor }),
    dbRuns: () => call<{ runId: string; label: string; startedAt: number; finishedAt?: number; state: string; total: number; fetched?: number; perConnector?: Record<string, number> }[]>("library.review.dbRuns", { limit: 20 }),
    /** `keys` (the run's work keys) sends only those works; none sends the whole run. */
    importDbRun: (runId: string, batch: Partial<Batch>, actor: string, keys?: string[], options: { searchId?: string; onlyNew?: boolean } = {}) => call<{ report: ImportReport }>("library.review.importDbRun", { runId, batch, actor, keys, ...options }),
    saveSearch: (search: unknown, actor: string) => call("library.review.searchSave", { search, actor }),
    importRecords: (records: Partial<RecordMeta>[], batch: Partial<Batch>, actor: string) => call<{ report: ImportReport }>("library.review.importRecords", { records, batch, actor }),
    removeBatch: (batchId: string, actor: string) => call("library.review.batchRemove", { batchId, actor }),
    pairs: (offset = 0, limit = 50) => call<{ pairs: { a: RecordMeta | null; b: RecordMeta | null; score: number; reason: string }[]; total: number }>("library.review.pairs", { offset, limit }),
    resolvePair: (a: string, b: string, choice: "duplicate" | "distinct" | "restore", keep: string | undefined, actor: string) => call("library.review.pairResolve", { a, b, choice, keep, actor }),
    records: (query: ListQuery, viewer: string) => call<{ rows: ListRow[]; total: number; offset: number }>("library.review.records", { query, viewer }),
    queue: (stage: Stage, viewer: string, filter = "") => call<string[]>("library.review.queue", { stage, viewer, filter }),
    record: (recordId: string, stage: Stage, viewer: string) => call<RecordView>("library.review.record", { recordId, stage, viewer }),
    decide: (recordIds: string[], stage: Stage, value: Choice, reasons: string[], note: string, actor: string, evidence: Evidence[] = [], other = "") =>
      call<string[]>("library.review.decide", { recordIds, stage, value, reasons, other, note, evidence, actor }),
    /** The latest decision, or link change made here (`link`: what it was). */
    undo: (actor: string) => call<{ recordId: string; stage?: Stage; link?: string } | null>("library.review.undo", { actor }),
    retract: (recordId: string, eventId: string, actor: string) => call("library.review.retract", { recordId, eventId, actor }),
    resolve: (recordId: string, stage: Stage, value: Choice, reasons: string[], note: string, actor: string, other = "") => call("library.review.resolve", { recordId, stage, value, reasons, other, note, actor }),
    reopen: (recordId: string, stage: Stage, actor: string) => call("library.review.reopen", { recordId, stage, actor }),
    note: (recordId: string, text: string, actor: string, noteId?: string) => call("library.review.note", { recordId, text, noteId, actor }),
    labels: (recordIds: string[], add: string[], remove: string[], actor: string) => call("library.review.labels", { recordIds, add, remove, actor }),
    clearFlags: (recordIds: string[], stage: Stage, actor: string) => call("library.review.flagsClear", { recordIds, stage, actor }),
    fulltext: (recordId: string, change: { status?: string; reason?: string; sourceId?: string | null }, actor: string) => call("library.review.fulltext", { recordId, ...change, actor }),
    /** Records likely in the library already (to confirm in Records, review-link-sync.tsx). */
    possibleCount: () => call<{ count: number }>("library.review.linkSuggestions").then((r) => r.count),
    linkLibrary: (recordIds: string[], actor: string) => call<Record<string, string>>("library.review.linkLibrary", { recordIds, actor }),
    pilotCreate: (stage: Stage, size: number, reviewers: string[], name: string, actor: string) => call<Pilot>("library.review.pilotCreate", { stage, size, reviewers, name, actor }),
    pilotSet: (pilotId: string, open: boolean, actor: string) => call("library.review.pilotSet", { pilotId, open, actor }),
    assign: (stage: Stage, mode: "everyone" | "split", reviewers: { id: string; share: number }[], double: number, actor: string) => call("library.review.assign", { stage, mode, reviewers, double, actor }),
    agreement: (stage: Stage, pilotId?: string) => call<AgreementReport>("library.review.agreement", { stage, pilotId }),
    prisma: () => call<Prisma>("library.review.prisma"),
    studies: (viewer: string) => call<{ studies: StudyRow[] }>("library.review.studies", { viewer }),
    extraction: (recordId: string, viewer: string) => call<ExtractionView>("library.review.extraction", { recordId, viewer }),
    extract: (recordId: string, formId: string, fieldId: string, value: unknown, extra: { quote?: string; page?: number | null; sourceId?: string | null; sourcePos?: SourcePos | null; suggested?: boolean; final?: boolean }, actor: string) =>
      call("library.review.extract", { recordId, formId, fieldId, value, ...extra, actor }),
    completeForm: (recordId: string, formId: string, actor: string) => call("library.review.completeForm", { recordId, formId, actor }),
    formPreview: (form: Form, answers: Record<string, unknown>) => call<{ visible: string[]; shownWhen: Record<string, string>; error: string | null }>("library.review.formPreview", { form, answers }),
    // Where a selected passage can go in the study's forms (key-review selection.rs).
    selectionTargets: (text: string, forms: Form[], values: Record<string, unknown>, focus?: { formId: string; fieldId: string }) => call<{ parsed: Record<string, unknown>; targets: SelectionTarget[] }>("library.review.selectionTargets", { text, forms, values, focus: focus ?? null }),
    parseSelection: (text: string) => call<{ numbers: number[]; estimate?: number; lower?: number; upper?: number; mean?: number; sd?: number; n?: number; events?: number; total?: number; percent?: number; min?: number; max?: number }>("library.review.parseSelection", { text }),
    removeRecords: (recordIds: string[], removed: boolean, reason: string, actor: string) => call("library.review.recordsRemove", { recordIds, removed, reason, actor }),
    editRecord: (recordId: string, fields: Partial<RecordMeta>, actor: string) => call("library.review.recordEdit", { recordId, fields, actor }),
    linkStudy: (recordId: string, studyOf: string | null, actor: string) => call("library.review.studyLink", { recordId, studyOf, actor }),
    duplicates: () => call<{ groups: DuplicateGroup[]; pairsToCheck: number }>("library.review.duplicates"),
    fillMissing: (actor: string) => call<{ filled: Record<string, number>; stillMissing: number; lookupCandidates: string[] }>("library.review.fillMissing", { actor }),
    enrich: (recordId: string, fields: Record<string, unknown>, from: string, actor: string, replace = false) => call<{ filled: number }>("library.review.enrich", { recordId, fields, from, actor, replace }),
    batchOrigin: (batchId: string, group: Origin["group"], name: string, actor: string) => call("library.review.batchOrigin", { batchId, group, name, actor }),
    recordOrigin: (recordIds: string[], origin: Origin | null, actor: string) => call("library.review.recordOrigin", { recordIds, group: origin?.group ?? "", name: origin?.name ?? "", actor }),
    fulltexts: () => call<{ rows: FullTextRow[]; have: number; need: number; notRetrievable: number }>("library.review.fulltexts"),
    matchFiles: (files: DroppedFile[]) => call<MatchProposal[]>("library.review.fulltextMatch", { files }),
    readCsv: (text: string, files: DroppedFile[]) => call<CsvRow[]>("library.review.fulltextCsvRead", { text, files }),
    attach: (recordId: string, path: string, name: string, origin: string, actor: string, ownedTemp = false) =>
      call<{ linked?: string; file?: FileRef; hash: string }>("library.review.fulltextAttach", { recordId, path, name, origin, ownedTemp, actor }),
    detach: (recordId: string, actor: string) => call("library.review.fulltextDetach", { recordId, actor }),
    fulltextInfo: (recordId: string) => call<{ path: string; mime: string; exists: boolean; hash?: string | null }>("library.review.fulltextInfo", { recordId }),
    // A binary reply: main's typed action `review.fulltext.bytes` (review-actions.ts maps it).
    fulltextBytes: (recordId: string) => call<Uint8Array>("library.review.fulltextBytes", { recordId }),
    toLibrary: (recordId: string, actor: string) => call<{ sourceId: string }>("library.review.fulltextToLibrary", { recordId, actor }),
    outcomes: () => call<{ outcome: string; timepoint: string; kind: string; studies: number }[]>("library.review.outcomes"),
    analyse: (request: { outcome: string; timepoint?: string; options: { measure: string; method: string; hartungKnapp: boolean; level: number }; subgroups: boolean }) =>
      call<{ analysis: Analysis; input: unknown[]; includedStudies: number }>("library.review.analyse", { request }),
    exportFile: (kind: string, viewer: string) => call<ExportFile>("library.review.export", { kind, viewer }),
    audit: (offset = 0, limit = 100) => call<{ events: { id: string; at: number; actor: string; actorName: string; kind: string; recordId: string | null; version: number | null; what: string }[]; total: number }>("library.review.audit", { offset, limit }),
    aiExtract: (recordId: string, formId: string) => call<{ suggested: number }>("library.review.aiExtract", { recordId, formId }),
    aiSuggest: (recordId: string, stage: Stage) => call<{ value: Choice; score: number | null; rationale: string; model: string }>("library.review.aiSuggest", { recordId, stage }),
  };
}
export type ReviewApi = ReturnType<typeof reviewApi>;

export const listReviews = (invoke: Invoke, workspaceId: string) =>
  reviewAction<{ id: string; name: string; createdAt: number; updatedAt: number; archived: boolean; records: number; included: number; taDone: number; taEligible: number; ftDone: number; ftEligible: number }[]>(workspaceId, "library.review.list");
export const createReview = (invoke: Invoke, workspaceId: string, name: string, ownerName: string, template?: string) =>
  reviewAction<{ reviewId: string; actor: string }>(workspaceId, "library.review.create", { name, ownerName, template });
export const importReviewFile = (invoke: Invoke, workspaceId: string, text: string) => reviewAction<{ reviewId: string; added: number }>(workspaceId, "library.review.importReview", { text });

// ── Who is screening (a local profile per review, until sync brings accounts) ─────────────

const viewerKey = (reviewId: string) => `key.review.viewer:${reviewId}`;
export function savedViewer(reviewId: string): string | undefined {
  try {
    return localStorage.getItem(viewerKey(reviewId)) ?? undefined;
  } catch {
    return undefined;
  }
}
export function saveViewer(reviewId: string, id: string) {
  try {
    localStorage.setItem(viewerKey(reviewId), id);
  } catch {}
}

export const STAGE_LABEL: Record<Stage, string> = { ta: "Title & abstract", ft: "Full text" };
export const CHOICE_LABEL: Record<Choice, string> = { include: "Include", exclude: "Exclude", maybe: "Maybe" };
export const STATUS_LABEL: Record<StatusInfo["name"], string> = {
  notEligible: "Not at this stage",
  notRetrieved: "Not retrieved",
  undecided: "Undecided",
  partial: "Needs another reviewer",
  conflict: "Conflict",
  included: "Included",
  excluded: "Excluded",
  maybe: "Maybe",
};
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
