// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MediaImageViewer } from "../ui/MediaImageViewer";
it("zooms, rotates and fits with a stable canvas", async () => {
    vi.stubGlobal("ResizeObserver", class {
        observe() { }
        disconnect() { }
    });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const el = document.createElement("div"), root = createRoot(el);
    await act(async () => root.render(<MediaImageViewer src="image.png" title="Example" onSelect={() => { }}/>));
    const click = async (label: string) => act(async () => [...el.querySelectorAll("button")].find(b => (b.getAttribute("aria-label") || b.textContent) === label)!.click());
    await click("Zoom in");
    expect(el.querySelector("output")?.textContent).toBe("125%");
    await click("Rotate");
    expect(el.querySelector<HTMLElement>(".kx-media-image-stage")!.style.transform).toContain("rotate(90deg)");
    await click("Fit");
    expect(el.querySelector("output")?.textContent).toBe("100%");
    await click("Annotate region");
    expect(el.querySelector('[aria-pressed="true"]')).not.toBeNull();
    await act(async () => root.unmount());
});
it("creates a normalized region from pointer movement", async () => {
    vi.stubGlobal("ResizeObserver", class {
        observe() { }
        disconnect() { }
    });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const selected = vi.fn(), el = document.createElement("div"), root = createRoot(el);
    await act(async () => root.render(<MediaImageViewer src="image.png" title="Example" onSelect={selected}/>));
    const canvas = el.querySelector<HTMLElement>('[aria-label="Image canvas"]')!;
    canvas.setPointerCapture = () => { };
    canvas.hasPointerCapture = () => false;
    await act(async () => [...el.querySelectorAll("button")].find(b => b.textContent === "Annotate region")!.click());
    await act(async () => canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 200, clientY: 100 })));
    await act(async () => canvas.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0, clientX: 400, clientY: 300 })));
    expect(selected).toHaveBeenCalledOnce();
    expect(selected.mock.calls[0][0].x).toBeCloseTo(1 / 6);
    expect(selected.mock.calls[0][0].height).toBeCloseTo(4 / 9);
    await act(async () => root.unmount());
});
