// Hosts that manage files themselves (Key: `HostIntegration.file`) take the File pages: the editor
// shows a page only when the host hands it back.
import type { HostIntegration } from "@key/office-kit/host/integration";

/** Hands File page `page` to the host when it manages files; true when the host took it. */
export function fileByHost(editor: { host: HostIntegration }, page: string, params?: Record<string, unknown>): boolean {
  const file = editor.host.file;
  if (!file) return false;
  try {
    return file({ page, params }) !== false;
  } catch {
    return false;
  }
}
