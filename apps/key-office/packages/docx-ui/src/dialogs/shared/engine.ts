// Reading engine state from dialogs and running the commands they end with.
import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorController } from "../../state/editor";

/** Runs the host's generic `query`: host-provided names ("para.state", "styles.get", "bookmarks.list",
 * "page.setup", "fields.list", "doc.props", "session.props") or any pure engine command id run read-only. */
export async function query<T = unknown>(editor: EditorController, name: string, params?: unknown): Promise<T> {
  return (await editor.client.run("query", { doc: editor.state.doc, name, params })) as T;
}

/** Runs commands in order, stopping at the first that fails. */
export async function runAll(editor: EditorController, commands: [string, unknown?][]): Promise<void> {
  for (const [id, params] of commands) await editor.run(id, params);
}

/** Runs a dialog's commands as one undo step, all or nothing (`cmd.runSteps`); one command runs plainly. Falls back
 * to running them in order when the host lacks `cmd.runSteps`. Returns each command's value. */
export async function runSteps(editor: EditorController, commands: [string, unknown?][]): Promise<unknown[]> {
  if (commands.length === 0) return [];
  if (commands.length === 1) return [await editor.run(commands[0][0], commands[0][1])];
  if (!noSteps) {
    try {
      const r = await editor.client.run("cmd.runSteps", { doc: editor.state.doc, commands: commands.map(([id, params]) => ({ id, params })) });
      editor.apply(r.patch);
      return r.values;
    } catch (e) {
      if (!/unknown (host )?command|cmd\.runSteps/i.test(errorText(e))) throw e;
      noSteps = true;
    }
  }
  const values: unknown[] = [];
  for (const [id, params] of commands) values.push(await editor.run(id, params));
  return values;
}
let noSteps = false;

export interface Loaded<T> {
  data?: T;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/** Loads once (and on `reload`): `useLoad(() => query(editor, "format.state"), [])`. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): Loaded<T> {
  const [state, setState] = useState<{ data?: T; error: string | null; loading: boolean }>({ error: null, loading: true });
  const [tick, setTick] = useState(0);
  const fn = useRef(load);
  fn.current = load;
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    fn.current().then(
      (data) => live && setState({ data, error: null, loading: false }),
      (e: unknown) => live && setState({ data: undefined, error: errorText(e), loading: false }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

/** `useLoad` of a query. */
export function useQuery<T = unknown>(editor: EditorController, name: string, params?: unknown): Loaded<T> {
  const key = JSON.stringify(params ?? null);
  return useLoad(() => query<T>(editor, name, params), [name, key]);
}

export function errorText(e: unknown): string {
  const s = e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e);
  return s.replace(/^Error: /, "");
}

/** Only the entries of `now` that differ from `start` (dialogs send what the user changed). */
export function changed<T extends Record<string, unknown>>(now: T, start: Partial<T>): Partial<T> {
  const out: Partial<T> = {};
  for (const k of Object.keys(now) as (keyof T)[]) if (JSON.stringify(now[k]) !== JSON.stringify(start[k])) out[k] = now[k];
  return out;
}

/** A value from loose engine JSON. */
export const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : d);
export const num = (v: unknown, d: number | null = null): number | null => (typeof v === "number" && Number.isFinite(v) ? v : d);
export const bool = (v: unknown, d = false): boolean => (typeof v === "boolean" ? v : d);
export const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
