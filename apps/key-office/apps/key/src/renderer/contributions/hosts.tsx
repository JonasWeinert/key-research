// The `hosts` contribution point: what a plugin mounts at the app level, outside any one view.
// The shell owns the places; a plugin draws into them:
//   - `app.start`, `app.end`: sheets, dialogs and overlays that open on an event (the tag
//     manager, the review sheets, the bibliography sheets, the Zotero sheet). `app.start` sits
//     under the shell's own sheets (Settings, the palette), `app.end` above them.
//   - `sidebar.footer`: a quiet line above the sidebar's Settings row (model downloads).
//   - `app.title`: the title band, at the trailing end of the last group's strip, before its
//     layout controls (the agent's ask field). Keep it compact: the tabs share the band.
//   - `content.top`: a strip between the title band and the content panes, the width of the
//     content column. What is here pushes the panes, and the native views laid out in them,
//     down, so nothing has to draw over a PDF or web page (the ask field's answers).
//   - `pane.dock`: the frame around a reader's docked details-and-notes panel. The first host
//     whose `accepts` takes the reader draws it (a web page's, else the PDF reader's).
//   - `web.chrome`: what sits over a browser tab's native page (its bar, the Find PDF banner,
//     the sign-in card), in `order`.
// The data is a `Panel`-like record (key-plugin-api has no hosts shape yet: the id, its slot and
// its place); the native binding renders it for the slot's context. A window drop target
// (files and links dropped where nothing else takes them) is the same kind of contribution.
import { Fragment, type CSSProperties, type ReactElement, type ReactNode } from "react";
import type { UiSource, When } from "@key/plugin-api";
import type { Invoke } from "../library-api";
import { ContributionPoint, useContributionPoint, type PluginId } from "./registry";
import { accepts as whenAccepts, type WhenContext } from "./when";

/** What every app-level host sees of its window. */
export interface AppHostContext {
  invoke: Invoke;
  /** The window's workspace, once it has one. */
  workspaceId?: string;
  /** Every workspace on this Mac. */
  workspaces: readonly { id: string; name: string; root: string }[];
}

/** A reader's docked panel: the reader, the panel's view and what it shows. */
export interface DockContext {
  /** The panel's own view. */
  viewId: string;
  /** The reader it is docked to. */
  readerId: string;
  /** The reader's content (its section, workspace and source). */
  host: { section?: string; workspaceId?: string; sourceId?: string } | undefined;
  /** The panel's tab, as main remembers it. */
  tab: string | undefined;
  /** The details view the shell rendered for the panel. */
  details: ReactElement;
  invoke: Invoke;
  onTab(tab: string): void;
  onPopOut(): void;
  onClose(): void;
}

/** A browser tab's native page and the room above and over it. */
export interface WebChromeContext {
  viewId: string;
  /** Main's state of the tab's browser (its bar, Find PDF, a sign-in). */
  web: { findPdf?: unknown; signin?: unknown; [key: string]: unknown };
  /** The page's rectangle in the content panes' coordinates. */
  rect: { left: number; top: number; width: number; height: number };
  /** Runs a step and reports a failure in the window's error banner. */
  task(run: () => Promise<unknown>): void;
  /** Back (-1) or forward (1) in the tab's history. */
  history(step: -1 | 1): Promise<unknown>;
}

interface HostContexts {
  "app.start": AppHostContext;
  "app.end": AppHostContext;
  /** In the title band, before the last group's layout controls. */
  "app.title": AppHostContext;
  /** Above the content panes, in the centre column: native views start below what is here. */
  "content.top": AppHostContext;
  /** Under the content panes, in the centre column: native views end above what is here. */
  "content.tray": AppHostContext;
  "sidebar.footer": AppHostContext;
  "pane.dock": DockContext;
  "web.chrome": WebChromeContext;
}
export type HostSlot = keyof HostContexts;

/** A host's data: its id, the place it mounts in and its order there. */
export interface Host {
  id: string;
  slot: HostSlot;
  order: number;
  ui: UiSource;
  when?: When | null;
}
export interface HostBinding<S extends HostSlot = HostSlot> {
  render(cx: HostContexts[S]): ReactNode;
  /** `pane.dock` only: whether it draws this reader's panel. */
  accepts?(cx: HostContexts[S]): boolean;
}

export const hosts = new ContributionPoint<Host, HostBinding<never>>("hosts", (d) => `${d.slot} ${d.id}`, (d) => d.order);

/** Mounts a host owned by `owner` in `slot`; returns the function that takes it away. */
export function contributeHost<S extends HostSlot>(owner: PluginId, host: { id: string; slot: S; order: number; when?: When }, binding: HostBinding<S>) {
  return hosts.contribute(owner, { ...host, ui: { kind: "native", component: host.id } }, binding as unknown as HostBinding<never>);
}

const entriesAt = (slot: HostSlot, when: WhenContext) => hosts.all().filter((e) => e.data.slot === slot && whenAccepts(e.data.when, when));
const bindingOf = <S extends HostSlot>(binding: HostBinding<never>) => binding as unknown as HostBinding<S>;
export const hostWhenContext = (cx: { workspaceId?: string }): WhenContext => ({ "workspace.open": !!cx.workspaceId });

/** Every host in an app-level slot, in order. */
export function ContributedHosts({ slot, cx }: { slot: "app.start" | "app.end" | "app.title" | "content.top" | "content.tray" | "sidebar.footer"; cx: AppHostContext }) {
  useContributionPoint(hosts);
  return (
    <>
      {entriesAt(slot, hostWhenContext(cx)).map((entry) => (
        <Fragment key={`${entry.owner}:${entry.data.id}`}>{bindingOf<typeof slot>(entry.native).render(cx)}</Fragment>
      ))}
    </>
  );
}

/** A reader's docked panel, from the first host that takes it (nothing when none does). */
export function DockedPanel({ cx }: { cx: DockContext }) {
  useContributionPoint(hosts);
  const entry = entriesAt("pane.dock", {}).find((e) => bindingOf<"pane.dock">(e.native).accepts?.(cx) ?? true);
  return <>{entry ? bindingOf<"pane.dock">(entry.native).render(cx) : cx.details}</>;
}

/** What plugins draw over a browser tab's page, in order. */
export function WebChrome({ cx }: { cx: WebChromeContext }) {
  useContributionPoint(hosts);
  return (
    <>
      {entriesAt("web.chrome", {}).map((entry) => (
        <Fragment key={`${entry.owner}:${entry.data.id}`}>{bindingOf<"web.chrome">(entry.native).render(cx)}</Fragment>
      ))}
    </>
  );
}

/** A web chrome part's place: `offset` points below the page's top, `height` tall (or to its bottom). */
export const chromeStyle = (rect: WebChromeContext["rect"], offset = 0, height?: number): CSSProperties => ({
  left: rect.left,
  top: rect.top + offset,
  width: rect.width,
  ...(height !== undefined ? { height } : {}),
});

// --- Window drops ---------------------------------------------------------------------------

/** What the window's drop overlay says while a drag is over it. */
export type DropKind = "documents" | "inbox";
export interface WindowDropBinding {
  /** What a drop of this drag would do, or false when this target does not take it. */
  kind(data: DataTransfer | null): DropKind | false;
  drop(cx: AppHostContext & { workspaceId: string }, data: DataTransfer, options: { alwaysAsk: boolean }): void;
}
export interface WindowDrop {
  id: string;
  order: number;
}
export const windowDrops = new ContributionPoint<WindowDrop, WindowDropBinding>("windowDrops", (d) => d.id, (d) => d.order);
export const contributeWindowDrop = (owner: PluginId, drop: WindowDrop, binding: WindowDropBinding) => windowDrops.contribute(owner, drop, binding);

/** The first target that takes this drag, with what it would do. */
export function windowDropFor(data: DataTransfer | null): { kind: DropKind; binding: WindowDropBinding } | undefined {
  for (const entry of windowDrops.all()) {
    const kind = entry.native.kind(data);
    if (kind) return { kind, binding: entry.native };
  }
  return undefined;
}
