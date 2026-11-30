import { commandRegistry, type CommandRegistry, type CommandSpec } from "./registry";
import { normalizeBinding } from "./keys";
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
