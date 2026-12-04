import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AgentHost } from "../main/host";
import type { AgentContext, AgentDiscovery } from "../main/protocol";
import { AgentToolGate, type AgentActionReply, type AgentCatalogueSource } from "../main/tools";
import { agentHostBinary, agentHostMissing } from "./agent-host-binary";

const repo = resolve(import.meta.dirname, "../../..");
const binary = agentHostBinary;
const discovery: AgentDiscovery = JSON.parse(readFileSync(join(repo, "plugins/org.key.agent/crates/key-agent-core/tests/fixtures/discovery.json"), "utf8"));
const cleanup: (() => Promise<unknown> | void)[] = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); });

const documentContext: AgentContext = { workspaceId: "w", view: "document", documentKind: "docx", activeResourceId: "doc-1", selection: null };

/** Stands in for B2's ExternalActions: the whole catalogue, and a record of what ran. */
function source() {
  const ran: { name: string; input: unknown }[] = [];
  // As B2's dispatcher does: the kernel refuses a workspace outside the session's grant.
  const outside = (workspace: string) => { if (workspace !== "w") throw Object.assign(new Error("Workspace is outside this client's grant"), { code: "scope_denied" }); };
  const actions: AgentCatalogueSource = {
    list: async (_client, workspace) => { outside(workspace); return discovery; },
    run: async (_client, workspace, name, input): Promise<AgentActionReply> => {
      outside(workspace);
      ran.push({ name, input });
      return { ok: true, result: { done: name } };
    },
  };
  return { actions, ran };
}

async function setup(decide: "allowOnce" | "deny" = "allowOnce") {
  const directory = mkdtempSync(join(tmpdir(), "key-agent-tools-"));
  const core = new AgentHost(binary, directory);
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }), () => core.shutdown());
  await core.invoke("sessions.open", {
    sessionId: "s",
    title: "Draft",
    context: documentContext,
    grant: { workspaceId: "w", actions: ["document.outline", "text.insert", "library.list", "annotation.delete"], allowMutations: true },
  });
  const { actions, ran } = source();
  const prompts: string[] = [];
  let onPrompt: () => Promise<void> = async () => {};
  const gate = new AgentToolGate(actions, core, (client) => (client === "agent-s" ? "s" : null), async (approval) => {
    prompts.push(`${approval.action}:${approval.status}`);
    await onPrompt();
    return decide;
  });
  return { core, gate, ran, prompts, setPrompt: (fn: () => Promise<void>) => (onPrompt = fn) };
}

describe("AgentToolGate (B2 list/run shape over key-agent-core)", () => {
  it.skipIf(agentHostMissing !== null)("offers only the tools the current view makes relevant, and follows view changes", async () => {
    const { core, gate } = await setup();
    expect((await gate.list("agent-s", "w")).actions.map((a) => a.name)).toEqual(["document.outline", "text.insert"]);
    await core.invoke("context.set", { sessionId: "s", expectedRevision: 1, context: { ...documentContext, view: "library", documentKind: null } });
    expect((await gate.list("agent-s", "w")).actions.map((a) => a.name)).toEqual(["library.list"]);
    await expect(gate.list("agent-s", "other")).rejects.toThrow("outside this client's grant");
    await expect(gate.list("someone-else", "w")).rejects.toThrow("not an agent session");
  });

  it.skipIf(agentHostMissing !== null)("refuses hidden and ungranted tools without running them", async () => {
    const { gate, ran } = await setup();
    for (const name of ["library.list", "workspace.info", "unclassified.run", "missing.tool"]) {
      const reply = await gate.run("agent-s", "w", name, {});
      expect(reply).toMatchObject({ ok: false, error: { code: "unknown_action" } });
    }
    await expect(gate.run("agent-s", "other", "document.outline", {})).rejects.toThrow("outside this client's grant");
    expect(ran).toEqual([]);
  });

  it.skipIf(agentHostMissing !== null)("runs read-only tools directly and mutations only after a one-time approval", async () => {
    const { gate, ran, prompts } = await setup();
    expect(await gate.run("agent-s", "w", "document.outline", { doc: 1 })).toEqual({ ok: true, result: { done: "document.outline" } });
    expect(prompts).toEqual([]);
    expect(await gate.run("agent-s", "w", "text.insert", { doc: 1, text: "Hello" })).toEqual({ ok: true, result: { done: "text.insert" } });
    expect(prompts).toEqual(["text.insert:pending"]);
    expect(ran.map((r) => r.name)).toEqual(["document.outline", "text.insert"]);
  });

  it.skipIf(agentHostMissing !== null)("does not run a mutation the user declined", async () => {
    const { gate, ran } = await setup("deny");
    expect(await gate.run("agent-s", "w", "text.insert", { doc: 1, text: "Hello" })).toMatchObject({ ok: false, error: { message: "The user declined this action" } });
    expect(ran).toEqual([]);
  });

  it.skipIf(agentHostMissing !== null)("drops an approval when the view changes while it waits", async () => {
    const { core, gate, ran, setPrompt } = await setup();
    setPrompt(async () => {
      await core.invoke("context.set", { sessionId: "s", expectedRevision: 1, context: { ...documentContext, activeResourceId: "doc-2" } });
    });
    expect(await gate.run("agent-s", "w", "text.insert", { doc: 1, text: "Hello" })).toMatchObject({ ok: false, error: { message: "The view changed before the action was approved" } });
    expect(ran).toEqual([]);
  });
});
