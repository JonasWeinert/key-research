import { describe, expect, it } from "vitest";
import { actionLabel } from "../ui/Approval";
import { ruleWords } from "../ui/labels";

describe("approval words", () => {
  it("names Key's tools in plain words, never by their tool name", () => {
    expect(ruleWords("mcp__key__ui_context")).toBe("See what is open in Key");
    expect(ruleWords("mcp__key__note_save")).toBe("Save notes");
    expect(ruleWords("mcp__key__library_source_get")).toBe("Read a source");
    expect(actionLabel({ tool: "mcp", title: "mcp__key__ui_context", action: null } as never, null)).toBe("See what is open in Key");
  });
});
