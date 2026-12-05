// The one door for callers main stamps outside the renderer IPC and B2's dispatcher: plugin
// worker ports, WASM hosts and webview bridges (K5, K8). It sends (caller, action, params) to
// the kernel and executes only what it approves (ActionCatalogueService.reply). When the kernel
// wants Key to ask first (a plugin's first call in a workspace, Q13; a sealed OS service), the
// gate asks the person through `ask` and calls again with their answer.
import type { ActionReply } from "../../shared/actions";
import type { Caller, KernelDecision } from "../../shared/kernel";
import type { ActionCatalogueService, ActionHosts } from "../actions";

/** What the person answered Key's sheet: allowed here, in all workspaces, or not at all. */
export type GateAnswer = "allow" | "allWorkspaces" | null;
export type GateAsk = (question: { caller: Caller; action: string; reason: string; workspaceId?: string }) => Promise<GateAnswer>;
type RuntimeRun = NonNullable<ActionHosts["runtime"]>["run"];
type HookRun = NonNullable<ActionHosts["hooks"]>["run"];

export class KernelGate {
  constructor(
    private readonly catalogue: Pick<ActionCatalogueService, "replyAs" | "useRuntime" | "useHooks" | "decide" | "reply">,
    private readonly ask?: GateAsk,
  ) {}
  /** A call from `caller`; `gesture` marks a click or keystroke, `workspaceId` the workspace it acts in. */
  async reply(caller: Caller, action: string, params: Record<string, unknown>, options: { gesture?: boolean; workspaceId?: string } = {}): Promise<ActionReply> {
    // A plugin's own data is upgraded through its runtime before it first reads it in a workspace.
    if (caller.kind === "plugin" && this.upgrades && action.startsWith("plugin.data.")) {
      const workspace = options.workspaceId ?? (typeof params.workspaceId === "string" ? params.workspaceId : undefined);
      if (workspace) await this.upgrades(caller.pluginId, workspace);
    }
    const transport = options.gesture === undefined ? undefined : { gesture: options.gesture };
    const extra = options.workspaceId ? { workspaceId: options.workspaceId } : {};
    if (!this.ask) return this.catalogue.replyAs(caller, action, params, transport, extra);
    let decision: KernelDecision = await this.catalogue.decide(caller, action, params, extra);
    const workspaceId = options.workspaceId ?? (typeof params.workspaceId === "string" ? params.workspaceId : undefined);
    // Each question in its own sheet: allowing a workspace (Q13) does not also approve a
    // destructive call, so once the workspace is allowed the call is decided again and anything
    // else it needs (a destructive or sealed confirmation) is asked for on its own.
    for (let round = 0; round < 2 && decision.verdict === "confirm" && decision.by === "key"; round++) {
      const reason = decision.reason;
      const answer = await this.ask({ caller, action: decision.action, reason, ...(workspaceId ? { workspaceId } : {}) });
      if (!answer) break;
      const approved = await this.catalogue.decide(caller, action, params, { ...extra, confirmed: true, ...(answer === "allWorkspaces" ? { grantScope: "all" as const } : {}) });
      if (reason === "workspace" && approved.verdict === "allow") {
        const again = await this.catalogue.decide(caller, action, params, extra) as KernelDecision | undefined;
        if (again?.verdict === "confirm" && again.by === "key" && again.reason !== "workspace") { decision = again; continue; }
      }
      decision = approved;
      break;
    }
    // The caller goes along: a plugin's own data calls run as it (`$plugin`) once approved.
    return this.catalogue.reply(decision.action, params, transport, decision, caller);
  }
  /** Where plugins' hook listeners run (`action.run` interceptors and operation hooks before a
   *  call; K6). With `owns`, it is one of several (K5's JS workers, K8's WASM host). */
  useHooks(run: HookRun, owns?: (pluginId: string) => boolean): void {
    if (!owns) {
      this.catalogue.useHooks({ run });
      return;
    }
    this.hookRunners.push({ owns, run });
    this.catalogue.useHooks({
      run: (pluginId, hook, value, budgetMs) => {
        const runner = this.hookRunners.find((r) => r.owns(pluginId));
        return runner ? runner.run(pluginId, hook, value, budgetMs) : Promise.resolve({ kind: "error" as const, message: `No runtime runs ${pluginId}` });
      },
    });
  }
  private upgrades?: (pluginId: string, workspaceId: string) => Promise<void>;
  /** What runs before a plugin's data calls in a workspace (plugin-runtime/upgrades.ts `ensure`). */
  useDataUpgrades(ensure: (pluginId: string, workspaceId: string) => Promise<void>): void { this.upgrades = ensure; }
  private hookRunners:{ owns(pluginId: string): boolean; run: HookRun }[] = [];
  private runtimes: { owns(pluginId: string): boolean; run: RuntimeRun }[] = [];
  /** The executor for actions the kernel routes to a plugin's own runtime. With `owns`, it is
   *  one of several (K5's JS workers, K8's WASM host), each serving the plugins it owns. */
  useRuntime(run: RuntimeRun, owns?: (pluginId: string) => boolean): void {
    if (!owns) {
      this.catalogue.useRuntime({ run });
      return;
    }
    this.runtimes.push({ owns, run });
    this.catalogue.useRuntime({
      run: (pluginId, name, params) => {
        const runtime = this.runtimes.find((r) => r.owns(pluginId));
        if (!runtime) return Promise.reject(new Error(`No runtime runs ${pluginId}`));
        return runtime.run(pluginId, name, params);
      },
    });
  }
}
