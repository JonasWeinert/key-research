// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { importDrop } from "../../../../../../plugins/org.key.library/ui/item-links";
import { actionHost, MEDIA_ROUTES } from "./test-action-host";
it("routes dropped and pasted video URLs through Rust import and retains the collection", async () => {
    (window as any).key = { pathForFile: () => "" };
    const invoke = vi.fn(async () => ({ id: "s", kind: "video", title: "Video" }));
    const data = { files: [], getData: (t: string) => t === "text/plain" ? "https://youtu.be/abcdefghijk" : "" } as unknown as DataTransfer;
    const host = actionHost(invoke as any, MEDIA_ROUTES); host.install();
    const added = await importDrop(host.invoke, "w", data, "c");
    expect(invoke).toHaveBeenCalledWith("store_source_import_url", { url: "https://youtu.be/abcdefghijk", collectionId: "c" }, "w");
    expect(added[0]).toMatchObject({ id: "s", detail: "video" });
    const source = readFileSync("../../../../plugins/org.key.library/ui/SourcePage.tsx", "utf8");
    expect(source).toContain('source.kind === "image" || (source.kind === "video" && !videoReader)');
    // A video on its own page is Media's reader, with the page as its Details.
    expect(source).toContain("details={pageView}");
    // The reader is Media's, through its seam (plugins/org.key.media); adding by address is the library's.
    expect(source).toContain("<media.Reader");
    const library = readFileSync("../../../../plugins/org.key.library/ui/ReferenceLibrary.tsx", "utf8");
    expect(library).toContain("onPaste=");
    expect(library).toContain("<AddAddress");
});
