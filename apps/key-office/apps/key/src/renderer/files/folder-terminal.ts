import { shellUi } from "../actions-shell";
import { bridge } from "../library-api";
export function openFolderTerminal(workspaceId: string, folderId: string, dir = "", title = "Terminal") {
  return shellUi.openContent({ section: "terminal", workspaceId, folderId, dir, title });
}
