import { afterEach, describe, expect, it, vi } from "vitest";
import { changePalette, colorRgb, hexRgb, loadPalette, paletteEntries, paletteId, pickedRgb, publishPaletteForTests, resetPaletteForTests, shortcutEntry } from "../ui/palette";

afterEach(() => {
  resetPaletteForTests();
  delete (globalThis as { key?: unknown }).key;
});

describe("the highlight palette in the readers", () => {
  it("draws Key's colours, the old yellow as orange and an unknown id in the first colour", () => {
    expect(colorRgb("blue")).toBe("80 158 255");
    expect(paletteId("yellow")).toBe("orange");
    expect(colorRgb("yellow")).toBe("255 185 60");
    expect(colorRgb("not-a-colour")).toBe("255 185 60");
    expect(hexRgb("#10203080")).toBe("16 32 48");
  });

  it("shows the workspace's own colours in order and keeps a removed one's colour for its highlights", async () => {
    const action = vi.fn(async () => [
      { id: "method", name: "Method", meaning: "How they did it", hex: "#112233", shortcut: "1", order: 1 },
      { id: "orange", name: "Orange", token: "--annotation-orange", hex: "#ffb93c", order: 0 },
      { id: "old", name: "Old", hex: "#445566", order: 2, deleted: true },
    ]);
    (globalThis as { key?: unknown }).key = { action };
    await loadPalette("w1");
    expect(action).toHaveBeenCalledWith("annotation.palette.list", { workspaceId: "w1", includeDeleted: true });
    expect(paletteEntries().map((e) => e.id)).toEqual(["orange", "method"]);
    expect(colorRgb("method")).toBe("17 34 51");
    expect(colorRgb("old")).toBe("68 85 102");
    // Picked colours are kept as picked; Key's own keep their theme-tuned forms elsewhere.
    expect(pickedRgb("method")).toBe("17 34 51");
    expect(pickedRgb("orange")).toBeUndefined();
    expect(shortcutEntry({ key: "1", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false })?.id).toBe("method");
    expect(shortcutEntry({ key: "1", altKey: false, ctrlKey: false, metaKey: true, shiftKey: false })).toBeUndefined();
  });

  it("changes the palette through its actions and reads it again", async () => {
    const action = vi.fn(async (name: string) => (name === "annotation.palette.list" ? [{ id: "green", name: "Green", hex: "#00ff00", order: 0 }] : null));
    (globalThis as { key?: unknown }).key = { action };
    publishPaletteForTests("w", []);
    await changePalette("w", { set: [{ id: "green", hex: "#00ff00", token: "", meaning: "" }] });
    expect(action).toHaveBeenCalledWith("annotation.palette.set", { workspaceId: "w", entries: [{ id: "green", hex: "#00ff00", token: null, meaning: null }] });
    expect(colorRgb("green")).toBe("0 255 0");
  });
});
