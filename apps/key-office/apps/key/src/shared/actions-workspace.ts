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
  "workspace.rename": { workspaceId: string; name: string };
  "workspace.appearance.set": { workspaceId: string; icon: string; color: string };
  "workspace.fill.start": { workspaceId: string; recipe: Omit<Partial<import("../renderer/FillSheet").Recipe>, "rule"> & { rule?: Partial<import("../renderer/FillSheet").Recipe["rule"]>; autoSince?: number }; ids?: string[] | null; all?: boolean | null; collectionId?: string | null; again?: boolean | null; sample?: boolean | null; auto?: boolean | null };
  "workspace.fill.pause": { workspaceId: string; runId: string };
  "workspace.fill.resume": { workspaceId: string; runId: string };
  "workspace.fill.cancel": { workspaceId: string; runId: string };
  "workspace.fill.active": { workspaceId: string };
}
export interface WorkspaceActionResults {
  "workspace.info": ActionWorkspaceInfo | null;
  "workspace.rename": ActionWorkspaceInfo;
  "workspace.appearance.set": ActionWorkspaceInfo;
  "workspace.fill.start": import("../renderer/FillSheet").RunSummary;
  "workspace.fill.pause": import("../renderer/FillSheet").RunSummary;
  "workspace.fill.resume": import("../renderer/FillSheet").RunSummary;
  "workspace.fill.cancel": import("../renderer/FillSheet").RunSummary;
  "workspace.fill.active": import("../renderer/FillSheet").RunSummary[];
}
