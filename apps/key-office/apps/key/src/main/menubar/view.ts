// S9: the View menu: editor groups, history, tabs, reload, zoom and full screen.
import type { MenubarHost, MenuItem, Side } from "./host";

const SIDES = [["Left", "left"], ["Right", "right"]] as const satisfies readonly (readonly [string, Side])[];

export function viewMenu(host: MenubarHost): MenuItem {
  const { view } = host;
  return {
    label: "View",
    submenu: [
      // Editor groups side by side, like VS Code's.
      { id: "command:split", label: "Split Right", accelerator: "CmdOrCtrl+\\", click: () => view.splitRight() },
      { label: "Focus Group", submenu: SIDES.map(([label, side]) => ({ label, accelerator: `CmdOrCtrl+Alt+${label}`, click: () => view.focusGroup(side) })) },
      { label: "Move Tab to Group", submenu: SIDES.map(([label, side]) => ({ label, accelerator: `CmdOrCtrl+Alt+Shift+${label}`, click: () => view.moveToGroup(side) })) },
      { label: "Equalize Group Widths", click: () => view.equalizeGroups() },
      { type: "separator" },
      // S12: what the sidebar and the bottom bar show (the renderer's sheet).
      { id: "command:layout.customise-sidebar", label: "Customise Sidebar…", click: () => host.command("layout.customise-sidebar") },
      { id: "command:layout.customise-bottom-bar", label: "Customise Bottom Bar…", click: () => host.command("layout.customise-bottom-bar") },
      { type: "separator" },
      { label: "Back", accelerator: "CmdOrCtrl+[", click: () => view.history(-1) },
      { label: "Forward", accelerator: "CmdOrCtrl+]", click: () => view.history(1) },
      { type: "separator" },
      { label: "Show Previous Tab", accelerator: "CmdOrCtrl+Shift+[", click: () => view.stepTab(-1) },
      { label: "Show Next Tab", accelerator: "CmdOrCtrl+Shift+]", click: () => view.stepTab(1) },
      // Ctrl-Tab itself is read from key events (main/tab-switcher.ts); the menu only shows it.
      { id: "command:all-tabs", label: "Show All Tabs", accelerator: "Ctrl+Tab", registerAccelerator: false, click: () => view.allTabs() },
      { label: "Pin Tab", click: () => view.pinTab() },
      {
        label: "Go to Tab",
        submenu: [
          ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ label: `Tab ${n}`, accelerator: `CmdOrCtrl+${n}`, click: () => view.selectTab(n - 1) })),
          { label: "Last Tab", accelerator: "CmdOrCtrl+9", click: () => view.selectTab(-1) },
        ],
      },
      { type: "separator" },
      // A browser tab reloads its page; anywhere else, the window.
      { label: "Reload", accelerator: "CmdOrCtrl+R", click: () => view.reload() },
      { role: "toggleDevTools" },
      { type: "separator" },
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  };
}
