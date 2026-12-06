// S9: the File menu: tabs, windows and workspaces, opening and saving, sharing, closing.
import { NATIVE_ACCELERATORS } from "../../shared/command-keys";
import type { MenubarHost, MenuItem } from "./host";

export function fileMenu(host: MenubarHost): MenuItem {
  const { file, launcher } = host;
  return {
    label: "File",
    submenu: [
      { label: "New Tab", accelerator: "CmdOrCtrl+T", click: () => file.newTab() },
      { label: "New Window", accelerator: "CmdOrCtrl+Shift+N", click: () => file.newWindow() },
      { type: "separator" },
      { label: "Switch Workspace…", accelerator: "CmdOrCtrl+Shift+O", click: () => host.emit("open-workspace-switcher") },
      { label: "Switch to Workspace", submenu: host.workspaceItems(false) },
      { label: "Open Workspace in New Window", submenu: host.workspaceItems(true) },
      { id: "command:workspace-settings", label: "Workspace Settings…", click: () => host.emit("open-workspace-settings") },
      ...(launcher
        ? [
            { label: "New Workspace…", click: () => launcher.newWorkspace() },
            { label: "Open Workspace", submenu: launcher.openWorkspaceMenu() },
            { label: "All Workspaces…", click: () => launcher.showAll() },
          ]
        : []),
      { type: "separator" },
      { label: "Open…", accelerator: "CmdOrCtrl+O", click: () => file.open() },
      // Plugins' new and open entries (Office's New Document, New Presentation, Open Document…).
      ...host.pluginItems("file.open"),
      { label: "Save", accelerator: "CmdOrCtrl+S", click: () => file.save(false) },
      { label: "Save As…", accelerator: "CmdOrCtrl+Shift+S", click: () => file.save(true) },
      // One Share for every tab (renderer/share): what the focused tab shows, or what is selected in it.
      { label: "Share…", accelerator: NATIVE_ACCELERATORS.share, click: () => host.emit("share", {}) },
      // Plugins' print and export entries (Office's Print Document…, Export Document …).
      ...host.pluginItems("file.share"),
      // ⌘D in the sidebar (the window's own page has the focus) duplicates what is selected there.
      { label: "Save Page to Library", accelerator: "CmdOrCtrl+D", click: () => file.savePage() },
      { type: "separator" },
      { label: "Move Tab to New Window", click: () => file.moveTabToNewWindow() },
      { type: "separator" },
      { label: "Close Tab", accelerator: "CmdOrCtrl+W", click: () => file.closeTab() },
      { label: "Close Other Tabs", click: () => file.closeOtherTabs() },
      { label: "Close Group", accelerator: "CmdOrCtrl+Alt+W", click: () => file.closeGroup() },
      { label: "Close Window", accelerator: "CmdOrCtrl+Shift+W", click: () => file.closeWindow() },
    ],
  };
}
