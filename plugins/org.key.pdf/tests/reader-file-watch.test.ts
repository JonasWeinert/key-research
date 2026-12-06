// @vitest-environment node
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ReaderFileWatch } from "../main/reader-file-watch";

const until = async (check: () => boolean, ms = 3000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

describe("watching an open reader's file (R16)", () => {
  const dirs: string[] = [];
  const watch = new ReaderFileWatch(60);
  afterEach(() => {
    watch.forgetAll();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("reports a save once it settles, also after the file was replaced, and stops when forgotten", async () => {
    const dir = mkdtempSync(join(tmpdir(), "key-watch-"));
    dirs.push(dir);
    const path = join(dir, "paper.pdf");
    writeFileSync(path, "first");
    let changes = 0;
    watch.watch("reader", path, () => changes++);
    expect(watch.watching("reader")).toBe(path);
    await new Promise((resolve) => setTimeout(resolve, 100));
    writeFileSync(path, "second");
    writeFileSync(path, "second, all of it");
    await until(() => changes === 1);
    // An app saving by writing a new file and renaming it over the old one.
    writeFileSync(join(dir, "tmp"), "third");
    renameSync(join(dir, "tmp"), path);
    await until(() => changes === 2);
    await new Promise((resolve) => setTimeout(resolve, 100));
    writeFileSync(path, "fourth");
    await until(() => changes === 3);
    watch.forget("reader");
    writeFileSync(path, "fifth");
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(changes).toBe(3);
    expect(watch.watching("reader")).toBeUndefined();
  });
});
