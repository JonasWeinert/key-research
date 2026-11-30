// The one door for callers main stamps outside the renderer IPC and B2's dispatcher: plugin
// worker ports, WASM hosts and webview bridges (K5, K8). It sends (caller, action, params) to
// the kernel and executes only what it approves (ActionCatalogueService.replyAs).
import type { ActionReply } from "../../shared/actions";
import type { Caller } from "../../shared/kernel";
import type { ActionCatalogueService, ActionHosts } from "../actions";

type RuntimeRun = NonNullable<ActionHosts["runtime"]>["run"];

export class KernelGate {
  constructor(private readonly catalogue: Pick<ActionCatalogueService, "replyAs" | "useRuntime" | "useHooks">) {}
  /** A call from `caller`; `gesture` marks a click or keystroke, `workspaceId` the workspace it acts in. */
  reply(caller: Caller, action: string, params: Record<string, unknown>, options: { gesture?: boolean; workspaceId?: string } = {}): Promise<ActionReply> {
    return this.catalogue.replyAs(caller, action, params, options.gesture === undefined ? undefined : { gesture: options.gesture }, options.workspaceId ? { workspaceId: options.workspaceId } : {});
  }
  /** Where plugins' hook listeners run (`action.run` interceptors before a call; K6). */
  useHooks(run: NonNullable<ActionHosts["hooks"]>["run"]): void {
    this.catalogue.useHooks({ run });
  }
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
