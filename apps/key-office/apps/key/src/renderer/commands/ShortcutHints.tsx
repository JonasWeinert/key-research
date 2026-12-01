import { useEffect, useMemo, useRef, useState } from "react";
import { useAnchoredOverlay } from "@key/design-system/anchored";
import { createPortal } from "react-dom";
import { commandRegistry, type CommandContext, type CommandRegistry } from "./registry";
import { effectiveKeys, type Keymap } from "./keymap";
import { currentPlatform, displayBinding } from "./keys";
import { eligibleHint, holdHints } from "./hints";
import "./keyboard.css";
interface Hint { id: string; keys: string; x: number; y: number; element: HTMLElement }
const label = (value: string) => value.replace(/[…:.]+$/g, "").trim().toLowerCase();
export function collectHints(doc: Document, registry: CommandRegistry, keymap: Keymap, context: CommandContext): Hint[] {
  const platform = currentPlatform(), result: Hint[] = [], view = doc.defaultView!;
  for (const element of doc.querySelectorAll<HTMLElement>("button, [role='button'], [data-command-id]")) {
    if (element.closest(".kx-shortcut-hints")) continue;
    const id = element.dataset.commandId ?? registry.list().find(spec => label(spec.title) === label(element.getAttribute("aria-label") ?? element.title ?? "") || label(spec.title) === label(element.textContent ?? ""))?.id;
    if (!id || !registry.available(id, context)) continue;
    const keys = effectiveKeys(registry.get(id)!, keymap, platform).map(key => displayBinding(key, platform)).join(" / ");
    const rect = element.getBoundingClientRect(), style = view.getComputedStyle(element);
    if (!eligibleHint(rect, { width: view.innerWidth, height: view.innerHeight }, { binding: keys, disabled: element.matches(":disabled, [aria-disabled='true']"), hidden: !!element.closest("[inert], [hidden], [aria-hidden='true']") || style.visibility === "hidden" || style.display === "none" || style.opacity === "0" })) continue;
    // Reject controls clipped by a scroll container, even when their own rect is in the viewport.
    let clipped = false;
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const s = view.getComputedStyle(parent), r = parent.getBoundingClientRect();
      if ((/auto|scroll|hidden|clip/.test(s.overflowY) && (rect.top < r.top || rect.bottom > r.bottom)) || (/auto|scroll|hidden|clip/.test(s.overflowX) && (rect.left < r.left || rect.right > r.right))) { clipped = true; break; }
    }
    if (!clipped) result.push({ id: `${id}:${result.length}`, keys, element, x: Math.max(4, Math.min(view.innerWidth - 100, rect.right - 8)), y: Math.max(4, rect.top - 10) });
  }
  return result;
}
export default function ShortcutHints({ keymap, context, registry = commandRegistry }: { keymap: Keymap; context: () => CommandContext; registry?: CommandRegistry }) {
  const [visible, setVisible] = useState(false), [hints, setHints] = useState<Hint[]>([]);
  useEffect(() => {
    const hold = holdHints(setVisible);
    const down = (event: KeyboardEvent) => hold.keydown(event), up = (event: KeyboardEvent) => hold.keyup(event), reset = () => hold.reset();
    window.addEventListener("keydown", down, true); window.addEventListener("keyup", up, true); window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", reset);
    return () => { hold.reset(); window.removeEventListener("keydown", down, true); window.removeEventListener("keyup", up, true); window.removeEventListener("blur", reset); document.removeEventListener("visibilitychange", reset); };
  }, []);
  useEffect(() => {
    if (!visible) { setHints([]); return; }
    const update = () => setHints(collectHints(document, registry, keymap, context()));
    update(); document.addEventListener("scroll", update, true); window.addEventListener("resize", update);
    const off = registry.subscribe(update);
    return () => { off(); document.removeEventListener("scroll", update, true); window.removeEventListener("resize", update); };
  }, [visible, keymap, registry, context]);
  if (!visible || !hints.length) return null;
  return createPortal(<div className="kx-shortcut-hints" aria-hidden="true">{hints.map(hint => <HintBadge key={hint.id} hint={hint} />)}</div>, document.body);
}
/** One badge on its control's top-right corner, moving with it as anything scrolls. */
function HintBadge({ hint }: { hint: Hint }) {
  const ref = useRef<HTMLElement>(null);
  const corner = useMemo(() => ({
    contextElement: hint.element,
    getBoundingClientRect: () => {
      const r = hint.element.getBoundingClientRect(), x = r.right - 8, y = r.top - 10;
      return { x, y, left: x, top: y, right: x, bottom: y, width: 0, height: 0, toJSON: () => ({}) } as DOMRect;
    },
  }), [hint.element]);
  useAnchoredOverlay(true, ref, corner, { placement: "bottom-start", gap: 0, margin: 4, topLayer: false });
  return <kbd ref={ref} style={{ left: hint.x, top: hint.y }}>{hint.keys}</kbd>;
}
