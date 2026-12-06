// A workspace's own settings, kept in its library by the host (workspace_settings.rs): the
// citation style and lookups it may take from Key Settings instead, and how sources are added.
import { libraryAction } from "./actions-library";

export type AddMode = "ask" | "origin" | "library";
export interface WorkspaceSettingsState {
  /** What the workspace set itself; null follows the app default. */
  own: { citationStyle: string | null; citationLocale: string | null; lookups: boolean | null; findPdfOnAdd: boolean | null; addFromSource: AddMode | null; battery?: BatteryMode | null; defaultCollectionId?: string | null };
  /** Key Settings' defaults. */
  app: { citationStyle: string; citationLocale: string; lookups: boolean };
  effective: { citationStyle: string; citationLocale: string; lookups: boolean; findPdfOnAdd: boolean; addFromSource: AddMode; battery?: BatteryMode; defaultCollectionId?: string | null };
}
export type WorkspaceSettingsPatch = Partial<{ citationStyle: string | null; citationLocale: string | null; lookups: boolean | null; findPdfOnAdd: boolean; addFromSource: AddMode; battery: BatteryMode; defaultCollectionId: string | null }>;
/** Bulk indexing on battery (key-desktop-host power.rs). */
export type BatteryMode = "low" | "battery" | "never";

export const workspaceSettings = (workspaceId: string, patch?: WorkspaceSettingsPatch) =>
  patch ? libraryAction("workspace.settings.update", { workspaceId, patch }) : libraryAction("workspace.settings.get", { workspaceId });
