// org.key.api in the renderer: its page in Key Settings.
import { contributeSettingsPage } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import LocalApiSettings from "./LocalApiSettings";

contributeSettingsPage("org.key.api", "app", 2, { id: "local-api", label: "Local API", icon: "key", keywords: "local api mcp agents clients tokens permissions port automation" }, ({ workspaces, workspaceId }) => <LocalApiSettings workspaces={workspaces} workspaceId={workspaceId} />);
