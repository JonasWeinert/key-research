// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children }));
import { MediaSourceReader } from "../ui/MediaSourceReader";
import { MediaImport } from "../ui/MediaImport";
import { typedHost, MEDIA_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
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
    typedHost(invoke, MEDIA_ROUTES);
    await act(async () => root.render(<MediaSourceReader workspaceId="w" sourceId="s"/>));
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
it("imports captions into a video's media state through key-store", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() { } disconnect() { } });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let media = { rotation: 0, duration: 10, captions: [] as unknown[] };
    const cues = [{ start: 1, end: 2, text: "Hello" }];
    const invoke = vi.fn(async (command: string, args: any) => {
        if (command === "store_media_get") return { source: { id: "v", kind: "video", title: "Talk", filePath: "/talk.mp4", properties: {} }, media, annotations: [] };
        if (command === "store_media_captions_parse") return cues;
        if (command === "store_media_save") { media = args.media; return { saved: true }; }
        throw new Error(command);
    });
    typedHost(invoke, MEDIA_ROUTES);
    const el = document.createElement("div"), root = createRoot(el);
    document.body.append(el);
    await act(async () => root.render(<MediaSourceReader workspaceId="w" sourceId="v"/>));
    const input = el.querySelector<HTMLInputElement>(".kx-media-caption-import input")!;
    const file = new File(["WEBVTT\n\n00:01.000 --> 00:02.000\nHello"], "talk.vtt", { type: "text/vtt" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
    expect(invoke).toHaveBeenCalledWith("store_media_captions_parse", { text: "WEBVTT\n\n00:01.000 --> 00:02.000\nHello" }, "w");
    expect(invoke).toHaveBeenCalledWith("store_media_save", { id: "v", media: { rotation: 0, duration: 10, captions: cues } }, "w");
    expect(el.querySelector('[role="alert"]')).toBeNull();
    await act(async () => root.unmount());
    el.remove();
});
it("adds a web or media address into the current collection", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const added = { id: "n", kind: "video", title: "Talk" };
    const invoke = vi.fn(async (command: string) => { if (command === "store_source_import_url") return added; throw new Error(command); });
    typedHost(invoke, MEDIA_ROUTES);
    const onAdded = vi.fn();
    const el = document.createElement("div"), root = createRoot(el);
    document.body.append(el);
    await act(async () => root.render(<MediaImport workspaceId="w" collectionId="c1" onAdded={onAdded}/>));
    await act(async () => [...el.querySelectorAll("button")].find(b => b.textContent === "Add web or media…")!.click());
    const input = el.querySelector<HTMLInputElement>('input[type="url"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "https://video.test/talk"); input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(invoke).toHaveBeenCalledWith("store_source_import_url", { url: "https://video.test/talk", collectionId: "c1" }, "w");
    expect(onAdded).toHaveBeenCalledWith(added);
    await act(async () => root.unmount());
    el.remove();
});
