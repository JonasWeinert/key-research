// org.key.cli in the renderer: its section of Settings › Local API & command line, after the API's.
import { contributeSettingsSection } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import CliSettings from "./CliSettings";

contributeSettingsSection("org.key.cli", "app", "local-api", "command-line", 10, ({ workspaceId }) => <CliSettings workspaceId={workspaceId} />);
