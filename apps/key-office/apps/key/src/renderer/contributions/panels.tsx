// The `panels` contribution point (key-plugin-api `Panel`): surfaces the shell docks at its
// edges. The shell owns the frame, the open state and the room native views make for it; a
// panel draws its content for the window's current view. Today the shell places panels at
// `agentSidebar` (beside the inspector); `sidebar`, `inspector` and `drawer` follow M4.
import { useState, type ReactNode } from "react";
import type { Panel, PanelLocation } from "@key/plugin-api";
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
  close(): void;
}

export interface PanelBinding {
  /** Its width in points; native views make room for it. */
  width: number;
  /** Whether it can show at all (its process or bridge is present). */
  available?: () => boolean;
  render: (cx: PanelContext) => ReactNode;
}

export const panels = new ContributionPoint<Panel, PanelBinding>("panels", (d) => d.id);

/** Adds a panel owned by `owner`; returns the function that takes it away. */
export const contributePanel = (owner: PluginId, panel: Panel, binding: PanelBinding) => panels.contribute(owner, panel, binding);

const stored = (id: string) => { try { return localStorage.getItem(`key.panel.${id}.open`) === "true"; } catch { return false; } };

/** The shell's open panels at one location: their state, total width and a toggle. */
export function usePanels(location: PanelLocation, when: WhenContext) {
  useContributionPoint(panels);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const here = panels.all().filter((p) => p.data.location === location && accepts(p.data.when, when) && (p.native.available?.() ?? true));
  const isOpen = (id: string) => open[id] ?? stored(id);
  const set = (id: string, value: boolean) => {
    setOpen((state) => ({ ...state, [id]: value }));
    try { localStorage.setItem(`key.panel.${id}.open`, String(value)); } catch { /* private mode */ }
  };
  const shown = here.filter((p) => isOpen(p.data.id));
  return {
    shown,
    width: shown.reduce((sum, p) => sum + p.native.width, 0),
    isOpen,
    toggle: (id: string) => set(id, !isOpen(id)),
    close: (id: string) => set(id, false),
  };
}

/** Draws the open panels at the agent-sidebar edge, right to left from `right` points. */
export function EdgePanels({ state, right, cx }: { state: ReturnType<typeof usePanels>; right: number; cx: Omit<PanelContext, "close"> }) {
  let offset = right;
  return (
    <>
      {state.shown.map((panel) => {
        const style = { right: offset, width: panel.native.width };
        offset += panel.native.width;
        return (
          <div key={panel.data.id} className="kx-edge-panel" aria-label={panel.data.title} style={style}>
            {panel.native.render({ ...cx, close: () => state.close(panel.data.id) })}
          </div>
        );
      })}
    </>
  );
}
