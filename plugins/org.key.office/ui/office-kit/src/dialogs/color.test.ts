import { describe, expect, it } from "vitest";
import { EditorRegistry, type EditorController } from "../state/editor";
import { registerThemeColors, themeReaderFor } from "./color";

describe("theme colour readers", () => {
  const fake = (answer: unknown) => ({ state: { doc: 1 }, client: { run: async () => answer } }) as unknown as EditorController;

  it("reads Word's doc.settings without a reader", async () => {
    const read = themeReaderFor(new EditorRegistry());
    const colors = await read(fake({ themeColors: Array.from({ length: 10 }, () => [255, 0, 0]) }));
    expect(colors).toHaveLength(10);
    expect(colors?.[0]).toBe("#FF0000");
  });

  it("uses an editor's own reader, and its parent's for child registries", async () => {
    const parent = new EditorRegistry();
    const child = new EditorRegistry(parent);
    const deck = ["#000000", "#FFFFFF", "#1E2B3C", "#EDEBE7", "#2E6FD8", "#F26B1D", "#2EA36F", "#8A5CD8", "#D83F6B", "#E3B21C"];
    registerThemeColors(parent, async () => deck);
    expect(await themeReaderFor(child)(fake(null))).toEqual(deck);
    expect(await themeReaderFor(parent)(fake(null))).toEqual(deck);
  });
});
