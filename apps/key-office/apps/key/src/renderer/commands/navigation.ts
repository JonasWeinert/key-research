import { isEditable, documentState } from "./dispatcher";
import { VimKeys, type VimIntent } from "./vim";
export interface NavigationAdapter { perform(intent: VimIntent): boolean }
const adapters = new Map<HTMLElement, NavigationAdapter>();
export function registerNavigation(root: HTMLElement, adapter: NavigationAdapter) {
  adapters.set(root, adapter);
  return () => { if (adapters.get(root) === adapter) adapters.delete(root); };
}
export const boundedIndex = (index: number, delta: number, total: number) => total ? Math.max(0, Math.min(total - 1, index + delta)) : -1;
export function adapterAt(target: HTMLElement | null): { root: HTMLElement; adapter: NavigationAdapter } | undefined {
  for (let node = target; node; node = node.parentElement) {
    const adapter = adapters.get(node); if (adapter) return { root: node, adapter };
  }
}
export function installVim(doc: Document, enabled: () => boolean, commands: (id: string) => void) {
  const keys = new VimKeys(); let owner: HTMLElement | undefined;
  const reset = () => { keys.reset(); owner?.removeAttribute("data-vim-mode"); owner = undefined; };
  const down = (event: KeyboardEvent) => {
    if ((event as KeyboardEvent & { navigationIntent?: boolean }).navigationIntent) return;
    if (!enabled() || event.defaultPrevented || isEditable(event.target) || documentState(doc).modal) { reset(); return; }
    const found = adapterAt(event.target as HTMLElement);
    if (!found) { reset(); return; }
    if (found.root !== owner) { reset(); owner = found.root; owner.setAttribute("data-vim-mode", "normal"); }
    const result = keys.press(event);
    if (!result.consumed) return;
    let handled = !result.intent;
    if (result.intent?.type === "colon") { commands("palette"); handled = true; }
    else if (result.intent) {
      let candidate: typeof found | undefined = found;
      while (candidate && !handled) { handled = candidate.adapter.perform(result.intent); candidate = adapterAt(candidate.root.parentElement); }
    }
    if (handled) { event.preventDefault(); event.stopImmediatePropagation(); }
  };
  doc.addEventListener("keydown", down, true); doc.defaultView?.addEventListener("blur", reset);
  return () => { reset(); doc.removeEventListener("keydown", down, true); doc.defaultView?.removeEventListener("blur", reset); };
}
/** Delegate only to a component's tested keyboard handler, never to native editing defaults. */
export function sendNavigationKey(target: HTMLElement, key: string, options: { count?: number; shiftKey?: boolean; command?: boolean } = {}): boolean {
  const view = target.ownerDocument.defaultView!;
  const mac = /Mac/.test(view.navigator.platform);
  const event = new view.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, shiftKey: options.shiftKey, metaKey: options.command && mac, ctrlKey: options.command && !mac });
  Object.defineProperty(event, "navigationIntent", { value: true });
  Object.defineProperty(event, "navigationCount", { value: options.count ?? 1 });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}
