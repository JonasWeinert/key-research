import { expect, it, vi } from "vitest";
import { CommandRegistry } from "./registry";
import { dispatchShortcut, shortcutCandidates } from "./dispatcher";
const press = (more = {}) => ({ key: "k", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...more });
function fixture() {
  const registry = new CommandRegistry(), run = vi.fn(), error = vi.fn();
  registry.register({ id: "command", title: "Command", category: "Test", keys: { mac: ["Mod+k"] }, run });
  return { registry, run, error };
}
it("dispatches once, honoring remap and disabled bindings", () => {
  const { registry, run, error } = fixture();
  expect(dispatchShortcut(registry, {}, "mac", press(), { context: {} }, error)).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
  expect(dispatchShortcut(registry, { command: [] }, "mac", press(), { context: {} }, error)).toBe(false);
  expect(dispatchShortcut(registry, { command: ["Mod+j"] }, "mac", press({ key: "j" }), { context: {} }, error)).toBe(true);
});
it("does not steal typing, modal shortcuts, repeats, IME or AltGr", () => {
  const { registry, run, error } = fixture();
  for (const state of [{ context: {}, editable: true }, { context: {}, modal: true }]) expect(dispatchShortcut(registry, {}, "mac", press(), state, error)).toBe(false);
  for (const event of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { defaultPrevented: true }, { getModifierState: () => true }]) expect(shortcutCandidates(registry, {}, "mac", press(event), { context: {} })).toEqual([]);
  expect(run).not.toHaveBeenCalled();
});
it("supports explicit input/modal/repeat opt-ins and blocks ambiguous shortcuts", () => {
  const { registry, run, error } = fixture();
  registry.register({ id: "other", title: "Other", category: "Test", allowInInput: true, allowInModal: true, repeat: true, keys: { mac: ["Mod+k"] }, run });
  expect(dispatchShortcut(registry, {}, "mac", press(), { context: {} }, error)).toBe(false);
  expect(dispatchShortcut(registry, {}, "mac", press({ repeat: true }), { context: {}, editable: true, modal: true }, error)).toBe(true);
  expect(run).toHaveBeenCalledTimes(1);
});
it("surfaces async errors without leaving an unhandled rejection", async () => {
  const { registry, error } = fixture();
  registry.register({ id: "fails", title: "Fails", category: "Test", keys: { mac: ["Mod+x"] }, run: async () => { throw Error("offline"); } });
  dispatchShortcut(registry, {}, "mac", press({ key: "x" }), { context: {} }, error);
  await vi.waitFor(() => expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: "offline" })));
});
it("leaves an editor's text keys to the editor and the controls beside it, not its shortcuts", () => {
  const registry = new CommandRegistry(), run = vi.fn(), error = vi.fn();
  registry.register({ id: "docx.down", title: "Down", category: "Test", when: { editor: "docx" }, allowInInput: true, ownsDefaultKeys: true, keys: { mac: ["ArrowDown"] }, run });
  registry.register({ id: "docx.enter", title: "Enter", category: "Test", when: { editor: "docx" }, allowInInput: true, ownsDefaultKeys: true, keys: { mac: ["Enter"] }, run });
  registry.register({ id: "docx.bold", title: "Bold", category: "Test", when: { editor: "docx" }, allowInInput: true, ownsDefaultKeys: true, keys: { mac: ["Mod+b"] }, run });
  registry.register({ id: "docx.spelling", title: "Spelling", category: "Test", when: { editor: "docx" }, allowInInput: true, ownsDefaultKeys: true, keys: { mac: ["F7"] }, run });
  const key = (k: string) => press({ key: k, metaKey: false });
  const context = { editor: "docx" };
  // In the text (where the editor's own keys see a clicked citation) and on a side pane's
  // button (whose list moves with the arrows): not taken.
  for (const state of [{ context, editable: true }, { context }]) {
    expect(dispatchShortcut(registry, {}, "mac", key("ArrowDown"), state, error)).toBe(false);
    expect(dispatchShortcut(registry, {}, "mac", key("Enter"), state, error)).toBe(false);
  }
  // Shortcuts and function keys still reach the editor; so does a text key the person assigned.
  expect(dispatchShortcut(registry, {}, "mac", press({ key: "b" }), { context }, error)).toBe(true);
  expect(dispatchShortcut(registry, {}, "mac", key("F7"), { context }, error)).toBe(true);
  expect(dispatchShortcut(registry, { "docx.down": ["ArrowDown"] }, "mac", key("ArrowDown"), { context }, error)).toBe(true);
  expect(run).toHaveBeenCalledTimes(3);
  // A default text key moved elsewhere in Settings is not run here (the editor's keymap leaves it).
  expect(dispatchShortcut(registry, { "docx.enter": ["Mod+Enter"] }, "mac", key("Enter"), { context, editable: true }, error)).toBe(true);
  expect(run).toHaveBeenCalledTimes(3);
});
