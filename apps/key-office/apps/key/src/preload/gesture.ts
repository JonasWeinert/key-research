// Which calls answer the person: one made within moments of their last click or key press. Not
// `navigator.userActivation.isActive`, which stays true for about five seconds after a click and
// raised every poll and refresh in that time to the interactive lane.

/** A call this soon after a click or key press is that input's own. */
export const GESTURE_MS = 300;
const INPUTS = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "keydown", "keyup", "touchend"] as const;

/** Follows trusted input on `target` (the window); answers whether a call made now answers it. */
export function recentInput(target: Pick<EventTarget, "addEventListener">, now: () => number = () => performance.now(), windowMs = GESTURE_MS): () => boolean {
  let last = -Infinity;
  const seen = (event: Event) => {
    if (event.isTrusted) last = now();
  };
  for (const name of INPUTS) target.addEventListener(name, seen, { capture: true, passive: true });
  return () => now() - last <= windowMs;
}

/** The call's transport options with the gesture mark when it answers input. A caller that says
 *  itself (`gesture` or `priority` given) is never changed: neither raised nor lowered. */
export function markGesture<T extends object>(options: T | undefined, active: () => boolean): T | (T & { gesture: true }) | undefined {
  const own = options as { gesture?: unknown; priority?: unknown } | undefined;
  if (own?.gesture !== undefined || own?.priority !== undefined) return options;
  return active() ? ({ ...(options ?? {}), gesture: true } as T & { gesture: true }) : options;
}
