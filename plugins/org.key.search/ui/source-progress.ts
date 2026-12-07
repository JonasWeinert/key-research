// A source's analysis as it runs, for its page: indexing (stage, pages, passages), then
// finding and looking up its references. Polls `store_analysis` only while work is left.
import { jobFraction, stageLabel } from "./analysis-progress";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { working, type AnalysisReport } from "./reader-analysis";
import { endCount, steadyCount } from "../../../apps/key-office/apps/key/src/renderer/steady-count";

export interface StageProgress {
  label: string;
  /** 0–1 when the total is known; undefined shows an indeterminate bar. */
  fraction?: number;
}

/** The references step of a report: "Finding references…", "Looking up references · 7 of 42". */
export function referencesStage(report: AnalysisReport | null | undefined, sourceId?: string): StageProgress | undefined {
  const a = report?.analysis;
  if (!a) return undefined;
  // With the source's id, the shown count never goes backwards within one lookup run.
  const run = sourceId ? `analysis:${sourceId}` : undefined;
  if (a.referencesStatus === "resolving") {
    const { done, total } = run ? steadyCount(run, a.referencesDone, a.referencesTotal) : { done: a.referencesDone, total: a.referencesTotal };
    return { label: `Looking up references · ${done} of ${total}`, fraction: total ? Math.min(1, done / total) : 0 };
  }
  if (run) endCount(run);
  if (a.referencesStatus === "pending") return { label: "Waiting to find references…" };
  if (a.referencesStatus === "detecting") return { label: "Finding references…" };
  return undefined;
}

/** What was found, once done: "42 references · 38 identified · 3 in your library". */
export function referencesSummary(report: AnalysisReport | null | undefined): string | undefined {
  const a = report?.analysis;
  if (!a) return undefined;
  if (a.referencesStatus === "none") return "No reference list found";
  if (a.referencesStatus !== "done" || !a.referencesTotal) return undefined;
  const identified = report!.references.filter((r) => r.metadata?.title).length;
  return [`${a.referencesTotal} ${a.referencesTotal === 1 ? "reference" : "references"}`, identified ? `${identified} identified` : "", a.referencesMatched ? `${a.referencesMatched} in your library` : ""]
    .filter(Boolean)
    .join(" · ");
}

export interface SourceProgress {
  index?: { label: string; fraction: number };
  references?: StageProgress;
  summary?: string;
  /** The live index status, to refresh a source loaded before indexing moved on. */
  indexStatus?: string;
}

/** A PDF source's progress, as `store_analysis` reports it: `onChange` gets each reading, and it
 *  polls again each second while work is left. The page's hook (`useSourceProgress`, the shell's
 *  `contributions/search.ts`) calls it through `org.key.search.activity`. Returns a stop. */
export function watchSourceProgress(invoke: Invoke, workspaceId: string, sourceId: string, onChange: (progress: SourceProgress) => void): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const poll = async () => {
    let next: AnalysisReport | null = null;
    try {
      next = await invoke<AnalysisReport>("store_analysis", { id: sourceId }, workspaceId);
    } catch {}
    if (stopped) return;
    onChange(sourceProgress(next, sourceId));
    if (working(next)) timer = setTimeout(poll, 1000);
  };
  void poll();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

export function sourceProgress(report: AnalysisReport | null | undefined, sourceId?: string): SourceProgress {
  const indexing = ["pending", "indexing"].includes(report?.indexStatus ?? "");
  const job = indexing && report?.job && report.job.stage !== "queued" ? report.job : undefined;
  return {
    index: job ? ({ label: stageLabel(job), fraction: jobFraction(job) } satisfies StageProgress) : undefined,
    references: indexing ? undefined : referencesStage(report, sourceId),
    summary: referencesSummary(report),
    indexStatus: report?.indexStatus ?? undefined,
  };
}
