import { expect, it } from "vitest";
import { GESTURE_MS, markGesture, recentInput } from "./gesture";

it("marks only calls made within moments of trusted input", () => {
  const target = new EventTarget();
  let now = 1000;
  const active = recentInput(target, () => now);
  expect(active()).toBe(false);
  const click = new Event("pointerdown");
  Object.defineProperty(click, "isTrusted", { value: true });
  target.dispatchEvent(click);
  expect(active()).toBe(true);
  now += GESTURE_MS;
  expect(active()).toBe(true);
  // The second after a click is no longer the click's: a poll then stays in its own class.
  now += 1;
  expect(active()).toBe(false);
  // A script's synthetic event is not the person.
  target.dispatchEvent(new Event("keydown"));
  expect(active()).toBe(false);
});

it("never changes a call that says its own class", () => {
  const yes = () => true, no = () => false;
  expect(markGesture(undefined, yes)).toEqual({ gesture: true });
  expect(markGesture({ supersede: "s" }, yes)).toEqual({ supersede: "s", gesture: true });
  expect(markGesture({ supersede: "s" }, no)).toEqual({ supersede: "s" });
  expect(markGesture(undefined, no)).toBeUndefined();
  // Explicit marks win both ways: a background caller is not raised by a click, nor an explicit gesture lowered.
  expect(markGesture({ gesture: false }, yes)).toEqual({ gesture: false });
  expect(markGesture({ priority: "background" }, yes)).toEqual({ priority: "background" });
  expect(markGesture({ gesture: true }, no)).toEqual({ gesture: true });
});
