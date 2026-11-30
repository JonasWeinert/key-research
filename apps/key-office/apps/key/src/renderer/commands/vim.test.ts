import { expect, it } from "vitest";
import { VimKeys, colonCommands } from "./vim";
import { CommandRegistry } from "./registry";
it("handles movement counts, gg/G, search and colon commands", () => {
  const vim = new VimKeys(); vim.press({ key: "2" }); vim.press({ key: "0" });
  expect(vim.press({ key: "j" }).intent).toEqual({ type: "move", direction: "down", count: 20, extend: false });
  expect(vim.press({ key: "g" }).intent).toBeUndefined(); expect(vim.press({ key: "g" }).intent).toEqual({ type: "edge", end: false, extend: false });
  expect(vim.press({ key: "G" }).intent).toEqual({ type: "edge", end: true, extend: false });
  expect(vim.press({ key: "/" }).intent).toEqual({ type: "search" }); expect(vim.press({ key: ":" }).intent).toEqual({ type: "colon" });
});
it("requires complete operators, supports visual selection and resets on Escape/IME", () => {
  const vim = new VimKeys(); expect(vim.press({ key: "d" }).intent).toBeUndefined();
  expect(vim.press({ key: "d" }).intent).toEqual({ type: "operator", operator: "delete" });
  vim.press({ key: "v" }); expect(vim.press({ key: "k" }).intent).toEqual({ type: "move", direction: "up", count: 1, extend: true });
  vim.press({ key: "Escape" }); expect(vim.press({ key: "j" }).intent).toMatchObject({ extend: false });
  vim.press({ key: "g" }); expect(vim.press({ key: "a", isComposing: true }).consumed).toBe(false);
  expect(vim.press({ key: "g" }).intent).toBeUndefined();
});
it("expires incomplete sequences and ignores system shortcuts", () => {
  const vim = new VimKeys(); vim.press({ key: "g" }, 0);
  expect(vim.press({ key: "g" }, 1300).intent).toBeUndefined();
  expect(vim.press({ key: "j", metaKey: true }).consumed).toBe(false);
  expect(vim.press({ key: "r", ctrlKey: true }).intent).toEqual({ type: "operator", operator: "redo" });
});
it("resolves colon commands from the live registry with enabled checks", () => {
  const registry = new CommandRegistry();
  registry.register({ id: "source.open", title: "Open source", category: "Source", run() {} });
  registry.register({ id: "source.trash", title: "Trash source", category: "Source", enabled: () => false, run() {} });
  expect(colonCommands(registry, ":source.open", {}).map(c => c.id)).toEqual(["source.open"]);
  expect(colonCommands(registry, "source", {}).map(c => c.id)).toEqual(["source.open"]);
});
