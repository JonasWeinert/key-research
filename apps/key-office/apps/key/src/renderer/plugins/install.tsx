// The palette's "Install Plugin…" (M2): Settings opens at Plugins and asks for the plugin's
// package folder, then the install sheet lists what it asks for (PluginInstallSheet.tsx).
import { contributeMenu, type PaletteContext } from "../contributions/menus";
import { requestPluginInstall } from "../PluginInstallSheet";

contributeMenu<PaletteContext>("org.key.shell", { menu: "palette", action: "install-plugin", title: "Install Plugin…", icon: "puzzle", order: 800 }, {
  keywords: "install plugin package sideload add extension folder",
  run: () => requestPluginInstall(),
});
