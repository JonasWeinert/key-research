// The `statusItems` contribution point (key-plugin-api `StatusItem`): what plugins show in the
// window's status bar besides the shell's own (the workspace) and the focused view's: Zotero,
// background work, exports, the Inbox. A `leading` item sits with the workspace, before the
// focused document's items; the rest follow them. Each is a hook, so it can follow its own data (an export failing, new items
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
  /** Every workspace on this Mac. */
  workspaces: readonly { id: string; name: string; root: string }[];
  /** Opens the window's library (`ui.content.open`). */
  openLibrary(): void;
}
export interface ContributedStatus {
  /** The item, or none while only `extra` shows (a sheet still open after its item went). */
  item?: StatusItem;
  onClick?: (anchor: HTMLElement) => void;
  /** Drawn with the bar while the item shows (a sheet it opened). */
  extra?: ReactNode;
  /** A click opens this above the item instead of `onClick` (the bar's one popover at a time). */
  popover?: { label: string; content: ReactNode };
  /** The item's class (its own look in the bar). */
  className?: string;
}
export interface StatusBinding {
  /** A React hook: called on every render of the bar, in contribution order. */
  use(cx: StatusContext): ContributedStatus | undefined;
}

export type StatusContributionData = StatusItemContribution & { order: number; leading?: boolean };
export const statusItems = new ContributionPoint<StatusContributionData, StatusBinding>("statusItems", (d) => d.id, (d) => d.order);

/** Adds a status bar item owned by `owner`; returns the function that takes it away. */
export const contributeStatusItem = (owner: PluginId, item: { id: string; order: number; leading?: boolean; when?: string; action?: string }, binding: StatusBinding) =>
  statusItems.contribute(owner, { ...item, render: item.id }, binding);

/** The context keys a status item's when-condition sees. */
export const statusWhenContext = (cx: StatusContext): WhenContext => ({ "workspace.open": !!cx.workspaceId });
