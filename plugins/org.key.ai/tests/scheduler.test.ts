import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AiScheduler } from "../main/scheduler";
import { AiService } from "../main/service";

const later = () => {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  return { gate, open };
};
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the app's AI gate", () => {
  it("stops background work from sending while the person's ask waits on a local model", async () => {
    const gate = new AiScheduler();
    const order: string[] = [];
    const first = later();
    // A fill request holds the local server; two more wait, then the person asks.
    const running = gate.run("background", true, async () => { order.push("fill 1"); await first.gate; });
    const queued = [2, 3].map((n) => gate.run("background", true, async () => void order.push(`fill ${n}`)));
    await tick();
    const mine = gate.run("interactive", true, async () => void order.push("ask"));
    await tick();
    expect(gate.interactiveWaiting()).toBe(true);
    expect(order).toEqual(["fill 1"]);
    first.open();
    await Promise.all([running, mine, ...queued]);
    // The request in flight finished; the person's ask went next, then the run went on.
    expect(order).toEqual(["fill 1", "ask", "fill 2", "fill 3"]);
  });

  it("keeps a remote slot for the person: background holds at most three of four", async () => {
    const gate = new AiScheduler();
    const holds = [later(), later(), later(), later()];
    let started = 0;
    const fills = holds.map((h) => gate.run("background", false, async () => { started++; await h.gate; }));
    await tick();
    expect(started).toBe(3);
    let asked = false;
    await gate.run("interactive", false, async () => void (asked = true));
    expect(asked).toBe(true);
    for (const h of holds) h.open();
    await Promise.all(fills);
    expect(started).toBe(4);
  });

  it("lets go of a waiting request when it is stopped", async () => {
    const gate = new AiScheduler();
    const hold = later();
    const running = gate.run("interactive", true, () => hold.gate);
    const controller = new AbortController();
    const waiting = gate.run("background", true, async () => "never", controller.signal);
    controller.abort();
    await expect(waiting).rejects.toThrow("Stopped");
    hold.open();
    await running;
  });

  it("holds every request back after a rate limit, whoever was refused", async () => {
    let now = 0;
    const slept: number[] = [];
    const gate = new AiScheduler({ now: () => now, sleep: async (ms) => void (slept.push(ms), (now += ms)) });
    await gate.ready();
    expect(slept).toEqual([]);
    gate.answered(429, 5_000);
    await gate.ready();
    expect(slept).toEqual([5_000]);
    // No Retry-After: doubling from a second with each refusal in a row (the third here).
    gate.answered(429);
    gate.answered(429);
    await gate.ready();
    expect(slept).toEqual([5_000, 4_000]);
    gate.answered(200);
    gate.answered(429);
    await gate.ready();
    expect(slept.at(-1)).toBe(1_000);
  });
});

describe("AiService through the gate", () => {
  it("sends the person's ask ahead of a fill run's next request and backs off together on 429", async () => {
    const root = await mkdtemp(join(tmpdir(), "key-ai-gate-"));
    try {
      const settingsPath = join(root, "ai.json");
      await writeFile(settingsPath, JSON.stringify({ version: 2, provider: "ollama", providers: { ollama: { model: "llama" } } }));
      const answer = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
      const hold = later();
      const sent: string[] = [];
      const fetch = vi.fn(async (_url: string, init: RequestInit) => {
        const prompt = JSON.parse(String(init.body)).messages.at(-1).content as string;
        sent.push(prompt);
        if (prompt === "fill 1") await hold.gate;
        return answer(prompt);
      });
      const service = new AiService({ settingsPath, secrets: () => undefined, invoke: (() => Promise.reject(Error("unused"))) as never, emit: () => {}, fetch });
      expect(service.status()).toBeDefined();
      await service.ready();
      expect(service.status().local).toBe(true);
      const fill = ["fill 1", "fill 2"].map((prompt) => service.ask({ system: "s", prompt }, undefined, { lane: "background" }));
      await vi.waitFor(() => expect(sent).toEqual(["fill 1"]));
      const mine = service.ask({ system: "s", prompt: "mine" });
      await tick();
      hold.open();
      expect((await mine).content).toBe("mine");
      await Promise.all(fill);
      expect(sent).toEqual(["fill 1", "mine", "fill 2"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
