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
it("serves site icons only by content hash from the shared icon store", async () => {
    process.env.KEY_ICON_DIR = "/tmp/key-icons";
    serveNoteMedia({ list: async () => [], invoke: async () => null } as any);
    const handler = mocks.handle.mock.calls.at(-1)![1];
    const hash = "ab" + "0".repeat(62);
    mocks.fetch.mockClear();
    const response = await handler(new Request(`key-media://icons/${hash}-64.png`));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("immutable");
    expect(mocks.fetch).toHaveBeenCalledWith(`file:///tmp/key-icons/ab/${hash}-64.png`);
    for (const bad of ["../../etc/passwd", `${hash}.svg`, "AB" + "0".repeat(62) + ".png", "x.png"])
        expect((await handler(new Request(`key-media://icons/${bad}`))).status).toBe(404);
});
