// The activity bar alone, in a note's tab (shell specimens `shell-activity-bar` and
// `shell-activity-bar-notes-off`): its first-party items, the open view marked, and the library's
// Pages drawn as Notes while org.key.notes is on and as Pages while it is off.
import { useState } from "react";
import { ActivityBar } from "./shell/ActivityBar";
import type { ActivityContext } from "./contributions/activity";
import { isPluginEnabled, kernelPlugins } from "./contributions/lifecycle";
import { specimenWorkspace } from "./action-specimen-model";
import type { Invoke } from "./library-api";
import "./shell/layout.css";

const noop = () => {};
const cx = (invoke: Invoke): ActivityContext => ({
  invoke,
  workspaceId: specimenWorkspace,
  section: "note",
  openContent: noop,
  revealSidebar: noop,
  panelOpen: () => false,
  togglePanel: noop,
  openSettings: noop,
});

export function ActivitySpecimen({ invoke, notesOff = false }: { invoke: Invoke; notesOff?: boolean }) {
  // Turned off once, as Settings › Plugins would (each image has its own window).
  useState(() => notesOff && isPluginEnabled("org.key.notes") && void kernelPlugins.setEnabled({ pluginId: "org.key.notes", enabled: false }));
  return (
    <div className="b1-specimen-activity" style={{ display: "flex", height: "100vh" }}>
      <ActivityBar cx={cx(invoke)} choice={{}} side="left" onOrder={noop} />
    </div>
  );
}
