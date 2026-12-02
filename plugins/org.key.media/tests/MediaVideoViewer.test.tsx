// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MediaVideoViewer } from "../ui/MediaVideoViewer";
it("changes playback speed, seeks with the keyboard and annotates current time", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const annotate = vi.fn(), el = document.createElement("div"), root = createRoot(el);
    await act(async () => root.render(<MediaVideoViewer title="Video" playback={{ mode: "video", url: "https://e.org/a.mp4" }} onAnnotate={annotate}/>));
    const v = el.querySelector("video")!;
    v.currentTime = 12;
    Object.defineProperty(v, "duration", { value: 30 });
    await act(async () => v.dispatchEvent(new Event("timeupdate", { bubbles: true })));
    await act(async () => v.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(v.currentTime).toBe(17);
    const speed = el.querySelector("select")!;
    speed.value = "1.5";
    await act(async () => speed.dispatchEvent(new Event("change", { bubbles: true })));
    expect(v.playbackRate).toBe(1.5);
    await act(async () => [...el.querySelectorAll("button")].find(b => b.textContent === "Annotate timestamp")!.click());
    expect(annotate).toHaveBeenCalledWith({ kind: "time", start: 12 });
    await act(async () => root.unmount());
});
it("accepts embedded player times only from its own frame and origin", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const el = document.createElement("div"), root = createRoot(el);
    document.body.append(el);
    await act(async () => root.render(<MediaVideoViewer title="Embedded" playback={{ mode: "embed", url: "https://player.vimeo.com/video/123" }}/>));
    const frame = el.querySelector("iframe")!;
    const message = async (origin: string) => act(async () => window.dispatchEvent(new MessageEvent("message", { origin, source: frame.contentWindow, data: { event: "timeupdate", data: { seconds: 25 } } })));
    await message("https://evil.org");
    expect(el.querySelector("output")!.textContent).toBe("0:00");
    await message("https://player.vimeo.com");
    expect(el.querySelector("output")!.textContent).toBe("0:25");
    await act(async () => root.unmount());
    el.remove();
});
