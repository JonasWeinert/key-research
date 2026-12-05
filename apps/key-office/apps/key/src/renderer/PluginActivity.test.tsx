// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import PluginActivity, { jobNext } from "./PluginActivity";
import type { ActivityRow, SchedulerActivity, SchedulerBridge } from "../shared/scheduler";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLDivElement;
afterEach(async () => { if (root) await act(async () => root.unmount()); host?.remove(); });

const limits = { callMs: 5000, memoryMb: 32 };
const row = (plugin: string, name: string, extra: Partial<ActivityRow> = {}): ActivityRow => ({
  plugin, name, layer: "app", state: "idle", pausedBy: null, lastActivation: null, lastUsed: 1, share: 10, cpuMsMinute: 0, cpuMsHour: 0, cpuMsTotal: 0, wallMsTotal: 0,
  memoryBytes: 0, peakMemoryBytes: 0, netBytes: 0, netBytesHour: 0, tokens: 0, tokensHour: 0, wakeups: 0, wakeupsHour: 0, residentMs: 0, calls: 0, errors: 0, overruns: 0,
  queued: 0, running: 0, views: 0, residentRequested: null, residentGrant: null, limits, defaultLimits: limits, sandboxed: false, jobs: [], overBudget: null, ...extra,
});
const activity = (rows: ActivityRow[]): SchedulerActivity => ({ now: 1, signals: { userIdleSecs: 0, onPower: true, lowPowerMode: false, thermal: "nominal", memory: "normal" }, borrowing: false, pressure: "none", summary: "Background work keeps to its share: you are using the Mac", slots: 8, backgroundLimit: 2, rows });

it("shows when a host ran a plugin's work without waiting for the kernel's slot", async () => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const rows = [row("org.key.metadata", "Metadata", { permitFallbacks: 1, lastPermitFallback: Date.UTC(2026, 11, 4, 9, 30), overBudget: "Its background work ran 1 time without a slot in the last hour: Key's kernel did not answer within 2 minutes" })];
  const api: SchedulerBridge = { activity: vi.fn(async () => activity(rows)), control: vi.fn(async () => activity(rows)) };
  await act(async () => root.render(<PluginActivity api={api} interval={60_000} />));
  expect(host.textContent).toContain("1 over budget");
  await act(async () => (host.querySelector("tbody tr") as HTMLElement).click());
  expect(host.textContent).toContain("did not answer within 2 minutes");
  expect(host.textContent).toContain("Last ran without a slot at");
});

it("sorts, flags over-budget plugins, pauses and raises limits through the scheduler", async () => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  let rows = [row("org.key.feeds", "Feeds", { cpuMsMinute: 5 }), row("x.graph", "Citation Graph", { layer: "user", sandboxed: true, cpuMsMinute: 900, overBudget: "Uses 81 MB" }), row("org.key.pdf", "PDF", { layer: "core", cpuMsMinute: 50 })];
  const answer = (): SchedulerActivity => activity(structuredClone(rows));
  const api: SchedulerBridge = {
    activity: vi.fn(async () => answer()),
    control: vi.fn(async (request) => {
      if (request.kind === "pause") rows = rows.map((r) => (r.plugin === request.plugin ? { ...r, state: "paused", pausedBy: "user" } : r));
      if (request.kind === "limits") rows = rows.map((r) => (r.plugin === request.plugin ? { ...r, limits: { callMs: request.callMs, memoryMb: request.memoryMb } } : r));
      return answer();
    }),
    uninstall: vi.fn(async () => ({ plugin: "x.graph", name: "Citation Graph", turnedOff: [] })),
  };
  await act(async () => root.render(<PluginActivity api={api} interval={60_000} />));
  const names = () => [...host.querySelectorAll("tbody tr")].map((tr) => tr.querySelector(".kx-activity-plugin")!.textContent);
  expect(names()).toEqual(["Citation Graph", "PDF", "Feeds"]);
  expect(host.textContent).toContain("1 over budget");
  expect(host.querySelector('[aria-label="Over budget"]')).not.toBeNull();
  const header = (label: string) => [...host.querySelectorAll("th button")].find((b) => b.textContent === label) as HTMLButtonElement;
  await act(async () => header("Plugin").click());
  expect(names()).toEqual(["Citation Graph", "Feeds", "PDF"]);
  expect(header("Plugin").parentElement!.getAttribute("aria-sort")).toBe("ascending");
  const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
  expect(button("Pause").disabled).toBe(true);
  await act(async () => (host.querySelectorAll("tbody tr")[1] as HTMLElement).click());
  expect(button("Uninstall…").disabled).toBe(true);
  await act(async () => button("Pause").click());
  expect(api.control).toHaveBeenCalledWith({ kind: "pause", plugin: "org.key.feeds" });
  expect(host.textContent).toContain("Paused");
  expect(button("Resume")).toBeDefined();
  // Limits are raised, never lowered below Key's defaults.
  const memory = host.querySelectorAll<HTMLInputElement>(".kx-activity-limits input")[1];
  const set = (input: HTMLInputElement, value: string) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(async () => set(memory, "16"));
  expect(button("Raise limits").disabled).toBe(true);
  await act(async () => set(memory, "128"));
  await act(async () => button("Raise limits").click());
  expect(api.control).toHaveBeenLastCalledWith({ kind: "limits", plugin: "org.key.feeds", callMs: 5000, memoryMb: 128 });
  // An installed plugin can be uninstalled.
  await act(async () => (host.querySelectorAll("tbody tr")[0] as HTMLElement).click());
  expect(button("Uninstall…").disabled).toBe(false);
});

it("uninstalls an installed plugin through the sheet, with the data choice", async () => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  let rows = [row("x.graph", "Citation Graph", { layer: "user", sandboxed: true })];
  const api: SchedulerBridge = {
    activity: vi.fn(async () => activity(structuredClone(rows))),
    control: vi.fn(async () => activity(structuredClone(rows))),
    uninstall: vi.fn(async (plugin) => { rows = rows.filter((r) => r.plugin !== plugin); return { plugin, name: "Citation Graph", turnedOff: [], workspaces: [{ workspaceId: "w1", ok: true }] }; }),
  };
  await act(async () => root.render(<PluginActivity api={api} interval={60_000} />));
  await act(async () => (host.querySelector("tbody tr") as HTMLElement).click());
  const button = (label: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
  await act(async () => button("Uninstall…").click());
  const sheet = document.querySelector<HTMLFormElement>(".kx-uninstall-sheet")!;
  expect(sheet.textContent).toContain("Uninstall “Citation Graph”?");
  // Keep is the default; the person picks Export, then delete.
  expect(sheet.querySelector<HTMLInputElement>('input[value="keep"]')!.checked).toBe(true);
  await act(async () => sheet.querySelector<HTMLInputElement>('input[value="exportThenDelete"]')!.click());
  await act(async () => button("Uninstall", sheet).click());
  expect(api.uninstall).toHaveBeenCalledWith("x.graph", "exportThenDelete");
  expect(host.textContent).toContain("Citation Graph was uninstalled.");
  expect(host.querySelectorAll("tbody tr")).toHaveLength(0);
});

it("allows a resident slot with the budget the person sets, and changes it", async () => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  let rows = [row("x.sync", "Sync", { layer: "user", residentRequested: "Keeps the sync connection open" })];
  const api: SchedulerBridge = {
    activity: vi.fn(async () => activity(structuredClone(rows))),
    control: vi.fn(async (request) => {
      if (request.kind === "resident") rows = rows.map((r) => ({ ...r, residentGrant: request.granted ? request.budget ?? null : null }));
      return activity(structuredClone(rows));
    }),
  };
  await act(async () => root.render(<PluginActivity api={api} interval={60_000} />));
  await act(async () => (host.querySelector("tbody tr") as HTMLElement).click());
  const fields = () => host.querySelectorAll<HTMLInputElement>(".kx-activity-resident input");
  const set = (input: HTMLInputElement, value: string) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); };
  const button = (label: string) => [...host.querySelectorAll(".kx-activity-resident button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
  expect([...fields()].map((f) => f.value)).toEqual(["60", "64", "60"]);
  await act(async () => set(fields()[1], "0"));
  expect(button("Allow").disabled).toBe(true);
  await act(async () => set(fields()[1], "128"));
  await act(async () => button("Allow").click());
  expect(api.control).toHaveBeenLastCalledWith({ kind: "resident", plugin: "x.sync", granted: true, budget: { cpuMsPerHour: 60_000, memoryMb: 128, wakeupsPerHour: 60 } });
  expect(button("Apply").disabled).toBe(true);
  await act(async () => set(fields()[0], "120"));
  await act(async () => button("Apply").click());
  expect(api.control).toHaveBeenLastCalledWith({ kind: "resident", plugin: "x.sync", granted: true, budget: { cpuMsPerHour: 120_000, memoryMb: 128, wakeupsPerHour: 60 } });
  await act(async () => button("Revoke").click());
  expect(api.control).toHaveBeenLastCalledWith({ kind: "resident", plugin: "x.sync", granted: false });
});

it("shows each scheduled job's cadence, last run and next run", async () => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  const now = 1_000_000;
  const jobs = [
    { id: "sync", everySecs: 15, lastRun: now - 4_000, running: false, dueAt: now + 11_000, nextRun: now + 11_000 },
    { id: "poll", everySecs: 3_600, lastRun: null, running: true, dueAt: now, nextRun: null },
  ];
  const rows = [row("org.key.bibtex", "BibTeX files", { jobs })];
  const api: SchedulerBridge = { activity: vi.fn(async () => ({ ...activity(rows), now })), control: vi.fn(async () => activity(rows)) };
  await act(async () => root.render(<PluginActivity api={api} interval={60_000} />));
  await act(async () => (host.querySelector("tbody tr") as HTMLElement).click());
  const lines = [...host.querySelectorAll(".kx-activity-jobs li")].map((li) => [...li.querySelectorAll("span")].map((s) => s.textContent));
  expect(lines).toEqual([["sync", "Every 15 s", "Ran 4 s ago", "Next in 11 s"], ["poll", "Every 1 h", "Not run yet", "Running now"]]);
  const r = rows[0];
  expect(jobNext({ ...jobs[0], nextRun: now }, r, now, "none")).toBe("Due now");
  expect(jobNext({ ...jobs[0], nextRun: null }, r, now, "critical")).toBe("Waits until the Mac is under less pressure");
  expect(jobNext(jobs[0], { ...r, pausedBy: "user" }, now, "none")).toBe("Paused");
});
