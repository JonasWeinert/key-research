// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { openMediaSource, takeMediaFocus } from "../ui/media-open";
import { itemFromHref } from "../../../apps/key-office/apps/key/src/renderer/note-editor/types";
import { typedHost, MEDIA_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
it("parses note media links in Rust and reveals them in an ordinary source tab", async () => {
    const tabAction = vi.fn(async () => { });
    (window as any).key = { tabAction };
    const invoke = vi.fn(async () => ({ kind: "time", start: 12, end: 20 }));
    const item = itemFromHref("key://source/s#t=12,20")!;
    expect(item.anchor).toBe("t=12,20");
    const typed = typedHost(invoke, MEDIA_ROUTES);
    await (openMediaSource as (...a: unknown[]) => Promise<unknown>)(...(process.env.B1_LEGACY ? [typed] : []), "w", item.id, item.anchor, "Video");
    expect(invoke).toHaveBeenCalledWith("store_media_anchor_parse", { fragment: "t=12,20" }, "w");
    expect(tabAction).toHaveBeenCalledWith("open-content", expect.objectContaining({ section: "source", sourceId: "s" }));
    expect(takeMediaFocus("other", "s")).toBeUndefined();
    expect(takeMediaFocus("w", "s")).toEqual({ kind: "time", start: 12, end: 20 });
    expect(takeMediaFocus("w", "s")).toBeUndefined();
    expect(itemFromHref("key://source/s#region=0.1,0.2,0.3,0.4")?.anchor).toBe("region=0.1,0.2,0.3,0.4");
});
