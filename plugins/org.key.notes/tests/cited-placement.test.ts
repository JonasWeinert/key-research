import { expect, it } from "vitest";
import { citedPlacement } from "../ui/note-editor/citations-api";

// S10: a work opened from a citation goes beside the note; ⌥ keeps it to a tab.
it("opens a cited work beside the note, or in a tab with ⌥", () => {
  expect(citedPlacement({ altKey: false })).toBe("split");
  expect(citedPlacement(undefined)).toBe("split");
  expect(citedPlacement({ altKey: true })).toBe("tab");
});
