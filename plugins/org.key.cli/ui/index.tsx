// org.key.cli in the renderer: its page in Key Settings.
import { contributeSettingsPage } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import CliSettings from "./CliSettings";

contributeSettingsPage("org.key.cli", "app", 2, { id: "command-line", label: "Command Line", icon: "chip", keywords: "command line cli terminal shell key tool install path agents mcp" }, ({ workspaceId }) => <CliSettings workspaceId={workspaceId} />);
