import { expect, it, vi } from "vitest";
const { systemService } = vi.hoisted(() => ({ systemService: vi.fn(async () => null) }));
vi.mock("../actions-shell", () => ({ shellUi: { systemService } }));
import { textSelectionRows } from "../contributions/menus";
import { DICTIONARY_SERVICE, registerDictionaryLookUp } from "./dictionary";

it("offers Look Up in Dictionary for words and short phrases on macOS, through the system service", () => {
  const off = registerDictionaryLookUp("MacIntel");
  const rows = (text: string) => textSelectionRows({ text, surface: "pdf" }).filter((row) => row.label === "Look Up in Dictionary");
  expect(rows("  working\nmemory ")).toHaveLength(1);
  expect(rows("x".repeat(200))).toHaveLength(0);
  rows("  working\nmemory ")[0].run();
  expect(systemService).toHaveBeenCalledWith(DICTIONARY_SERVICE, "working memory");
  off();
  registerDictionaryLookUp("Win32");
  expect(rows("word")).toHaveLength(0);
});
