/** Registry/native plumbing only. Schemas and input preparation live in key-actions. */
import { ActionRunError, unwrapActionReply, type ActionCatalogue, type ActionDispatch, type ActionReply, type ActionTransportOptions } from "../shared/actions";
import { actionWorkspace } from "./actions";
import type { Registry } from "./workspaces";

interface Dependencies {
  registry: Pick<Registry, "invoke">;
}
export function isWorkspaceAction(name: string): boolean {
  return name === "workspace.info";
}
export class WorkspaceActions {
  private catalogue?: Promise<ActionCatalogue>;
  constructor(private readonly deps: Dependencies) {}
  handles = isWorkspaceAction;
  async list(workspaceId: string) {
    actionWorkspace("actions.list", workspaceId);
    const pending = this.catalogue ??= this.deps.registry.invoke<ActionCatalogue>("actions_main_list", {}, workspaceId);
    let catalogue: ActionCatalogue;
    try { catalogue = await pending; }
    catch (error) { if (this.catalogue === pending) this.catalogue = undefined; throw error; }
    if (catalogue.version !== 1) throw Error(`Unsupported main action catalogue version ${catalogue.version}`);
    if (catalogue.actions.some(spec => spec.target !== "main" || !isWorkspaceAction(spec.name))) throw Error("Main host returned an action owned by another target");
    return structuredClone(catalogue.actions);
  }
  async run(name: string, params: Record<string, unknown>, options?: ActionTransportOptions): Promise<unknown> {
    if (!isWorkspaceAction(name)) throw new ActionRunError({ action: name, code: "unknown_action", message: "No such workspace action" });
    const workspaceId = actionWorkspace(name, params.workspaceId);
    const call = unwrapActionReply(await this.deps.registry.invoke<ActionReply<ActionDispatch & { workspaceId: string }>>(
      "actions_main_prepare", { action: name, params }, workspaceId,
    ));
    // The preparer is a closed Rust catalogue, never an arbitrary command transport.
    if (call.workspaceId !== workspaceId || call.command !== "workspace_info") throw Error("Main action preparation returned an unexpected target");
    return this.deps.registry.invoke(call.command, {
      ...call.args,
      ...(options?.background === undefined ? {} : { $background: options.background }),
      ...(options?.supersede === undefined ? {} : { $supersede: options.supersede }),
    }, workspaceId, options && {
      ...(options.gesture === undefined ? {} : { gesture: options.gesture }),
      ...(options.priority === undefined ? {} : { priority: options.priority }),
    });
  }
}
