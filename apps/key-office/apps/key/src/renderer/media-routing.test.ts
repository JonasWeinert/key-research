// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { registerCommand, runMediaCommand, mediaCommandSpecs } from "./media-commands";
import { importDrop } from "./item-links";
it("routes dropped and pasted video URLs through Rust import and retains the collection", async () => {
    (window as any).key = { pathForFile: () => "" };
    const invoke = vi.fn(async () => ({ id: "s", kind: "video", title: "Video" }));
    const data = { files: [], getData: (t: string) => t === "text/plain" ? "https://youtu.be/abcdefghijk" : "" } as unknown as DataTransfer;
    const added = await importDrop(invoke as any, "w", data, "c");
    expect(invoke).toHaveBeenCalledWith("store_source_import_url", { url: "https://youtu.be/abcdefghijk", collectionId: "c" }, "w");
    expect(added[0]).toMatchObject({ id: "s", detail: "video" });
    const source = readFileSync("src/renderer/SourcePage.tsx", "utf8");
    expect(source).toContain('source.kind === "image" || source.kind === "video"');
    expect(source).toContain("<MediaSourceReader");
    const library = readFileSync("src/renderer/ReferenceLibrary.tsx", "utf8");
    expect(library).toContain("onPaste=");
    expect(library).toContain("<MediaImport");
});
it("registers removable context-aware D2 commands", () => { const run = vi.fn(); const remove = registerCommand({ id: "test", title: "Test", category: "Media", keys: { mac: ["r"], other: ["r"] }, when: "media.image", enabled: () => true, run }); expect(runMediaCommand("test")).toBe(true); expect(run).toHaveBeenCalledOnce(); expect(mediaCommandSpecs().some(s => s.id === "test")).toBe(true); remove(); expect(runMediaCommand("test")).toBe(false); });
