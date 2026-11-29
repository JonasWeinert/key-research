import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, readFile, rm, utimes, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ShareCopies, shareFileName, sharableUrls, showShareSheet } from "./share";

const roots: string[] = [];
const root = async () => {
  const dir = await mkdtemp(join(tmpdir(), "key-share-test-"));
  roots.push(dir);
  return join(dir, "key-share");
};
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(roots.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("share file names and links", () => {
  it("makes names safe and adds the extension once", () => {
    expect(shareFileName("Notes: a/b", "md")).toBe("Notes  a b.md".replace("  ", " "));
    expect(shareFileName("Report.pdf", "pdf")).toBe("Report.pdf");
    expect(shareFileName("   ", ".txt")).toBe("Untitled.txt");
  });
  it("shares only web, key:// and mail links", () => {
    expect(sharableUrls(["https://a.org", "key://source/1", "file:///etc/passwd", "javascript:x", 3])).toEqual(["https://a.org", "key://source/1"]);
    expect(sharableUrls("nope")).toEqual([]);
  });
});

describe("copies made to share", () => {
  it("writes a text copy in a folder of its own and removes it a while after the sheet closed", async () => {
    vi.useFakeTimers();
    const copies = new ShareCopies(await root(), 1000);
    const path = await copies.text("My note", "md", "# Hi");
    expect(await readFile(path, "utf8")).toBe("# Hi");
    const dir = join(path, "..");
    copies.release(dir);
    await vi.advanceTimersByTimeAsync(1100);
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 20));
    await expect(readdir(dir)).rejects.toThrow();
  });

  it("sweeps what an earlier run left, keeps what is new, and clears everything at quit", async () => {
    const base = await root();
    const copies = new ShareCopies(base, 60_000);
    await mkdir(join(base, "share-old"), { recursive: true });
    const old = new Date(Date.now() - 3_600_000);
    await utimes(join(base, "share-old"), old, old);
    await mkdir(join(base, "share-recent"), { recursive: true });
    expect(await copies.sweep()).toBe(1);
    expect(await readdir(base)).toEqual(["share-recent"]);
    const mine = await copies.folder();
    await copies.clear();
    expect((await readdir(base)).includes(mine.split("/").pop()!)).toBe(false);
  });
});

describe("the share sheet", () => {
  it("records what it would offer in test mode and says when it closed", async () => {
    const record = vi.fn();
    const closed = vi.fn();
    await showShareSheet({} as never, { filePaths: ["/a.pdf"], urls: ["https://x.org"] }, { record, closed });
    expect(record).toHaveBeenCalledWith({ filePaths: ["/a.pdf"], urls: ["https://x.org"], texts: [] });
    expect(closed).toHaveBeenCalled();
  });
  it("refuses an empty share", async () => {
    await expect(showShareSheet({} as never, {}, { record: () => {} })).rejects.toThrow(/nothing to share/);
  });
});
