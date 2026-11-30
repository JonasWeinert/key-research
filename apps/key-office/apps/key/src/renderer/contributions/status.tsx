// The `statusItems` contribution point (key-plugin-api `StatusItem`): what plugins show in the
// window's status bar besides the shell's own (the workspace, Zotero, background work) and the
// focused view's. Each is a hook, so it can follow its own data (an export failing, new items
// in the Inbox, a fill running); it answers the item to show, or nothing, and what a click does.
// The bar ranks contributed items with its own when room runs short (shared/status-items.ts).
import type { ReactNode } from "react";
import type { StatusItem as StatusItemContribution } from "@key/plugin-api";
import type { Invoke } from "../library-api";
import type { StatusItem } from "../../shared/status-items";
import { ContributionPoint, type PluginId } from "./registry";
import type { WhenContext } from "./when";

/** What the bar tells a contributed item. */
export interface StatusContext {
  invoke: Invoke;
  workspaceId?: string;
}
export interface ContributedStatus {
  /** The item, or none while only `extra` shows (a sheet still open after its item went). */
  item?: StatusItem;
  onClick?: (anchor: HTMLElement) => void;
  /** Drawn with the bar while the item shows (a sheet it opened). */
  extra?: ReactNode;
}
export interface StatusBinding {
  /** A React hook: called on every render of the bar, in contribution order. */
  use(cx: StatusContext): ContributedStatus | undefined;
}

export type StatusContributionData = StatusItemContribution & { order: number };
export const statusItems = new ContributionPoint<StatusContributionData, StatusBinding>("statusItems", (d) => d.id, (d) => d.order);

/** Adds a status bar item owned by `owner`; returns the function that takes it away. */
export const contributeStatusItem = (owner: PluginId, item: { id: string; order: number; when?: string; action?: string }, binding: StatusBinding) =>
  statusItems.contribute(owner, { ...item, render: item.id }, binding);

/** The context keys a status item's when-condition sees. */
export const statusWhenContext = (cx: StatusContext): WhenContext => ({ "workspace.open": !!cx.workspaceId });
