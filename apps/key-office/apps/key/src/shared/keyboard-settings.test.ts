import { expect, it } from "vitest";
import { sanitizeKeyboard, validateKeymap } from "./keyboard-settings";
it("defaults old settings and validates persisted overrides without prototype keys", () => {
  expect(sanitizeKeyboard(undefined)).toEqual({ keymap: {}, vim: false });
  expect(sanitizeKeyboard({ vim: "true", keymap: { okay: ["Mod+k"], broken: ["bad+key"] } })).toEqual({ vim: false, keymap: { okay: ["Mod+k"] } });
  expect(sanitizeKeyboard({ vim: true, keymap: { off: [] } })).toEqual({ vim: true, keymap: { off: [] } });
  expect(validateKeymap(JSON.parse('{"constructor":[],"__proto__":[]}')).errors).toHaveLength(2);
});
it("caps pathological settings", () => {
  expect(validateKeymap({ a: Array(9).fill("Mod+k") }).errors).toHaveLength(1);
  expect(validateKeymap(Object.fromEntries(Array.from({ length: 1001 }, (_, n) => [`command${n}`, []]))).errors).toHaveLength(1);
});
