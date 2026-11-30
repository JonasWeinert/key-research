// org.key.review in main: the review's actions that only the app can do, as typed actions the
// kernel decides (manifest `"target": "main"`). Suggestions ask the AI service, reached through
// its seam (`org.key.ai.completion`), between two of the review's host steps: the host writes
// the request and checks and logs the answer, so the screening and extraction logic stays in
// Rust. A full text's bytes are its file, where the host says it is. Started and stopped by the
// kernel with the plugin (main/app-plugins.ts).
import { readFile } from "node:fs/promises";
import type { MainPlugin, MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import type { AiCompletionSeam } from "../../../apps/key-office/apps/key/src/main/ai/service";
import type { CompletionRequest } from "../../../apps/key-office/apps/key/src/main/ai/client";

const AI = "org.key.ai.completion";

/** One request to the AI service, and the call as made for the review's AI-use log (std-B:
 *  provider, the model asked for and the one that answered, tokens). */
async function ask(context: MainPluginContext, request: CompletionRequest) {
  const ai = context.service<AiCompletionSeam>(AI);
  if (!ai) throw Error("AI suggestions need the AI service, which is not running");
  const answer = await ai.ask(request);
  const status = ai.status();
  const call = { provider: status.provider ?? "", providerName: status.providerName ?? "", model: status.model ?? "", modelReported: answer.model ?? "", tokensIn: answer.tokensIn ?? 0, tokensOut: answer.tokensOut ?? 0 };
  return { content: answer.content, model: status.model ?? "", call };
}

const plugin: MainPlugin = {
  id: "org.key.review",
  async activate(context) {
    const off = context.actions({
      // A screening suggestion for a record at a stage.
      "library.review.aiSuggest": async ({ workspaceId, ...args }) => {
        const ws = String(workspaceId);
        const request = await context.invoke<CompletionRequest>(ws, "review_ai_request", args);
        return context.invoke(ws, "review_ai_answer", { ...args, ...(await ask(context, request)) });
      },
      // A form's answers suggested from the record's full text.
      "library.review.aiExtract": async ({ workspaceId, ...args }) => {
        const ws = String(workspaceId);
        const { request } = await context.invoke<{ request: CompletionRequest }>(ws, "review_ai_extract_request", args);
        return context.invoke(ws, "review_ai_extract_answer", { ...args, ...(await ask(context, request)) });
      },
      // The reader's bytes: the review's own file, else its library source's.
      "library.review.fulltextBytes": async ({ workspaceId, ...args }) => {
        const info = await context.invoke<{ path: string }>(String(workspaceId), "review_fulltext_info", args);
        try {
          return new Uint8Array(await readFile(info.path));
        } catch (error) {
          throw Error(`Could not read the full text: ${error instanceof Error ? error.message : String(error)}`);
        }
      },
    });
    return { stop: async () => off() };
  },
};
export default plugin;
