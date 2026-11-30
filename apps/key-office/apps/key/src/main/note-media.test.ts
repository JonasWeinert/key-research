import { expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ handle: vi.fn(), fetch: vi.fn(async () => new Response("media")) }));
vi.mock("electron", () => ({ net: { fetch: mocks.fetch }, protocol: { handle: mocks.handle }, session: {} }));
import { serveNoteMedia } from "./note-media";
it("serves stored video through the media protocol and forwards range headers", async () => {
    serveNoteMedia({ list: async () => [{ id: "Workspace", root: "/tmp" }], invoke: async () => ({ kind: "video", filePath: "/tmp/movie.mp4" }) } as any);
    const handler = mocks.handle.mock.calls[0][1];
    const request = new Request("key-media://workspace/source/source-id", { headers: { Range: "bytes=0-1023" } });
    expect((await handler(request)).status).toBe(200);
    expect(mocks.fetch).toHaveBeenCalledWith("file:///tmp/movie.mp4", { headers: request.headers });
});
