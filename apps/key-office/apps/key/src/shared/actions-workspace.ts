/** Type-only mirror of the Rust main_workspace catalogue. */
export interface ActionWorkspaceInfo {
  id: string;
  name: string;
  root: string;
  icon?: string | null;
  color?: string | null;
}
export interface WorkspaceActionParams {
  "workspace.info": { workspaceId: string };
}
export interface WorkspaceActionResults {
  "workspace.info": ActionWorkspaceInfo | null;
}
