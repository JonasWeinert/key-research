import { describe, expect, it } from "vitest";
import { apply, applyAll, duration, EMPTY, fold, pendingApprovals, recencyGroups, snapshotFor, toolKey, userIndex, type ToolItem } from "../ui/model";
import { modelChoices } from "../ui/models";

describe("agent conversation model", () => {
  it("folds a stored transcript into turns, messages, tools, diffs and the provider handle", () => {
    const state = fold([
      { type: "thread", provider: "codex", access: "auto", model: "gpt-x", at: 1 },
      { type: "session.ready", nativeId: "n1", model: "gpt-x", at: 2 },
      { type: "user", text: "Fix it", at: 3 },
      { type: "tool.started", itemId: "c", kind: "command", title: "npm test", detail: null, at: 4 },
      { type: "tool.completed", itemId: "c", status: "completed", output: "ok", at: 1504 },
      { type: "diff", itemId: "e1", path: "a.md", patch: "+x", at: 5 },
      { type: "message.completed", itemId: "m", text: "Done", at: 6 },
      { type: "turn.completed", status: "completed", error: null, at: 7 },
      { type: "user", text: "Again", at: 8 },
    ]);
    expect(state).toMatchObject({ provider: "codex", access: "auto", model: "gpt-x", nativeId: "n1", turn: 2, running: false });
    expect(state.items.map((i) => [i.kind, i.turn])).toEqual([["user", 1], ["tool", 1], ["assistant", 1], ["user", 2]]);
    expect(state.items[1]).toMatchObject({ status: "completed", output: "ok", at: 4, endedAt: 1504 });
    expect(state.diffs).toEqual([{ itemId: "e1", path: "a.md", patch: "+x", at: 5, turn: 1 }]);
  });

  it("streams deltas into one item without touching the others, then lets the completed text replace them", () => {
    let state = apply(EMPTY, { type: "user", text: "Hi" });
    const user = state.items[0];
    state = applyAll(state, [
      { type: "reasoning.delta", itemId: "r", text: "Think" },
      { type: "message.delta", itemId: "m", text: "Hel" },
      { type: "message.delta", itemId: "m", text: "lo" },
    ]);
    expect(state.items[0]).toBe(user);
    expect(state.items[1]).toMatchObject({ kind: "reasoning", streaming: false });
    expect(state.items[2]).toMatchObject({ kind: "assistant", text: "Hello", streaming: true });
    state = apply(state, { type: "message.completed", itemId: "m", text: "Hello there" });
    expect(state.items[2]).toMatchObject({ text: "Hello there", streaming: false });
  });

  it("ties a question to its tool row, records the answer there, and denies what is left when the turn ends", () => {
    let state = applyAll(EMPTY, [
      { type: "user", text: "Edit" },
      { type: "tool.started", itemId: "e", kind: "fileChange", title: "Edit a.md", detail: null },
      { type: "approval.requested", requestId: "r1", kind: "fileChange", title: "Edit a.md", detail: null, cwd: "/w" },
      { type: "approval.requested", requestId: "r1", kind: "fileChange", title: "Edit a.md", detail: null, cwd: "/w" },
      { type: "approval.requested", requestId: "r2", kind: "command", title: "rm x", detail: null, cwd: null },
    ]);
    expect(pendingApprovals(state).map((a) => [a.id, a.toolId])).toEqual([["r1", "e"], ["r2", null]]);
    state = apply(state, { type: "approval.resolved", requestId: "r1", decision: "allow" });
    expect((state.items.find((i) => i.kind === "tool") as ToolItem).decision).toBe("allow");
    state = apply(state, { type: "turn.completed", status: "interrupted", error: null });
    expect(pendingApprovals(state)).toEqual([]);
    expect(state.items.at(-1)).toMatchObject({ kind: "notice", tone: "info", text: "Stopped" });
    expect(state.items.find((i) => i.kind === "tool")).toMatchObject({ status: "declined" });
  });

  it("joins Key's tool calls to the provider's rows by action name", () => {
    expect(toolKey("mcp__key__library_source_search")).toBe(toolKey("library.source.search"));
    expect(toolKey("key.library_source_search")).toBe(toolKey("library.source.search"));
    const state = applyAll(EMPTY, [
      { type: "user", text: "Search" },
      { type: "tool.started", itemId: "k", kind: "tool", title: "mcp__key__library_source_search", detail: null },
      { type: "key.call", name: "library.source.search", title: "Search sources and notes", input: { query: "peer" }, ok: true, count: 12, itemTitle: null, error: null, output: null, startedAt: 1, endedAt: 5 },
      { type: "key.call", name: "note.get", title: "Get note", input: {}, ok: false, count: null, itemTitle: null, error: "Not found", output: null, startedAt: 6, endedAt: 7 },
    ]);
    const tools = state.items.filter((i): i is ToolItem => i.kind === "tool");
    expect(tools[0].call).toMatchObject({ count: 12 });
    expect(tools[1]).toMatchObject({ title: "note.get", status: "failed" });
  });

  it("applies per-thread settings and rules", () => {
    const state = fold([{ type: "thread", provider: "claude", access: "ask", model: null }, { type: "settings", model: "opus" }, { type: "settings", access: "full" }, { type: "approval.rule", rule: "fileChange", label: "File edits" }]);
    expect(state).toMatchObject({ model: "opus", access: "full" });
    expect(state.items[0]).toMatchObject({ kind: "rule", label: "File edits" });
  });

  it("drops what an edit rewound, keeps file copies for a revert, and follows rules and the agent's lists", () => {
    const state = fold([
      { type: "thread", provider: "claude", access: "ask", model: null },
      { type: "session.catalog", models: [{ id: "sonnet", label: "Sonnet", description: null, isDefault: false }], commands: [{ name: "compact", description: "Compact", hint: null }] },
      { type: "user", text: "One" },
      { type: "message.completed", itemId: "m1", text: "A1" },
      { type: "turn.completed", status: "completed" },
      { type: "user", text: "Two" },
      { type: "tool.started", itemId: "w", kind: "fileChange", title: "Write /w/a.md", detail: null },
      { type: "diff", itemId: "w", path: "/w/a.md", patch: "+x" },
      { type: "file.snapshot", itemId: "w", path: "/w/a.md", snapshot: "s-1", existed: true },
      { type: "approval.rule", rule: "fileChange", label: "File edits" },
      { type: "turn.completed", status: "completed" },
    ]);
    expect(snapshotFor(state, state.diffs[0])).toEqual({ snapshot: "s-1", existed: true, reverted: false });
    expect(snapshotFor(apply(state, { type: "file.reverted", snapshot: "s-1" }), state.diffs[0])?.reverted).toBe(true);
    expect(state.rules).toEqual([{ rule: "fileChange", label: "File edits" }]);
    expect(apply(state, { type: "approval.rule.revoked", rule: "fileChange" }).rules).toEqual([]);
    expect(state.lists).toMatchObject({ models: [{ id: "sonnet" }], commands: [{ name: "compact" }] });
    const second = state.items.find((i) => i.kind === "user" && i.text === "Two")!;
    expect(userIndex(state, second.id)).toBe(1);
    const rewound = applyAll(state, [{ type: "rewind", index: 1 }, { type: "user", text: "Two, edited" }]);
    expect(rewound.items.filter((i) => i.kind === "user").map((i) => (i as { text: string }).text)).toEqual(["One", "Two, edited"]);
    expect(rewound.diffs).toEqual([]);
    expect(rewound.items.some((i) => i.kind === "tool")).toBe(false);
    expect(modelChoices("claude", [], state.lists).map((c) => c.label)).toEqual(["Default", "Sonnet"]);
    expect(modelChoices("claude").map((c) => c.label)).toEqual(["Default", "Opus", "Sonnet", "Haiku"]);
  });

  it("formats durations and groups threads by recency", () => {
    expect([duration(240), duration(12_400), duration(184_000)]).toEqual(["0.2 s", "12 s", "3 min 4 s"]);
    const now = new Date(2026, 10, 30, 15).getTime();
    const groups = recencyGroups([{ updatedAt: now - 3_600_000 }, { updatedAt: now - 20 * 3_600_000 }, { updatedAt: now - 3 * 86_400_000 }, { updatedAt: now - 20 * 86_400_000 }, { updatedAt: now - 90 * 86_400_000 }], now);
    expect(groups.map((g) => g.label)).toEqual(["Today", "Yesterday", "Previous 7 days", "Previous 30 days", "September 2026"]);
  });
});
