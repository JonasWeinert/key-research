// S9: the Go menu: finding and opening things, acting on the selection, panels and help with keys.
// Copy Reference, Copy In-Text Citation, Edit Citation and Open Cited Work are the Cite menu's
// (org.key.citations), All Highlights the Library menu's (org.key.library).
import type { MenubarHost, MenuItem } from "./host";

export function goMenu(host: MenubarHost): MenuItem {
  const run = (id: string) => () => host.command(id);
  return {
    label: "Go",
    submenu: [
      { id: "command:quick-open", label: "Open Quickly…", accelerator: "CmdOrCtrl+P", click: run("quick-open") },
      { id: "command:palette", label: "Commands…", accelerator: "CmdOrCtrl+K", click: run("palette") },
      { id: "command:search", label: "Search Everything…", accelerator: "CmdOrCtrl+Shift+F", click: run("search") },
      { id: "command:look-up", label: "Look Up Selection", accelerator: "CmdOrCtrl+Shift+E", click: run("look-up") },
      { type: "separator" },
      { id: "command:copy-link", label: "Copy Link", accelerator: "CmdOrCtrl+L", click: run("copy-link") },
      // ⌥⌘S: ⇧⌘S is Save As.
      { id: "command:send-to", label: "Send To…", accelerator: "CmdOrCtrl+Alt+S", click: run("send-to") },
      { type: "separator" },
      { id: "command:inspector", label: "Show Inspector", accelerator: "CmdOrCtrl+Shift+I", click: () => host.emit("toggle-inspector") },
      { label: "Reopen Closed Tab", accelerator: "CmdOrCtrl+Shift+T", click: () => host.go.reopenClosed() },
      { type: "separator" },
      { id: "command:shortcuts", label: "Keyboard Shortcuts", accelerator: "CmdOrCtrl+/", click: run("shortcuts") },
    ],
  };
}
