// The shell's Settings › Plugins › Activity page: the sealed scheduler's activity monitor, in
// the Plugins page's slot beside the list (PluginsSettings.tsx).
import { contributeSettingsPage } from "../settings-catalog";
import PluginActivity from "../PluginActivity";

contributeSettingsPage("org.key.shell", "plugins", 0, { id: "plugin-activity", label: "Activity", icon: "activity", keywords: "plugins activity monitor cpu memory network tokens wake-ups resident background scheduler pause limits uninstall idle battery energy" }, () => <PluginActivity />);
