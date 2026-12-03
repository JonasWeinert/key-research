// RustHost against a real child process speaking the host's frames (a small Node script): a late
// request fails alone, a wedged process is ended, and slow work leaves the person a slot.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { RustHost, classifyHostRequest, type Liveness } from "./rust-bridge";

const folder = mkdtempSync(join(tmpdir(), "key-rust-bridge-"));
const script = join(folder, "host.cjs");
// `hang` and `{ hold: true }` are never answered, `{ ms }` answers late, `wedge` stops all
// answers (also the probe), `seen` lists the commands received so far, `pid` the process.
writeFileSync(script, `
let buffer = Buffer.alloc(0), wedged = false; const seen = [];
const reply = (id, result) => { if (wedged) return; const header = Buffer.from(JSON.stringify({ id, ok: true, result, binaryLength: 0 })); const prefix = Buffer.alloc(4); prefix.writeUInt32LE(header.length); process.stdout.write(Buffer.concat([prefix, header])); };
process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (buffer.length >= 4) {
    const length = buffer.readUInt32LE(0); if (buffer.length < 4 + length) return;
    const request = JSON.parse(buffer.subarray(4, 4 + length).toString()); buffer = buffer.subarray(4 + length);
    const { id, command, args, headers } = request;
    if (command !== "host_priority_table") seen.push(command + ":" + (headers["x-key-class"] || ""));
    if (command === "wedge") { wedged = true; continue; }
    if (command === "hang" || args.hold) continue;
    if (command === "seen") reply(id, seen);
    else if (command === "pid") reply(id, process.pid);
    else if (typeof args.ms === "number") setTimeout(() => reply(id, args), args.ms);
    else reply(id, args);
  }
});
process.stdin.on("end", () => process.exit(0));
`);
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const hosts: RustHost[] = [];
afterEach(() => { for (const host of hosts.splice(0)) host.close(); });
function host(liveness: Partial<Liveness> = {}) {
  const exits: Error[] = [];
  const rust = new RustHost({ executable: process.execPath, args: [script], label: "Test host", liveness, onExit: (error) => exits.push(error) });
  hosts.push(rust);
  return { rust, exits };
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("deadlines", () => {
  it("fails a sent request past its deadline alone and keeps the process", async () => {
    const { rust, exits } = host();
    const pid = await rust.invoke<number>("pid");
    await expect(rust.invoke("hang", {}, { timeoutMs: 100 })).rejects.toThrow("hang timed out; reload state before retrying");
    // A late answer to a request already given up on is dropped, not taken as a broken frame.
    await expect(rust.invoke("late", { ms: 250 }, { timeoutMs: 50 })).rejects.toThrow("timed out");
    await pause(300);
    expect(await rust.invoke("echo", { a: 1 })).toEqual({ a: 1 });
    expect(await rust.invoke<number>("pid")).toBe(pid);
    expect(exits).toEqual([]);
  });

  it("gives slow work no deadline once sent, and a generous one while it waits", async () => {
    const { rust, exits } = host({ deadlineMs: 100, queuedMs: 150 });
    // Sent: answered after the quick deadline has long passed.
    expect(await rust.invoke("web_search", { ms: 400 })).toEqual({ ms: 400 });
    // The background slow lane holds two; the third waits, and gives up after `queuedMs`.
    const held = [rust.invoke("web_lookup", { hold: true, $background: true }), rust.invoke("web_lookup", { hold: true, n: 2, $background: true })];
    for (const call of held) call.catch(() => undefined);
    await expect(rust.invoke("web_lookup", { n: 3, $background: true })).rejects.toThrow("web_lookup timed out while queued");
    expect(exits).toEqual([]);
  });
});

describe("liveness", () => {
  it("probes a silent process and ends it only when the probe goes unanswered", async () => {
    const { rust, exits } = host({ probe: { command: "host_priority_table", args: {} }, probeAfterMs: 80, probeDeadlineMs: 200, everyMs: 20 });
    const first = await rust.invoke<number>("pid");
    const long = rust.invoke("web_search", { hold: true });
    long.catch(() => undefined);
    // Busy but answering the probe: left alone however long the request takes.
    await pause(600);
    expect(exits).toEqual([]);
    rust.invoke("wedge").catch(() => undefined);
    await expect(long).rejects.toThrow("Test host stopped answering");
    expect(exits).toHaveLength(1);
    // The next call starts a new process.
    expect(await rust.invoke<number>("pid")).not.toBe(first);
  });

  it("without a probe, ends a process only after a late request and long silence", async () => {
    const { rust, exits } = host({ silentMs: 300, everyMs: 20, deadlineMs: 60_000 });
    const slow = rust.invoke("web_search", { hold: true });
    slow.catch(() => undefined);
    await pause(500);
    // Silent, but nothing is late: a slow request may take its time.
    expect(exits).toEqual([]);
    rust.invoke("wedge").catch(() => undefined);
    await expect(rust.invoke("hang", {}, { timeoutMs: 50 })).rejects.toThrow("hang timed out");
    await expect(slow).rejects.toThrow("stopped answering");
    expect(exits).toHaveLength(1);
  });
});

describe("slow slots", () => {
  it("keeps a slot for the person's slow request while batches and others fill theirs", async () => {
    const { rust } = host();
    const calls = [
      rust.invoke("web_find_pdf", { hold: true, n: 1, $background: true }),
      rust.invoke("web_find_pdf", { hold: true, n: 2, $background: true }),
      rust.invoke("web_find_pdf", { hold: true, n: 3, $background: true }),
      rust.invoke("web_search", { hold: true, n: 4 }),
      rust.invoke("web_lookup", { hold: true, n: 5 }),
      rust.invoke("web_find_pdf", { hold: true, n: 6 }, { gesture: true }),
    ];
    for (const call of calls) call.catch(() => undefined);
    await pause(100);
    // Two background, one other foreground (three not the person's), then the person's own;
    // the third batch item and the second foreground one wait.
    expect(await rust.invoke<string[]>("seen")).toEqual(["web_find_pdf:background", "web_find_pdf:background", "web_search:foreground", "web_find_pdf:foreground", "seen:foreground"]);
  });

  it("marks the person's slow calls while capping them at foreground", () => {
    expect(classifyHostRequest("web_find_pdf", {}, { gesture: true })).toEqual({ rank: 1, slow: true, user: true });
    expect(classifyHostRequest("web_find_pdf", {}, { priority: "interactive" })).toEqual({ rank: 1, slow: true, user: true });
    expect(classifyHostRequest("web_find_pdf", { $background: true }, { gesture: true })).toEqual({ rank: 3, slow: true, user: false });
    expect(classifyHostRequest("web_find_pdf", {}, {})).toEqual({ rank: 1, slow: true, user: false });
  });
});
