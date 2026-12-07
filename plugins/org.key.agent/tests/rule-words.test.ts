import { describe, expect, it } from "vitest";
import { actionLabel, question } from "../ui/Approval";
import { ruleWords } from "../ui/labels";

describe("approval words", () => {
  it("names Key's tools in plain words, never by their tool name", () => {
    expect(ruleWords("mcp__key__ui_context")).toBe("See what is open in Key");
    expect(ruleWords("mcp__key__note_save")).toBe("Save notes");
    expect(ruleWords("mcp__key__library_source_get")).toBe("Read a source");
    expect(actionLabel({ tool: "mcp", title: "mcp__key__ui_context", action: null } as never, null)).toBe("See what is open in Key");
  });

  it("says which tag a tag change adds or removes", () => {
    const tag = (input: Record<string, unknown>) => ({ tool: "mcp", title: "Edit source tags", action: "library.source.tag", input, destructive: false }) as never;
    expect(question(tag({ ids: ["a"], add: ["ai"] })).ask).toBe("Add the tag “ai” to these sources?");
    expect(actionLabel(tag({ ids: ["a", "b"], add: ["ai"] }), 6)).toBe("Tag 6 sources");
    expect(question(tag({ ids: ["a"], remove: ["x", "y"] })).ask).toBe("Remove the tags “x”, “y” from these sources?");
    expect(actionLabel(tag({ ids: ["a"], remove: ["x"] }), 1)).toBe("Untag 1 source");
  });
});
