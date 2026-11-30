/** Type-only mirror of the Rust main_workspace/main_fill catalogue. */
import type { Recipe, RunSummary } from "../renderer/FillSheet";
type FillRecipe = Omit<Partial<Recipe>, "rule"> & { rule?: Partial<Recipe["rule"]>; autoSince?: number };
export interface ActionWorkspaceInfo {
  id: string;
  name: string;
  root: string;
  icon?: string | null;
  color?: string | null;
}
export interface WorkspaceActionParams {
  "workspace.info": { workspaceId: string };
  "workspace.rename": { workspaceId: string; name: string };
  "workspace.appearance.set": { workspaceId: string; icon: string; color: string };
  "workspace.fill.start": { workspaceId: string; recipe: FillRecipe; ids?: string[] | null; all?: boolean | null; collectionId?: string | null; again?: boolean | null; sample?: boolean | null; auto?: boolean | null };
  "workspace.fill.pause": { workspaceId: string; runId: string };
  "workspace.fill.resume": { workspaceId: string; runId: string };
  "workspace.fill.cancel": { workspaceId: string; runId: string };
  "workspace.fill.active": { workspaceId: string };
}
export interface WorkspaceActionResults {
  "workspace.info": ActionWorkspaceInfo | null;
  "workspace.rename": ActionWorkspaceInfo;
  "workspace.appearance.set": ActionWorkspaceInfo;
  "workspace.fill.start": RunSummary;
  "workspace.fill.pause": RunSummary;
  "workspace.fill.resume": RunSummary;
  "workspace.fill.cancel": RunSummary;
  "workspace.fill.active": RunSummary[];
}
