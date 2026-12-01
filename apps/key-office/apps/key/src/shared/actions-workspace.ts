/** Type-only mirror of the Rust main_workspace/main_fill catalogue. */
import type { Recipe, RunSummary } from "../../../../../../plugins/org.key.fill/ui/api";
type FillRecipe = Omit<Partial<Recipe>, "rule"> & { rule?: Partial<Recipe["rule"]>; autoSince?: number };
export interface ActionWorkspaceInfo {
  id: string;
  name: string;
  root: string;
  icon?: string | null;
  color?: string | null;
}
export interface WorkspaceActionParams {
  "workspace.get": { workspaceId: string };
  "workspace.rename": { workspaceId: string; name: string };
  "workspace.appearance.set": { workspaceId: string; icon: string; color: string };
  "fill.driver.start": { workspaceId: string; recipe: FillRecipe; ids?: string[] | null; all?: boolean | null; collectionId?: string | null; again?: boolean | null; sample?: boolean | null; auto?: boolean | null };
  "fill.driver.pause": { workspaceId: string; runId: string };
  "fill.driver.resume": { workspaceId: string; runId: string };
  "fill.driver.cancel": { workspaceId: string; runId: string };
  "fill.driver.active": { workspaceId: string };
}
export interface WorkspaceActionResults {
  "workspace.get": ActionWorkspaceInfo | null;
  "workspace.rename": ActionWorkspaceInfo;
  "workspace.appearance.set": ActionWorkspaceInfo;
  "fill.driver.start": RunSummary;
  "fill.driver.pause": RunSummary;
  "fill.driver.resume": RunSummary;
  "fill.driver.cancel": RunSummary;
  "fill.driver.active": RunSummary[];
}
