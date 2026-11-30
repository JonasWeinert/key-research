import { effectiveKeys, type Keymap } from "./keymap";
import { matchesBinding, type KeyPress } from "./keys";
import { type CommandContext, CommandRegistry, type Platform } from "./registry";
export interface DispatchState {
  context: CommandContext;
  editable?: boolean;
  modal?: boolean;
}
export type ShortcutEvent = KeyPress & { isComposing?: boolean; keyCode?: number; repeat?: boolean; defaultPrevented?: boolean; getModifierState?: (key: string) => boolean };
export function shortcutCandidates(registry: CommandRegistry, keymap: Keymap, platform: Platform, event: ShortcutEvent, state: DispatchState): string[] {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.getModifierState?.("AltGraph")) return [];
  return registry.list().filter(spec =>
    (!state.editable || spec.allowInInput) && (!state.modal || spec.allowInModal) &&
    (!event.repeat || spec.repeat) && registry.available(spec.id, state.context) &&
    effectiveKeys(spec, keymap, platform).some(keys => matchesBinding(keys, event, platform))
  ).map(spec => spec.id);
}
/** Ambiguity is deliberately inert; Settings explains how to resolve the conflict. */
export function dispatchShortcut(registry: CommandRegistry, keymap: Keymap, platform: Platform, event: ShortcutEvent, state: DispatchState, error: (error: unknown) => void): boolean {
  const candidates = shortcutCandidates(registry, keymap, platform, event, state);
  if (!candidates.length && !event.isComposing && !event.defaultPrevented && event.keyCode !== 229 && !event.getModifierState?.("AltGraph")) {
    // Editor-local keymaps must not resurrect a disabled/reassigned default binding.
    return registry.list().some(spec => spec.ownsDefaultKeys && Object.hasOwn(keymap, spec.id) &&
      (!state.editable || spec.allowInInput) && (!state.modal || spec.allowInModal) && registry.available(spec.id, state.context) &&
      (spec.keys?.[platform] ?? []).some(keys => matchesBinding(keys, event, platform)));
  }
  if (candidates.length !== 1) return false;
  void registry.execute(candidates[0], state.context).catch(error);
  return true;
}
export function isEditable(target: EventTarget | null): boolean {
  if (!target || !("closest" in target)) return false;
  const element = target as HTMLElement;
  return !!element.closest("input, textarea, select, [role='textbox'], .ProseMirror, .cm-editor, .monaco-editor") || element.isContentEditable;
}
export function documentState(doc: Document, context: CommandContext = {}): DispatchState {
  return {
    context,
    editable: isEditable(doc.activeElement),
    modal: !!doc.querySelector("[aria-modal='true'], .key-global-drawer, .kx-global-dialog"),
  };
}
export function installShortcuts(doc: Document, registry: CommandRegistry, options: {
  platform: Platform; keymap: () => Keymap; context: () => CommandContext; onError: (error: unknown) => void;
}): () => void {
  const keydown = (event: KeyboardEvent) => {
    const state = documentState(doc, options.context());
    state.editable = isEditable(event.target) || state.editable;
    if (dispatchShortcut(registry, options.keymap(), options.platform, event, state, options.onError)) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  };
  doc.addEventListener("keydown", keydown, true);
  return () => doc.removeEventListener("keydown", keydown, true);
}
