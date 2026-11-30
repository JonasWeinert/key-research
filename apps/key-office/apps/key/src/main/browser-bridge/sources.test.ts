import { describe, expect, it, vi } from "vitest";
import { browserExtensionApi } from "./sources";
import { readFile, access } from "node:fs/promises";
import type { Clip } from "./extension-api";
const clip: Clip = { kind: "page", title: "Page", html: "raw evidence", url: "https://publisher.test/article", pageUrl: "https://publisher.test/article" };
describe("browser source plumbing", () => {
  it("passes evidence to Rust, pins workspace and cleans snapshot files", async () => {
    const candidate = { kind: "web", title: "Rust extracted title" };
    let file = "";
    const invoke = vi.fn(async (c, a, w) => {
      expect(w).toBe("w1");
      if (c === "store_web_meta_extract") { expect(a).toEqual({ html: clip.html, url: clip.url }); return { candidate }; }
      if (c === "source_ingest") { expect(a.candidate).toBe(candidate); return { source: { id: "s1", title: candidate.title } }; }
      if (c === "store_attach_file") { file = a.path; expect(await readFile(file, "utf8")).toBe("safe snapshot"); return {}; }
      throw Error(c);
    });
    const workspace = vi.fn(() => ({ id: "w1", name: "Library" }));
    const api = browserExtensionApi({ invoke: invoke as any, workspace, snapshot: async () => ({ html: "safe snapshot" }), changed() {} });
    expect(await api.clip(clip)).toEqual({ id: "s1", title: candidate.title });
    expect(workspace).toHaveBeenCalledTimes(1);
    await expect(access(file)).rejects.toThrow();
  });
  it("never replaces an existing file or extracts a link from the referring page", async () => {
    const invoke = vi.fn(async (c: string, _a?: unknown, _w?: string) => c === "store_web_meta_extract" ? { candidate: {} } : { source: { id: "s", filePath: "existing.pdf" } });
    const api = browserExtensionApi({ invoke: invoke as any, workspace: () => ({ id: "w", name: "L" }), snapshot: async () => ({ html: "safe" }), changed() {} });
    await api.clip(clip);
    expect(invoke.mock.calls.map(c => c[0])).not.toContain("store_attach_file");
    await api.clip({ ...clip, kind: "link", url: "https://target.test/" });
    expect(invoke).toHaveBeenCalledWith("store_web_meta_extract", { html: "", url: "https://target.test/" }, "w");
  });
  it("uses Rust citation formatting and A3 links with an explicit workspace", async () => {
    const invoke = vi.fn(async c => c === "store_cite_render" ? { citations: [{ text: "(Doe, 2024)" }], missing: [] } : c === "store_cite_links" ? ["https://cite.test/r/doi%3A10.1%2Fx?k=s&w=w"] : c === "store_find" ? { titles: [{ id: "s" }], text: [], meaning: [] } : { items: [{ id: "s" }] });
    const api = browserExtensionApi({ invoke: invoke as any, workspace: () => ({ id: "w", name: "L" }), snapshot: async () => ({ html: "" }), changed() {} });
    expect(await api.search("Doe", "w")).toMatchObject({ items: [{ id: "s" }] });
    expect(await api.cite(["s"], "w")).toMatchObject({ text: "(Doe, 2024)", href: expect.stringContaining("/r/") });
    expect(invoke).toHaveBeenCalledWith("store_cite_links", { citations: [{ items: [{ id: "s" }] }], workspaceId: "w" }, "w");
  });
});
