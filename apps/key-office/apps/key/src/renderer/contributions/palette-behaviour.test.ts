// Before/after behaviour of the palette and keybindings once command when-objects are
// evaluated by the shared when-evaluator: which commands a context offers, the palette's rows
// and their shortcut labels from the effective keymap. B1_BEFORE=1 runs it on the old code.
import { expect, it } from "vitest";
import * as registry from "../commands/registry";
import { paletteCommands } from "../commands/catalog";
import { shortcutCandidates } from "../commands/dispatcher";

const { CommandRegistry, matchesContext } = registry;
const before = !!process.env.B1_BEFORE;

it("offers the same commands in the same contexts", () => {
  const contexts = [{}, { view: "pdf:a" }, { view: "pdf:b", surface: "media.image" }, { surface: "media.image", editor: "docx" }, { workspace: true, selected: false }];
  const whens: (registry.When | undefined)[] = [undefined, {}, { view: "pdf:a" }, { surface: "media.image" }, { surface: "media.image", editor: "docx" }, { view: "it's" }];
  expect(whens.map((when) => contexts.map((context) => matchesContext(when, context)))).toMatchSnapshot();
});

it("lists palette rows with shortcuts from the effective keymap and dispatches by them", () => {
  const r = new CommandRegistry();
  const run = () => {};
  r.register({ id: "copy-link", title: "Copy link", category: "Selection", keys: { mac: ["Mod+l"] }, run });
  r.register({ id: "pdf.find", title: "Find in PDF", category: "PDF", keys: { mac: ["Mod+f"] }, when: { view: "pdf:a" }, run });
  r.register({ id: "split", title: "Split right", category: "Panels", keys: { mac: ["Mod+\\"] }, run });
  const rows = (context: registry.CommandContext, keymap: Record<string, string[]>) => paletteCommands(r, context, keymap, "mac").map((c) => `${c.id} ${c.label} ${c.shortcut}`);
  expect(rows({}, {})).toEqual(["copy-link Copy link ⌘L", "split Split right ⌘\\"]);
  expect(rows({ view: "pdf:a" }, { "copy-link": ["Mod+Shift+l"], split: [] })).toEqual(["copy-link Copy link ⌘⇧L", "pdf.find Find in PDF ⌘F", "split Split right "]);
  const key = { key: "f", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false };
  expect(shortcutCandidates(r, {}, "mac", key, { context: { view: "pdf:a" }, editable: false })).toEqual(["pdf.find"]);
  expect(shortcutCandidates(r, {}, "mac", key, { context: { view: "pdf:b" }, editable: false })).toEqual([]);
});

it.skipIf(before)("states each command's default keys as keybinding contributions", () => {
  expect(registry.keybindingsOf({ id: "pdf.find", keys: { mac: ["Mod+f"], windows: ["Ctrl+f"] }, when: { view: "pdf:a" } })).toEqual([{ action: "pdf.find", mac: "Mod+f", other: "Ctrl+f", when: "view == 'pdf:a'" }]);
  expect(registry.keybindingsOf({ id: "palette", keys: { mac: ["Mod+k"] } })).toEqual([{ action: "palette", mac: "Mod+k", other: null, when: null }]);
});
