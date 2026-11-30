/** No global timer survives a release, blur, chord or document switch. */
export function holdHints(show: (visible: boolean) => void, delay = 500) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held = false;
  const hide = () => { if (timer) clearTimeout(timer); timer = undefined; show(false); };
  return {
    keydown(event: { key: string; repeat?: boolean; shiftKey?: boolean; altKey?: boolean; ctrlKey?: boolean }) {
      if (event.key !== "Meta") { hide(); return; }
      if (held || event.repeat || event.shiftKey || event.altKey || event.ctrlKey) return;
      held = true; timer = setTimeout(() => { timer = undefined; show(true); }, delay);
    },
    keyup(event: { key: string }) { if (event.key === "Meta") { held = false; hide(); } },
    reset() { held = false; hide(); },
  };
}
export function eligibleHint(rect: { width: number; height: number; top: number; left: number; bottom: number; right: number }, viewport: { width: number; height: number }, options: { disabled?: boolean; hidden?: boolean; binding?: string }) {
  return !!options.binding && !options.disabled && !options.hidden && rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.left >= 0 && rect.bottom <= viewport.height && rect.right <= viewport.width;
}
