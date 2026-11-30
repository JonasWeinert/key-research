// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AgentPanel, AgentWindow } from "./AgentViews";
import type { Entry, ProviderStatus } from "./model";
import { useAgent, type AgentApi, type AgentViewContext } from "./useAgent";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
let cleanup: (() => void) | undefined;
afterEach(() => { cleanup?.(); cleanup = undefined; });
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });

const providers: ProviderStatus[] = [
  { id: "codex", label: "Codex", available: true, path: "/bin/codex", version: "0.163.0", install: null, problem: null },
  { id: "claude", label: "Claude Code", available: false, path: null, version: null, install: { summary: "", command: "curl -fsSL https://claude.ai/install.sh | bash", url: "https://docs.anthropic.com/en/docs/claude-code/setup" }, problem: null },
  { id: "acp", label: "ACP agent", available: true, path: null, version: null, install: { summary: "", command: null, url: "https://agentclientprotocol.com/overview/agents" }, problem: null },
];

function fakeApi(entries: Entry[] = []) {
  let listener: ((message: { threadId: string; event: Entry }) => void) | undefined;
  const api: AgentApi & { emit(event: Entry): void } = {
    providers: vi.fn(async () => providers),
    threads: vi.fn(async () => [{ id: "t1", title: "Fix citations", provider: "codex" as const, updatedAt: Date.now(), workspaceId: "w" }]),
    thread: vi.fn(async (id: string) => ({ session: { id, title: "Fix citations", contextRevision: 1 }, entries, running: false })),
    create: vi.fn(async () => ({ session: { id: "t1" } })),
    send: vi.fn(async () => ({ turnId: "x" })),
    interrupt: vi.fn(async () => ({})),
    respond: vi.fn(async () => ({})),
    context: vi.fn(async () => ({ contextRevision: 2 })),
    installHelp: vi.fn(async () => undefined),
    openWindow: vi.fn(async () => undefined),
    onEvent: (callback) => { listener = callback; return () => { listener = undefined; }; },
    emit: (event) => act(() => listener?.({ threadId: "t1", event })),
  };
  return api;
}

async function mount(api: AgentApi, kind: "panel" | "window", context: AgentViewContext = { workspaceId: "w", view: "document", documentKind: "docx", activeResourceId: "d1", selection: null }) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  function Harness() {
    const agent = useAgent(api, context);
    return kind === "panel" ? <AgentPanel agent={agent} onClose={() => {}} /> : <AgentWindow agent={agent} />;
  }
  await act(async () => root.render(<Harness />));
  await settle();
  cleanup = () => { act(() => root.unmount()); host.remove(); };
  return { host };
}

const click = (el: Element | null | undefined) => act(() => (el as HTMLElement).click());
const button = (host: HTMLElement, name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);

it("starts a thread with an installed agent and explains a missing one", async () => {
  const api = fakeApi();
  const { host } = await mount(api, "panel");
  expect(host.textContent).toContain("Version 0.163.0");
  expect(host.textContent).toContain("curl -fsSL https://claude.ai/install.sh | bash");
  const buttons = [...host.querySelectorAll(".kx-agent-provider button.kx-agent-button")] as HTMLButtonElement[];
  expect(buttons.map((b) => b.disabled)).toEqual([false, true, true]);
  await click(button(host, "Setup guide"));
  expect(api.installHelp).toHaveBeenCalledWith("https://docs.anthropic.com/en/docs/claude-code/setup");
  await click(host.querySelector('[role="radio"]:nth-child(2)'));
  await click(buttons[0]);
  await settle();
  expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ provider: "codex", access: "auto", context: expect.objectContaining({ view: "document" }) }));
});

it("sends from the composer, streams the answer and stops a running turn", async () => {
  const api = fakeApi([{ type: "thread", provider: "codex", access: "ask", model: null }]);
  const { host } = await mount(api, "panel");
  await act(async () => { (host.querySelector("select") as HTMLSelectElement).value = "t1"; host.querySelector("select")!.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
  const field = host.querySelector("textarea")!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(field, "Fix the typo");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(api.send).toHaveBeenCalledWith("t1", "Fix the typo");
  expect(host.querySelector(".kx-agent-user")?.textContent).toBe("Fix the typo");
  api.emit({ type: "turn.started", turnId: "x" });
  api.emit({ type: "message.delta", itemId: "m", turnId: "x", text: "On " });
  api.emit({ type: "message.delta", itemId: "m", turnId: "x", text: "it." });
  expect(host.querySelector(".kx-agent-assistant.is-streaming")?.textContent).toBe("On it.");
  await click(button(host, "Stop"));
  expect(api.interrupt).toHaveBeenCalledWith("t1");
  api.emit({ type: "turn.completed", turnId: "x", status: "interrupted", error: null });
  expect(host.textContent).toContain("Stopped.");
  expect(button(host, "Send")).toBeTruthy();
});

it("focuses Allow once on an approval and sends the decision", async () => {
  const api = fakeApi([
    { type: "thread", provider: "claude", access: "ask", model: null },
    { type: "user", text: "Write it" },
    { type: "approval.requested", requestId: "r1", kind: "fileChange", title: "Write notes.md", detail: "Create the file.", cwd: "/w" },
  ]);
  const { host } = await mount(api, "window");
  await click(host.querySelector('[role="option"]'));
  await settle();
  const card = host.querySelector('[role="group"]')!;
  expect(card.getAttribute("aria-label")).toBe("Change this file?");
  expect(document.activeElement?.textContent).toBe("Allow once");
  await click(button(host, "Decline"));
  expect(api.respond).toHaveBeenCalledWith("t1", "r1", "deny");
  api.emit({ type: "approval.resolved", requestId: "r1", decision: "deny" });
  expect(host.querySelector('[role="group"]')).toBeNull();
});

it("shows the thread's changes and commands in the side pane, and a provider error", async () => {
  const api = fakeApi([
    { type: "thread", provider: "codex", access: "auto", model: null },
    { type: "tool.started", itemId: "c", kind: "command", title: "npm test", detail: null },
    { type: "tool.completed", itemId: "c", status: "failed", output: "1 failing" },
    { type: "diff", itemId: "e", path: "src/a.ts", patch: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n" },
    { type: "turn.completed", turnId: "x", status: "failed", error: "Codex is not signed in. Run codex login." },
  ]);
  const { host } = await mount(api, "window");
  await click(host.querySelector('[role="option"]'));
  await settle();
  expect(host.querySelector(".kx-agent-diff .is-add")?.textContent).toBe("+new\n");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Codex is not signed in");
  await click(host.querySelector('[role="tab"]:nth-child(2)'));
  expect(host.querySelector(".kx-agent-terminal")?.textContent).toContain("npm test");
  expect(host.querySelector(".kx-agent-terminal")?.textContent).toContain("Failed");
});

it("tells the core when the window's context changes", async () => {
  const api = fakeApi([{ type: "thread", provider: "codex", access: "ask", model: null }]);
  const { host } = await mount(api, "window");
  await click(host.querySelector('[role="option"]'));
  await settle();
  expect(api.context).toHaveBeenLastCalledWith("t1", 1, expect.objectContaining({ view: "document" }));
});
