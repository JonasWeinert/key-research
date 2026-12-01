// The `views` contribution point (key-plugin-api `View`): tab content types. A view names the
// content section it draws (`id`) and the item kinds it opens; first-party views are native
// components. WorkspaceContent draws a tab's content through ContributedView, so a content
// type is added by contributing it, not by another branch in the tab's switch.
import { Fragment, useState, type ReactNode } from "react";
import type { View } from "@key/plugin-api";
import { Icon, type IconName } from "../icons";
import type { Invoke, WorkspaceSummary } from "../library-api";
import { isPluginEnabled, kernelPlugins } from "./lifecycle";
import { pluginManifests } from "./plugin-manifests";
import { ContributionPoint, useContributionPoint, type PluginId } from "./registry";

export interface ViewContext<Spec = Record<string, unknown>> {
  invoke: Invoke;
  workspaceId: string;
  viewId: string;
  /** The tab's content spec (`ui.content.open`'s content, with the tab's own fields). */
  spec: Spec;
  /** The tab is shown, and the focused tab of its window. */
  visible: boolean;
  active: boolean;
  /** The tab is put away (its view kept but not drawn). */
  suspended: boolean;
  /** Every workspace on this Mac, and a number that changes when the library does. */
  workspaces: WorkspaceSummary[];
  refreshKey: number;
  /** Runs `work`, showing what fails in the pane's error banner. */
  task(work: () => Promise<unknown>): void;
  /** What Save (⌘S, File › Save) does in this pane; by default it presses its `[data-save-record]` button. */
  onSave(save: (() => void) | null): void;
}

export interface ViewBinding {
  /** Draws the view, or nothing while its spec lacks what it needs. */
  render: (cx: ViewContext<never>) => ReactNode;
  /** The content section it draws, when that is not its id (several views can share one). */
  section?: string;
  /** For a shared section: whether this view draws this tab's spec. */
  accepts?: (spec: never) => boolean;
  /** It draws before the window has a workspace (Home, the library list). */
  workspaceless?: boolean;
}
export type ViewOptions<Spec> = Omit<ViewBinding, "render" | "accepts"> & { accepts?: (spec: Spec) => boolean };

export const views = new ContributionPoint<View, ViewBinding>("views", (d) => d.id);

/** Adds a tab content type owned by `owner`; returns the function that takes it away. */
export function contributeView<Spec>(owner: PluginId, view: View, render: (cx: ViewContext<Spec>) => ReactNode, options: ViewOptions<Spec> = {}) {
  return views.contribute(owner, view, { ...options, render: render as ViewBinding["render"], accepts: options.accepts as ViewBinding["accepts"] });
}

/** The view that draws a tab's content, if one does. */
const viewFor = (section: string, spec: unknown) => views.all().find((v) => (v.native.section ?? v.data.id) === section && (v.native.accepts?.(spec as never) ?? true));

/** Whether a content section is drawn by a contributed view. */
export const isContributedView = (section: string) => views.all().some((v) => (v.native.section ?? v.data.id) === section);

/** The switched-off plugin whose view would draw this section, if one would. */
export function offViewFor(section: string, spec: unknown) {
  return views.registered().find((v) => !isPluginEnabled(v.owner) && (v.native.section ?? v.data.id) === section && (v.native.accepts?.(spec as never) ?? true));
}

/** A tab whose plugin is turned off: it keeps its place and title, says so, and offers to turn
 *  the plugin on (the kernel's `kernel.plugins.setEnabled`), which brings the content back. */
export function PluginOffView({ pluginId, icon }: { pluginId: string; icon?: string }) {
  const name = pluginManifests.find((m) => m.id === pluginId)?.name ?? pluginId;
  const [error, setError] = useState("");
  const turnOn = () => {
    setError("");
    kernelPlugins.setEnabled({ pluginId, enabled: true }).catch((e: unknown) => setError(String(e instanceof Error ? e.message : e)));
  };
  return (
    <div className="kx-empty-state kx-plugin-off" data-plugin-off={pluginId} role="status">
      <span className="kx-empty-state-icon" aria-hidden="true">
        <Icon name={(icon ?? "gear") as IconName} size={22} />
      </span>
      <h2>{name} is turned off</h2>
      <p>This tab comes back as it was when {name} is on again. Nothing in it was removed.</p>
      <div className="kx-empty-state-actions">
        <button type="button" className="kx-button-primary" onClick={turnOn}>
          Turn on {name}
        </button>
      </div>
      {error && <p className="kx-inline-error" role="alert">{error}</p>}
    </div>
  );
}

/** The tab content a contributed view draws for this section, if one does. Without a workspace
 *  only views that need none draw. A tab of a turned-off plugin draws PluginOffView. */
export function ContributedView({ section, cx }: { section: string; cx: Omit<ViewContext, "workspaceId"> & { workspaceId?: string } }) {
  useContributionPoint(views);
  const view = viewFor(section, cx.spec);
  if (!view) {
    const off = offViewFor(section, cx.spec);
    return off ? <PluginOffView pluginId={off.owner} icon={off.data.icon} /> : null;
  }
  if (!cx.workspaceId && !view.native.workspaceless) return null;
  return <Fragment>{view.native.render(cx as ViewContext<never>)}</Fragment>;
}

/** A contributed view in a window of its own (`index.html#view/<id>/<workspace>/…`, opened by
 *  main's `openPage`). It has no tab and no library connection of its own. */
export function ContributedPage({ hash }: { hash: string }) {
  const [, section = "", workspaceId = ""] = hash.split("/").map(decodeURIComponent);
  const noLibrary = (() => Promise.reject(new Error("This window has no library connection"))) as unknown as Invoke;
  return <ContributedView section={section} cx={{ invoke: noLibrary, workspaceId, viewId: `page:${section}`, spec: {}, visible: true, active: true, suspended: false, workspaces: [], refreshKey: 0, task: (work) => void work().catch(() => {}), onSave: () => {} }} />;
}
