// org.key.api in the renderer: its section of Settings › Local API & command line (the shell's page).
import { contributeSettingsSection } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import LocalApiSettings from "./LocalApiSettings";

contributeSettingsSection("org.key.api", "app", "local-api", "api", 0, ({ workspaces, workspaceId }) => <LocalApiSettings workspaces={workspaces} workspaceId={workspaceId} />);
