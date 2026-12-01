// org.key.files in the renderer: a linked file's tab, a folder's terminal, the Markdown export's
// status item, its sheets (a tracked file dropped, the Markdown export, renaming files) and what
// a drop on the window does.
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
import { contributeStatusItem } from "../contributions/status";
import { openWorkspaceSettings } from "../settings-catalog";
import { MarkdownExportHost, useMarkdownExportStatus } from "../markdown-export";
import { contributeHost, contributeWindowDrop } from "../contributions/hosts";
import TrackedFileSheetHost from "../TrackedFileSheet";
import { FileRenameHost } from "../file-names";
import { dropFiles, windowDropKind } from "../workspace-files";
import type { ContentSpec } from "../WorkspaceContent";
import { provideSeam } from "../contributions/seams";
import { addWorkToLibrary, moveSource, type SourceMover } from "../source-move";
import { webLookEntry } from "../source-move-look";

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

contributeHost(OWNER, { id: "tracked-file", slot: "app.start", order: 10 }, { render: () => <TrackedFileSheetHost /> });
contributeHost(OWNER, { id: "md-export", slot: "app.end", order: 20 }, { render: ({ invoke, workspaceId }) => <MarkdownExportHost invoke={invoke} workspaceId={workspaceId} /> });
contributeHost(OWNER, { id: "file-rename", slot: "app.end", order: 30 }, { render: ({ invoke, workspaceId }) => <FileRenameHost invoke={invoke} workspaceId={workspaceId} /> });

// Files and links dropped where nothing else takes them (workspace-files.ts).
contributeWindowDrop(OWNER, { id: "files", order: 100 }, {
  kind: windowDropKind,
  drop: ({ invoke, workspaceId }, data, { alwaysAsk }) => void dropFiles(invoke, workspaceId, data, {}, { alwaysAsk }),
});
// The source move for works found elsewhere (database search's records).
provideSeam<SourceMover>(OWNER, "org.key.files.sourceMove", { moveSource, addWorkToLibrary, webLookEntry });
