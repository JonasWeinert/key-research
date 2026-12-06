// S9: the app menu (macOS's Key menu): About, the settings, the system's own entries.
import type { MenubarHost, MenuItem } from "./host";

export function keyMenu(host: MenubarHost): MenuItem {
  return {
    label: "Key",
    submenu: [
      { role: "about" },
      { type: "separator" },
      { id: "command:settings", label: "Key Settings…", accelerator: "CmdOrCtrl+,", click: () => host.emit("open-settings") },
      { id: "command:workspace-settings", label: "Workspace Settings…", accelerator: "CmdOrCtrl+Alt+,", click: () => host.emit("open-workspace-settings") },
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit" },
    ],
  };
}
