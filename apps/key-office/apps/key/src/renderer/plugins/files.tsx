// org.key.files in the renderer: a linked file's tab, a folder's terminal and the Markdown
// export's status item.
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
import { contributeStatusItem } from "../contributions/status";
import { openWorkspaceSettings } from "../settings-catalog";
import { useMarkdownExportStatus } from "../markdown-export";
import type { ContentSpec } from "../WorkspaceContent";

const OWNER = "org.key.files";
const TerminalPane = lazyComponent(() => import("../files/TerminalPane").then((m) => m.default));
const LinkedFileView = lazyComponent(() => import("../LinkedFileView").then((m) => m.default));

contributeView<ContentSpec>(OWNER, { id: "terminal", title: "Terminal", icon: "terminal", opens: [], ui: { kind: "native", component: "terminal" } }, ({ workspaceId, spec }) =>
  spec.folderId && <TerminalPane workspaceId={workspaceId} folderId={spec.folderId} dir={spec.dir} />,
);
contributeView<ContentSpec>(OWNER, { id: "file", title: "File", icon: "doc", opens: ["file"], ui: { kind: "native", component: "file" } }, ({ invoke, workspaceId, spec }) =>
  spec.fileId && <LinkedFileView invoke={invoke} workspaceId={workspaceId} fileId={spec.fileId} />,
);

// The status bar's item for the Markdown export (running, or what needs a look).
contributeStatusItem(OWNER, { id: "md-export", order: 200 }, {
  use: ({ invoke, workspaceId }) => {
    const item = useMarkdownExportStatus(invoke, workspaceId);
    return item && { item, onClick: () => openWorkspaceSettings("markdown", workspaceId) };
  },
});
