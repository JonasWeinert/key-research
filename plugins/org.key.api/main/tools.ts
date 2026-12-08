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
    const result = toolResult(await actions.run(clientId, workspaceId, name, withWorkspace(catalogue, name, args, workspaceId), signal));
    // Text a model will answer from carries the way to cite it, so nobody has to ask for it.
    const cite = CITE_HINTS[name];
    return cite && !("isError" in result) ? { ...result, content: [...result.content, { type: "text" as const, text: cite }] } : result;
  }
  catch (error) {
    const failure = error instanceof ApiHttpError ? { code: error.code, message: error.message } : { code: "internal_error", message: "Local API request failed" };
    return { isError: true, content: [{ type: "text" as const, text: JSON.stringify({ error: failure }) }], structuredContent: { error: failure } };
  }
}

/** The actions an MCP client gets up front: reading, searching, notes, tags, collections. The
 *  rest of the catalogue is one `key_find_actions` and `key_run_action` away, so a model is not
 *  handed ~900 tools to choose from. `?tools=all` lists every action instead. */
export const CORE_ACTIONS = [
  "library.find", "library.source.list", "library.source.facets", "library.source.get", "library.source.text", "annotation.highlight.list",
  "note.list", "note.get", "note.save",
  "library.source.tag", "library.tag.list",
  "library.collection.list", "library.collection.create", "library.collection.setMembership",
] as const;
export type ToolProfile = "core" | "all";
export const FIND_TOOL = "key_find_actions";
export const RUN_TOOL = "key_run_action";

/** How to cite what a reading or search result gives, added to that result for the model. */
const CITE_PAGE = "When you use these pages in an answer, cite them without being asked (in a Word document, cite as Key citations instead: see the brief): put [p. N](link&quote=<words>) right after the sentence it supports. N is the page number, link the page's \"link\", and <words> 4 to 15 words, URL-encoded, copied unchanged as one unbroken run from that page's text where the point is made (also when you summarise rather than quote). Clicking it opens the PDF at that page with those words selected.";
const CITE_FIND = "When you use these passages in an answer, cite them without being asked (in a Word document, cite as Key citations instead: see the brief): put [p. N](key://source/<id>#<anchor>&quote=<words>) right after the sentence it supports. N is the anchor's page + 1, and <words> 4 to 15 words, URL-encoded, copied unchanged as one unbroken run from the passage (also when you summarise). If a passage has no anchor, read the page with library_source_text and cite its link.";
export const CITE_HINTS: Record<string, string> = { "library.source.text": CITE_PAGE, "library.find": CITE_FIND };

/** What every MCP client is told about Key's tools (the server's instructions). */
export const KEY_TOOLS_BRIEF = `Key is a research app; these tools reach the person's library in one workspace (sources, notes, highlights, tags, collections).
- Read a source: library_source_text {id, fromPage, toPage} gives its text page by page (pages 1-based; ask for a few at a time). Search the library: library_find {text}; inside one source: library_find {text, item: {kind: "source", id}}. Highlights: annotation_highlight_list.
- List, filter and count as the person does in the library: library_source_list {query: "journal:lancet year:2020..2024 -tag:draft"} (the search field's syntax: journal:, author:, year:, type:, tag:, has:pdf, is:starred, oa:, added:; or structured filters) gives the matching sources and their total; library_source_facets with the same query counts them by journal, author, year, type and tag, with journal and author ids; journal:<id> or author:<id> then filters by that one; "A OR B" matches either. Use these for "how many", "which journals", "everything by X": library_find is for what a text says.
- Notes: note_save without sourceId creates a note of its own in the workspace (give it a title); with sourceId the note belongs to that source. To change a note, read it with note_get and save the whole new body with its id.
- Tags and collections: library_source_tag and library_collection_setMembership take many ids: change every item in one call.
- Anything else: key_find_actions finds any of Key's other actions by words and returns its parameters; key_run_action runs it.
- Always cite, unasked. In your answers, every claim, figure or quote from a source gets a link to the spot, written [p. 3](<link>&quote=<words>). The link is the page's "link" from library_source_text, or key://source/<id>#<anchor> for a library_find passage; <words> are 4 to 15 words, URL-encoded, copied unchanged as one unbroken run from the text the tool returned where the point is made, also when you summarise. Clicking it opens the PDF there with those words selected. Never invent a page number.
- Whenever you name a work from the library, in a list, a comparison or in passing, write its name as a link to it: [Lagarde et al., 2021](key://source/<id>), the first author's family name and the year. Never name a library work in plain text, bold or italics without its link.
- Word documents and slide decks open in Key's own editors (not Word or PowerPoint): your changes show there at once, the person can undo them with ⌘Z, and you can fix anything yourself with the office_ tools. On a slide, office_citation_cite with the slide and shape puts the citation at the end of that text, before its full stop.
- In a Word document never write key:// links or Markdown. Write each citation as plain author-year text, e.g. "(Verbraak et al., 2019)", then run office_citation_scan and, for each match, office_citation_cite with its replace: they become Key citations, with the bibliography kept up to date. Change text with office_text_find and office_text_replaceAll (exact text), or office_text_insert.`;

const metaTools = () => [
  {
    name: FIND_TOOL, title: "Find Key actions",
    description: "Find any of Key's actions by words (what you want to do, e.g. \"export bibliography\", \"rename tag\"). Returns the best matches with their parameters; run one with key_run_action.",
    inputSchema: { type: "object" as const, properties: { query: { type: "string", description: "What you want to do, in a few words" }, limit: { type: "integer", minimum: 1, maximum: 25 } }, required: ["query"], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  {
    name: RUN_TOOL, title: "Run a Key action",
    description: "Run one of Key's actions by its name (as key_find_actions gives it, e.g. \"library.export.bibtex\") with its arguments. workspaceId is filled in.",
    inputSchema: { type: "object" as const, properties: { action: { type: "string" }, arguments: { type: "object" } }, required: ["action"], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
];

/** The tools a profile lists: the core actions and the two catalogue tools, or every action. */
export function profileTools(catalogue: ActionCatalogue, profile: ToolProfile) {
  if (profile === "all") return catalogueTools(catalogue);
  const core = new Set<string>(CORE_ACTIONS);
  // Also listed: a document's own actions (only offered in a document's view) and the
  // operating system's file services, which documents in the caller's folder need.
  const wanted = (spec: ActionCatalogue["actions"][number]) => core.has(spec.name) || (spec as { contexts?: string[] }).contexts?.includes("document") === true || spec.name.startsWith("os.");
  return [...catalogueTools({ ...catalogue, actions: catalogue.actions.filter(wanted) }), ...metaTools()];
}

const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 1);
/** The catalogue's best matches for a few words: name, title and description, scored by the words they share. */
export function findActions(catalogue: ActionCatalogue, query: string, limit = 10) {
  const wanted = words(query).map(word => word.replace(/s$/, ""));
  if (!wanted.length) return [];
  return catalogue.actions
    .map(spec => {
      const name = words(spec.name.replaceAll(".", " ")).map(word => word.replace(/s$/, ""));
      const title = words(spec.title ?? "").map(word => word.replace(/s$/, ""));
      const description = words(spec.description ?? "").map(word => word.replace(/s$/, ""));
      const score = wanted.reduce((sum, word) => sum + (name.includes(word) ? 3 : 0) + (title.includes(word) ? 2 : 0) + (description.includes(word) ? 1 : 0), 0);
      return { spec, score };
    })
    .filter(hit => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.spec.name.localeCompare(b.spec.name))
    .slice(0, Math.max(1, Math.min(25, limit)))
    .map(({ spec }) => ({ action: spec.name, title: spec.title, description: spec.description, changes: !!spec.mutates, ...(spec.destructive ? { destructive: true } : {}), params: withDefaultWorkspace(spec.params) }));
}
