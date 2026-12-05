// @vitest-environment jsdom
// The video reader's notes: quoting a transcript line opens the note box with the clip, ⌘↩ saves
// it as one annotation (stretch, quoted words, comment), the source page sits in Details, and a
// deleted note comes back with Undo.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children }));
import { MediaSourceReader } from "../ui/MediaSourceReader";
import { typedHost, MEDIA_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
it("quotes a line into a note, saves it, shows details beside it and undoes a delete", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() { } disconnect() { } });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const cues = [{ start: 0, end: 4, text: "Two samples." }, { start: 4, end: 8, text: "The first is wider." }];
    let annotations: object[] = [];
    const invoke = vi.fn(async (command: string, args: any) => {
        if (command === "store_media_get") return { source: { id: "v", kind: "video", title: "Talk", filePath: "/talk.mp4", properties: {} }, media: { rotation: 0, duration: 8, captions: cues }, annotations };
        if (command === "store_media_annotations") { annotations = [...annotations.filter((a: any) => !args.deleted.includes(a.id) && !args.upserts.some((u: any) => u.id === a.id)), ...args.upserts]; return { saved: true }; }
        throw new Error(command);
    });
    typedHost(invoke, MEDIA_ROUTES);
    const el = document.createElement("div"), root = createRoot(el);
    document.body.append(el);
    await act(async () => root.render(<MediaSourceReader workspaceId="w" sourceId="v" details={<p>Source details</p>} />));
    const button = (label: string) => el.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
    await act(async () => button("Quote caption 2").click());
    expect(el.querySelector(".kx-mv-compose q")!.textContent).toBe("The first is wider.");
    const box = el.querySelector<HTMLTextAreaElement>('[aria-label="Note"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Check Table 2"); box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true })); });
    for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
    expect(invoke).toHaveBeenCalledWith("store_media_annotations", expect.objectContaining({ upserts: [expect.objectContaining({ anchor: { kind: "time", start: 4, end: 8 }, text: "The first is wider.", comment: "Check Table 2" })] }), "w");
    expect(el.querySelector(".kx-mv-note-text")!.textContent).toBe("Check Table 2");
    expect(el.querySelector(".kx-mv-mark")).not.toBeNull();
    await act(async () => [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(b => b.textContent === "Details")!.click());
    expect(el.querySelector(".kx-mv-details")!.hasAttribute("hidden")).toBe(false);
    expect(el.textContent).toContain("Source details");
    await act(async () => [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(b => b.textContent?.startsWith("Notes"))!.click());
    await act(async () => button("Delete note").click());
    for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
    expect(el.querySelector(".kx-mv-note")).toBeNull();
    await act(async () => [...el.querySelectorAll<HTMLButtonElement>(".kx-mv-undo button")][0].click());
    for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
    expect(el.querySelector(".kx-mv-note-text")!.textContent).toBe("Check Table 2");
    await act(async () => root.unmount());
    el.remove();
});
