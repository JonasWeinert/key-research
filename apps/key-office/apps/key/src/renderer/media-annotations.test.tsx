// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MediaSourceReader } from "./MediaSourceReader";
it("loads ordinary image annotations, saves a region comment, deletes and copies an anchor link", async () => {
    vi.stubGlobal("ResizeObserver", class {
        observe() { }
        disconnect() { }
    });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const write = vi.fn(async () => { });
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    let annotations = [{ id: "a", documentId: "s", anchor: { kind: "region", x: .1, y: .2, width: .3, height: .4 }, text: "", comment: "Region comment", color: "orange", createdAt: 1, updatedAt: 1 }];
    const invoke = vi.fn(async (command: string, args: any) => { if (command === "store_media_get")
        return { source: { id: "s", kind: "image", title: "Image", filePath: "/image.png", properties: {} }, media: { rotation: 0, captions: [] }, annotations }; if (command === "store_media_annotations") {
        annotations = args.upserts.length ? args.upserts : [];
        return {};
    } if (command === "store_media_link")
        return "key://source/s#region=0.1,0.2,0.3,0.4"; throw new Error(command); });
    const el = document.createElement("div"), root = createRoot(el);
    document.body.append(el);
    await act(async () => root.render(<MediaSourceReader invoke={invoke as any} workspaceId="w" sourceId="s"/>));
    const click = async (text: string) => act(async () => [...el.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!.click());
    await click("Copy link");
    expect(write).toHaveBeenCalledWith("key://source/s#region=0.1,0.2,0.3,0.4");
    await click("Edit");
    await click("Save annotation");
    expect(invoke).toHaveBeenCalledWith("store_media_annotations", expect.objectContaining({ upserts: [expect.objectContaining({ id: "a", comment: "Region comment" })] }), "w");
    await click("Delete");
    expect(el.querySelector(".kx-media-annotations")!.textContent).not.toContain("Region comment");
    await act(async () => root.unmount());
    el.remove();
});
