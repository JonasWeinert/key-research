/** D2's renderer-only command catalogue. Domain operations stay behind run callbacks. */
import type { Keybinding } from "@key/plugin-api";
import { accepts, fromEqualities } from "../contributions/when.ts";
export type CommandContext = Readonly<Record<string, string | boolean | undefined>>;
export type When = Readonly<Record<string, string | boolean>>;
export type Platform = "mac" | "windows" | "linux";
export interface CommandSpec {
  id: string;
  title: string;
  category: string;
  keys?: Partial<Record<Platform, readonly string[]>>;
  when?: When;
  enabled?: (context: CommandContext) => boolean;
  run: (context: CommandContext) => void | Promise<unknown>;
  /** Explicit opt-in to shortcuts while a text field or modal owns focus. */
  allowInInput?: boolean;
  allowInModal?: boolean;
  repeat?: boolean;
  /** Suppress a former editor shortcut when a user has remapped or disabled it. */
  ownsDefaultKeys?: boolean;
  keywords?: string;
  icon?: string;
}
export type CommandMetadata = Omit<CommandSpec, "run" | "enabled">;
/** A command's `when` object is the `&&` of equalities (`When::from_equalities`); it is
 *  evaluated with every other contribution's condition, in contributions/when.ts. */
export const matchesContext = (when: When = {}, context: CommandContext) => accepts(fromEqualities(when), context);
/** A command as the key-plugin-api `Keybinding` contributions its default keys make. */
export const keybindingsOf = (spec: Pick<CommandSpec, "id" | "keys" | "when">): Keybinding[] =>
  (spec.keys?.mac ?? []).map((mac, i) => ({ action: spec.id, mac, other: spec.keys?.windows?.[i] ?? spec.keys?.linux?.[i] ?? null, when: spec.when && Object.keys(spec.when).length ? fromEqualities(spec.when) : null }));
export const contextsOverlap = (a: When = {}, b: When = {}) =>
  Object.keys(a).every(key => !(key in b) || a[key] === b[key]);

export class CommandRegistry {
  private entries = new Map<string, CommandSpec>();
  private listeners = new Set<() => void>();
  private revision = 0;
  snapshot = () => this.revision;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private changed() { this.revision++; this.listeners.forEach(fn => fn()); }
  register(spec: CommandSpec): () => void {
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]*$/.test(spec.id) || !spec.title.trim() || !spec.category.trim())
      throw new Error("A command needs an id, title and category");
    if (this.entries.has(spec.id)) throw new Error(`Command already registered: ${spec.id}`);
    // Own metadata, so a caller cannot silently alter bindings/contexts behind subscriptions.
    const entry = { ...spec, when: spec.when && { ...spec.when }, keys: spec.keys && Object.fromEntries(Object.entries(spec.keys).map(([p, keys]) => [p, [...keys]])) };
    this.entries.set(spec.id, entry);
    this.changed();
    return () => {
      if (this.entries.get(spec.id) !== entry) return;
      this.entries.delete(spec.id);
      this.changed();
    };
  }
  get(id: string) { return this.entries.get(id); }
  list(): readonly CommandSpec[] { return [...this.entries.values()]; }
  metadata(): CommandMetadata[] { return this.list().map(({ run: _run, enabled: _enabled, ...meta }) => meta); }
  available(id: string, context: CommandContext): boolean {
    const entry = this.entries.get(id);
    return !!entry && matchesContext(entry.when, context) && (entry.enabled?.(context) ?? true);
  }
  async execute(id: string, context: CommandContext = {}): Promise<boolean> {
    if (!this.available(id, context)) return false;
    await this.entries.get(id)!.run(context);
    return true;
  }
}
export const commandRegistry = new CommandRegistry();
/** Other Wave A streams register with this shape; dispose on view unmount. */
export const registerCommand = (spec: CommandSpec) => commandRegistry.register(spec);
