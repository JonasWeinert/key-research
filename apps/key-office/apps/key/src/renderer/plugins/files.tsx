// org.key.files in the renderer: a linked file's tab and a folder's terminal.
import { lazyComponent } from "../lazy";
import { contributeView } from "../contributions/views";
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
