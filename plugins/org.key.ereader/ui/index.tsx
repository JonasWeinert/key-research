// org.key.ereader in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. The palette's Import KOReader highlights…, the item
// menu's Send to device and Import KOReader highlights… (into the source right-clicked), and the
// device folder's section of Settings › This workspace › General. Switched off, all of it goes at once.
import { createElement } from "react";
import { contributeMenu, type PaletteContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import type { ItemMenuContext } from "../../../apps/key-office/apps/key/src/renderer/item-menu";
import { contributeSettingsSection } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { importKoreader, sendToDevice } from "./flows";
import { DeviceSettings } from "./settings";

const OWNER = "org.key.ereader";
const wholeSources = ({ items }: ItemMenuContext) => items.filter(({ item }) => item.kind === "source" && !item.anchor).map(({ item }) => item.id);

contributeMenu<PaletteContext>(OWNER, { menu: "palette", action: "ereader-import-koreader", title: "Import KOReader highlights…", icon: "import", order: 90, when: "workspace.open" }, {
  keywords: "koreader e-reader ereader boox kindle kobo highlights notes sdr import",
  run: ({ workspaceId }) => importKoreader(workspaceId),
});

contributeMenu<ItemMenuContext>(OWNER, { menu: "item/context", action: "ereader-send-to-device", title: "Send to device", icon: "send", group: "send", order: 2, when: "selection.wholeSources > 0 && workspace.invoke" }, {
  label: (cx) => (wholeSources(cx).length > 1 ? `Send ${wholeSources(cx).length} to device` : "Send to device"),
  keywords: "e-reader ereader boox kindle kobo sync folder",
  run: (cx) => sendToDevice(cx.workspaceId, wholeSources(cx)),
  shortcut: false,
});

contributeMenu<ItemMenuContext>(OWNER, { menu: "item/context", action: "ereader-import-koreader-into", title: "Import KOReader highlights…", icon: "import", group: "send", order: 3, when: "selection.wholeSources == 1 && selection.count == 1 && workspace.invoke" }, {
  run: (cx) => importKoreader(cx.workspaceId, wholeSources(cx)[0]),
  shortcut: false,
});

// Settings › the workspace's Export, after the bibliography and Markdown exports.
contributeSettingsSection(OWNER, "workspace", "export", "device", 50, ({ workspaceId }) => (workspaceId ? createElement(DeviceSettings, { workspaceId }) : null));
