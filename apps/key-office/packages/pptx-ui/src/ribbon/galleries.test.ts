import { describe, expect, it } from "vitest";
import { listed, themeLooks } from "./galleries";

describe("deck galleries", () => {
  it("reads themes and variants with their scheme colours", () => {
    const colors = ["#000000", "#FFFFFF", "#1E2B3C", "#EDEBE7", "#2E6FD8", "#F26B1D", "#2EA36F", "#8A5CD8", "#D83F6B", "#E3B21C", "#2E6FD8", "#7A5BA6"];
    expect(themeLooks({ themes: [{ name: "DeckCraft", colors, major: "Inter", minor: "Inter" }, { name: "bad", colors: ["x"] }] }, "themes")).toEqual([{ name: "DeckCraft", colors, major: "Inter", minor: "Inter" }]);
    expect(themeLooks({ current: 0, variants: [{ name: "V", colors }] }, "variants")[0].name).toBe("V");
    expect(themeLooks(null, "themes")).toEqual([]);
  });
  it("reads the engine's transition and animation lists", () => {
    expect(listed([{ category: "Subtle", id: "fade", label: "Fade", options: ["smoothly"] }, { label: "no id" }], "category")).toEqual([{ id: "fade", label: "Fade", group: "Subtle", options: ["smoothly"] }]);
    expect(listed([{ class: "entr", id: "fly", label: "Fly In", options: ["b"] }], "class")[0]).toMatchObject({ id: "fly", group: "entr" });
  });
});
