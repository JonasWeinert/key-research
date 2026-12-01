import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { uiActionSpecs } from "../../../apps/key-office/apps/key/src/shared/actions-ui";
import type { ActionCatalogue } from "../../../apps/key-office/apps/key/src/shared/actions";
import { MCP_TOOL_NAME, actionForTool, catalogueTools, invokeTool, mcpToolName, toolResult, withWorkspace } from "../main/tools";
import { fixture } from "../main/testing";
function catalogue(): ActionCatalogue {
  const load = (name: string): ActionCatalogue => JSON.parse(readFileSync(new URL(`../../../crates/key-actions/fixtures/${name}.json`, import.meta.url), "utf8"));
  return { version: 1, actions: [...load("desktop").actions, ...load("main").actions, ...uiActionSpecs()] };
}
describe("catalogue MCP adapters", () => {
  it("maps every published Rust/main/UI action with exact names, descriptions, inputs and read/write hints", () => {
    const source = catalogue(), tools = catalogueTools(source);
    expect(tools).toHaveLength(source.actions.length); expect(new Set(tools.map(tool => tool.name)).size).toBe(source.actions.length);
    for (const [index, tool] of tools.entries()) {
      const spec = source.actions[index]; expect(tool.name).toBe(mcpToolName(spec.name)); expect(actionForTool(tool.name)).toBe(spec.name); expect(tool.description).toBe(spec.description);
      const { workspaceId, ...properties } = (spec.params.properties ?? {}) as Record<string, Record<string, unknown>>;
      const input = tool.inputSchema as { properties?: Record<string, Record<string, unknown>>; required?: string[] };
      expect({ ...input.properties, workspaceId: undefined }).toEqual({ ...properties, workspaceId: undefined });
      if (workspaceId) { expect(input.required ?? []).not.toContain("workspaceId"); expect(input.properties!.workspaceId.description).toMatch(/fills in the workspace/); }
      else expect(tool.inputSchema).toEqual(spec.params);
      expect(tool.outputSchema.properties.result).toEqual(spec.result); expect(tool.annotations).toEqual({ readOnlyHint: !spec.mutates, destructiveHint: !!spec.destructive });
    }
    (tools[0].inputSchema as Record<string, unknown>).type = "corrupted"; expect(source.actions[0].params.type).toBe("object");
    expect(() => catalogueTools({ version: 1, actions: [source.actions[0], source.actions[0]] })).toThrow("Duplicate");
  });
  it("names every published action as a valid, reversible MCP tool", () => {
    const published: ActionCatalogue = JSON.parse(readFileSync(new URL("../../../docs/api/catalogue.json", import.meta.url), "utf8"));
    for (const { actions } of [catalogue(), published]) for (const { name } of actions) {
      expect(name, `${name} must not contain "_"`).not.toContain("_");
      expect(mcpToolName(name)).toMatch(MCP_TOOL_NAME); expect(actionForTool(mcpToolName(name))).toBe(name);
    }
    expect(actionForTool("library.source.search")).toBe("library.source.search");
    const bad = catalogue().actions[0];
    expect(catalogueTools({ version: 1, actions: [{ ...bad, name: "plugin.bad_name" }, bad] }).map(tool => tool.name)).toEqual([mcpToolName(bad.name)]);
  });
  it("fills the connection's workspace only for actions that take one", () => {
    const source = catalogue(), takes = source.actions.find(spec => (spec.params.properties as Record<string, unknown> | undefined)?.workspaceId)!, skips = source.actions.find(spec => !(spec.params.properties as Record<string, unknown> | undefined)?.workspaceId)!;
    expect(withWorkspace(source, takes.name, {}, "w1")).toEqual({ workspaceId: "w1" });
    expect(withWorkspace(source, takes.name, { workspaceId: "w2" }, "w1")).toEqual({ workspaceId: "w2" });
    expect(withWorkspace(source, skips.name, {}, "w1")).toEqual({});
  });
  it("wraps scalar, null, array and object results with no information loss", () => {
    for (const result of [null, 0, false, [], [1], { id: "source" }]) expect(toolResult({ ok: true, result })).toEqual({ content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: { result } });
  });
  it("uses the same dispatcher and preserves exact validation errors for future SDK transports", async () => {
    const { api } = fixture();
    for (const [name, params] of [["ui.context", { unknown: 1 }], ["ui.missing", {}], ["ui.tab.close", { windowId: 99, tabId: "t1" }]] as const) {
      const reply = await api.run("client", "w1", name, params); const tool = await invokeTool(api, "client", "w1", name, params);
      expect(tool).toEqual(toolResult(reply)); expect(tool.isError).toBe(true);
    }
    const scoped = fixture({ readOnly: true, preapprovedDestructive: false }); expect(await invokeTool(scoped.api, "client", "w1", "ui.tab.close", { windowId: 1, tabId: "t1" })).toMatchObject({ isError: true, structuredContent: { error: { code: "scope_denied" } } });
  });
});
