import { describe, expect, it, vi } from "vitest";
import type { EngineClient } from "../engine/client";
import { ThumbStore } from "./thumbs";

function client() {
  const call = vi.fn((..._args: unknown[]) => new Promise<never>(() => {}));
  const run = vi.fn(async (..._args: unknown[]) => ({ cancelled: 1 }));
  return { client: { call, run } as unknown as EngineClient, call, run };
}

describe("slide thumbnails", () => {
  it("cancels a waiting thumbnail nobody shows any more and asks for the next one", () => {
    const { client: c, call, run } = client();
    const store = new ThumbStore(c, 7, 320, 400, 2);
    for (const [page, key] of [[0, "a"], [1, "b"], [2, "c"]] as const) {
      store.show(key);
      store.get(page, 1, 0.5625, key);
    }
    expect(call).toHaveBeenCalledTimes(2);
    // "a" scrolled out of the rail: its request goes, and "c" takes its slot.
    store.hide("a");
    expect(run).toHaveBeenCalledWith("render.cancel", { doc: 7, thumbs: [0] });
    expect(call).toHaveBeenCalledTimes(3);
    expect(call.mock.calls.at(-1)?.[1]).toMatchObject({ page: 2, prio: "background" });
  });

  it("drops a picture still waiting here when its slide leaves, and keeps one shown elsewhere", () => {
    const { client: c, call, run } = client();
    const store = new ThumbStore(c, 7, 320, 400, 1);
    store.show("a");
    store.get(0, 1, 0.5625, "a");
    store.show("b");
    store.get(1, 1, 0.5625, "b");
    store.hide("b");
    expect(run).not.toHaveBeenCalled();
    // Shown twice (the rail and a dialog): one place leaving keeps it.
    store.show("a");
    store.hide("a");
    expect(run).not.toHaveBeenCalled();
    store.hide("a");
    expect(run).toHaveBeenCalledWith("render.cancel", { doc: 7, thumbs: [0] });
    // "b" was dropped before it was sent: nothing more is asked for.
    expect(call).toHaveBeenCalledTimes(1);
  });
});
