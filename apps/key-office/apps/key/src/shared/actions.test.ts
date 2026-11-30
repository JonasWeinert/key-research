import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ActionCatalogue, ActionFailure } from "./actions";

describe("portable action contract", () => {
  it("shares catalogue ownership, schema and structured errors with Rust", () => {
    const fixture = JSON.parse(readFileSync(new URL("../../../../../../crates/key-actions/fixtures/contract.json", import.meta.url), "utf8"));
    const catalogue: ActionCatalogue = { version: 1, actions: [{
      name: "ui.tab.open", title: "Open tab", description: "Open the named item in the specified window.", kinds: [], mutates: false,
      params: { type: "object", properties: { windowId: { type: "integer", minimum: 1 }, itemId: { type: "string" } }, required: ["windowId", "itemId"], additionalProperties: false },
      result: { type: "object", properties: { tabId: { type: "string" } }, required: ["tabId"] }, contexts: ["window"], target: "renderer",
    }] };
    const errors: ActionFailure[] = [
      { action: "ui.tab.open", code: "unknown_action", message: "No such action" },
      { action: "ui.tab.open", code: "invalid_params", message: "windowId is required" },
      { action: "ui.tab.open", code: "target_unavailable", message: "Window has closed" },
      { action: "ui.tab.open", code: "execution_failed", message: "Item is unavailable" },
      { action: "ui.tab.open", code: "not_found", message: "No source `s9`" },
    ];
    expect({ catalogue, errors }).toEqual(fixture);
  });
});
