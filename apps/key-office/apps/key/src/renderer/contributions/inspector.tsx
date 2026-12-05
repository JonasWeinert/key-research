// The `inspectorSections` contribution point (key-plugin-api `InspectorSection`): the sections
// under the inspector's card, ordered by `order`, filtered by item kind and when-condition. A
// first-party section is a native React component (`UiSource::Native`); InspectorSections draws
// every one that applies. Tabs beside Info (Info | Agent) are panels placed at `inspector` with
// `tab: true` (contributions/panels.tsx); `showInspectorTab` opens the inspector on one.
import { Fragment, type ReactNode } from "react";
import type { InspectorSection } from "@key/plugin-api";
import type { Invoke } from "../library-api";
import type { DraggedItem } from "../item-link";
import type { ItemInfo } from "../item-actions";
import { ContributionPoint, useContributionPoint, type PluginId } from "./registry";
import type { WhenContext } from "./when";

export interface InspectorContext {
  invoke: Invoke;
  workspaceId: string;
  /** The first selected item and all of them. */
  item: DraggedItem;
  items: DraggedItem[];
  info: ItemInfo;
  /** A document tab the inspector shows (its Info section). */
  documentViewId?: string;
}

export const inspectorSections = new ContributionPoint<InspectorSection, (cx: InspectorContext) => ReactNode>("inspectorSections", (d) => d.id, (d) => d.order ?? 0);

/** Adds an inspector section owned by `owner`; returns the function that takes it away. */
export const contributeInspectorSection = (owner: PluginId, section: InspectorSection, render: (cx: InspectorContext) => ReactNode) => inspectorSections.contribute(owner, section, render);

/** The window event a document editor's File › Info (and Key's Document Info) sends: the shell
 *  opens the inspector on the document (its Document section). Here, beside the sections, so a
 *  lazily loaded editor reaches it without the shell's own modules. */
export const SHOW_DOCUMENT_INFO = "key:show-document-info";

/** The context keys an inspector section's when-condition sees. */
export const inspectorWhenContext = ({ item, info, documentViewId }: InspectorContext): WhenContext => ({
  "item.kind": item.kind,
  "item.anchor": item.anchor ?? null,
  "item.isSource": !!info.source,
  "item.isHighlight": !!info.highlight,
  "document.view": !!documentViewId,
});

/** Every contributed section that applies to the inspected item, in order. */
export function InspectorSections({ cx }: { cx: InspectorContext }) {
  useContributionPoint(inspectorSections);
  const shown = inspectorSections.visible(inspectorWhenContext(cx), (d) => !d.kinds?.length || d.kinds.includes(cx.item.kind));
  return (
    <>
      {shown.map((section) => (
        <Fragment key={`${section.owner}:${section.data.id}`}>{section.native(cx)}</Fragment>
      ))}
    </>
  );
}

/** With nothing selected in a document tab: the sections about the document itself (their
 *  `when` names `document.view` and they name no item kinds), drawn with the tab alone; they see
 *  no item. `fallback` when there are none (the plugin that draws documents is off). */
export function DocumentSections({ invoke, workspaceId, documentViewId, fallback }: { invoke: Invoke; workspaceId?: string; documentViewId: string; fallback: ReactNode }) {
  useContributionPoint(inspectorSections);
  const context: WhenContext = { "item.kind": null, "item.anchor": null, "item.isSource": false, "item.isHighlight": false, "document.view": true };
  const shown = inspectorSections.visible(context, (d) => !d.kinds?.length && /\bdocument\.view\b/.test(d.when ?? ""));
  if (!shown.length) return <>{fallback}</>;
  const cx = { invoke, workspaceId: workspaceId ?? "", documentViewId } as InspectorContext;
  return (
    <div className="kx-inspector-panel-scroll">
      {shown.map((section) => (
        <Fragment key={`${section.owner}:${section.data.id}`}>{section.native(cx)}</Fragment>
      ))}
    </div>
  );
}

/** Opens the inspector on a tab panel (`tab: true` at `inspector`), keeping what is selected. */
export async function showInspectorTab(id: string) {
  const { setPanelOpenState, panels } = await import("./panels");
  for (const p of panels.all()) if (p.data.location === "inspector" && p.native.tab && p.data.id !== id) setPanelOpenState(p.data.id, false);
  setPanelOpenState(id, true);
  const { selectedItems, showInInspector } = await import("../item-ui");
  showInInspector(selectedItems());
}
