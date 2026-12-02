import { describe, expect, it } from "vitest";
import type { Patch } from "../engine/protocol";
import { InputQueue } from "./input-queue";

const patch = (rev: number) => ({ rev }) as Patch;
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("InputQueue barriers", () => {
  it("holds what comes after a barrier until it is answered, and keeps patch order", async () => {
    const applied: number[] = [];
    const sent: string[] = [];
    const q = new InputQueue((p) => applied.push(p.rev));
    const before = deferred<Patch>();
    const vim = deferred<Patch[]>();
    q.push({ kind: "key", send: () => (sent.push("key"), before.promise), patchOf: (p) => p });
    q.push({ kind: "command", barrier: true, send: () => (sent.push("vim"), vim.promise), patchOf: (p) => p });
    q.push({ kind: "text", send: () => (sent.push("text"), Promise.resolve(patch(9))), patchOf: (p) => p });
    expect(sent).toEqual(["key", "vim"]);
    before.resolve(patch(1));
    await tick();
    expect(sent).toEqual(["key", "vim"]);
    expect(applied).toEqual([1]);
    vim.resolve([patch(2), patch(3)]);
    await tick();
    await tick();
    expect(sent).toEqual(["key", "vim", "text"]);
    expect(applied).toEqual([1, 2, 3, 9]);
  });

  it("goes on after a failed barrier", async () => {
    const sent: string[] = [];
    const failed: unknown[] = [];
    const q = new InputQueue(() => {});
    q.push({ kind: "command", barrier: true, send: () => (sent.push("vim"), Promise.reject(new Error("no"))), failed: (e) => failed.push(e) });
    q.push({ kind: "text", send: () => (sent.push("text"), Promise.resolve(patch(1))) });
    await tick();
    await tick();
    expect(sent).toEqual(["vim", "text"]);
    expect(failed).toHaveLength(1);
  });
});
