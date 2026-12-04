// org.key.review in main (review v2, docs/program/review-v2.md): the review's actions that only the app can do, as typed actions the
// kernel decides (manifest `"target": "main"`). Suggestions ask the AI service, reached through
// its seam (`org.key.ai.completion`), between two of the review's host steps: the host writes
// the request and checks and logs the answer, so the screening and extraction logic stays in
// Rust. A full text's bytes are its file, where the host says it is. Started and stopped by the
// kernel with the plugin (main/app-plugins.ts).
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { MainPlugin, MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import type { AiCompletionSeam } from "../../org.key.ai/main/service";
import type { CompletionRequest } from "../../org.key.ai/main/client";

const AI = "org.key.ai.completion";

/** One request to the AI service, and the call as made for the review's AI-use log (std-B:
 *  provider, the model asked for and the one that answered, tokens). */
async function ask(context: MainPluginContext, request: CompletionRequest) {
  const ai = context.service<AiCompletionSeam>(AI);
  if (!ai) throw Error("AI providers is turned off in Key Settings › Plugins, so AI suggestions cannot run");
  const answer = await ai.ask(request);
  // The review's AI screening tokens, on the kernel's ledger as org.key.review's.
  context.usage?.({ tokens: (answer.tokensIn ?? 0) + (answer.tokensOut ?? 0) });
  const status = ai.status();
  const call = { provider: status.provider ?? "", providerName: status.providerName ?? "", model: status.model ?? "", modelReported: answer.model ?? "", tokensIn: answer.tokensIn ?? 0, tokensOut: answer.tokensOut ?? 0 };
  return { content: answer.content, model: status.model ?? "", call };
}

/** v2's parameter names as the host's engine commands read them (`rowId`, `phase` tiab/ft). */
function engineArgs(params: Record<string, unknown>) {
  const { rowId, phase, ...rest } = params;
  return { ...rest, recordId: rowId, ...(phase === undefined ? {} : { stage: phase === "tiab" ? "ta" : phase }) };
}

/** Key's PDF finder (main's web search through the browser chain), lent to plugins as a seam. */
export const FIND_PDF = "org.key.web.findPdf";
export type FindPdfSeam = { findPdfFor(args: { doi?: string; title?: string; through: "one" | "many" }, workspaceId: string): Promise<{ status: string; path?: string; url?: string }> };
/** The browser bridge's outbox (org.key.browser-bridge): blocks the paired extension takes, inserts and acknowledges; absent while the bridge is off. */
export const OUTBOX = "org.key.browser-bridge.outbox";
export type OutboxSeam = {
  put(item: { block: Record<string, unknown>; target?: Record<string, unknown> }): { id: string; queued: boolean; connected: boolean };
  status(id: string): { id: string; state: "pending" | "inserted" | "failed" | "expired"; detail?: string } | undefined;
};

type FindJob = { id: string; done: number; total: number; found: number; pages: Record<string, string>; failed: string[]; finished: boolean; stop: boolean };

/** Finds full texts one record after another, attaching each PDF found to its record (the
 *  host keeps the file with the review or shares it with a linked source). */
async function findFullTexts(context: MainPluginContext, job: FindJob, ws: string, reviewId: string, person: string, rowIds?: string[]) {
  const finder = context.service<FindPdfSeam>(FIND_PDF);
  try {
    if (!finder) throw Error("Finding full texts needs Key's web search, which is not running");
    const listed = await context.invoke<{ rows: { id: string; title?: string | null; doi?: string | null; state: string }[] }>(ws, "review_fulltext_list", { reviewId });
    const need = listed.rows.filter((r) => r.state === "need" && (!rowIds?.length || rowIds.includes(r.id)));
    job.total = need.length;
    for (const r of need) {
      if (job.stop) break;
      try {
        const res = await finder.findPdfFor({ doi: r.doi ?? undefined, title: r.title ?? undefined, through: "many" }, ws);
        if (res.status === "downloaded" && res.path) {
          await context.invoke(ws, "review_fulltext_attach", { reviewId, recordId: r.id, path: res.path, name: `${(r.title ?? "full text").slice(0, 60)}.pdf`, origin: "find", ownedTemp: true, actor: person });
          job.found++;
        } else {
          await context.invoke(ws, "review_fulltext_set", { reviewId, recordId: r.id, status: "sought", actor: person });
          if (res.status === "browser" && res.url) job.pages[r.id] = res.url;
        }
      } catch {
        job.failed.push(r.id);
      }
      job.done++;
    }
  } finally {
    job.finished = true;
  }
}

const plugin: MainPlugin = {
  id: "org.key.review",
  async activate(context) {
    const jobs = new Map<string, FindJob>();
    const off = context.actions({
      // A screening suggestion for a record at a stage.
      "review.ai.suggest": async ({ workspaceId, ...params }) => {
        const ws = String(workspaceId);
        const args = engineArgs(params);
        const request = await context.invoke<CompletionRequest>(ws, "review_ai_request", args);
        return context.invoke(ws, "review_ai_answer", { ...args, ...(await ask(context, request)) });
      },
      // A form's answers suggested from the record's full text.
      "review.ai.extract": async ({ workspaceId, ...params }) => {
        const ws = String(workspaceId);
        const args = engineArgs(params);
        const { request } = await context.invoke<{ request: CompletionRequest }>(ws, "review_ai_extract_request", args);
        return context.invoke(ws, "review_ai_extract_answer", { ...args, ...(await ask(context, request)) });
      },
      // The reader's bytes: the review's own file, else its library source's.
      "review.fulltext.bytes": async ({ workspaceId, ...params }) => {
        const info = await context.invoke<{ path: string }>(String(workspaceId), "review_fulltext_info", engineArgs(params));
        try {
          return new Uint8Array(await readFile(info.path));
        } catch (error) {
          throw Error(`Could not read the full text: ${error instanceof Error ? error.message : String(error)}`);
        }
      },
      // Full texts found in bulk: a job the UI follows.
      "review.fulltext.find": async ({ workspaceId, reviewId, rowIds, person }) => {
        const job: FindJob = { id: randomUUID(), done: 0, total: 0, found: 0, pages: {}, failed: [], finished: false, stop: false };
        jobs.set(job.id, job);
        void findFullTexts(context, job, String(workspaceId), String(reviewId), String(person), Array.isArray(rowIds) ? rowIds.map(String) : undefined);
        return { jobId: job.id };
      },
      "review.fulltext.findStatus": async ({ jobId }) => {
        const job = jobs.get(String(jobId));
        if (!job) throw Error("No such finding job");
        const { stop: _stop, ...state } = job;
        if (job.finished) jobs.delete(job.id);
        return state;
      },
      "review.fulltext.findCancel": async ({ jobId }) => {
        const job = jobs.get(String(jobId));
        if (job) job.stop = true;
        return { stopped: !!job };
      },
      // Outputs handed to the browser extension (Overleaf, Google Docs, other editors).
      "review.outbox.put": async ({ block, target }) => {
        const outbox = context.service<OutboxSeam>(OUTBOX);
        if (!outbox) throw Error("The browser bridge is not running");
        return outbox.put({ block: block as Record<string, unknown>, ...(target ? { target: target as Record<string, unknown> } : {}) });
      },
      "review.outbox.status": async ({ id }) => {
        const outbox = context.service<OutboxSeam>(OUTBOX);
        if (!outbox) throw Error("The browser bridge is not running");
        const status = outbox.status(String(id));
        if (!status) throw Error("No such output in the outbox");
        return status;
      },
    });
    return { stop: async () => { for (const job of jobs.values()) job.stop = true; off(); } };
  },
};
export default plugin;
