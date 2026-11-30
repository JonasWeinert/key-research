import assert from "node:assert/strict";
import { test } from "node:test";
import { acpSelectionTransition, turnScopedSelectionTransition } from "../../vendor/key-agent/packages/provider-core/src/server/selectionTransition.ts";
import { expandHomePath, expandHomeVariable } from "../../vendor/key-agent/packages/provider-core/src/server/pathExpansion.ts";
import { signalProcessGroup } from "../../vendor/key-agent/packages/provider-core/src/server/processGroup.ts";

test("upstream selection preserves capability-based model switching", () => {
  const current = { instanceId: "local", model: "a" };
  const input = (model, supported) => ({ current, target: { ...current, model }, sessionCapabilities: { sessions: { supportsModelSwitchInSession: supported } } });
  assert.deepEqual(turnScopedSelectionTransition(), { type: "apply_on_next_turn" });
  assert.deepEqual(acpSelectionTransition(input("a", false)), { type: "apply_on_next_turn" });
  assert.deepEqual(acpSelectionTransition(input("b", true)), { type: "apply_on_next_turn" });
  assert.deepEqual(acpSelectionTransition(input("b", false)), {
    type: "reject", reason: "The active ACP session does not expose a model-switch capability.",
  });
  assert.equal(current.model, "a");
});

test("upstream environment paths expand only explicit provider home variables", () => {
  assert.equal(expandHomePath("~/agents", "/test/home"), "/test/home/agents");
  assert.equal(expandHomePath("~", "/test/home"), "/test/home");
  assert.equal(expandHomePath("relative", "/test/home"), "relative");
  assert.equal(expandHomePath("~other/x", "/test/home"), "~other/x");
  assert.equal(expandHomeVariable("CODEX_HOME", "~/codex", "/test/home"), "/test/home/codex");
  assert.equal(expandHomeVariable("CLAUDE_CONFIG_DIR", "~", "/test/home"), "/test/home");
  assert.equal(expandHomeVariable("PROMPT", "~/literal", "/test/home"), "~/literal");
});

test("upstream process-group guard refuses dangerous signal targets", () => {
  for (const pid of [-10, -1, 0, 1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => signalProcessGroup(pid, 0), { code: "ESRCH" });
  }
  // Only exercise signal zero and a PID that cannot name a real Darwin process.
  assert.throws(() => signalProcessGroup(2_000_000_000, 0), { code: "ESRCH" });
});
