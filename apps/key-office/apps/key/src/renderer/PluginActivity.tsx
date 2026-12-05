// Settings › Plugins › Activity: the sealed scheduler's ledger, modelled on macOS Activity
// Monitor (plugins.md §2.10). A sortable table of every plugin's CPU, memory, network, AI
// tokens, wake-ups, resident time and state, live; the selected plugin's details below, with
// Pause, Raise limits, a resident slot's budget, Unload and Uninstall (K4's sheet, for an
// installed plugin). Numbers come from every running workspace host.
import { useCallback, useEffect, useMemo, useState } from "react";
import { SectionHeader, Toolbar } from "@key/design-system";
import { Icon } from "./icons";
import { bridge } from "./library-api";
import { PluginUninstallSheet, uninstallSummary } from "./PluginUninstallSheet";
import { kernelPlugins } from "./contributions/lifecycle";
import type { ActivityRow, PluginState, ResidentBudget, SchedulerActivity, SchedulerBridge, SchedulerControl } from "../shared/scheduler";
import "./plugin-activity.css";

const STATE_RANK: Record<PluginState, number> = { active: 0, resident: 1, paused: 2, idle: 3, unloaded: 4 };
const STATE_LABEL: Record<PluginState, string> = { active: "Active", resident: "Resident", paused: "Paused", idle: "Idle", unloaded: "Not loaded" };
const LAYER_LABEL: Record<string, string> = { core: "Core", app: "App", user: "Installed", kernel: "Kernel", shell: "Shell" };
type Column = { key: string; label: string; numeric?: boolean; value: (r: ActivityRow) => number | string; show: (r: ActivityRow) => string };
const ms = (v: number) => (v < 1000 ? `${v} ms` : v < 60_000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v / 60_000)} min`);
const bytes = (v: number) => (v === 0 ? "—" : v < 1024 * 1024 ? `${Math.max(1, Math.round(v / 1024))} KB` : `${(v / 1024 / 1024).toFixed(v < 100 * 1024 * 1024 ? 1 : 0)} MB`);
const count = (v: number) => (v === 0 ? "—" : v < 10_000 ? String(v) : `${(v / 1000).toFixed(0)}k`);
const duration = (v: number) => (v === 0 ? "—" : v < 60_000 ? "<1 min" : v < 3_600_000 ? `${Math.round(v / 60_000)} min` : `${(v / 3_600_000).toFixed(1)} h`);
const COLUMNS: Column[] = [
  { key: "name", label: "Plugin", value: (r) => r.name.toLowerCase(), show: (r) => r.name },
  { key: "cpu", label: "CPU", numeric: true, value: (r) => r.cpuMsMinute * 1e6 + r.cpuMsHour, show: (r) => (r.cpuMsMinute ? ms(r.cpuMsMinute) : "—") },
  { key: "memory", label: "Memory", numeric: true, value: (r) => r.memoryBytes, show: (r) => bytes(r.memoryBytes) },
  { key: "network", label: "Network", numeric: true, value: (r) => r.netBytes, show: (r) => bytes(r.netBytes) },
  { key: "tokens", label: "Tokens", numeric: true, value: (r) => r.tokens, show: (r) => count(r.tokens) },
  { key: "wakeups", label: "Wake-ups", numeric: true, value: (r) => r.wakeups, show: (r) => count(r.wakeups) },
  { key: "resident", label: "Loaded", numeric: true, value: (r) => r.residentMs, show: (r) => duration(r.residentMs) },
  { key: "state", label: "Status", value: (r) => STATE_RANK[r.state], show: (r) => STATE_LABEL[r.state] },
];

/** A span of time, short: "12 s", "5 min", "3 h", "2 d". */
const span = (v: number) => (v < 60_000 ? `${Math.max(1, Math.round(v / 1000))} s` : v < 3_600_000 ? `${Math.round(v / 60_000)} min` : v < 86_400_000 ? `${Math.round(v / 3_600_000)} h` : `${Math.round(v / 86_400_000)} d`);
const cadence = (secs: number) => `Every ${span(secs * 1000)}`;

type Job = ActivityRow["jobs"][number];
/** When a job runs next, as the ledger sees it now. */
export function jobNext(job: Job, row: ActivityRow, now: number, pressure: SchedulerActivity["pressure"] | undefined): string {
  if (job.running) return "Running now";
  if (row.pausedBy === "user") return "Paused";
  if (job.nextRun === undefined) return "";
  if (job.nextRun === null) return pressure === "critical" ? "Waits until the Mac is under less pressure" : "Waits for you to step away";
  return job.nextRun <= now + 500 ? "Due now" : `Next in ${span(job.nextRun - now)}`;
}

function JobList({ row, activity }: { row: ActivityRow; activity?: SchedulerActivity }) {
  const now = activity?.now ?? Date.now();
  return (
    <div className="kx-activity-jobs">
      <strong>Scheduled jobs</strong>
      <ul>{row.jobs.map((job) => {
        const next = jobNext(job, row, now, activity?.pressure);
        const late = job.dueAt !== undefined && job.nextRun != null && job.nextRun > Math.max(job.dueAt, now) + 500;
        return (
          <li key={job.id}>
            <span className="kx-activity-job-name">{job.id}</span>
            <span>{cadence(job.everySecs)}</span>
            <span>{job.lastRun === null ? "Not run yet" : `Ran ${span(Math.max(0, now - job.lastRun))} ago`}</span>
            <span className={`kx-activity-job-next${job.running ? " is-running" : ""}`} title={late ? "Due earlier; it waits for you to step away from the Mac, then runs anyway" : undefined}>{next}</span>
          </li>
        );
      })}</ul>
    </div>
  );
}

function reason(row: ActivityRow): string {
  const a = row.lastActivation;
  if (!a) return "Not used since Key started";
  const what = a.kind === "action" ? `ran ${a.name}` : a.kind === "event" ? `matched ${a.name}` : a.kind === "job" ? `woke for its ${a.name} job` : a.kind === "view" ? "a view shows its data" : a.kind === "resident" ? "its resident slot" : "its own background work";
  return `Last loaded because ${what}`;
}

const schedulerBridge = () => (bridge() as { scheduler?: SchedulerBridge }).scheduler;

/** The kernel's default resident budget (key-scheduler `ResidentBudget::default`). */
export const DEFAULT_RESIDENT_BUDGET: ResidentBudget = { cpuMsPerHour: 60_000, memoryMb: 64, wakeupsPerHour: 60 };
type BudgetDraft = { cpuSecs: string; memoryMb: string; wakeups: string };
const draftOf = (b: ResidentBudget): BudgetDraft => ({ cpuSecs: String(Math.round(b.cpuMsPerHour / 1000)), memoryMb: String(b.memoryMb), wakeups: String(b.wakeupsPerHour) });
/** A draft as a budget, when every field is a whole number in range (memory at least 1 MB). */
export function budgetOf(d: BudgetDraft): ResidentBudget | undefined {
  const cpu = Number(d.cpuSecs), memory = Number(d.memoryMb), wakeups = Number(d.wakeups);
  if (![cpu, memory, wakeups].every((n) => Number.isInteger(n) && n >= 0) || memory < 1) return undefined;
  return { cpuMsPerHour: cpu * 1000, memoryMb: memory, wakeupsPerHour: wakeups };
}
const sameBudget = (a: ResidentBudget | null | undefined, b: ResidentBudget | undefined) => !!a && !!b && a.cpuMsPerHour === b.cpuMsPerHour && a.memoryMb === b.memoryMb && a.wakeupsPerHour === b.wakeupsPerHour;

/** A resident slot: allow it with a budget (CPU, memory and wake-ups an hour), change the budget, or revoke it. */
function ResidentSlot({ row, onControl }: { row: ActivityRow; onControl: (request: SchedulerControl) => void }) {
  const granted = row.residentGrant;
  const [draft, setDraft] = useState<BudgetDraft>(() => draftOf(granted ?? DEFAULT_RESIDENT_BUDGET));
  useEffect(() => setDraft(draftOf(granted ?? DEFAULT_RESIDENT_BUDGET)), [row.plugin, granted?.cpuMsPerHour, granted?.memoryMb, granted?.wakeupsPerHour]);
  const budget = budgetOf(draft);
  return (
    <div className="kx-activity-resident">
      <div className="kx-activity-limits-text"><strong>Resident slot</strong><span>{row.residentRequested}. {granted ? "It stays loaded, within the budget below, and still pauses under pressure." : "It asked to stay loaded; until you allow it, it loads only when used. Set the budget it may use each hour."}</span></div>
      <div className="kx-activity-limit-controls" role="group" aria-label="Resident budget">
        <label>CPU<input type="number" min={0} step={10} value={draft.cpuSecs} onChange={(e) => setDraft({ ...draft, cpuSecs: e.target.value })} /><span>s/h</span></label>
        <label>Memory<input type="number" min={1} step={16} value={draft.memoryMb} onChange={(e) => setDraft({ ...draft, memoryMb: e.target.value })} /><span>MB</span></label>
        <label>Wake-ups<input type="number" min={0} step={10} value={draft.wakeups} onChange={(e) => setDraft({ ...draft, wakeups: e.target.value })} /><span>/h</span></label>
        {granted ? (
          <>
            <button className="kx-settings-button" disabled={!budget || sameBudget(granted, budget)} onClick={() => budget && onControl({ kind: "resident", plugin: row.plugin, granted: true, budget })}>Apply</button>
            <button className="kx-settings-button" onClick={() => onControl({ kind: "resident", plugin: row.plugin, granted: false })}>Revoke</button>
          </>
        ) : (
          <button className="kx-settings-button" disabled={!budget} onClick={() => budget && onControl({ kind: "resident", plugin: row.plugin, granted: true, budget })}>Allow</button>
        )}
      </div>
    </div>
  );
}

export default function PluginActivity({ api = schedulerBridge(), interval = 2000 }: { api?: SchedulerBridge; interval?: number }) {
  const [activity, setActivity] = useState<SchedulerActivity>();
  const [error, setError] = useState<string>();
  const [sort, setSort] = useState<{ key: string; descending: boolean }>({ key: "cpu", descending: true });
  const [selected, setSelected] = useState<string>();
  const [limits, setLimits] = useState<{ callMs: string; memoryMb: string }>();
  const [uninstalling, setUninstalling] = useState<{ id: string; name: string }>();
  const [done, setDone] = useState("");
  const refresh = useCallback(() => api?.activity().then((next) => { setActivity(next); setError(undefined); }, (cause) => setError(String(cause?.message ?? cause))), [api]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), interval);
    return () => clearInterval(timer);
  }, [refresh, interval]);
  const rows = useMemo(() => activity?.rows ?? [], [activity]);
  const sorted = useMemo(() => {
    const column = COLUMNS.find((c) => c.key === sort.key) ?? COLUMNS[0];
    const out = [...rows].sort((a, b) => {
      const x = column.value(a), y = column.value(b);
      const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return order || a.name.localeCompare(b.name);
    });
    return sort.descending ? out.reverse() : out;
  }, [rows, sort]);
  const row = rows.find((r) => r.plugin === selected);
  useEffect(() => setLimits(row ? { callMs: String(row.limits.callMs), memoryMb: String(row.limits.memoryMb) } : undefined), [row?.plugin, row?.limits.callMs, row?.limits.memoryMb]);
  if (!api) return <p className="kx-settings-footnote">Plugin activity is unavailable in this view.</p>;
  const control = (request: SchedulerControl) => api.control(request).then((next) => { setActivity(next); setError(undefined); }, (cause) => setError(String(cause?.message ?? cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")));
  const over = rows.filter((r) => r.overBudget).length;
  const onSort = (key: string) => setSort((old) => ({ key, descending: old.key === key ? !old.descending : COLUMNS.find((c) => c.key === key)?.numeric === true }));
  const builtIn = row && row.layer !== "user";
  // A JS plugin renderer is measured, not controlled: its plugins are.
  const isRenderer = !!row?.renderer;
  const limitValue = limits && { callMs: Number(limits.callMs), memoryMb: Number(limits.memoryMb) };
  const limitsValid = !!row && !!limitValue && limitValue.callMs >= row.defaultLimits.callMs && limitValue.memoryMb >= row.defaultLimits.memoryMb;
  return (
    <div className="kx-activity">
      <div className={`kx-activity-capacity${activity?.borrowing ? " is-borrowing" : ""}`} role="status">
        <Icon name={activity?.borrowing ? "sparkle" : "activity"} />
        <div>
          <strong>{!activity ? "No workspace is open" : activity.borrowing ? "Using spare capacity" : activity.pressure === "critical" ? "Background work paused" : "Background work keeps to its share"}</strong>
          <span>{!activity ? "Plugins run in a workspace's engine; open a workspace to see their activity." : activity.borrowing ? "You are away and the Mac is on power, cool and has memory to spare, so background work spreads out. It steps back the moment you return." : activity.summary.replace(/^Background work keeps to its share: /, "Because ") + "."}</span>
        </div>
        {activity && <dl className="kx-activity-signals">
          <div><dt>Idle</dt><dd>{activity.signals.userIdleSecs < 60 ? "No" : `${Math.round(activity.signals.userIdleSecs / 60)} min`}</dd></div>
          <div><dt>Power</dt><dd>{activity.signals.onPower ? "Adapter" : "Battery"}</dd></div>
          <div><dt>Thermal</dt><dd>{activity.signals.thermal === "nominal" ? "Cool" : activity.signals.thermal === "fair" ? "Warm" : "Hot"}</dd></div>
          <div><dt>Memory</dt><dd>{activity.signals.memory === "normal" ? "Normal" : activity.signals.memory === "warning" ? "Tight" : "Low"}</dd></div>
        </dl>}
      </div>
      {done && <p className="kx-activity-done" role="status">{done}</p>}
      {error && <div className="kx-activity-error" role="alert"><Icon name="warning" /><span>{error}</span><button className="kx-settings-button" onClick={() => void refresh()}>Retry</button></div>}
      <SectionHeader title="Plugins" count={rows.length} actions={over ? <span className="kx-activity-over-count"><Icon name="warning" />{over} over budget</span> : undefined} />
      <Toolbar
        className="kx-activity-toolbar"
        leading={<>
          <button className="kx-settings-button" disabled={!row || isRenderer} onClick={() => row && void control({ kind: row.pausedBy === "user" ? "resume" : "pause", plugin: row.plugin })}><Icon name={row?.pausedBy === "user" ? "play" : "pause"} />{row?.pausedBy === "user" ? "Resume" : "Pause"}</button>
          <button className="kx-settings-button" disabled={!row || isRenderer || row.state === "unloaded" || row.queued + row.running > 0} onClick={() => row && void control({ kind: "unload", plugin: row.plugin })}>Unload now</button>
        </>}
        trailing={<button className="kx-settings-button" disabled={!row || builtIn || isRenderer || !api.uninstall} title={builtIn ? "Built into Key: turn it off in Plugins instead" : undefined} onClick={() => row && setUninstalling({ id: row.plugin, name: row.name })}>Uninstall…</button>}
      />
      <div className="kx-activity-table-wrap">
        <table className="kx-activity-table" aria-label="Plugin activity">
          <thead><tr>{COLUMNS.map((c) => (
            <th key={c.key} scope="col" className={c.numeric ? "is-numeric" : undefined} aria-sort={sort.key === c.key ? (sort.descending ? "descending" : "ascending") : "none"}>
              <button onClick={() => onSort(c.key)}>{c.label}{sort.key === c.key && <Icon name={sort.descending ? "chevronDown" : "chevronUp"} />}</button>
            </th>
          ))}</tr></thead>
          <tbody>{sorted.map((r) => (
            <tr key={r.plugin} aria-selected={r.plugin === selected} tabIndex={0} onClick={() => setSelected(r.plugin)} onKeyDown={(e) => {
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              const next = sorted[sorted.findIndex((x) => x.plugin === r.plugin) + (e.key === "ArrowDown" ? 1 : -1)];
              if (next) { setSelected(next.plugin); (e.currentTarget.parentElement?.children[sorted.indexOf(next)] as HTMLElement | undefined)?.focus(); }
            }}>
              {COLUMNS.map((c) => c.key === "name" ? (
                <td key={c.key} className="kx-activity-name">
                  <span className="kx-activity-plugin">{r.name}{r.overBudget && <span className="kx-activity-flag" title={r.overBudget} aria-label="Over budget"><Icon name="warning" /></span>}</span>
                  {r.worker && <small className="kx-activity-kind" title={`Its share of ${r.worker.renderer}, estimated: workers share one process`}>JS worker · estimate</small>}
                  {r.renderer && <small className="kx-activity-kind" title="Measured: the hidden renderer's whole process">{r.renderer.workers === 1 ? "1 worker" : `${r.renderer.workers} workers`}</small>}
                </td>
              ) : (
                <td key={c.key} className={`${c.numeric ? "is-numeric" : ""} ${c.key === "state" ? `kx-activity-state is-${r.state}` : ""}`}>{c.show(r)}</td>
              ))}
            </tr>
          ))}</tbody>
        </table>
      </div>
      {row?.renderer && (
        <section className="kx-activity-detail" aria-label={`${row.name} details`}>
          <header><div><h4>{row.name}<small>Process</small></h4><span>A hidden, sandboxed renderer that runs {row.renderer.workers === 1 ? "one JS plugin's worker" : `${row.renderer.workers} JS plugins' workers`}. Their rows show an even share of it, estimated.</span></div></header>
          <dl className="kx-activity-facts">
            <div><dt>Memory</dt><dd>{bytes(row.memoryBytes)}</dd></div>
            <div><dt>CPU, last sample</dt><dd>{row.cpuMsMinute ? ms(row.cpuMsMinute) : "—"}</dd></div>
            <div><dt>Workers</dt><dd>{row.renderer.workers}</dd></div>
            {row.renderer.pid !== undefined && <div><dt>Process</dt><dd>{row.renderer.pid}</dd></div>}
          </dl>
        </section>
      )}
      {row && !row.renderer && limits && (
        <section className="kx-activity-detail" aria-label={`${row.name} details`}>
          <header>
            <div><h4>{row.name}<small>{LAYER_LABEL[row.layer] ?? row.layer}</small></h4><span>{reason(row)}{row.pausedBy === "pressure" ? ". Paused while the Mac is under pressure" : ""}</span></div>
          </header>
          {row.overBudget && <p className="kx-activity-over"><Icon name="warning" />{row.overBudget}.</p>}
          {!!row.permitFallbacks && row.lastPermitFallback && <p className="kx-activity-over" role="status"><Icon name="warning" />Last ran without a slot at {new Date(row.lastPermitFallback).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Key's kernel did not answer within 2 minutes, so the work went ahead.</p>}
          <dl className="kx-activity-facts">
            <div><dt>CPU, last minute</dt><dd>{row.cpuMsMinute ? ms(row.cpuMsMinute) : "—"}</dd></div>
            <div><dt>CPU, last hour</dt><dd>{row.cpuMsHour ? ms(row.cpuMsHour) : "—"}</dd></div>
            <div><dt>Calls</dt><dd>{count(row.calls)}{row.errors ? `, ${row.errors} failed` : ""}</dd></div>
            <div><dt>Share</dt><dd>{row.share}</dd></div>
            <div><dt>Jobs</dt><dd>{row.jobs.length ? row.jobs.length : "None"}</dd></div>
          </dl>
          {row.jobs.length > 0 && <JobList row={row} activity={activity} />}
          <div className="kx-activity-limits">
            <div className="kx-activity-limits-text">
              <strong>Safety limits</strong>
              <span>{row.sandboxed ? "A call that runs longer, or an instance that grows larger, is stopped. Raise them for a plugin that needs more." : "Built-in plugins are measured against these, never stopped."}</span>
            </div>
            <div className="kx-activity-limit-controls">
            <label>Per call<input type="number" min={row.defaultLimits.callMs} step={1000} value={limits.callMs} onChange={(e) => setLimits({ ...limits, callMs: e.target.value })} /><span>ms</span></label>
            <label>Memory<input type="number" min={row.defaultLimits.memoryMb} step={16} value={limits.memoryMb} onChange={(e) => setLimits({ ...limits, memoryMb: e.target.value })} /><span>MB</span></label>
            <button className="kx-settings-button" disabled={!limitsValid || (limitValue.callMs === row.limits.callMs && limitValue.memoryMb === row.limits.memoryMb)} onClick={() => limitValue && void control({ kind: "limits", plugin: row.plugin, ...limitValue })}>Raise limits</button>
            <button className="kx-settings-button" disabled={row.limits.callMs === row.defaultLimits.callMs && row.limits.memoryMb === row.defaultLimits.memoryMb} onClick={() => void control({ kind: "limits", plugin: row.plugin, ...row.defaultLimits })}>Reset</button>
            </div>
          </div>
          {row.residentRequested && <ResidentSlot row={row} onControl={(request) => void control(request)} />}
        </section>
      )}
      <PluginUninstallSheet
        api={api}
        plugin={uninstalling}
        open={!!uninstalling}
        onClose={() => setUninstalling(undefined)}
        onDone={(result) => {
          setUninstalling(undefined);
          setSelected(undefined);
          setDone(uninstallSummary(result));
          void kernelPlugins.list().catch(() => undefined);
          void refresh();
        }}
      />
    </div>
  );
}
