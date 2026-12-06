// S9: the Edit menu: undo and redo (a database's own history first), the clipboard, Speech.
import type { MenubarHost, MenuItem } from "./host";

export function editMenu(host: MenubarHost): MenuItem {
  return {
    label: "Edit",
    submenu: [
      { label: "Undo", accelerator: "CmdOrCtrl+Z", click: () => host.edit.history(true) },
      { label: "Redo", accelerator: "CmdOrCtrl+Shift+Z", click: () => host.edit.history(false) },
      { type: "separator" },
      { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "pasteAndMatchStyle" },
      { role: "delete" }, { role: "selectAll" },
      ...(host.platform === "darwin"
        ? [
            { type: "separator" as const },
            { label: "Speech", submenu: [{ role: "startSpeaking" as const }, { role: "stopSpeaking" as const }] },
          ]
        : []),
    ],
  };
}
