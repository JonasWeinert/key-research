/** UI-only contracts. Store/document logic and their schemas remain in Rust. */
import { ActionRunError, type ActionReply, type ActionSpec } from "./actions";

export interface UiView { viewId: string; kind: string; title: string; workspaceId: string | null; item?: { kind: string; id: string } }
export interface UiWindow {
  /** Electron's numeric id; distinct from the shell's private persistence id. */
  windowId: number;
  workspaceId: string;
  focused: boolean;
  groups: { groupId: string; tabIds: string[]; activeTabId: string | null; size?: number }[];
  tabs: { tabId: string; groupId: string; title: string; pinned?: boolean; views: UiView[] }[];
  activeGroupId?: string;
  activeTabId: string | null;
  activeViewId: string | null;
}
export interface UiSelection { kind: string; ids: string[]; range?: { from: number; to: number; text: string } }
export interface RendererUiContext {
  focus: { viewId: string | null; role: string | null; label: string | null };
  views: { viewId: string; workspaceId: string; visible: boolean; selection: UiSelection | null; capabilities: ("selection" | "reveal")[] }[];
}
export interface UiContext { windows: UiWindow[]; renderer?: RendererUiContext }
export type UiOpenContent =
  | { section: "sources" | "records" | "highlights" | "search" | "inbox" | "databases"; projectId?: string }
  | { section: "note"; noteId: string; title?: string }
  | { section: "canvas"; canvasId: string; title?: string }
  | { section: "record"; recordId: string };
export type UiRevealAnchor =
  | { kind: "pdf"; page: number; top?: number; annotationId?: string; text?: string }
  | { kind: "text"; text: string }
  | { kind: "heading"; anchor: string };
export interface UiActionParams {
  "ui.context": { windowId?: number };
  "ui.tab.open": { windowId: number; workspaceId: string; groupId: string; content: UiOpenContent };
  "ui.tab.activate": { windowId: number; tabId: string };
  "ui.tab.close": { windowId: number; tabId: string };
  "ui.tab.move": { windowId: number; tabId: string; groupId: string; index?: number };
  "ui.tab.split": { windowId: number; tabId: string; groupId: string; side: "left" | "right" };
  "ui.tab.splitRight": { windowId: number; tabId: string };
  "ui.tab.reorder": { windowId: number; tabId: string; index: number };
  "ui.tab.pin": { windowId: number; tabId: string; pinned: boolean };
  "ui.group.focus": { windowId: number; groupId: string; keyboard?: boolean };
  "ui.group.resize": { windowId: number; groupIds: string[]; sizes: number[]; done: boolean };
  "ui.group.equalize": { windowId: number };
  "ui.pane.history": { windowId: number; viewId: string; step: -1 | 1 };
  "ui.pane.focus": { windowId: number; viewId: string };
  "ui.selection.set": { windowId: number; viewId: string; ids: string[] };
  "ui.reveal": { windowId: number; viewId: string; anchor: UiRevealAnchor };
}
export type UiActionName = keyof UiActionParams;
export interface RendererActionRequest { requestId: string; action: string; params: Record<string, unknown> }
export interface RendererActionBridge {
  onActionRequest(callback: (request: RendererActionRequest) => void): () => void;
  actionResult(requestId: string, reply: ActionReply): void;
}

interface Schema {
  type?: "object" | "array" | "string" | "integer" | "number" | "null";
  properties?: Record<string, Schema>; required?: readonly string[]; additionalProperties?: false;
  items?: Schema; enum?: readonly unknown[]; oneOf?: Schema[]; anyOf?: Schema[];
  minimum?: number; maximum?: number; maxItems?: number; uniqueItems?: boolean;
  pattern?: string; maxLength?: number;
}
const object = (properties: Record<string, Schema>, required = Object.keys(properties)): Schema => ({ type: "object", properties, required, additionalProperties: false });
const id: Schema = { type: "string", pattern: "\\S", maxLength: 4096 };
const text: Schema = { type: "string" };
const nullableId: Schema = { anyOf: [id, { type: "null" }] };
const windowId: Schema = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const ids: Schema = { type: "array", items: id, uniqueItems: true };
const inputIds: Schema = { ...ids, maxItems: 10_000 };
const array = (items: Schema): Schema => ({ type: "array", items });
const literal = (...values: string[]): Schema => ({ type: "string", enum: values });
const view = object({ viewId: id, kind: text, title: text, workspaceId: nullableId, item: object({ kind: id, id }) }, ["viewId", "kind", "title", "workspaceId"]);
const windowState = object({ windowId, workspaceId: id, focused: { enum: [true, false] }, groups: array(object({ groupId: id, tabIds: array(id), activeTabId: nullableId, size: { type: "number" } }, ["groupId", "tabIds", "activeTabId"])), tabs: array(object({ tabId: id, groupId: id, title: text, pinned: { enum: [true, false] }, views: array(view) }, ["tabId", "groupId", "title", "views"])), activeGroupId: id, activeTabId: nullableId, activeViewId: nullableId }, ["windowId", "workspaceId", "focused", "groups", "tabs", "activeTabId", "activeViewId"]);
export const rendererUiContextSchema = object({
  focus: object({ viewId: nullableId, role: { anyOf: [text, { type: "null" }] }, label: { anyOf: [text, { type: "null" }] } }),
  views: array(object({ viewId: id, workspaceId: id, visible: { enum: [true, false] }, selection: { anyOf: [object({ kind: id, ids, range: object({ from: { type: "integer", minimum: 0 }, to: { type: "integer", minimum: 0 }, text }) }, ["kind", "ids"]), { type: "null" }] }, capabilities: array(literal("selection", "reveal")) })),
});
const specs: { [K in UiActionName]: { title: string; description: string; params: Schema; result: Schema; target: "main" | "renderer" } } = {
  "ui.context": { title: "Inspect UI context", description: "Lists all live workspace windows, groups, tabs and panes. With windowId, also reads that shell's real DOM focus and registered view selections. Omitting windowId never infers the focused window.", params: object({ windowId }, []), result: object({ windows: array(windowState), renderer: rendererUiContextSchema }, ["windows"]), target: "main" },
  "ui.tab.open": { title: "Open a tab", description: "Opens library, note, canvas or workspace-record content in the named window and group. Existing content in another window is refused. Returns the owning tab and view ids.", params: object({ windowId, workspaceId: id, groupId: id, content: { oneOf: [
    object({ section: literal("sources", "records", "highlights", "search", "inbox", "databases"), projectId: id }, ["section"]),
    object({ section: literal("note"), noteId: id, title: text }, ["section", "noteId"]),
    object({ section: literal("canvas"), canvasId: id, title: text }, ["section", "canvasId"]),
    object({ section: literal("record"), recordId: id }),
  ] } }), result: object({ tabId: id, viewId: id }), target: "main" },
  "ui.tab.activate": { title: "Activate a tab", description: "Activates a tab belonging to the named window. Never falls back to the focused tab.", params: object({ windowId, tabId: id }), result: windowState, target: "main" },
  "ui.tab.close": { title: "Close a tab", description: "Closes the named window's tab through its existing save/unsaved-change checks. Returns whether the user allowed it to close.", params: object({ windowId, tabId: id }), result: object({ closed: { enum: [true, false] } }), target: "main" },
  "ui.tab.move": { title: "Move a tab", description: "Moves the named tab to an explicit group in the same window, activating it there. An optional index reorders it among pinned or unpinned peers through the existing tab model.", params: object({ windowId, tabId: id, groupId: id, index: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER } }, ["windowId", "tabId", "groupId"]), result: windowState, target: "main" },
  "ui.tab.split": { title: "Split a tab into a group", description: "Uses the existing drag split on the left or right of the named group. A lone tab cannot split its own group; the six-group limit is retained. Does not create a launcher.", params: object({ windowId, tabId: id, groupId: id, side: literal("left", "right") }), result: windowState, target: "main" },
  "ui.tab.splitRight": { title: "Split right", description: "Uses the existing Split Right control for the named tab. A group's only tab stays and a Home launcher opens to its right; with multiple tabs the named tab moves. The six-group limit is retained.", params: object({ windowId, tabId: id }), result: windowState, target: "main" },
  "ui.tab.reorder": { title: "Reorder a tab", description: "Reorders the named tab within its own group, retaining pinned boundaries and the existing active tab. Signed indices are clamped by the existing tab model.", params: object({ windowId, tabId: id, index: { type: "integer", minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER } }), result: windowState, target: "main" },
  "ui.tab.pin": { title: "Set tab pin", description: "Pins or unpins the named tab through the existing shell persistence path. Pin state is explicit; no toggle or focus fallback.", params: object({ windowId, tabId: id, pinned: { enum: [true, false] } }), result: windowState, target: "main" },
  "ui.group.focus": { title: "Focus an editor group", description: "Focuses an explicitly named group through the existing shell layout. keyboard true also transfers native content focus; false or omitted retains the mouse path.", params: object({ windowId, groupId: id, keyboard: { enum: [true, false] } }, ["windowId", "groupId"]), result: windowState, target: "main" },
  "ui.group.resize": { title: "Resize editor groups", description: "Sets shares for the complete, ordered groupIds of the named window. Stale order is refused. Existing normalization retains nonpositive shares; done false places views without final persistence, done true also publishes and saves tabs.", params: object({ windowId, groupIds: { ...ids, maxItems: 6 }, sizes: { type: "array", items: { type: "number" }, maxItems: 6 }, done: { enum: [true, false] } }), result: windowState, target: "main" },
  "ui.group.equalize": { title: "Equalize editor groups", description: "Gives every group of the named window an equal share through the existing shell layout and persistence path.", params: object({ windowId }), result: windowState, target: "main" },
  "ui.pane.history": { title: "Navigate pane history", description: "Steps back (-1) or forward (1) in a named visible pane. Retains the shell's dirty/no-entry guards and native web history. An entry already open elsewhere is focused there, as in the existing Back/Forward controls. Web navigation is requested, not awaited.", params: object({ windowId, viewId: id, step: { type: "integer", enum: [-1, 1] } }), result: windowState, target: "main" },
  "ui.pane.focus": { title: "Focus a pane", description: "Activates and focuses the named tab view or docked panel within the named window.", params: object({ windowId, viewId: id }), result: windowState, target: "main" },
  "ui.selection.set": { title: "Select rows", description: "Replaces the named view's row selection with explicit ids (empty clears it). Unloaded/filtered ids and hidden views are refused. Initially supported by library source lists; ui.context reports each mounted adapter.", params: object({ windowId, viewId: id, ids: inputIds }), result: object({ kind: id, ids }), target: "renderer" },
  "ui.reveal": { title: "Reveal an anchor", description: "Reveals an explicit anchor in the named pane: PDF pages are zero-based and queue through the existing reader-focus path; note text or heading anchors return whether they were found. Does not open a different pane.", params: object({ windowId, viewId: id, anchor: { oneOf: [
    object({ kind: literal("pdf"), page: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, top: { type: "number", minimum: 0, maximum: 1 }, annotationId: id, text: { ...id, maxLength: 4000 } }, ["kind", "page"]),
    object({ kind: literal("text"), text: { ...id, maxLength: 4000 } }),
    object({ kind: literal("heading"), anchor: { ...id, pattern: "^heading:.+" } }),
  ] } }), result: { oneOf: [object({ queued: { enum: [true] } }), object({ found: { enum: [true, false] } })] }, target: "renderer" },
};

/** The small schema vocabulary above is validated from the published schema itself. */
function check(schema: Schema, value: unknown, path: string): void {
  const bad = (message: string): never => { throw Error(`${path} ${message}`); };
  for (const union of [schema.oneOf, schema.anyOf]) if (union) {
    const matches = union.filter(branch => { try { check(branch, value, path); return true; } catch { return false; } }).length;
    if (matches < 1 || (union === schema.oneOf && matches !== 1)) bad("does not match its schema");
  }
  if (schema.enum && !schema.enum.includes(value)) bad("has an unsupported value");
  if (schema.type === "null" && value !== null) bad("must be null");
  if (schema.type === "string") {
    if (typeof value !== "string") bad("must be a string");
    const string = value as string;
    if (schema.pattern && !new RegExp(schema.pattern).test(string)) bad("must name a nonempty value in the required format");
    if (schema.maxLength !== undefined && [...string].length > schema.maxLength) bad("is too long");
  }
  if (schema.type === "integer" || schema.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value) || (schema.type === "integer" && !Number.isSafeInteger(value))) bad(`must be a finite ${schema.type}`);
    if (schema.minimum !== undefined && (value as number) < schema.minimum) bad(`must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && (value as number) > schema.maximum) bad(`must be at most ${schema.maximum}`);
  }
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) bad("must be a JSON object");
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!Object.hasOwn(record, key)) bad(`requires ${key}`);
    for (const [key, child] of Object.entries(record)) {
      if (!Object.hasOwn(schema.properties ?? {}, key)) bad(`does not accept ${key}`);
      check(schema.properties![key], child, `${path}.${key}`);
    }
  }
  if (schema.type === "array") {
    if (!Array.isArray(value)) bad("must be an array");
    const values = value as unknown[];
    if (schema.maxItems !== undefined && values.length > schema.maxItems) bad("has too many items");
    if (schema.uniqueItems && new Set(values).size !== values.length) bad("must have unique items");
    for (let index = 0; index < values.length; index++) check(schema.items!, values[index], `${path}[${index}]`);
  }
}
export function uiActionSpecs(): ActionSpec[] {
  return Object.entries(specs).map(([name, spec]) => structuredClone({ ...spec, params: spec.params as Record<string, unknown>, result: spec.result as Record<string, unknown>, name, kinds: [], contexts: ["workspace"], mutates: name !== "ui.context" }));
}
export function validateUiAction<K extends UiActionName>(name: K, params: unknown): UiActionParams[K] {
  const spec = Object.hasOwn(specs, name) ? specs[name] : undefined;
  if (!spec) throw new ActionRunError({ action: name, code: "unknown_action", message: "No such UI action" });
  try { check(spec.params, params, "params"); }
  catch (error) { throw new ActionRunError({ action: name, code: "invalid_params", message: (error as Error).message }); }
  return structuredClone(params) as UiActionParams[K];
}
export function validateUiResult(name: UiActionName, result: unknown): unknown {
  try { check(specs[name].result, result, "result"); }
  catch (error) { throw new ActionRunError({ action: name, code: "execution_failed", message: (error as Error).message }); }
  return structuredClone(result);
}
