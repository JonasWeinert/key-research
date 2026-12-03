import { expect, it } from "vitest";
import { classifyHostRequest, setPackageSlowCommands, type InvokeOptions, type PriorityClass } from "./rust-bridge";
import { PACKAGE_SLOW_COMMANDS } from "./app-plugins";
const table = { default: "foreground" as PriorityClass, classes: { store_update: "interactive" as PriorityClass, store_summary: "foreground" as PriorityClass, store_status: "visible" as PriorityClass }, slowPrefixes: ["web_"], quick: [], actionRoutes: { "library.source.update": "store_update", "library.summary.get": "store_summary", "future.web.lookup": "web_lookup", "future.status": "store_status" } };
it("classifies catalogue calls exactly like their legacy commands for every transport hint", () => {
  for (const [action, command] of Object.entries(table.actionRoutes)) for (const options of [{}, { gesture: true }, { priority: "interactive" }, { priority: "background" }] as InvokeOptions[]) {
    expect(classifyHostRequest("actions_run", { action }, options, table)).toEqual(classifyHostRequest(command, {}, options, table));
  }
  expect(classifyHostRequest("actions_run", { action: "library.source.update" }, {}, table)).toEqual({ rank: 0, slow: false, user: true });
  expect(classifyHostRequest("actions_run", { action: "future.web.lookup" }, { gesture: true }, table)).toEqual({ rank: 1, slow: true, user: true });
  expect(classifyHostRequest("actions_run", { action: "future.status" }, {}, table)).toEqual({ rank: 2, slow: false, user: false });
});
it("keeps old-host fallbacks and explicit background priority behavior", () => {
  const { actionRoutes: _routes, ...old } = table;
  expect(classifyHostRequest("actions_run", { action: "library.source.update" }, {}, old)).toEqual({ rank: 1, slow: false, user: false });
  expect(classifyHostRequest("store_status", { $background: true }, {}, table).rank).toBe(3);
  expect(classifyHostRequest("store_status", { $priority: "interactive" }, {}, table).rank).toBe(0);
  expect(classifyHostRequest("store_summary", {}, {}, undefined)).toEqual({ rank: 1, slow: false, user: false });
});
it("takes packages' slow commands from their manifests before the host's table arrives", () => {
  // org.key.access's `scheduling.commands`: its institution lookup and routes wait on the network.
  setPackageSlowCommands(PACKAGE_SLOW_COMMANDS);
  for (const command of ["web_access_institutions", "web_access_routes", "web_access_platforms"]) expect(classifyHostRequest(command, {}, { gesture: true }, undefined)).toEqual({ rank: 1, slow: true, user: true });
  expect(classifyHostRequest("web_access_other", {}, {}, undefined).slow).toBe(false);
  expect(classifyHostRequest("store_set_reading_status", {}, {}, undefined).slow).toBe(false);
});
