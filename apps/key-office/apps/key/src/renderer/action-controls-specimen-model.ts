/** Supplemental B1 control fixtures. No live host, credentials or network. */
import { createActionSpecimenHost, specimenWorkspace } from "./action-specimen-model";
import type { Recipe, RunSummary } from "../../../../../../plugins/org.key.fill/ui/api";
import type { WorkspaceSettingsState } from "./workspace-settings-api";
import type { Invoke } from "./library-api";
import type { RecordItem } from "./WorkspaceContent";

export const controlRecipe: Recipe = { id: "control-recipe", name: "Study type", description: "A local rule", property: "Study type", shape: "text", options: [], method: "rule", task: "custom", instruction: "", inputs: [], sections: [], rule: { kind: "formula", formula: '"Review"', pattern: "", input: "abstract" }, auto: false, refill: false, onChange: "mark", dailyTokens: 250000 };
export const controlRun: RunSummary = { id: "control-run", recipe: controlRecipe, status: "running", sample: false, total: 3, done: 1, tokensIn: 0, tokensOut: 0, counts: { proposed: 1 }, undoable: true };
export const controlWorkspace = { id: specimenWorkspace, name: "Research", root: "/fixture/Research", icon: "🔬", color: "#64748b" };
export const controlRecord: RecordItem = { id: "control-page", kind: "page", title: "Research questions", body: "Compare the evidence before drawing a conclusion.", properties: { Flag: false }, revision: 4 };
export function createActionControlsHost() {
  const base = createActionSpecimenHost();
  const state: WorkspaceSettingsState = { own: { citationStyle: null, citationLocale: null, lookups: null, findPdfOnAdd: null, addFromSource: null }, app: { citationStyle: "apa", citationLocale: "en-US", lookups: true }, effective: { citationStyle: "apa", citationLocale: "en-US", lookups: true, findPdfOnAdd: true, addFromSource: "ask", battery: "low" } };
  const replies: Record<string, unknown> = {
    store_workspace_settings: state, store_analysis_options: { layoutModel: true, outdated: 2 }, store_merge_suggestions: [],
    workspace_projects: [], ereader_device_folder: { folder: null },
    store_fill_recipes: [controlRecipe], store_fill_starters: [], store_fill_marks: { cells: {}, recipes: [] },
    ai_status: { configured: false }, fill_active: [controlRun],
    store_fill_run: { run: controlRun, items: [{ sourceId: "specimen-source", title: "Memory, sleep and learning", status: "proposed", value: "Review", current: null, evidence: [], passages: [] }] },
  };
  const dispatch: Invoke = async <T,>(command: string, args?: Record<string, unknown>, ws?: string): Promise<T> => {
    if (!Object.hasOwn(replies, command)) return base.invoke<T>(command, args, ws);
    base.calls.push({ command, args, workspaceId: ws });
    return structuredClone(replies[command]) as T;
  };
  const routes: Record<string, string> = { "library.project.list": "workspace_projects", "workspace.settings.get": "store_workspace_settings", "search.analysis.options": "store_analysis_options", "fill.recipe.list": "store_fill_recipes", "fill.recipe.starters": "store_fill_starters", "fill.run.get": "store_fill_run", "fill.driver.active": "fill_active", "ai.status": "ai_status", "library.person.merge.suggestions": "store_merge_suggestions", "ereader.device.folder": "ereader_device_folder" };
  base.key.invoke = dispatch;
  const original = base.key.action;
  base.key.action = <T,>(name: string, params: Record<string, unknown>): Promise<T> => {
    // Records report their edit state to the shell, which the specimen has no tab for.
    if (name === "ui.pane.state" || name === "ui.pane.saved") return Promise.resolve(null as T);
    const command = routes[name];
    if (!command) return original<T>(name, params);
    base.actionCalls.push({ name, params: structuredClone(params) });
    if (params.workspaceId !== specimenWorkspace) throw Error("Unexpected control specimen workspace");
    const { workspaceId, ...args } = params;
    return dispatch<T>(command, args, workspaceId as string);
  };
  return { ...base, invoke: dispatch, key: { ...base.key, workspaces: async () => [controlWorkspace], tabAction: async (name: string, payload?: Record<string, unknown>) => {
    return base.key.tabAction(name);
  } } };
}
