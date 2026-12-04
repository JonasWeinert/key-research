import { describe, expect, it, vi } from "vitest";
import { restAfterPick, warmSearchModel } from "../ui/search-suggest";

const actions = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/actions-library", () => ({
  libraryAction: (...args: unknown[]) => {
    actions.calls.push(args);
    return Promise.resolve(true);
  },
}));

describe("picking a reading of the query while typing on", () => {
  it("keeps what was typed after the reading was made", () => {
    expect(restAfterPick("malaria", "2020 malaria", "2020 malaria treat")).toBe("malaria treat");
    expect(restAfterPick("", "#covid", "#covid vacc")).toBe("vacc");
    expect(restAfterPick("mal", "2020 mal", "2020 malaria")).toBe("malaria");
  });
  it("uses the reading's rest when nothing more was typed, or the text changed", () => {
    expect(restAfterPick("malaria", "2020 malaria", "2020 malaria ")).toBe("malaria");
    expect(restAfterPick("malaria", "2020 malaria", "2021")).toBe("malaria");
  });
});

describe("a search field's focus", () => {
  it("asks the workspace's search model to start, at most every 30 s", async () => {
    expect(warmSearchModel("w1", 1_000)).toBe(true);
    expect(warmSearchModel("w1", 20_000)).toBe(false);
    expect(warmSearchModel("w2", 20_000)).toBe(true);
    expect(warmSearchModel("w1", 31_000)).toBe(true);
    expect(warmSearchModel("", 99_000)).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(actions.calls).toEqual([
      ["search.index.control", { workspaceId: "w1", action: "warm" }],
      ["search.index.control", { workspaceId: "w2", action: "warm" }],
      ["search.index.control", { workspaceId: "w1", action: "warm" }],
    ]);
  });
});
