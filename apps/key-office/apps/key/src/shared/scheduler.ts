// The sealed scheduler's activity, as `scheduler.activity.list` answers it (crates/key-scheduler
// activity.rs), and the user's controls over a plugin.
export type PluginState = "active" | "idle" | "resident" | "paused" | "unloaded";
export interface SchedulerLimits { callMs: number; memoryMb: number }
export interface ResidentBudget { cpuMsPerHour: number; memoryMb: number; wakeupsPerHour: number }
export interface ActivityRow {
  plugin: string; name: string; layer: "core" | "app" | "user" | "kernel" | "shell";
  state: PluginState; pausedBy: "user" | "pressure" | null;
  lastActivation: { kind: string; name?: string } | null; lastUsed: number; share: number;
  cpuMsMinute: number; cpuMsHour: number; cpuMsTotal: number; wallMsTotal: number;
  memoryBytes: number; peakMemoryBytes: number; netBytes: number; netBytesHour: number;
  tokens: number; tokensHour: number; wakeups: number; wakeupsHour: number; residentMs: number;
  calls: number; errors: number; overruns: number; queued: number; running: number; views: number;
  residentRequested: string | null; residentGrant: ResidentBudget | null;
  limits: SchedulerLimits; defaultLimits: SchedulerLimits; sandboxed: boolean;
  /** dueAt: when it is due (a period after its last run, or the time it asked for); nextRun:
   *  when the ledger will wake it as things stand (null while it runs, paused or held back). */
  jobs: { id: string; everySecs: number; lastRun: number | null; running: boolean; dueAt?: number; nextRun?: number | null }[];
  overBudget: string | null;
  /** Background work that ran without a permit in the last hour: the kernel did not answer a
   *  host within 120 s, so the host ran it anyway. */
  permitFallbacks?: number; lastPermitFallback?: number | null;
  /** A sandboxed JS plugin: its share of its hidden renderer, estimated (main/plugin-runtime/worker-usage.ts). */
  worker?: { renderer: string; estimated: true };
  /** A hidden renderer that runs JS plugins' workers: its measured total. */
  renderer?: { workers: number; tier: string; pid?: number };
}
export interface SchedulerSignals { userIdleSecs: number; onPower: boolean; lowPowerMode: boolean; thermal: "nominal" | "fair" | "serious" | "critical"; memory: "normal" | "warning" | "critical" }
export interface SchedulerActivity {
  now: number; signals: SchedulerSignals; borrowing: boolean; pressure: "none" | "shed" | "critical";
  summary: string; slots: number; backgroundLimit: number; rows: ActivityRow[];
}
export type SchedulerControl =
  | { kind: "pause" | "resume" | "unload"; plugin: string }
  | ({ kind: "limits"; plugin: string } & SchedulerLimits)
  | { kind: "resident"; plugin: string; granted: boolean; budget?: ResidentBudget | null };
/** What an uninstall does with the plugin's data in each workspace (K4's uninstall sheet). */
export type UninstallData = "keep" | "exportThenDelete" | "delete";
/** The kernel's `plugin.uninstall` answer, with how the data step went in each workspace. */
export interface UninstallResult {
  plugin: string; name: string; turnedOff: string[];
  workspaces?: { workspaceId: string; ok: boolean; error?: string }[];
}
/** The kernel's `plugin.install` answer (M2): what the package asks for, and whether it was
 *  installed (false for the install sheet's dry run). */
export interface InstallAnswer {
  plugin: string; name: string; version: string; publisher: string; description: string;
  runtime: string;
  permissions: { permission: { kind: string } & Record<string, unknown>; reason: string; optional?: boolean }[];
  consumes?: string[]; provides?: string[];
  installed: boolean; root?: string; files?: number; bytes?: number;
}
export interface SchedulerBridge {
  /** The kernel's ledger, the only one. */
  activity(): Promise<SchedulerActivity>;
  control(request: SchedulerControl): Promise<SchedulerActivity>;
  /** `plugin.uninstall`: an installed plugin leaves Key; its data follows `data`. */
  uninstall?(plugin: string, data: UninstallData): Promise<UninstallResult>;
  /** `plugin.install`: checks (dryRun) or installs the plugin package folder at `path`. */
  install?(path: string, dryRun: boolean): Promise<InstallAnswer>;
}
