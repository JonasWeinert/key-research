import { describe, expect, it, vi } from "vitest";
import { withResolvedFiles } from "./actions-ui";

describe("native services take file handles", () => {
  it("resolves handles into the paths each service acts on, after the decision", async () => {
    const resolve = vi.fn(async (handles: { itemId: string }[]) => handles.map((h) => `/lib/${h.itemId}.pdf`));
    const h = { workspaceId: "w1", itemId: "s1" };
    expect(await withResolvedFiles("os.share.show", { windowId: 1, files: [h] }, resolve)).toEqual({ windowId: 1, paths: ["/lib/s1.pdf"] });
    expect(await withResolvedFiles("os.mail.compose", { windowId: 1, attachments: ["/a"], files: [h] }, resolve)).toEqual({ windowId: 1, attachments: ["/a", "/lib/s1.pdf"] });
    expect(await withResolvedFiles("os.file.reveal", { windowId: 1, file: h }, resolve)).toEqual({ windowId: 1, path: "/lib/s1.pdf" });
    // Paths alone pass through untouched; no resolver means a clear refusal.
    expect(await withResolvedFiles("os.drag.start", { windowId: 1, paths: ["/x"] }, resolve)).toEqual({ windowId: 1, paths: ["/x"] });
    await expect(withResolvedFiles("os.drag.start", { windowId: 1, files: [h] }, undefined)).rejects.toThrow("cannot be resolved");
  });
});
