import { expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
vi.mock("../../../apps/key-office/apps/key/src/main/browser/snapshot", () => ({ SNAPSHOT_CSP: "default-src 'none'", capturePage: async () => ({ html: "<p>Snapshot</p>", meta: { title: "Article", url: "https://e.org/article", authors: [] }, capturedAt: "2026-11-30" }) }));
vi.mock("../../../apps/key-office/apps/key/src/main/browser/urls", () => ({ safeFileName: (s: string) => s }));
vi.mock("../../../apps/key-office/apps/key/src/main/browser/proxy-service", () => ({ ACCESS_DENIED: "denied", judgeLoadedPage: () => { }, withLibraryAccess: () => { } }));
import { WebSources } from "../main/web-sources";
it("hands captured live HTML to Rust for ranked metadata and preserves saved source identity", async () => {
    let extracted = "";
    const invoke = vi.fn(async (command: string, args: any) => { if (command === "store_web_page_find")
        return { id: "existing", kind: "web", filePath: "/old.html" }; if (command === "store_attach_file")
        return { id: "existing" }; if (command === "store_web_meta_apply") {
        extracted = await readFile(args.htmlPath, "utf8");
        expect(args).toMatchObject({ id: "existing", url: "https://e.org/article", fresh: false });
    } return {}; });
    const contents = { executeJavaScriptInIsolatedWorld: async () => ({ url: "https://e.org/article", html: "<meta name=citation_title content='Article'>" }) };
    const web = new WebSources(invoke as any, () => contents as any, () => { });
    const result = await web.save(contents as any, "w");
    expect(result.id).toBe("existing");
    expect(extracted).toContain("citation_title");
    expect(invoke.mock.calls.some(([c]) => c === "store_import_files")).toBe(false);
});
