// org.key.zotero in the renderer: the status bar's Zotero item and the Zotero sheet it opens
// (from the bar, the Add sheet or the library's Add menu, over any tab).
import { useEffect, useState } from "react";
import { lazyComponent } from "../lazy";
import { contributeHost, type AppHostContext } from "../contributions/hosts";
import { contributeStatusItem } from "../contributions/status";
import { useZoteroStatus } from "../zotero-status";
import { toast } from "../item-actions";
import { libraryChanged, selectLibrary } from "../library-nav";

const OWNER = "org.key.zotero";
const ZoteroImportSheet = lazyComponent(() => import("../ZoteroImport").then((m) => m.ZoteroImportSheet));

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
