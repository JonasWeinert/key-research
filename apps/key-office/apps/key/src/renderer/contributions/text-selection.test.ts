import { expect, it, vi } from "vitest";
import { contributeMenu, textSelectionRows, type TextSelectionContext } from "./menus";

it("draws the text/selection entries that accept where the text was selected, and runs them with it", () => {
  const run = vi.fn();
  const off = contributeMenu<TextSelectionContext>("org.key.search", { menu: "text/selection", action: "test.look", title: "Look up", when: "text.surface == 'pdf' || text.surface == 'web'" }, { run, shortcut: false });
  const pdf: TextSelectionContext = { text: "working memory", surface: "pdf", sourceId: "s", page: 3 };
  expect(textSelectionRows(pdf).map((row) => row.label)).toEqual(["Look up"]);
  expect(textSelectionRows({ ...pdf, surface: "note" })).toEqual([]);
  expect(textSelectionRows({ ...pdf, text: "  " })).toEqual([]);
  textSelectionRows(pdf)[0].run();
  expect(run).toHaveBeenCalledWith(pdf);
  off();
  expect(textSelectionRows(pdf)).toEqual([]);
});
