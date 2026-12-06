// S12: the `quickActions` contribution point (key-plugin-api `QuickAction`) and pins. A quick
// action is a command a plugin offers for the sidebar or the bottom bar (New note, Database
// search); the person pins it there, or pins any palette command (shared/bars.ts keeps the
// choice). First-party plugins declare theirs in their manifests; installed plugins' come with
// their UI (plugin-ui/register.tsx). A pin runs through the command registry, so the command's
// `when` and enabled state apply; a plugin action no command wraps runs through the plugin's
// own action call, with its permissions.
import type { QuickAction } from "@key/plugin-api";
import { commandRegistry, type CommandRegistry } from "../commands/registry";
import type { IconName } from "../icons";
import { isIconName } from "../icons";
import { chooseLayout, activeLayout } from "../theme/layout-store";
import { barsFor, commandPin, hasOwnBars, keepAbsent, withPin, type BarChoice, type BarName } from "../../shared/bars";
import type { ActiveLayout, LayoutChoice } from "../../shared/shell-layout";
import { isPluginEnabled } from "./lifecycle";
import { pluginManifests, type PluginManifest } from "./plugin-manifests";
import { ContributionPoint, type PluginId } from "./registry";

export type QuickActionData = QuickAction & { plugin: PluginId };
export const quickActions = new ContributionPoint<QuickActionData, undefined>("quickActions", (d) => `${d.plugin}/${d.id}`);

/** Adds `owner`'s quick action; returns the function that takes it away. */
export const contributeQuickAction = (owner: PluginId, action: QuickAction) => quickActions.contribute(owner, { ...action, plugin: owner }, undefined);

/** The first-party manifests' quick actions, contributed once with the renderer. */
export function declareManifestQuickActions(manifests: readonly PluginManifest[] = pluginManifests): () => void {
  const undo = manifests.flatMap((m) => ((m.contributes as { quickActions?: QuickAction[] } | undefined)?.quickActions ?? []).map((q) => contributeQuickAction(m.id, q)));
  return () => undo.forEach((u) => u());
}
declareManifestQuickActions();

/** What a pin shows and runs, or undefined while its plugin or command is gone (it keeps its
 *  place in the bar and comes back with them). */
export interface ResolvedPin {
  target: string;
  title: string;
  icon: IconName;
  /** The command it runs (a quick action's or the pinned one). */
  command: string;
  params?: Record<string, unknown>;
  plugin?: PluginId;
}

export function resolvePin(target: string, registry: CommandRegistry = commandRegistry, enabled: (id: string) => boolean = isPluginEnabled): ResolvedPin | undefined {
  if (target.startsWith("command:")) {
    const id = target.slice(8);
    const spec = registry.get(id);
    if (!spec) return undefined;
    return { target, title: spec.title, icon: spec.icon && isIconName(spec.icon) ? spec.icon : "command", command: id };
  }
  const found = quickActions.all().find((e) => `${e.data.plugin}/${e.data.id}` === target);
  if (!found || !enabled(found.owner)) return undefined;
  const q = found.data;
  return { target, title: q.title, icon: isIconName(q.icon) ? q.icon : "puzzle", command: q.command, plugin: q.plugin, ...(q.params ? { params: q.params as Record<string, unknown> } : {}) };
}

/** Runs a pin: through the command registry (the window's command context, `key:command`), else
 *  as its plugin's action with its params. */
export async function runPin(pin: ResolvedPin, invoke?: (action: string, params: Record<string, unknown>) => Promise<unknown>, registry: CommandRegistry = commandRegistry): Promise<void> {
  if (registry.get(pin.command)) {
    window.dispatchEvent(new CustomEvent("key:command", { detail: pin.command }));
    return;
  }
  if (!pin.plugin || !invoke) throw Error(`${pin.title} is not available right now`);
  await invoke(pin.command, pin.params ?? {});
}

/** Every quick action a running plugin offers, and every command, as the Customise sheet and
 *  `ui.quickActions.list` list them. */
export function pinCandidates(registry: CommandRegistry = commandRegistry, enabled: (id: string) => boolean = isPluginEnabled): ResolvedPin[] {
  const actions = quickActions.all().filter((e) => enabled(e.owner)).map((e) => resolvePin(`${e.data.plugin}/${e.data.id}`, registry, enabled)!).filter(Boolean);
  const commands = registry.list().map((spec) => resolvePin(commandPin(spec.id), registry, enabled)!).filter(Boolean);
  return [...actions, ...commands];
}

/** Pins or unpins `target` in `bar`, where this window's workspace keeps its bars (its own, if it
 *  has them, else the app-wide ones). */
export function setPinned(bar: BarName, target: string, pinned: boolean, workspaceId?: string, choose: (choice: LayoutChoice) => Promise<unknown> = chooseLayout, layout: () => ActiveLayout = activeLayout): Promise<unknown> {
  const now = layout();
  const own = hasOwnBars(now, workspaceId);
  try {
    return choose({ [bar]: withPin(barsFor(now, workspaceId)[bar], target, pinned), ...(own ? { workspace: workspaceId } : {}) });
  } catch (error) {
    return Promise.reject(error);
  }
}
/** Whether `target` is pinned to `bar` in this window's workspace. */
export const isPinned = (bar: BarName, target: string, workspaceId?: string) => (barsFor(activeLayout(), workspaceId)[bar].pins ?? []).includes(target);

/** Opens the Customise sheet for a bar in this window (App draws it). */
export const customiseBar = (bar: BarName) => window.dispatchEvent(new CustomEvent("key:customise-bar", { detail: bar }));

/** S12's actions (`ui.layout.get`, `ui.layout.set`, `ui.quickActions.list`, `ui.pin.add`,
 *  `ui.pin.remove`), answered by the window's shell for its workspace. `rows` lists a bar's
 *  entries as Customise does (theme/CustomiseBars.tsx). */
export function installBarActions(
  actions: { handle(action: "ui.layout.get" | "ui.layout.set" | "ui.quickActions.list" | "ui.pin.add" | "ui.pin.remove", handler: (p: Record<string, unknown>) => unknown): () => void },
  window: { workspaceId(): string | undefined; rows(bar: BarName, choice: BarChoice): { id: string; title: string; hidden: boolean; pin?: string; available: boolean }[] },
  choose: (choice: LayoutChoice) => Promise<unknown> = chooseLayout,
  layout: () => ActiveLayout = activeLayout,
): () => void {
  const state = () => {
    const workspaceId = window.workspaceId();
    const bars = barsFor(layout(), workspaceId);
    const bar = (name: BarName) => ({
      order: bars[name].order ?? [],
      hidden: bars[name].hidden ?? [],
      pins: bars[name].pins ?? [],
      entries: window.rows(name, bars[name]).map((r) => ({ id: r.id, title: r.title, kind: r.pin ? ("pin" as const) : ("entry" as const), hidden: r.hidden, available: r.available })),
    });
    return { workspaceId: workspaceId ?? null, own: hasOwnBars(layout(), workspaceId), sidebar: bar("sidebar"), bottomBar: bar("bottomBar") };
  };
  const offs = [
    actions.handle("ui.layout.get", () => state()),
    actions.handle("ui.layout.set", async (p) => {
      const { bar, order, hidden, scope } = p as { bar: BarName; order?: string[]; hidden?: string[]; scope?: "app" | "workspace" | "followApp" };
      const workspaceId = window.workspaceId();
      if ((scope === "workspace" || scope === "followApp") && !workspaceId) throw Error("This window has no workspace");
      if (scope === "followApp") {
        await choose({ workspace: workspaceId, forgetWorkspace: true });
        return state();
      }
      const workspace = scope === "workspace" || (scope === undefined && hasOwnBars(layout(), workspaceId));
      const current = workspace ? barsFor(layout(), workspaceId)[bar] : ((bar === "sidebar" ? layout().sidebar : layout().bottomBar) ?? {});
      const shown = window.rows(bar, current).map((r) => r.id);
      const next: BarChoice = { ...current, ...(order ? { order: keepAbsent([...order, ...shown.filter((id) => !order.includes(id))], current.order) } : {}), ...(hidden ? { hidden } : {}) };
      await choose({ [bar]: next, ...(workspace ? { workspace: workspaceId } : {}) });
      return state();
    }),
    actions.handle("ui.quickActions.list", () => ({
      actions: pinCandidates().map((c) => ({ target: c.target, title: c.title, icon: c.icon, command: c.command, plugin: c.plugin ?? null, kind: c.plugin ? ("quickAction" as const) : ("command" as const) })),
    })),
    ...(["ui.pin.add", "ui.pin.remove"] as const).map((name) =>
      actions.handle(name, async (p) => {
        const { bar, target } = p as { bar: BarName; target: string };
        if (name === "ui.pin.add" && !resolvePin(target)) throw Error(`Nothing to pin: ${target} is not a quick action of a running plugin or a command`);
        await setPinned(bar, target, name === "ui.pin.add", window.workspaceId(), choose, layout);
        return state();
      }),
    ),
  ];
  return () => offs.forEach((off) => off());
}
