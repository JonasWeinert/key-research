// org.key.bibtex in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. The Add sheet's JabRef / BibDesk tile and its .bib
// panel (a .bib file dropped on the open panel is the one to link), the linked files' section
// of Settings › This workspace › Reference managers, and automatic exports: their section of Workspace Settings ›
// Citations & export, the status item while one fails and the export sheet's "Keep exported…"
// (the `org.key.bibtex.autoExport` seam). Switched off, all of it goes at once.
import { createElement } from "react";
import { contributeAddManager } from "../../../apps/key-office/apps/key/src/renderer/contributions/add-managers";
import { contributeSettingsSection, openWorkspaceSettings } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { contributeStatusItem } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { AutoExportSettings, autoExportSeam, useAutoExportStatus } from "./auto-export";
import { BibPanel } from "./add-panel";
import { BibLinksSettings } from "./settings";

const OWNER = "org.key.bibtex";

contributeAddManager(OWNER, { id: "bib", order: 30, badge: ".bib", name: "JabRef / BibDesk", detail: "Link your .bib file", title: "Link your .bib file" }, { Panel: BibPanel, takes: (path, open) => open && /\.bib(tex)?$/i.test(path) });

// Last on Settings › This workspace › Reference managers; shows nothing until a file is linked.
contributeSettingsSection(OWNER, "workspace", "zotero", "bib", 30, ({ invoke, workspaceId }) => (invoke && workspaceId ? createElement(BibLinksSettings, { invoke, workspaceId }) : null));

// Settings › the workspace's Export: the automatic bibliography files, first.
contributeSettingsSection(OWNER, "workspace", "export", "autoexport", 10, ({ workspaceId }) => createElement(AutoExportSettings, { workspaceId }));
provideSeam(OWNER, "org.key.bibtex.autoExport", autoExportSeam);
contributeStatusItem(OWNER, { id: "autoexport", order: 100 }, {
  use: ({ workspaceId }) => {
    const item = useAutoExportStatus(workspaceId);
    return item && { item, onClick: () => openWorkspaceSettings("export", workspaceId) };
  },
});
