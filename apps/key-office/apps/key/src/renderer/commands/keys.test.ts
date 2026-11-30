import { expect, it } from "vitest";
import { displayBinding, electronAccelerator, matchesBinding, normalizeBinding, resolvedBinding } from "./keys";
const press = (key: string, more = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...more });
it("normalizes aliases and modifier order", () => {
  expect(normalizeBinding("shift+cmdorctrl+k")).toBe("Mod+Shift+k");
  expect(normalizeBinding("alt+Return")).toBe("Alt+Enter");
  expect(resolvedBinding("Mod+K", "mac")).toBe("Meta+k");
  for (const platform of ["linux", "windows"] as const) expect(resolvedBinding("Mod+K", platform)).toBe("Ctrl+k");
});
it("displays platform keys and native accelerators", () => {
  expect(displayBinding("Mod+Shift+K", "mac")).toBe("⌘⇧K");
  expect(displayBinding("Mod+Shift+K", "windows")).toBe("Ctrl+Shift+K");
  expect(electronAccelerator("Mod+ArrowLeft", "mac")).toBe("Command+Left");
  expect(electronAccelerator("Mod+Plus", "linux")).toBe("Ctrl+Plus");
});
it("matches exact modifiers and platform", () => {
  expect(matchesBinding("Mod+k", press("k", { metaKey: true }), "mac")).toBe(true);
  expect(matchesBinding("Mod+k", press("K", { metaKey: true, shiftKey: true }), "mac")).toBe(false);
  expect(matchesBinding("Mod+k", press("k", { ctrlKey: true }), "windows")).toBe(true);
  expect(matchesBinding("Mod+k", press("k", { ctrlKey: true, altKey: true }), "windows")).toBe(false);
  expect(matchesBinding("Mod+a", press("q", { code: "KeyA", metaKey: true }), "mac")).toBe(false);
});
it("supports Option punctuation, shifted shortcuts and space", () => {
  expect(matchesBinding("Mod+Alt+,", press("≤", { code: "Comma", metaKey: true, altKey: true }), "mac")).toBe(true);
  expect(matchesBinding("Mod+Shift+[", press("{", { code: "BracketLeft", metaKey: true, shiftKey: true }), "mac")).toBe(true);
  expect(matchesBinding("Space", press(" "), "mac")).toBe(true);
  expect(matchesBinding("Plus", press("+"), "mac")).toBe(true);
  expect(matchesBinding("Mod+Plus", press("+", { metaKey: true, shiftKey: true }), "mac")).toBe(true);
});
it("rejects incomplete, repeated and ambiguous modifiers", () => {
  for (const value of ["", "Mod", "Cmd+", "Mod+Ctrl+k", "Ctrl+Ctrl+k", "Hyper+k", "Mod+thing", "Mod++"]) expect(() => normalizeBinding(value)).toThrow();
});
