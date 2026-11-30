// The shell's Settings › Appearance page (K10): light, dark or automatic, plugin themes and density.
import { contributeSettingsPage } from "../settings-catalog";
import AppearanceSettings from "../theme/AppearanceSettings";

contributeSettingsPage("org.key.shell", "app", 0, { id: "appearance", label: "Appearance", icon: "sun", keywords: "appearance theme themes light dark automatic system colours colors paper high contrast accessibility font fonts serif density compact comfortable rows" }, () => <AppearanceSettings />);
