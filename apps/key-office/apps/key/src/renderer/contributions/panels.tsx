// The `panels` contribution point (key-plugin-api `Panel`): surfaces the shell docks at its
// edges. The shell owns the frame, the open state and the room native views make for it; a
// panel draws its content for the window's current view. The shell places panels at
// `agentSidebar` (beside the inspector, docked at the side or bottom by the layout), `drawer`
// (across the bottom of the content), `inspector` (stacked under the inspector's card) and
// `sidebar` (a section among the sidebar's, contributions/sidebar.tsx). Open state is one per
// window, whichever location draws the panel.
import { useEffect, useReducer, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { Panel, PanelLocation } from "@key/plugin-api";
import type { PanelDock } from "../../shared/shell-layout";
import { ContributionPoint, useContributionPoint, type PluginId } from "./registry";
import { accepts, type WhenContext } from "./when";

export type { Panel, PanelLocation };

/** What the shell tells a panel about its window. */
export interface PanelContext {
  workspaceId: string;
  /** The focused tab's content: its section (`sources`, `note`, `document`, …) and spec. */
  content: { section?: string; path?: string; [key: string]: unknown } | undefined;
  /** The focused Office document's view, when one is focused. */
  documentViewId?: string;
  /** Ids of the selected items. */
  selection: string[];
  /** The focused tab's reader, when it is a library PDF or a saved web page: the panel beside
   *  it (details, references, …) can take a plugin's tab (the agent's). */
  reader?: { viewId: string; kind: "pdf" | "webpage" };
  close(): void;
}

export interface PanelBinding {
  /** Its default width in points; native views make room for it. */
  width: number;
  /** With both, the user can drag the panel's leading edge between them (double-click resets). */
  minWidth?: number;
  maxWidth?: number;
  /** Whether it can show at all (its process or bridge is present). */
  available?: () => boolean;
  /** At `inspector`: a tab of the inspector (its header's Info | <title>) that fills it while
   *  open, instead of a section stacked under the card. Opening it selects the tab. */
  tab?: boolean;
  render: (cx: PanelContext) => ReactNode;
}

export const panels = new ContributionPoint<Panel, PanelBinding>("panels", (d) => d.id);

/** Adds a panel owned by `owner`; returns the function that takes it away. */
export const contributePanel = (owner: PluginId, panel: Panel, binding: PanelBinding) => panels.contribute(owner, panel, binding);

const stored = (id: string) => { try { return localStorage.getItem(`key.panel.${id}.open`) === "true"; } catch { return false; } };
// Which panels are open, shared by every location's hook in the window.
const openPanels = new Map<string, boolean>();
const openListeners = new Set<() => void>();
const setPanelOpen = (id: string, value: boolean) => {
  openPanels.set(id, value);
  try { localStorage.setItem(`key.panel.${id}.open`, String(value)); } catch { /* private mode */ }
  openListeners.forEach((listener) => listener());
};
const panelOpen = (id: string) => openPanels.get(id) ?? stored(id);
/** Whether a panel is open, and opening or closing it, from outside the shell's hooks. */
export const isPanelOpen = panelOpen;
export const setPanelOpenState = setPanelOpen;
/** Re-renders when any panel opens or closes. */
export function usePanelOpenState() {
  const [, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { openListeners.add(changed); return () => void openListeners.delete(changed); }, []);
}

// The window's panel context (its workspace, focused content and selection), as the shell last
// drew its edge panels: for surfaces that float over the window (hosts) rather than dock.
let windowContext: Omit<PanelContext, "close"> | undefined;
const contextListeners = new Set<() => void>();
const publishContext = (cx: Omit<PanelContext, "close">) => {
  const same = windowContext && windowContext.workspaceId === cx.workspaceId && windowContext.content === cx.content && windowContext.documentViewId === cx.documentViewId && windowContext.selection.join() === cx.selection.join() && windowContext.reader?.viewId === cx.reader?.viewId;
  if (same) return;
  windowContext = cx;
  contextListeners.forEach((listener) => listener());
};
export const windowPanelContext = () => windowContext;
export function useWindowPanelContext() {
  const [, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { contextListeners.add(changed); return () => void contextListeners.delete(changed); }, []);
  return windowContext;
}
/** Where a panel is placed (undefined: no such panel). */
export const panelLocation = (id: string): PanelLocation | undefined => panels.all().find((p) => p.data.id === id)?.data.location;
const storedWidth = (id: string) => { try { return Number(localStorage.getItem(`key.panel.${id}.width`)) || undefined; } catch { return undefined; } };
const storedHeight = () => { try { return Number(localStorage.getItem("key.panels.bottom.height")) || undefined; } catch { return undefined; } };
/** Panels docked at the bottom (Settings › Appearance › Layout) share one height. */
export const BOTTOM_PANEL = { height: 300, min: 160, max: 0.7 };
export const clampBottom = (height: number, viewport = typeof window === "undefined" ? 900 : window.innerHeight) =>
  Math.round(Math.max(BOTTOM_PANEL.min, Math.min(viewport * BOTTOM_PANEL.max, height)));
const resizable = (binding: PanelBinding) => binding.minWidth !== undefined && binding.maxWidth !== undefined;
/** A panel's width: the user's, kept between its bounds, else its default. */
export function panelWidth(binding: PanelBinding, chosen: number | undefined): number {
  if (!resizable(binding) || !chosen) return binding.width;
  return Math.round(Math.min(binding.maxWidth!, Math.max(binding.minWidth!, chosen)));
}

/** The shell's open panels at one location: their state, total width and a toggle. */
export function usePanels(location: PanelLocation, when: WhenContext) {
  useContributionPoint(panels);
  const [, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { openListeners.add(changed); return () => void openListeners.delete(changed); }, []);
  const [widths, setWidths] = useState<Record<string, number | undefined>>({});
  const [height, setHeightState] = useState<number | undefined>(storedHeight);
  const here = panels.all().filter((p) => p.data.location === location && accepts(p.data.when, when) && (p.native.available?.() ?? true));
  const isOpen = panelOpen;
  const set = setPanelOpen;
  const shown = here.filter((p) => isOpen(p.data.id));
  const widthOf = (panel: (typeof here)[number]) => panelWidth(panel.native, panel.data.id in widths ? widths[panel.data.id] : storedWidth(panel.data.id));
  return {
    /** Every panel that can show here, open or not. */
    here,
    shown,
    width: shown.reduce((sum, p) => sum + widthOf(p), 0),
    widthOf,
    /** Sets a panel's width (null: back to its default); `keep` stores it for next time. */
    setWidth: (id: string, width: number | null, keep = true) => {
      setWidths((state) => ({ ...state, [id]: width ?? undefined }));
      if (!keep) return;
      try {
        if (width === null) localStorage.removeItem(`key.panel.${id}.width`);
        else localStorage.setItem(`key.panel.${id}.width`, String(Math.round(width)));
      } catch { /* private mode */ }
    },
    /** The bottom dock's height. */
    height: clampBottom(height ?? BOTTOM_PANEL.height),
    setHeight: (value: number | null, keep = true) => {
      setHeightState(value ?? undefined);
      if (!keep) return;
      try {
        if (value === null) localStorage.removeItem("key.panels.bottom.height");
        else localStorage.setItem("key.panels.bottom.height", String(clampBottom(value)));
      } catch { /* private mode */ }
    },
    isOpen,
    open: (id: string) => set(id, true),
    toggle: (id: string) => set(id, !isOpen(id)),
    close: (id: string) => set(id, false),
  };
}

/** The drag handle on a resizable panel's leading edge: drag, arrow keys, double-click to reset. */
function PanelSash({ panel, width, state, dock = "right" }: { panel: ReturnType<typeof usePanels>["shown"][number]; width: number; state: ReturnType<typeof usePanels>; dock?: "left" | "right" }) {
  // Docked on the right the leading edge is the left one: dragging left widens; on the left, the reverse.
  const sign = dock === "right" ? 1 : -1;
  const drag = useRef<{ x: number; width: number; frame: number; last: number } | null>(null);
  const { minWidth = width, maxWidth = width } = panel.native;
  const id = panel.data.id;
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, width, frame: 0, last: width };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    // The panel sits at the right edge: dragging its leading edge left widens it.
    d.last = Math.min(maxWidth, Math.max(minWidth, d.width + sign * (d.x - e.clientX)));
    if (!d.frame) d.frame = requestAnimationFrame(() => { if (drag.current) { drag.current.frame = 0; state.setWidth(id, drag.current.last, false); } });
  };
  const up = () => {
    const d = drag.current;
    if (!d) return;
    cancelAnimationFrame(d.frame);
    drag.current = null;
    state.setWidth(id, d.last);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      state.setWidth(id, Math.min(maxWidth, Math.max(minWidth, width + sign * (e.key === "ArrowLeft" ? step : -step))));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      state.setWidth(id, e.key === "Home" ? maxWidth : minWidth);
    }
  };
  return (
    <div
      className="kx-edge-panel-sash"
      data-dock={dock}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${panel.data.title}`}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={() => state.setWidth(id, null)}
      onKeyDown={key}
    />
  );
}

/** The bottom dock's top edge: drag up to make the panels taller, arrow keys, double-click resets. */
function BottomSash({ state }: { state: ReturnType<typeof usePanels> }) {
  const drag = useRef<{ y: number; height: number } | null>(null);
  return (
    <div
      className="kx-edge-panel-sash"
      data-dock="bottom"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize the bottom panels"
      aria-valuenow={state.height}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { y: e.clientY, height: state.height };
      }}
      onPointerMove={(e) => drag.current && state.setHeight(clampBottom(drag.current.height + drag.current.y - e.clientY), false)}
      onPointerUp={(e) => {
        if (!drag.current) return;
        state.setHeight(clampBottom(drag.current.height + drag.current.y - e.clientY));
        drag.current = null;
      }}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={() => state.setHeight(null)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        state.setHeight(clampBottom(state.height + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 64 : 16)));
      }}
    />
  );
}

/** Draws the open panels at the agent-sidebar edge. Without `dock`, fixed right to left from
 *  `right` points; with one, in the flow of the shell's dock (Settings › Appearance › Layout):
 *  side by side on the left or right, or across the bottom at the dock's height. */
export function EdgePanels({ state, right = 0, cx, dock }: { state: ReturnType<typeof usePanels>; right?: number; cx: Omit<PanelContext, "close">; dock?: PanelDock }) {
  useEffect(() => publishContext(cx));
  let offset = right;
  if (dock === "bottom" && state.shown.length)
    return (
      <div className="kx-edge-dock" data-dock="bottom" style={{ height: state.height }}>
        <BottomSash state={state} />
        {state.shown.map((panel) => (
          <div key={panel.data.id} className="kx-edge-panel" data-dock="bottom" aria-label={panel.data.title}>
            {panel.native.render({ ...cx, close: () => state.close(panel.data.id) })}
          </div>
        ))}
      </div>
    );
  return (
    <>
      {state.shown.map((panel) => {
        const width = state.widthOf(panel);
        const style = dock ? { width } : { right: offset, width };
        offset += width;
        return (
          <div key={panel.data.id} className="kx-edge-panel" data-dock={dock} aria-label={panel.data.title} style={style}>
            {panel.native.render({ ...cx, close: () => state.close(panel.data.id) })}
            {resizable(panel.native) && <PanelSash panel={panel} width={width} state={state} dock={dock === "left" ? "left" : "right"} />}
          </div>
        );
      })}
    </>
  );
}

/** Open panels stacked in a column (the inspector's `inspector` panels), each under its title. */
export function StackedPanels({ state, cx }: { state: ReturnType<typeof usePanels>; cx: Omit<PanelContext, "close"> }) {
  const stacked = state.shown.filter((panel) => !panel.native.tab);
  if (!stacked.length) return null;
  return (
    <div className="kx-stacked-panels">
      {stacked.map((panel) => (
        <section key={panel.data.id} className="kx-stacked-panel" aria-label={panel.data.title}>
          {panel.native.render({ ...cx, close: () => state.close(panel.data.id) })}
        </section>
      ))}
    </div>
  );
}
