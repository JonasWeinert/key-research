import { bridge } from "../library-api";
export function openFolderTerminal(workspaceId: string, folderId: string, dir = "", title = "Terminal") {
  return bridge().tabAction("open-content", { section: "terminal", workspaceId, folderId, dir, title });
}
