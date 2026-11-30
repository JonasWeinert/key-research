// The `views` contribution point (key-plugin-api `View`): tab content types. A view names the
// content section it draws (`id`) and the item kinds it opens; first-party views are native
// components. WorkspaceContent draws a tab's content through ContributedView, so a content
// type is added by contributing it, not by another branch in the tab's switch.
import { Fragment, type ReactNode } from "react";
import type { View } from "@key/plugin-api";
import type { Invoke } from "../library-api";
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
}

export interface ViewBinding {
  /** Draws the view, or nothing while its spec lacks what it needs. */
  render: (cx: ViewContext<never>) => ReactNode;
}

export const views = new ContributionPoint<View, ViewBinding>("views", (d) => d.id);

/** Adds a tab content type owned by `owner`; returns the function that takes it away. */
export function contributeView<Spec>(owner: PluginId, view: View, render: (cx: ViewContext<Spec>) => ReactNode) {
  return views.contribute(owner, view, { render: render as ViewBinding["render"] });
}

/** Whether a content section is drawn by a contributed view. */
export const isContributedView = (section: string) => views.all().some((v) => v.data.id === section);

/** The tab content a contributed view draws for this section, if one does. */
export function ContributedView({ section, cx }: { section: string; cx: ViewContext }) {
  useContributionPoint(views);
  const view = views.all().find((v) => v.data.id === section);
  return view ? <Fragment>{view.native.render(cx as ViewContext<never>)}</Fragment> : null;
}

/** A contributed view in a window of its own (`index.html#view/<id>/<workspace>/…`, opened by
 *  main's `openPage`). It has no tab and no library connection of its own. */
export function ContributedPage({ hash }: { hash: string }) {
  const [, section = "", workspaceId = ""] = hash.split("/").map(decodeURIComponent);
  const noLibrary = (() => Promise.reject(new Error("This window has no library connection"))) as unknown as Invoke;
  return <ContributedView section={section} cx={{ invoke: noLibrary, workspaceId, viewId: `page:${section}`, spec: {}, visible: true, active: true, suspended: false }} />;
}
