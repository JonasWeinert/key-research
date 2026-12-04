/** Tests and the database specimen only: serve typed `database.*` actions from an
 * in-memory host that answers the existing `store_database_*` commands. Every call is
 * checked against the schema the app checks it with (the databases package's manifest, and
 * crates/key-actions/fixtures/desktop.json for the kernel's residency action), so a control
 * sending a field the catalogue refuses fails here as it would in the app. */
import desktop from "../../../../../../crates/key-actions/fixtures/desktop.json";
import databases from "../../../../../../plugins/org.key.databases/manifest.json";
import type { ActionTransportOptions } from "../shared/actions";
import type { Invoke } from "./library-api";

type Schema = Record<string, unknown>;
type Spec = { name: string; params: Schema };
const specs = new Map([...(desktop as { actions: Spec[] }).actions, ...((databases as unknown as { contributes: { actions: Spec[] } }).contributes.actions)].map(spec => [spec.name, spec.params]));

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}
function problem(schema: Schema, value: unknown, path: string): string | undefined {
  if (schema.oneOf) {
    const matches = (schema.oneOf as Schema[]).filter(option => !problem(option, value, path));
    return matches.length === 1 ? undefined : `${path}: matches ${matches.length} of the allowed shapes`;
  }
  if (schema.type) {
    const types = ([] as string[]).concat(schema.type as string | string[]);
    const actual = typeOf(value);
    if (!types.includes(actual) && !(actual === "integer" && types.includes("number"))) return `${path}: expected ${types.join(" or ")}, got ${actual}`;
  }
  if ("const" in schema && value !== schema.const) return `${path}: expected ${String(schema.const)}`;
  if (schema.enum && !(schema.enum as unknown[]).includes(value)) return `${path}: not one of ${(schema.enum as unknown[]).join(", ")}`;
  if (typeof schema.minimum === "number" && typeof value === "number" && value < schema.minimum) return `${path}: below ${schema.minimum}`;
  if (typeof schema.pattern === "string" && typeof value === "string" && !new RegExp(schema.pattern).test(value)) return `${path}: does not match ${schema.pattern}`;
  if (schema.not && !problem(schema.not as Schema, value, path)) return `${path}: is not allowed`;
  if (Array.isArray(value) && schema.items) {
    for (const [index, item] of value.entries()) { const found = problem(schema.items as Schema, item, `${path}[${index}]`); if (found) return found; }
  }
  if (typeOf(value) === "object") {
    const object = value as Record<string, unknown>, properties = (schema.properties ?? {}) as Record<string, Schema>;
    for (const key of (schema.required ?? []) as string[]) if (!(key in object)) return `${path}.${key}: required`;
    for (const [key, item] of Object.entries(object)) {
      if (key in properties) { const found = problem(properties[key], item, `${path}.${key}`); if (found) return found; }
      else if (schema.additionalProperties === false) return `${path}.${key}: not allowed`;
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object") { const found = problem(schema.additionalProperties as Schema, item, `${path}.${key}`); if (found) return found; }
    }
  }
  return undefined;
}

/** The existing command a database action routes to (the Rust tests pin this naming). */
const RENAMED: Record<string, string> = { "database.formula.check": "formulaCheck", "database.formula.previewRows": "formulaPreview", "database.cell.linkMatching": "linkMatching", "scheduler.residency.set": "residency" };
/** Whether an action is one the database store commands serve. */
export const isDatabaseAction = (name: string) => name === "library.item.view" || name in RENAMED || (name.startsWith("database.") && !name.startsWith("database.formula."));
export function databaseActionCommand(name: string): string {
  if (name === "library.item.view") return "store_item_view";
  return `store_database_${(RENAMED[name] ?? name.slice("database.".length)).replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)}`;
}

export type ActionCall = { name: string; params: Record<string, unknown>; options?: ActionTransportOptions };
type Action = <T>(name: string, params: Record<string, unknown>, options?: ActionTransportOptions) => Promise<T>;

/** An action runner over a legacy-shaped host: validated, JSON-cloned like IPC, recorded. */
export function databaseActionRunner(invoke: Invoke, calls: ActionCall[] = [], fallback?: Action): Action {
  return async <T,>(name: string, params: Record<string, unknown>, options?: ActionTransportOptions): Promise<T> => {
    if (!isDatabaseAction(name)) {
      if (fallback) return fallback<T>(name, params, options);
      throw Error(`No test route for ${name}`);
    }
    const schema = specs.get(name);
    if (!schema) throw Error(`Unknown action ${name}`);
    const sent = JSON.parse(JSON.stringify(params)) as Record<string, unknown>;
    const invalid = problem(schema, sent, name);
    if (invalid) throw Error(`Invalid params: ${invalid}`);
    calls.push({ name, params: sent, ...(options ? { options } : {}) });
    const { workspaceId, ...args } = sent;
    return invoke<T>(databaseActionCommand(name), options?.priority ? { ...args, $priority: options.priority } : args, workspaceId as string);
  };
}

const ours = new WeakSet<object>();
let current: Invoke = async () => { throw Error("No database test host"); };
const wrapped = new WeakMap<Invoke, Invoke>();
/** Route `bridge().action` to this host, and refuse its legacy database commands: the
 * returned invoke is what the controls get. Other actions keep any existing route. */
export function withDatabaseActions<T extends Invoke>(invoke: T, calls?: ActionCall[]): T {
  current = invoke;
  const key = ((globalThis as unknown as { window?: { key?: Record<string, unknown> } }).window ??= {} as never) as { key?: Record<string, unknown> };
  const previous = key.key?.action as Action | undefined;
  const fallback = previous && !ours.has(previous) ? previous : (key.key?.fallbackAction as Action | undefined);
  const action: Action = (name, params, options) => databaseActionRunner(current, calls, fallback)(name, params, options);
  ours.add(action);
  key.key = { ...key.key, action, fallbackAction: fallback };
  // The same host always gets the same refusing invoke, so identity checks still hold.
  if (!wrapped.has(invoke)) wrapped.set(invoke, (async (command: string, args?: Record<string, unknown>, workspaceId?: string) => {
    if (command.startsWith("store_database_")) throw Error(`Legacy ${command} refused: database controls use library.database actions`);
    return invoke(command, args, workspaceId);
  }) as Invoke);
  return wrapped.get(invoke) as T;
}
