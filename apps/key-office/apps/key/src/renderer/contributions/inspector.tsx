// The `inspectorSections` contribution point (key-plugin-api `InspectorSection`): the sections
// under the inspector's card, ordered by `order`, filtered by item kind and when-condition. A
// first-party section is a native React component (`UiSource::Native`); InspectorSections draws
// every one that applies.
import { Fragment, type ReactNode } from "react";
import type { InspectorSection } from "@key/plugin-api";
import type { Invoke } from "../library-api";
import type { DraggedItem } from "../note-editor";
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
