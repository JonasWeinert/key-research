import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { uiActionSpecs } from "../../shared/actions-ui";
import type { ActionCatalogue } from "../../shared/actions";
import { catalogueTools, invokeTool, toolResult } from "./tools";
import { fixture } from "./testing";
function catalogue(): ActionCatalogue {
  const load = (name: string): ActionCatalogue => JSON.parse(readFileSync(new URL(`../../../../../../../crates/key-actions/fixtures/${name}.json`, import.meta.url), "utf8"));
  return { version: 1, actions: [...load("desktop").actions, ...load("main").actions, ...uiActionSpecs()] };
}
describe("catalogue MCP adapters", () => {
  it("maps every published Rust/main/UI action with exact names, descriptions, inputs and read/write hints", () => {
    const source = catalogue(), tools = catalogueTools(source);
    expect(tools).toHaveLength(source.actions.length); expect(new Set(tools.map(tool => tool.name)).size).toBe(source.actions.length);
    for (const [index, tool] of tools.entries()) {
      const spec = source.actions[index]; expect(tool.name).toBe(spec.name); expect(tool.description).toBe(spec.description); expect(tool.inputSchema).toEqual(spec.params);
      expect(tool.outputSchema.properties.result).toEqual(spec.result); expect(tool.annotations).toEqual({ readOnlyHint: !spec.mutates, destructiveHint: !!spec.destructive });
    }
    (tools[0].inputSchema as Record<string, unknown>).type = "corrupted"; expect(source.actions[0].params.type).toBe("object");
    expect(() => catalogueTools({ version: 1, actions: [source.actions[0], source.actions[0]] })).toThrow("Duplicate");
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
