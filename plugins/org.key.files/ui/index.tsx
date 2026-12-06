// org.key.files in the renderer (docs/architecture/plugin-packages.md): a linked file's tab, a
// folder's terminal, and the seam other plugins reach linked folders and files through
// (`org.key.files.items`: the sidebar's linked folders, a linked file as an item, opening one).
// Turned off, every view, contribution and the seam leave at once: the sidebar shows no linked
// folders, an open file or terminal tab is drawn as turned off, and file items find nothing.
import { lazyComponent } from "../../../apps/key-office/apps/key/src/renderer/lazy";
import { contributeView } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import type { ContentSpec } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import LinkedFolders from "./LinkedFolders";
import { describeLinkedFile, linkedFile, linkedFolders, openLinkedFile } from "./linked-files";
import type { FilesItems } from "./api";
import { provideInsertTargets } from "../../../apps/key-office/apps/key/src/renderer/contributions/insert-targets";
import { fileInsertTargets } from "./insert-targets";

const OWNER = "org.key.files";
const TerminalPane = lazyComponent(() => import("./TerminalPane").then((m) => m.default));
const LinkedFileView = lazyComponent(() => import("./LinkedFileView").then((m) => m.default));

contributeView<ContentSpec>(OWNER, { id: "terminal", title: "Terminal", icon: "terminal", opens: [], ui: { kind: "native", component: "terminal" } }, ({ workspaceId, spec }) =>
  spec.folderId && <TerminalPane workspaceId={workspaceId} folderId={spec.folderId} dir={spec.dir} />,
);
contributeView<ContentSpec>(OWNER, { id: "file", title: "File", icon: "file", opens: ["file"], ui: { kind: "native", component: "file" } }, ({ invoke, workspaceId, spec }) =>
  spec.fileId && <LinkedFileView invoke={invoke} workspaceId={workspaceId} fileId={spec.fileId} />,
);

provideSeam<FilesItems>(OWNER, "org.key.files.items", { LinkedFolders, folders: linkedFolders, file: linkedFile, describe: describeLinkedFile, open: openLinkedFile });
// The open .tex and Markdown files as places for outputs (`documents.insertTargets`).
provideInsertTargets(OWNER, "files", fileInsertTargets, 15);
