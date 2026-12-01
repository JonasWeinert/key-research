// org.key.zotero in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. The status bar's Zotero item and the Zotero sheet it
// opens (from the bar, the Add sheet or the library's Add menu, over any tab), the Add sheet's
// Zotero tile, its section of Workspace Settings › Zotero, and the marks the library draws
// through the `org.key.zotero.marks` seam. Switched off, all of it goes at once.
// Its explanations, in the shell's help registry (the help point).
import "./help";
import { createElement, useEffect, useState } from "react";
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import { contributeHost, type AppHostContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/hosts";
import { contributeStatusItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { useZoteroStatus } from "./zotero-status";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { libraryChanged, selectLibrary } from "../../../apps/key-office/apps/key/src/renderer/library-nav";

import { contributeAddManager } from "../../../apps/key-office/apps/key/src/renderer/contributions/add-managers";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { contributeSettingsSection } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import type { ZoteroMarks } from "./api";
import { ZoteroPanel } from "./add-panel";
import { ZoteroWorkspaceSettings } from "./settings";
import { ZoteroMark, ZoteroSourceLine, syncTitle, watchZoteroSync } from "./zotero-badge";

const OWNER = "org.key.zotero";
const ZoteroImportSheet = lazyComponent(() => import("./ZoteroImport").then((m) => m.ZoteroImportSheet));

contributeStatusItem(OWNER, { id: "zotero", order: 10, leading: true }, { use: useZoteroStatus });

function ZoteroSheetHost({ invoke, workspaceId }: AppHostContext) {
  const [sheet, setSheet] = useState<boolean | "import" | "sync">(false);
  useEffect(() => {
    // The Add sheet opens it on a mode's second step (`detail.mode`); otherwise at the start.
    const open = (e: Event) => setSheet((e as CustomEvent<{ mode?: "import" | "sync" } | undefined>).detail?.mode ?? true);
    window.addEventListener("key:open-zotero", open);
    return () => window.removeEventListener("key:open-zotero", open);
  }, []);
  if (!sheet) return null;
  return (
    <ZoteroImportSheet
      invoke={invoke}
      workspaceId={workspaceId}
      // The window's own workspace: another one syncing already is not this one's setup.
      target={workspaceId ?? undefined}
      initialMode={sheet === true ? undefined : sheet}
      onClose={() => setSheet(false)}
      onDone={(workspace, report, mode) => {
        toast(mode === "sync" ? `“${workspace.name}” is now in sync with Zotero` : `Imported ${report.items.toLocaleString()} items from Zotero into “${workspace.name}”`);
        selectLibrary({ workspaceId: workspace.id });
        libraryChanged();
        // Zotero libraries arrive with many, often messy tags: the library offers to organise them.
        setTimeout(() => window.dispatchEvent(new CustomEvent("key:offer-tag-cleanup", { detail: { workspaceId: workspace.id } })), 2800);
      }}
    />
  );
}
contributeHost(OWNER, { id: "zotero-sheet", slot: "app.end", order: 40 }, { render: (cx) => <ZoteroSheetHost {...cx} /> });

contributeAddManager(OWNER, { id: "zotero", order: 10, badge: "Z", icon: "zotero", name: "Zotero", detail: "Import, or keep in sync", title: "Zotero" }, { Panel: ZoteroPanel });

// First on Workspace Settings › Zotero.
contributeSettingsSection(OWNER, "workspace", "zotero", "zotero", 10, ({ invoke, workspaceId, workspaces, info, settings, onSettings, onWorkspace, onWorkspacesChanged }) => {
  const workspace = workspaces.find((w) => w.id === workspaceId);
  if (!invoke || !workspace || !info || !settings) return null;
  return createElement(ZoteroWorkspaceSettings, { invoke, workspace, workspaces, info, settings, onSettings: onSettings ?? (() => {}), onWorkspace: onWorkspace ?? (() => {}), onChanged: onWorkspacesChanged ?? (() => {}) });
});

provideSeam<ZoteroMarks>(OWNER, "org.key.zotero.marks", { watch: watchZoteroSync, syncTitle, Mark: ZoteroMark, SourceLine: ZoteroSourceLine });
