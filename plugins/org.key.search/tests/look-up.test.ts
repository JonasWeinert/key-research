import { expect, it, vi } from "vitest";
const { openSearch } = vi.hoisted(() => ({ openSearch: vi.fn() }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/actions-shell", () => ({ shellUi: { openSearch } }));
import { textSelectionRows } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { lookUpLabel, registerLookUp } from "../ui/look-up";

it("offers Look up on every text selection and opens Search Everything with the text typed in", () => {
  const off = registerLookUp();
  for (const surface of ["pdf", "reading", "web", "note"] as const) {
    const rows = textSelectionRows({ text: "  working   memory ", surface });
    expect(rows.map((row) => row.label)).toEqual(["Look up “working memory”"]);
  }
  textSelectionRows({ text: "  working   memory ", surface: "pdf" })[0].run();
  expect(openSearch).toHaveBeenCalledWith("working   memory");
  expect(lookUpLabel("a very long selected passage of text")).toBe("Look up “a very long selected pa…”");
  off();
});
