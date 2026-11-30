/** Registry/native plumbing only. Schemas and input preparation live in key-actions. */
import { ActionRunError, unwrapActionReply, type ActionCatalogue, type ActionDispatch, type ActionReply, type ActionTransportOptions } from "../shared/actions";
import { actionWorkspace } from "./actions";
import type { Registry } from "./workspaces";

interface Dependencies {
  registry: Pick<Registry, "invoke" | "rename" | "setAppearance">;
  refreshWorkspaces(): Promise<unknown>;
  launcherChanged(): void;
  fill?(command: string, args: Record<string, unknown>, workspaceId: string): Promise<unknown>;
}
const commands: Record<string, string> = {
  "workspace.info": "workspace_info", "workspace.rename": "workspace_rename", "workspace.appearance.set": "workspace_set_appearance",
  "workspace.fill.start": "fill_start", "workspace.fill.pause": "fill_pause", "workspace.fill.resume": "fill_resume", "workspace.fill.cancel": "fill_cancel",
  "workspace.fill.active": "fill_active",
};
export function isWorkspaceAction(name: string): boolean {
  return Object.hasOwn(commands, name);
}
/** The old identity mutations are shell-only, even for a reader in the same workspace. */
export function requireWorkspaceActionOwner(name: string | undefined, isShell: boolean): void {
  if ((name === "workspace.rename" || name === "workspace.appearance.set") && !isShell) throw Error("Only the workspace shell can perform this operation");
}
export class WorkspaceActions {
  private catalogue?: Promise<ActionCatalogue>;
  constructor(private readonly deps: Dependencies) {}
  handles = isWorkspaceAction;
  /** Also used by the legacy IPC so native registry/menu hooks have one implementation. */
  async rename(workspaceId: string, name: string) {
    const result = await this.deps.registry.rename(workspaceId, name);
    await this.deps.refreshWorkspaces();
    this.deps.launcherChanged();
    return result;
  }
  async setAppearance(workspaceId: string, icon: string, color: string) {
    const result = await this.deps.registry.setAppearance(workspaceId, icon, color);
    this.deps.launcherChanged();
    return result;
  }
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
    if (call.workspaceId !== workspaceId || call.command !== commands[name]) throw Error("Main action preparation returned an unexpected target");
    if (name === "workspace.rename") return this.rename(workspaceId, call.args.name as string);
    if (name === "workspace.appearance.set") return this.setAppearance(workspaceId, call.args.icon as string, call.args.color as string);
    if (name.startsWith("workspace.fill.")) {
      if (!this.deps.fill) throw new ActionRunError({ action: name, code: "target_unavailable", message: "The fill driver is unavailable" });
      return this.deps.fill(call.command, call.args, workspaceId);
    }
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
