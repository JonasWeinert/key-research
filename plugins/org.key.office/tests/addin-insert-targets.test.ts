// Word and LibreOffice as places to insert review outputs into, through Key Cite
// (ui/insert-targets.ts): listed once Key Cite is installed in that app, with the target the
// engine queues for the add-in (review.output.outbox).
import { describe, expect, it, vi } from "vitest";
import { addinInsertTargets } from "../ui/insert-targets";

describe("Key Cite's places", () => {
  it("lists an app once Key Cite is installed there and says where the output waits", async () => {
    const states: Record<string, string> = { word: "not-installed", libreoffice: "no-app" };
    const provider = addinInsertTargets(async (app) => ({ state: states[app] }));
    const changed = vi.fn();
    provider.onChange!(changed);
    await provider.refresh();
    expect(provider.places()).toEqual([]);
    expect(changed).not.toHaveBeenCalled();
    states.word = "installed";
    states.libreoffice = "pending";
    await provider.refresh();
    expect(changed).toHaveBeenCalledTimes(1);
    const places = provider.places();
    expect(places.map((p) => [p.id, p.label, p.target])).toEqual([
      ["key-cite:word", "Word (Key Cite)", "wordDesktop"],
      ["key-cite:libreoffice", "LibreOffice (Key Cite)", "libreOffice"],
    ]);
    expect(await places[1].run({ target: "libreOffice", marker: "key-review:r/o", bookmark: "_KeyReview_o", link: "" }, { workspaceId: "w" })).toMatch(/Insert from Key/);
    await provider.refresh();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("leaves an app out when its status cannot be read", async () => {
    const provider = addinInsertTargets(async () => {
      throw new Error("Office is off");
    });
    await provider.refresh();
    expect(provider.places()).toEqual([]);
  });
});
