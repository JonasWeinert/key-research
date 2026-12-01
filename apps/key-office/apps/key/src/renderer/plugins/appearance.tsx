// The shell's Settings › Appearance page (K10): light, dark or automatic, plugin themes and density.
import { contributeActivityItem } from "../contributions/activity";
import { contributeSettingsPage } from "../settings-catalog";
import AppearanceSettings from "../theme/AppearanceSettings";
import LayoutSettings from "../theme/LayoutSettings";

contributeSettingsPage("org.key.shell", "app", 0, { id: "appearance", label: "Appearance", icon: "sun", keywords: "appearance theme themes light dark automatic system colours colors paper high contrast accessibility font fonts serif density compact comfortable rows" }, () => <AppearanceSettings />);
// The shell's composition (Settings › Layout), right after Appearance.
contributeSettingsPage("org.key.shell", "app", 0, { id: "layout", label: "Layout", icon: "columns", keywords: "layout shell sidebar right left hidden tabs vertical side activity bar floating compact inspector agent panel bottom status bar title bar inset rounding presets classic focus" }, () => <LayoutSettings />);

// The activity bar's Settings, at its foot.
contributeActivityItem("org.key.shell", { id: "settings", title: "Settings", icon: "gear", order: 900 }, {
  run: (cx) => cx.openSettings(),
});
