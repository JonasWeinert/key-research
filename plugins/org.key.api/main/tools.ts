import type { ActionCatalogue, ActionReply } from "../../../apps/key-office/apps/key/src/shared/actions";
import type { ExternalActions } from "./dispatch";
import { externalSpec } from "./approval";
import { ApiHttpError } from "./request";
import { resolveActionAlias } from "../../../apps/key-office/apps/key/src/main/actions";

/** What Claude's API, Claude Code, Claude Desktop and most MCP clients accept as a tool name. */
export const MCP_TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/;
/** Action ids are dotted (`library.source.search`); MCP tool names may not contain dots, so
 *  each dot becomes an underscore (`library_source_search`). No action id contains `_`
 *  (the catalogue tests check), so the mapping is one-to-one and reversible. */
export const mcpToolName = (action: string): string => action.replaceAll(".", "_");
/** The action a `tools/call` names. Dotted action ids are still accepted for clients written
 *  before the mapping, but never listed. */
export const actionForTool = (tool: string): string => (tool.includes(".") ? tool : tool.replaceAll("_", "."));
/** True when an action id can be listed as an MCP tool and mapped back. */
export const listableAsTool = (action: string): boolean => !action.includes("_") && MCP_TOOL_NAME.test(mcpToolName(action));

const WORKSPACE_DEFAULT = "Optional over MCP: Key fills in the workspace this connection serves. If given, it must name that workspace.";
/** A workspaceId the MCP connection fills in is optional in the tool's schema. */
function withDefaultWorkspace(params: ActionCatalogue["actions"][number]["params"]) {
  const schema = { ...structuredClone(params), type: "object" as const } as Record<string, unknown> & { type: "object" };
  const properties = schema.properties as Record<string, Record<string, unknown>> | undefined;
  if (!properties?.workspaceId) return schema;
  properties.workspaceId = { ...properties.workspaceId, description: properties.workspaceId.description ? `${String(properties.workspaceId.description)}. ${WORKSPACE_DEFAULT}` : WORKSPACE_DEFAULT };
  if (Array.isArray(schema.required)) {
    const required = (schema.required as string[]).filter((name) => name !== "workspaceId");
    if (required.length) schema.required = required; else delete schema.required;
  }
  return schema;
}

export function catalogueTools(catalogue: ActionCatalogue) {
  const names = new Set<string>();
  return catalogue.actions.filter(spec => listableAsTool(spec.name)).map(original => {
    const spec = externalSpec(original), name = mcpToolName(spec.name);
    if (spec.params.type !== "object") throw Error(`MCP tool input must be an object: ${spec.name}`);
    if (names.has(name)) throw Error(`Duplicate MCP tool: ${name}`); names.add(name);
    return {
      name, title: spec.title, description: spec.description,
      inputSchema: withDefaultWorkspace(spec.params),
      // MCP structuredContent is an object, including when an action returns null/an array.
      outputSchema: {
        type: "object" as const,
        properties: {
          result: structuredClone(spec.result),
          error: { type: "object", properties: { action: { type: "string" }, code: { type: "string" }, message: { type: "string" } }, required: ["code", "message"], additionalProperties: false },
        },
        oneOf: [{ required: ["result"] }, { required: ["error"] }], additionalProperties: false,
      },
      // From the register: reads are read-only; only destructive writes claim destructiveHint.
      annotations: { readOnlyHint: !spec.mutates, destructiveHint: !!spec.destructive },
    };
  });
}
export function toolResult(reply: ActionReply) {
  return reply.ok
    ? { content: [{ type: "text" as const, text: JSON.stringify(reply.result) }], structuredContent: { result: reply.result } }
    : { isError: true, content: [{ type: "text" as const, text: JSON.stringify(reply) }], structuredContent: { error: reply.error } };
}
/** The call's arguments with `workspaceId` filled in from the connection's workspace when the
 *  action takes one and the caller left it out, as the `key` command line does. */
export function withWorkspace(catalogue: ActionCatalogue | undefined, action: string, args: unknown, workspaceId: string): unknown {
  if (!args || typeof args !== "object" || Array.isArray(args) || "workspaceId" in args) return args;
  const spec = catalogue?.actions.find(candidate => candidate.name === resolveActionAlias(action));
  const properties = (spec?.params as { properties?: Record<string, unknown> } | undefined)?.properties;
  return properties?.workspaceId ? { ...args, workspaceId } : args;
}
/** Runs an MCP `tools/call`: maps the tool name back to its action and fills the default workspace. */
export async function invokeTool(actions: Pick<ExternalActions, "run"> & Partial<Pick<ExternalActions, "list">>, clientId: string, workspaceId: string, tool: string, args: unknown, signal?: AbortSignal) {
  const name = actionForTool(tool);
  try {
    const catalogue = actions.list && args && typeof args === "object" && !("workspaceId" in args) ? await actions.list(clientId, workspaceId) : undefined;
    return toolResult(await actions.run(clientId, workspaceId, name, withWorkspace(catalogue, name, args, workspaceId), signal));
  }
  catch (error) {
    const failure = error instanceof ApiHttpError ? { code: error.code, message: error.message } : { code: "internal_error", message: "Local API request failed" };
    return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: failure }) }], structuredContent: { error: failure } };
  }
}
