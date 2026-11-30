/** Review v2's typed calls (docs/program/review-v2.md): one method per `review.*` action in the
 *  manifest, decided by the kernel and run by the package's crate in the workspace host. The
 *  UI pass builds the review's panels on these and on the shared database views. No data logic
 *  here: screening, judgements, analyses and outputs are Rust. */
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";

export type Phase = "tiab" | "ft";
export type Runner = "key" | "r" | "python";
export type Target = "docx" | "note" | "latex" | "googleDocs" | "generic";
export type Person = { id: string; name: string; role: "lead" | "reviewer" | "arbiter" };
export type ReviewSpec = {
  id: string;
  title: string;
  createdAt: number;
  databases: { records: string; extraction: string[]; rob: Record<string, string> };
  team: Person[];
  protocol: Record<string, unknown>;
  searches: { id: string; label: string; kind: string; found: number; added: number; at: number }[];
  analyses: { id: string; label: string; database: string; mapping: Record<string, unknown>; options: Record<string, unknown> }[];
  outputs: { id: string; kind: string; options: Record<string, unknown>; inserted: unknown[] }[];
};
export type Decided = { rowId: string; phase: Phase; state: "empty" | "pending" | "agree" | "conflict"; finalDecision: string | null; stage: string };
/** An output to render: `{kind: "prisma" | "studyTable" | "coverage" | "rob" | "forest" | "funnel" | "sof" | "snippet", …options}`. */
export type Output = { kind: string; id?: string; [option: string]: unknown };
export type Payload = { target: Target; marker: string; bookmark: string; link: string; html?: string; text?: string; latex?: string; preamble: string[]; figure?: { format: "svg" | "png"; svg: string; pngBase64?: string; width: number; height: number; alt: string }; fileName?: string; citations: string[] };

export type ReviewV2 = ReturnType<typeof reviewV2>;

/** The calls for one workspace; `reviewId`-scoped calls take it first. */
export function reviewV2(workspaceId: string) {
  const call = <T,>(action: string, params: Record<string, unknown> = {}) => bridge().action<T>(action, { workspaceId, ...params });
  return {
    list: () => call<ReviewSpec[]>("review.list"),
    create: (title: string, options: { ownerName?: string; team?: Person[]; protocol?: Record<string, unknown> } = {}) => call<ReviewSpec>("review.create", { title, ...options }),
    get: (reviewId: string) => call<ReviewSpec>("review.get", { reviewId }),
    update: (reviewId: string, change: { title?: string; team?: Person[]; protocol?: Record<string, unknown> }) => call<ReviewSpec>("review.update", { reviewId, ...change }),
    remove: (reviewId: string) => call<{ deleted: boolean }>("review.delete", { reviewId }),
    importRun: (reviewId: string, runId: string, label?: string) => call("review.search.import", { reviewId, runId, label }),
    addRecords: (reviewId: string, records: Record<string, unknown>[], label?: string, kind?: string, query?: string) => call("review.records.add", { reviewId, records, label, kind, query }),
    addFromLibrary: (reviewId: string, sourceIds: string[], label?: string) => call("review.records.addFromLibrary", { reviewId, sourceIds, label }),
    retrieval: (reviewId: string, rowId: string, status: "found" | "requested" | "notRetrieved") => call("review.records.retrieval", { reviewId, rowId, status }),
    decide: (reviewId: string, rowId: string, person: string, phase: Phase, decision: "in" | "out" | "maybe" | null, reason?: string) => call<Decided>("review.decide", { reviewId, rowId, person, phase, decision, reason }),
    resolve: (reviewId: string, rowId: string, person: string, phase: Phase, decision: "in" | "out" | "maybe", reason?: string) => call<Decided>("review.resolve", { reviewId, rowId, person, phase, decision, reason }),
    conflicts: (reviewId: string, person: string) => call("review.conflicts", { reviewId, person }),
    history: (reviewId: string, rowId?: string, toolId?: string) => call("review.history", { reviewId, rowId, toolId }),
    prisma: (reviewId: string) => call("review.prisma", { reviewId }),
    createExtraction: (reviewId: string, title?: string, fields?: Record<string, unknown>[]) => call<{ databaseId: string }>("review.extraction.create", { reviewId, title, fields }),
    includeStudies: (reviewId: string) => call<{ added: number }>("review.extraction.include", { reviewId }),
    saveAnalysis: (reviewId: string, analysis: Record<string, unknown>) => call("review.analysis.save", { reviewId, analysis }),
    analysisInput: (reviewId: string, analysisId: string) => call("review.analysis.input", { reviewId, analysisId }),
    exportAnalysis: (reviewId: string, analysisId: string, runner: Runner, overwrite?: boolean) => call("review.analysis.export", { reviewId, analysisId, runner, overwrite }),
    runAnalysis: (reviewId: string, analysisId: string, runner?: Runner) => call<{ result?: unknown; jobId?: string }>("review.analysis.run", { reviewId, analysisId, runner }),
    pollJob: (jobId: string) => call<{ id: string; output: string; done: boolean; ok: boolean; error?: string; result?: unknown }>("review.analysis.poll", { jobId }),
    cancelJob: (jobId: string) => call("review.analysis.cancel", { jobId }),
    analysisResult: (reviewId: string, analysisId: string, runner?: Runner) => call("review.analysis.result", { reviewId, analysisId, runner }),
    detectRuntime: (runner: Runner) => call("review.runtime.detect", { runner }),
    prepareRuntime: (reviewId: string, analysisId: string, runner: Runner, confirm?: boolean) => call("review.runtime.prepare", { reviewId, analysisId, runner, confirm }),
    grade: (reviewId: string, analysisId: string, rating?: Record<string, unknown>, runner?: Runner, highRiskWeight?: number) => call("review.grade", { reviewId, analysisId, rating, runner, highRiskWeight }),
    robTools: () => call("review.rob.tools"),
    robTool: (toolId: string) => call("review.rob.tool", { toolId }),
    robSetup: (reviewId: string, toolId: string) => call("review.rob.setup", { reviewId, toolId }),
    robAnswer: (reviewId: string, toolId: string, rowId: string, person: string, item: string, value: string | null) => call("review.rob.answer", { reviewId, toolId, rowId, person, item, value }),
    robJudge: (reviewId: string, toolId: string, rowId: string, person: string, domain: string, level: string | null, reason?: string, support?: string) => call("review.rob.judge", { reviewId, toolId, rowId, person, domain, level, reason, support }),
    robAssessments: (reviewId: string, toolId: string) => call("review.rob.assessments", { reviewId, toolId }),
    robReport: (reviewId: string, toolId: string, detail?: boolean) => call<{ markdown: string; html: string }>("review.rob.report", { reviewId, toolId, detail }),
    render: (reviewId: string, output: Output, target?: Target) => call<Payload>("review.output.render", { reviewId, output, target }),
    insert: (reviewId: string, output: Output, target?: Target, anchor?: string) => call<Payload>("review.output.insert", { reviewId, output, target, anchor }),
    refresh: (reviewId: string, document: string, target?: Target) => call<{ document: string; refreshed: string[] }>("review.output.refresh", { reviewId, document, target }),
    snippet: (reviewId: string, section: string) => call<{ section: string; text: string; html: string; latex: string; citations: string[] }>("review.output.snippet", { reviewId, section }),
  };
}
