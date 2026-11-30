import { describe, expect, it } from "vitest";
import { apply, commandRuns, EMPTY, fold, pendingApprovals } from "./model";

describe("agent conversation model", () => {
  it("folds a stored transcript into messages, tools, diffs and the provider handle", () => {
    const state = fold([
      { type: "thread", provider: "codex", access: "ask", model: "gpt-6-luna" },
      { type: "session.ready", nativeId: "native-1", model: null },
      { type: "user", text: "Fix the typo" },
      { type: "tool.started", itemId: "t1", kind: "command", title: "rg typo", detail: "/w" },
      { type: "tool.completed", itemId: "t1", status: "completed", output: "README.md:3" },
      { type: "diff", itemId: "e1", path: "README.md", patch: "-teh\n+the\n" },
      { type: "message.completed", itemId: "m1", text: "Fixed it." },
      { type: "turn.completed", turnId: "x", status: "completed", error: null },
    ]);
    expect(state.provider).toBe("codex");
    expect(state.nativeId).toBe("native-1");
    expect(state.running).toBe(false);
    expect(state.items.map((item) => item.kind)).toEqual(["user", "tool", "assistant"]);
    expect(commandRuns(state)[0]).toMatchObject({ status: "completed", output: "README.md:3" });
    expect(state.diffs).toEqual([{ itemId: "e1", path: "README.md", patch: "-teh\n+the\n" }]);
  });

  it("streams deltas, then lets the completed text replace them", () => {
    let state = apply(EMPTY, { type: "turn.started", turnId: "t" });
    state = apply(state, { type: "message.delta", itemId: "m", text: "Hel" });
    state = apply(state, { type: "message.delta", itemId: "m", text: "lo" });
    expect(state.items).toEqual([{ kind: "assistant", id: "m", text: "Hello", streaming: true }]);
    state = apply(state, { type: "message.completed", itemId: "m", text: "Hello." });
    expect(state.items).toEqual([{ kind: "assistant", id: "m", text: "Hello.", streaming: false }]);
  });

  it("tracks approvals until they are answered or the turn ends", () => {
    let state = apply(EMPTY, { type: "approval.requested", requestId: "r1", kind: "fileChange", title: "Write a.txt", detail: null, cwd: "/w" });
    expect(pendingApprovals(state)).toHaveLength(1);
    state = apply(state, { type: "approval.resolved", requestId: "r1", decision: "deny" });
    expect(pendingApprovals(state)).toHaveLength(0);
    state = apply(state, { type: "approval.requested", requestId: "r2", kind: "command", title: "rm -rf build", detail: null, cwd: null });
    state = apply(state, { type: "turn.completed", status: "interrupted", error: null });
    expect(pendingApprovals(state)).toHaveLength(0);
    expect(state.items.at(-1)).toMatchObject({ kind: "notice", tone: "info", text: "Stopped." });
  });

  it("shows a failed turn's error and an exited provider", () => {
    let state = apply(EMPTY, { type: "turn.completed", status: "failed", error: "Not logged in. Run codex login." });
    expect(state.items.at(-1)).toMatchObject({ tone: "error", text: "Not logged in. Run codex login." });
    state = apply(state, { type: "session.exited", error: null });
    expect(state.items).toHaveLength(1);
  });
});
