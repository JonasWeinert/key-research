/** D2's renderer-only command catalogue. Domain operations stay behind run callbacks. */
import type { Keybinding } from "@key/plugin-api";
import { accepts, fromEqualities } from "../contributions/when.ts";
import { normalizeBinding } from "./keys.ts";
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

// Editors' commands (the note, DOCX and PPTX editors): shared ids across tabs, run by the last
// focused visible editor. Beside the registry, which every page loads, so a lazily loaded editor
// never imports a module only the shell's entry holds (entry-isolation-plugin.ts).
export interface EditorCommand { id: string; title: string; category: string; shortcut?: string; keys?: CommandSpec["keys"]; run: () => void | Promise<unknown>; enabled?: () => boolean }
interface EditorAdapter { root: HTMLElement; kind: string; commands: Map<string, EditorCommand> }
let active: EditorAdapter | undefined;
const registered = new Map<string, { count: number; dispose: () => void }>();
export const activeEditorKind = () => active?.root.isConnected && !active.root.closest("[inert], [hidden], [aria-hidden='true']") ? active.kind : undefined;
export function engineBindings(shortcut: string): string[] {
  return shortcut.split(/\s+\/\s+/).filter(Boolean).flatMap(binding => {
    try { return [normalizeBinding(binding.replace(/\+\+$/, "+Plus"))]; } catch { return []; }
  });
}
/** Shared ids across tabs; only the last focused visible editor executes a command. */
export function registerEditorCommands(kind: "note" | "docx" | "pptx", root: HTMLElement, commands: EditorCommand[], registry: CommandRegistry = commandRegistry) {
  const adapter: EditorAdapter = { kind, root, commands: new Map(commands.map(command => [command.id, command])) };
  const focus = () => { active = adapter; };
  const leaving = (event: Event) => {
    const target = event.target as HTMLElement | null;
    if (active === adapter && target && !root.contains(target) && !target.closest(".key-global-drawer, [aria-modal='true'], .kx-palette, .ne-popover")) active = undefined;
  };
  root.addEventListener("focusin", focus); root.addEventListener("pointerdown", focus);
  root.ownerDocument.addEventListener("focusin", leaving); root.ownerDocument.addEventListener("pointerdown", leaving);
  const ids: string[] = [];
  for (const command of commands) {
    const id = `${kind}.${command.id}`, key = id;
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]*$/.test(id)) continue;
    const existing = registered.get(key);
    if (existing) { existing.count++; ids.push(key); continue; }
    const keys = engineBindings(command.shortcut ?? "");
    const spec: CommandSpec = {
      id, title: command.title, category: `${kind === "note" ? "Note" : kind === "docx" ? "Document" : "Presentation"} · ${command.category}`,
      keys: command.keys ?? { mac: keys, windows: keys, linux: keys }, when: { editor: kind }, allowInInput: true, ownsDefaultKeys: true,
      enabled: () => activeEditorKind() === kind && !!active?.commands.has(command.id) && (active.commands.get(command.id)?.enabled?.() ?? true),
      run: () => active?.commands.get(command.id)?.run(),
    };
    registered.set(key, { count: 1, dispose: registry.register(spec) }); ids.push(key);
  }
  if (root.contains(root.ownerDocument.activeElement)) focus();
  let disposed = false;
  return () => {
    if (disposed) return; disposed = true;
    root.removeEventListener("focusin", focus); root.removeEventListener("pointerdown", focus);
    root.ownerDocument.removeEventListener("focusin", leaving); root.ownerDocument.removeEventListener("pointerdown", leaving);
    if (active === adapter) active = undefined;
    for (const id of ids) {
      const entry = registered.get(id); if (!entry || --entry.count > 0) continue;
      entry.dispose(); registered.delete(id);
    }
  };
}
