import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
export function openFolderTerminal(workspaceId: string, folderId: string, dir = "", title = "Terminal") {
  return shellUi.openContent({ section: "terminal", workspaceId, folderId, dir, title });
}
