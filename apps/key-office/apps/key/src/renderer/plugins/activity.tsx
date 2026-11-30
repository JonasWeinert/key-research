// The shell's Settings › Plugins › Activity page: the sealed scheduler's activity monitor.
import { contributeSettingsPage } from "../settings-catalog";
import PluginActivity from "../PluginActivity";

contributeSettingsPage("org.key.shell", "app", 2, { id: "plugin-activity", label: "Plugin activity", icon: "activity", keywords: "plugins activity monitor cpu memory network tokens wake-ups resident background scheduler pause limits uninstall idle battery energy" }, () => <PluginActivity />);
