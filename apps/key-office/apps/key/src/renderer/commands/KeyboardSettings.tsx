import { bridge } from "../library-api";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { commandRegistry, type CommandRegistry, type CommandSpec, type Platform } from "./registry";
import { currentPlatform, displayBinding, normalizeBinding, type KeyPress } from "./keys";
import { effectiveKeys, keymapConflicts, parseKeymap, remap, unknownCommands } from "./keymap";
import type { KeyboardSettings as Preferences } from "../../shared/keyboard-settings";
import "./keyboard.css";
export function bindingFromPress(event: KeyPress): string | undefined {
  if (["Meta", "Control", "Alt", "Shift", "Dead", "Process", "Unidentified"].includes(event.key)) return;
  const codeKeys: Record<string, string> = { Comma: ",", Period: ".", Slash: "/", Backslash: "\\", BracketLeft: "[", BracketRight: "]", Equal: "=", Minus: "-", Semicolon: ";", Quote: "'", Backquote: "`" };
  const base = event.code?.startsWith("Key") ? event.code.slice(3) : event.code?.startsWith("Digit") ? event.code.slice(5) : codeKeys[event.code ?? ""];
  const physical = event.altKey || (event.shiftKey && (codeKeys[event.code ?? ""] || event.code?.startsWith("Digit"))) ? base : undefined;
  const key = event.key === " " ? "Space" : event.key === "+" ? "Plus" : physical ?? event.key;
  try { return normalizeBinding([event.metaKey && "Meta", event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", key].filter(Boolean).join("+")); }
  catch { return; }
}
export function shortcutRows(commands: readonly CommandSpec[], query: string, prefs: Preferences, platform: Platform) {
  const words = query.toLowerCase().trim().split(/\s+/);
  return commands.filter(command => words.every(word => `${command.id} ${command.title} ${command.category} ${effectiveKeys(command, prefs.keymap, platform).map(k => displayBinding(k, platform)).join(" ")}`.toLowerCase().includes(word)));
}
/** S11: the matching commands in two groups, those with a key (defaults included) and those
 *  without, each by category then title. `placed` pins a command to the group it was in when
 *  the search last changed, so a row that gets or loses its key stays where it is. */
export function shortcutGroups(commands: readonly CommandSpec[], query: string, prefs: Preferences, platform: Platform, placed?: ReadonlyMap<string, boolean>) {
  const hasKey = (command: CommandSpec) => placed?.get(command.id) ?? effectiveKeys(command, prefs.keymap, platform).length > 0;
  const order = (a: CommandSpec, b: CommandSpec) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title);
  const rows = shortcutRows(commands, query, prefs, platform);
  return { assigned: rows.filter(hasKey).sort(order), unassigned: rows.filter((c) => !hasKey(c)).sort(order) };
}
function ShortcutRow({ spec, prefs, platform, onChange }: { spec: CommandSpec; prefs: Preferences; platform: Platform; onChange: (prefs: Preferences) => void }) {
  const [recording, setRecording] = useState(false);
  useEffect(() => {
    if (!recording) return;
    bridge()?.keyboardRecording?.(true);
    return () => bridge()?.keyboardRecording?.(false);
  }, [recording]);
  const keys = effectiveKeys(spec, prefs.keymap, platform);
  return <div className="kx-keyboard-row" data-shortcut-command-id={spec.id}>
    <div><strong>{spec.title}</strong><small>{spec.category}</small></div>
    <button className="kx-keyboard-binding" aria-label={`Remap ${spec.title}`} aria-pressed={recording}
      onClick={() => setRecording(!recording)} onBlur={() => setRecording(false)}
      onKeyDown={event => {
        if (!recording || event.key === "Tab" || event.nativeEvent.isComposing) return;
        event.preventDefault(); event.stopPropagation();
        if (event.key === "Escape") { setRecording(false); return; }
        const binding = bindingFromPress(event);
        if (binding) { onChange({ ...prefs, keymap: remap(prefs.keymap, spec.id, [binding]) }); setRecording(false); }
      }}>
      {recording ? "Press keys…" : keys.length ? keys.map(k => displayBinding(k, platform)).join(" / ") : "Unassigned"}
    </button>
    <button aria-label={`Disable ${spec.title}`} disabled={!keys.length} onClick={() => onChange({ ...prefs, keymap: remap(prefs.keymap, spec.id, []) })}>Clear</button>
    <button aria-label={`Reset ${spec.title}`} disabled={!Object.hasOwn(prefs.keymap, spec.id)} onClick={() => onChange({ ...prefs, keymap: remap(prefs.keymap, spec.id, undefined) })}>Reset</button>
  </div>;
}
export default function KeyboardSettings({ keyboard = { keymap: {}, vim: false }, onChange, registry = commandRegistry, platform = currentPlatform() }: {
  keyboard?: Preferences; onChange: (prefs: Preferences) => void; registry?: CommandRegistry; platform?: Platform;
}) {
  useSyncExternalStore(registry.subscribe, registry.snapshot, registry.snapshot);
  const [query, setQuery] = useState(""), [json, setJson] = useState<string>(), [errors, setErrors] = useState<string[]>([]);
  const commands = registry.list(), conflicts = keymapConflicts(commands, keyboard.keymap, platform);
  const unknown = unknownCommands(commands, keyboard.keymap);
  const title = (id: string) => registry.get(id)?.title ?? id;
  // Which group each command sat in when the search last changed (S11).
  const placedRef = useRef<{ query: string; placed: Map<string, boolean> } | undefined>(undefined);
  if (placedRef.current?.query !== query) placedRef.current = { query, placed: new Map(commands.map((c) => [c.id, effectiveKeys(c, keyboard.keymap, platform).length > 0])) };
  const groups = shortcutGroups(commands, query, keyboard, platform, placedRef.current.placed);
  const row = (spec: CommandSpec) => <ShortcutRow key={spec.id} spec={spec} prefs={keyboard} platform={platform} onChange={onChange} />;
  return <section className="kx-keyboard-settings" aria-label="Keyboard shortcuts">
    <p>Choose a shortcut to record new keys. Escape cancels. Clear removes a binding; Reset restores its default.</p>
    <label className="kx-keyboard-vim"><input type="checkbox" checked={keyboard.vim} onChange={event => onChange({ ...keyboard, vim: event.target.checked })} />Use Vim navigation</label>
    <p className="kx-keyboard-help">In supported views: j/k move, gg/G go to the ends, / searches and : opens commands. Text editing keeps its own keymap.</p>
    <div className="kx-keyboard-tools"><input type="search" aria-label="Search shortcuts" placeholder="Search actions, categories or keys" value={query} onChange={event => setQuery(event.target.value)} />
      <button onClick={() => onChange({ ...keyboard, keymap: {} })} disabled={!Object.keys(keyboard.keymap).length}>Reset all shortcuts</button></div>
    {!!conflicts.length && <div role="status" className="kx-keyboard-conflicts"><strong>Conflicting shortcuts</strong><p>These actions share keys in the same context. Assign different keys to use them.</p><ul>{conflicts.map(c => <li key={`${c.keys}:${c.first}:${c.second}`}><kbd>{displayBinding(c.keys, platform)}</kbd> — {title(c.first)} and {title(c.second)}</li>)}</ul></div>}
    {!!groups.assigned.length && <section className="kx-keyboard-group" aria-labelledby="kx-keyboard-assigned"><h3 id="kx-keyboard-assigned">Assigned</h3><div className="kx-keyboard-list">{groups.assigned.map(row)}</div></section>}
    {!!groups.unassigned.length && <section className="kx-keyboard-group" aria-labelledby="kx-keyboard-unassigned"><h3 id="kx-keyboard-unassigned">Not assigned</h3><div className="kx-keyboard-list">{groups.unassigned.map(row)}</div></section>}
    {!groups.assigned.length && !groups.unassigned.length && <p role="status">No matching commands.</p>}
    <details><summary onClick={event => { if (!(event.currentTarget.parentElement as HTMLDetailsElement).open) { setJson(JSON.stringify(keyboard.keymap, null, 2)); setErrors([]); } }}>Edit JSON keymap</summary>
      <p>Map command ids to arrays of keys, such as <code>{'{"search": ["Mod+Shift+f"]}'}</code>. An empty array disables shortcuts. Remove an entry to restore defaults.</p>
      <textarea aria-label="JSON keymap" spellCheck={false} value={json ?? JSON.stringify(keyboard.keymap, null, 2)} onChange={event => setJson(event.target.value)} />
      <button onClick={() => { const parsed = parseKeymap(json ?? JSON.stringify(keyboard.keymap)); setErrors(parsed.errors); if (!parsed.errors.length) onChange({ ...keyboard, keymap: parsed.keymap }); }}>Apply keymap</button>
      {!!errors.length && <ul role="alert">{errors.map((error, i) => <li key={i}>{error}</li>)}</ul>}
      {!!unknown.length && <p>Preserved commands from other views: {unknown.join(", ")}</p>}
    </details>
  </section>;
}
