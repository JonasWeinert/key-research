import { expect, it } from "vitest";
import { effectiveKeys, keymapConflicts, parseKeymap, remap, unknownCommands } from "./keymap";
import type { CommandSpec } from "./registry";
const command = (id: string, when = {}): CommandSpec => ({ id, title: id, category: "Tests", keys: { mac: ["Mod+k"], windows: ["Ctrl+k"] }, when, run() {} });
it("remaps, disables and resets without losing other entries", () => {
  const a = command("a"), map = remap({ other: ["Mod+j"] }, "a", ["Mod+x"]);
  expect(effectiveKeys(a, map, "mac")).toEqual(["Mod+x"]);
  expect(effectiveKeys(a, remap(map, "a", []), "mac")).toEqual([]);
  expect(effectiveKeys(a, remap(map, "a", undefined), "windows")).toEqual(["Ctrl+k"]);
  expect(map.other).toEqual(["Mod+j"]);
});
it("rejects bad JSON/shape/bindings and preserves future stream ids", () => {
  for (const json of ['{', '[]', '{"a":"Mod+k"}', '{"a":["Hyper+x"]}', '{"__proto__":[]}']) expect(parseKeymap(json).errors.length).toBeGreaterThan(0);
  const parsed = parseKeymap('{"web.clip":["shift+mod+c","Mod+Shift+c"],"off":[]}');
  expect(parsed.errors).toEqual([]); expect(parsed.keymap).toEqual({ "web.clip": ["Mod+Shift+c"], off: [] });
  expect(unknownCommands([command("off")], parsed.keymap)).toEqual(["web.clip"]);
});
it("finds overlapping contexts using resolved modifiers without false conflicts", () => {
  const commands = [command("a", { surface: "list" }), command("b", { surface: "editor" }), { ...command("c"), keys: { mac: ["Meta+k"] } }];
  expect(keymapConflicts(commands, {}, "mac")).toEqual([{ keys: "Meta+k", first: "a", second: "c" }, { keys: "Meta+k", first: "b", second: "c" }]);
  expect(keymapConflicts(commands, { c: [] }, "mac")).toEqual([]);
});
