// Turning org.key.search off and on in the main process (docs/architecture/plugin-packages.md,
// "Disabling"): its main half provides `org.key.search.main`, which runs Search's own host
// commands for the app's callers (a saved document read again, the layout model, the reader's
// analysis and Re-run); turned off, the seam goes, and the app asks nothing of Search.
import { expect, it, vi } from "vitest";
import { MainPlugins } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import search from "../main/plugin";
import { SEARCH_MAIN_SEAM, type SearchMain } from "../main/api";

it("runs Search's host commands while on; off, the seam goes; on again, it comes back", async () => {
  const invoke = vi.fn(async (_workspaceId: string, command: string) => (command === "store_analysis" ? { stage: "done" } : null));
  const plugins = new MainPlugins([search]);
  await plugins.activate(() => ({ invoke }) as never);
  const main = plugins.service<SearchMain>(SEARCH_MAIN_SEAM)!;
  expect(main).toBeDefined();
  await main.reindex("w1", ["s1"]);
  expect(invoke).toHaveBeenLastCalledWith("w1", "store_index_control", { action: "reindex", ids: ["s1"] });
  await main.analysisOptions("w1", { layoutModel: true });
  expect(invoke).toHaveBeenLastCalledWith("w1", "store_analysis_options", { layoutModel: true });
  expect(await main.analysis("w1", "s1")).toEqual({ stage: "done" });
  expect(invoke).toHaveBeenLastCalledWith("w1", "store_analysis", { id: "s1" });
  await main.reanalyze("w1", "s1");
  expect(invoke).toHaveBeenLastCalledWith("w1", "store_reanalyze", { id: "s1" });

  await plugins.stateChanged({ id: "org.key.search", state: "disabled" });
  expect(plugins.service(SEARCH_MAIN_SEAM)).toBeUndefined();
  expect(plugins.isActive("org.key.search")).toBe(false);

  await plugins.stateChanged({ id: "org.key.search", state: "enabled" });
  expect(plugins.service<SearchMain>(SEARCH_MAIN_SEAM)).toBeDefined();
  await plugins.stop();
});
