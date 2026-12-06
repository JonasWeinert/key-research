import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import KeyboardSettings, { bindingFromPress, shortcutGroups, shortcutRows } from "./KeyboardSettings";
import { CommandRegistry } from "./registry";
const prefs = { keymap: {}, vim: false };
it("renders searchable commands, reset controls, JSON and context conflicts", () => {
  const registry = new CommandRegistry();
  for (const id of ["first", "second"]) registry.register({ id, title: `${id} action`, category: "Find", keys: { mac: ["Mod+k"] }, run() {} });
  const html = renderToStaticMarkup(<KeyboardSettings registry={registry} keyboard={prefs} platform="mac" onChange={() => {}} />);
  expect(html).toContain("Conflicting shortcuts"); expect(html).toContain("first action and second action");
  expect(html).toContain('aria-label="Search shortcuts"'); expect(html).toContain('aria-label="Reset first action" disabled');
  expect(html).toContain('aria-label="JSON keymap"'); expect(html).toContain("Use Vim navigation");
  expect(shortcutRows(registry.list(), "find first", prefs, "mac").map(c => c.id)).toEqual(["first"]);
  expect(shortcutRows(registry.list(), "⌘K", prefs, "mac")).toHaveLength(2);
});
it("records physical Option shortcuts and ignores modifier-only/IME input", () => {
  const event = { key: "≤", code: "Comma", metaKey: true, altKey: true, ctrlKey: false, shiftKey: false };
  expect(bindingFromPress(event)).toBe("Meta+Alt+,");
  for (const key of ["Meta", "Dead", "Process"]) expect(bindingFromPress({ ...event, key })).toBeUndefined();
});
it("lists assigned shortcuts first, then the rest, and keeps a row in place while you edit it", () => {
  const registry = new CommandRegistry();
  registry.register({ id: "b", title: "Bravo", category: "View", keys: { mac: ["Mod+b"] }, run() {} });
  registry.register({ id: "a", title: "Alpha", category: "View", run() {} });
  registry.register({ id: "c", title: "Charlie", category: "Edit", keys: { mac: ["Mod+j"] }, run() {} });
  const ids = (g: ReturnType<typeof shortcutGroups>) => [g.assigned.map(c => c.id), g.unassigned.map(c => c.id)];
  expect(ids(shortcutGroups(registry.list(), "", prefs, "mac"))).toEqual([["c", "b"], ["a"]]);
  // Alpha just got a key: it stays under "Not assigned" until the search changes.
  const placed = new Map([["a", false], ["b", true], ["c", true]]);
  const edited = { keymap: { a: ["Mod+y"] }, vim: false };
  expect(ids(shortcutGroups(registry.list(), "", edited, "mac", placed))).toEqual([["c", "b"], ["a"]]);
  expect(ids(shortcutGroups(registry.list(), "", edited, "mac"))).toEqual([["c", "a", "b"], []]);
  const html = renderToStaticMarkup(<KeyboardSettings registry={registry} keyboard={prefs} platform="mac" onChange={() => {}} />);
  expect(html.indexOf(">Assigned<")).toBeLessThan(html.indexOf(">Not assigned<"));
});
