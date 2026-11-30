import { afterEach, expect, it, vi } from "vitest";
import { eligibleHint, holdHints } from "./hints";
afterEach(() => vi.useRealTimers());
it("shows only after half a second and hides immediately on release", () => {
  vi.useFakeTimers(); const show = vi.fn(), hold = holdHints(show);
  hold.keydown({ key: "Meta" }); vi.advanceTimersByTime(499); expect(show).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1); expect(show).toHaveBeenLastCalledWith(true);
  hold.keyup({ key: "Meta" }); expect(show).toHaveBeenLastCalledWith(false);
});
it("cancels chords, short holds and blur, ignoring repeats", () => {
  vi.useFakeTimers(); const show = vi.fn(), hold = holdHints(show);
  hold.keydown({ key: "Meta" }); hold.keydown({ key: "k" }); vi.advanceTimersByTime(600); expect(show).not.toHaveBeenCalledWith(true);
  hold.keydown({ key: "Meta", repeat: true }); vi.advanceTimersByTime(600); expect(show).not.toHaveBeenCalledWith(true);
  hold.reset(); hold.keydown({ key: "Meta" }); hold.keyup({ key: "Meta" }); vi.advanceTimersByTime(600); expect(show).not.toHaveBeenCalledWith(true);
  hold.keydown({ key: "Meta" }); hold.reset(); vi.advanceTimersByTime(600); expect(show).not.toHaveBeenCalledWith(true);
});
it("filters hidden, disabled, unbound and offscreen actions", () => {
  const rect = { left: 10, top: 10, right: 70, bottom: 40, width: 60, height: 30 }, viewport = { width: 800, height: 600 };
  expect(eligibleHint(rect, viewport, { binding: "⌘K" })).toBe(true);
  for (const options of [{}, { binding: "⌘K", hidden: true }, { binding: "⌘K", disabled: true }]) expect(eligibleHint(rect, viewport, options)).toBe(false);
  expect(eligibleHint({ ...rect, top: -1 }, viewport, { binding: "⌘K" })).toBe(false);
});
