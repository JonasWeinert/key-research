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

describe("InputQueue", () => {
  it("sends at once and applies patches in send order", async () => {
    const applied: number[] = [];
    const q = new InputQueue((p) => applied.push(p.rev));
    const a = deferred<Patch>();
    const b = deferred<Patch>();
    let sent = 0;
    q.push({ kind: "text", send: () => (sent++, a.promise), patchOf: (p) => p });
    q.push({ kind: "text", send: () => (sent++, b.promise), patchOf: (p) => p });
    expect(sent).toBe(2);
    b.resolve(patch(2));
    await tick();
    expect(applied).toEqual([]);
    a.resolve(patch(1));
    await tick();
    expect(applied).toEqual([1, 2]);
  });

  it("keeps one move in flight and coalesces the waiting ones", async () => {
    const q = new InputQueue(() => {});
    const first = deferred<Patch>();
    const sent: string[] = [];
    q.push({ kind: "move", send: () => (sent.push("m1"), first.promise) });
    q.push({ kind: "move", send: () => (sent.push("m2"), Promise.resolve(patch(0))) });
    q.push({ kind: "move", send: () => (sent.push("m3"), Promise.resolve(patch(0))) });
    q.push({ kind: "up", send: () => (sent.push("up"), Promise.resolve(patch(0))) });
    expect(sent).toEqual(["m1"]);
    first.resolve(patch(0));
    await tick();
    expect(sent).toEqual(["m1", "m3", "up"]);
  });

  it("drops waiting hover moves when a key arrives", async () => {
    const q = new InputQueue(() => {});
    const first = deferred<Patch>();
    const sent: string[] = [];
    q.push({ kind: "move", hover: true, send: () => (sent.push("h1"), first.promise) });
    q.push({ kind: "move", hover: true, send: () => (sent.push("h2"), Promise.resolve(patch(0))) });
    q.push({ kind: "key", send: () => (sent.push("key"), Promise.resolve(patch(0))) });
    expect(sent).toEqual(["h1", "key"]);
  });
});
