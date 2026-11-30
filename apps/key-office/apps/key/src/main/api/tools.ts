import type { ActionCatalogue, ActionReply } from "../../shared/actions";
import type { ExternalActions } from "./dispatch";
import { externalSpec } from "./approval";
import { ApiHttpError } from "./request";
export function catalogueTools(catalogue: ActionCatalogue) {
  const names = new Set<string>();
  return catalogue.actions.map(original => {
    const spec = externalSpec(original);
    if (names.has(spec.name)) throw Error(`Duplicate MCP tool: ${spec.name}`); names.add(spec.name);
    return {
      name: spec.name, title: spec.title, description: spec.description,
      inputSchema: structuredClone(spec.params),
      // MCP structuredContent is an object, including when an action returns null/an array.
      outputSchema: { type: "object" as const, properties: { result: structuredClone(spec.result) }, required: ["result"], additionalProperties: false },
      annotations: { readOnlyHint: !spec.mutates, destructiveHint: spec.mutates },
    };
  });
}
export function toolResult(reply: ActionReply) {
  return reply.ok
    ? { content: [{ type: "text" as const, text: JSON.stringify(reply.result) }], structuredContent: { result: reply.result } }
    : { isError: true, content: [{ type: "text" as const, text: JSON.stringify(reply) }], structuredContent: { error: reply.error } };
}
export async function invokeTool(actions: Pick<ExternalActions, "run">, clientId: string, workspaceId: string, name: string, args: unknown) {
  try { return toolResult(await actions.run(clientId, workspaceId, name, args)); }
  catch (error) {
    const failure = error instanceof ApiHttpError ? { code: error.code, message: error.message } : { code: "internal_error", message: "Local API request failed" };
    return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: failure }) }], structuredContent: { error: failure } };
  }
}
