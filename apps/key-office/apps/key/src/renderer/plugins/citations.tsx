// org.key.citations in the renderer: the status bar's item for automatic bibliography exports
// that are failing.
import { contributeStatusItem } from "../contributions/status";
import { openWorkspaceSettings } from "../settings-catalog";
import { useAutoExportStatus } from "../BiblioSheets";

contributeStatusItem("org.key.citations", { id: "autoexport", order: 100 }, {
  use: ({ invoke, workspaceId }) => {
    const item = useAutoExportStatus(invoke, workspaceId);
    return item && { item, onClick: () => openWorkspaceSettings("citations", workspaceId) };
  },
});
