// Cross-process: workspace hosts (simulated here by their channel's messages) take background
// slots from the real kernel's ledger and report to it; the kernel grants waiting slots and
// tells every host what is held. No host keeps a ledger.
import { afterAll, expect, it } from "vitest";
import { kernel } from "./kernel/client";
import { SchedulerBridge } from "./scheduler-bridge";

const sent: { host: string; args: Record<string, unknown> }[] = [];
const bridge = new SchedulerBridge({ kernel, toHost: async (host, args) => void sent.push({ host, args }), running: () => ["w1", "w2"], tickMs: 50 });
const unsubscribe = kernel().onEvent((name, result) => void bridge.kernelEvent(name, result));
afterAll(() => { unsubscribe(); bridge.stop(); });
const settle = () => new Promise((r) => setTimeout(r, 150));
const grantsTo = (host: string) => sent.filter((m) => m.host === host && Array.isArray(m.args.granted)).flatMap((m) => m.args.granted as number[]);

it("grants hosts' slots from the kernel's ledger, queues past its limit and hands waiting slots on", async () => {
  await bridge.start();
  expect(bridge.prelude()).toEqual({ command: "scheduler_remote", args: { attach: true, held: [], backgroundLimit: expect.any(Number) } });
  const { backgroundLimit } = await kernel().scheduler.held();
  for (let ticket = 1; ticket <= backgroundLimit + 1; ticket++) expect(bridge.hostEvent("w1", "scheduler.permit.request", { ticket, plugin: "org.key.feeds", class: "background", kind: "work" })).toBe(true);
  await settle();
  expect(grantsTo("w1")).toEqual(Array.from({ length: backgroundLimit }, (_, i) => i + 1));
  bridge.hostEvent("w1", "scheduler.permit.finish", { ticket: 1, usage: { cpuMs: 30, wallMs: 40, netBytes: 0, tokens: 0 }, ok: true });
  await settle();
  expect(grantsTo("w1")).toContain(backgroundLimit + 1);
  for (let ticket = 2; ticket <= backgroundLimit + 1; ticket++) bridge.hostEvent("w1", "scheduler.permit.finish", { ticket, usage: { cpuMs: 1, wallMs: 1, netBytes: 0, tokens: 0 }, ok: true });
  await settle();
  const activity = await kernel().scheduler.action<{ rows: { plugin: string; cpuMsTotal: number }[] }>("scheduler.activity.list", {});
  expect(activity.rows.find((r) => r.plugin === "org.key.feeds")!.cpuMsTotal).toBeGreaterThanOrEqual(30);
});

it("books hosts' reports in the kernel and tells every host what is held", async () => {
  expect(bridge.hostEvent("w2", "scheduler.report", { reports: [{ kind: "usage", plugin: "org.key.fill", usage: { cpuMs: 0, wallMs: 0, netBytes: 0, tokens: 700 } }, { kind: "residency", plugin: "org.key.databases", target: "db", state: "shown" }] })).toBe(true);
  expect(bridge.hostEvent("w2", "library-changed", {})).toBe(false);
  await settle();
  const activity = await kernel().scheduler.action<{ rows: { plugin: string; tokens: number; views: number }[] }>("scheduler.activity.list", {});
  expect(activity.rows.find((r) => r.plugin === "org.key.fill")!.tokens).toBeGreaterThanOrEqual(700);
  expect(activity.rows.find((r) => r.plugin === "org.key.databases")!.views).toBeGreaterThanOrEqual(1);
  await kernel().scheduler.action("scheduler.plugin.pause", { plugin: "org.key.metadata" });
  await settle();
  for (const host of ["w1", "w2"]) expect(sent.filter((m) => m.host === host && Array.isArray(m.args.held)).at(-1)!.args.held).toEqual(["org.key.metadata"]);
  expect(bridge.prelude().args).toMatchObject({ held: ["org.key.metadata"] });
  await kernel().scheduler.action("scheduler.plugin.resume", { plugin: "org.key.metadata" });
});

it("asks a host's running slot back when the person works in another window", async () => {
  const ticket = 501;
  bridge.hostEvent("w1", "scheduler.permit.request", { ticket, plugin: "org.key.feeds", class: "background", kind: "work" });
  await settle();
  expect(grantsTo("w1")).toContain(ticket);
  bridge.hostEvent("w2", "scheduler.report", { reports: [{ kind: "interaction" }] });
  await settle();
  expect(sent.filter((m) => m.host === "w1" && Array.isArray(m.args.yield)).flatMap((m) => m.args.yield as number[])).toContain(ticket);
  bridge.hostEvent("w1", "scheduler.permit.finish", { ticket, usage: { cpuMs: 1, wallMs: 1, netBytes: 0, tokens: 0 }, ok: true });
  await settle();
});

it("asks the kernel to run a host package's own job now, as that plugin", async () => {
  const woken: unknown[] = [];
  const off = kernel().onEvent((name, result) => void (name === "scheduler.jobs.wake" && woken.push(result)));
  expect(bridge.hostEvent("w1", "scheduler.job.run", { plugin: "org.key.metadata", job: "lookups" })).toBe(true);
  await settle();
  off();
  expect(woken).toContainEqual({ plugin: "org.key.metadata", job: "lookups" });
});
