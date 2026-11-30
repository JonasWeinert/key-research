// org.key.citations in the renderer: the bibliography import and export sheets, and the status
// bar's item for automatic bibliography exports that are failing.
import { contributeStatusItem } from "../contributions/status";
import { openWorkspaceSettings } from "../settings-catalog";
import { BiblioSheets, useAutoExportStatus } from "../BiblioSheets";
import { contributeHost } from "../contributions/hosts";

contributeStatusItem("org.key.citations", { id: "autoexport", order: 100 }, {
  use: ({ invoke, workspaceId }) => {
    const item = useAutoExportStatus(invoke, workspaceId);
    return item && { item, onClick: () => openWorkspaceSettings("citations", workspaceId) };
  },
});

contributeHost("org.key.citations", { id: "biblio-sheets", slot: "app.end", order: 10 }, { render: ({ invoke, workspaceId }) => <BiblioSheets invoke={invoke} workspaceId={workspaceId} /> });
