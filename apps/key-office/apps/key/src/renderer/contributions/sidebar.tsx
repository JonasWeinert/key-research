// The sidebar contribution point: `panels` at location `sidebar` (key-plugin-api `Panel`). The
// shell owns the sidebar's frame (the workspace switcher, Search, the footer, its width and
// collapse); plugins contribute what lies between, in `order`, each shown while its `when`
// accepts the window's context:
//   - a section draws itself (the library's collections, the Workspace list), and
//   - an item is one row the shell draws (an icon, a title, a count), opening something.
// Both see the same SidebarContext, so a section needs nothing from App but this.
import type { ReactNode } from "react";
import type { Panel } from "@key/plugin-api";
import type { Invoke } from "../library-api";
import { Icon, type IconName } from "../icons";
import { ContributionPoint, useContributionPoint, type PluginId } from "./registry";
import type { WhenContext } from "./when";

/** A sidebar entry's data: a `Panel` at `sidebar`, with its place among the others. */
export type SidebarSection = Panel & { location: "sidebar"; order: number };

/** What the shell tells the sidebar's sections about the window. */
export interface SidebarContext {
  invoke: Invoke;
  /** The window's workspace, once it has one. */
  workspaceId?: string;
  workspaceName?: string;
  /** The project the focused view belongs to, if any. */
  projectId?: string;
  /** The focused tab's content (its `section` and ids). */
  content?: { section?: string; [key: string]: unknown };
  /** Changes when the library does (an import, another window's edit). */
  refreshKey: number;
  /** The sidebar's scrolling height in points (0 until measured). */
  height: number;
  /** Opens content in this window (`ui.content.open`). */
  openContent(payload: Record<string, unknown>): void;
  /** Reports a failure in the window's error banner. */
  fail(error: unknown): void;
}

export interface SidebarSectionBinding {
  render(cx: SidebarContext): ReactNode;
}
export interface SidebarItemBinding {
  /** The row is the open view. */
  current(cx: SidebarContext): boolean;
  open(cx: SidebarContext): void;
  /** A quiet count after the title (unread items); a hook, so it can follow its data. */
  useCount?(cx: SidebarContext): number;
  /** What the count means, for VoiceOver ("3 unread"). */
  countLabel?(count: number): string;
  /** The row's tooltip. */
  hint?: string;
}

type Binding = { kind: "section"; section: SidebarSectionBinding } | { kind: "item"; item: SidebarItemBinding };
export const sidebar = new ContributionPoint<SidebarSection, Binding>("sidebar", (d) => d.id, (d) => d.order);

/** Adds a section that draws itself; returns the function that takes it away. */
export const contributeSidebarSection = (owner: PluginId, section: Omit<SidebarSection, "location" | "ui">, binding: SidebarSectionBinding) =>
  sidebar.contribute(owner, { ...section, location: "sidebar", ui: { kind: "native", component: section.id } }, { kind: "section", section: binding });

/** Adds a one-row item the shell draws; returns the function that takes it away. */
export const contributeSidebarItem = (owner: PluginId, item: Omit<SidebarSection, "location" | "ui">, binding: SidebarItemBinding) =>
  sidebar.contribute(owner, { ...item, location: "sidebar", ui: { kind: "native", component: item.id } }, { kind: "item", item: binding });

/** The context keys a sidebar entry's when-condition sees. */
export const sidebarWhenContext = (cx: SidebarContext): WhenContext => ({
  "workspace.open": !!cx.workspaceId,
  view: String(cx.content?.section ?? "home"),
});

/** Every contributed section and item that applies, in order. */
export function ContributedSidebar({ cx }: { cx: SidebarContext }) {
  useContributionPoint(sidebar);
  return (
    <>
      {sidebar.visible(sidebarWhenContext(cx)).map((entry) => (
        // A box-less wrapper, so the activity bar can bring a section into view (revealSidebarSection).
        <div key={`${entry.owner}:${entry.data.id}`} data-sidebar-section={entry.data.id} style={{ display: "contents" }}>
          {entry.native.kind === "section" ? entry.native.section.render(cx) : <SidebarItemRow data={entry.data} item={entry.native.item} cx={cx} />}
        </div>
      ))}
    </>
  );
}

/** Scrolls a sidebar section into view and focuses its first control. */
export function revealSidebarSection(id: string, root: ParentNode = document) {
  const section = root.querySelector<HTMLElement>(`[data-sidebar-section="${CSS.escape(id)}"]`);
  const first = section?.firstElementChild as HTMLElement | null | undefined;
  first?.scrollIntoView({ block: "nearest" });
  section?.querySelector<HTMLElement>("button, [tabindex]:not([tabindex='-1'])")?.focus({ preventScroll: true });
}

function SidebarItemRow({ data, item, cx }: { data: SidebarSection; item: SidebarItemBinding; cx: SidebarContext }) {
  const count = item.useCount?.(cx) ?? 0;
  const current = item.current(cx);
  return (
    <nav className="kx-tree kx-sidebar-item" aria-label={data.title}>
      <div className="kx-tree-row" data-current={current} style={{ paddingLeft: "min(2px, 40%)" }}>
        <span className="kx-tree-disclosure" aria-hidden="true" />
        <button className="kx-tree-label" aria-current={current ? "page" : undefined} title={item.hint} onClick={() => item.open(cx)}>
          <Icon name={data.icon as IconName} />
          <span>{data.title}</span>
          <small aria-label={count ? (item.countLabel?.(count) ?? String(count)) : undefined}>{count ? count.toLocaleString() : ""}</small>
        </button>
      </div>
    </nav>
  );
}
