// Shared by the agent's component tests: a fake window.keyAgent, mounting, and input helpers.
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";
import { AgentPanel, AgentWindow } from "../ui/AgentViews";
import type { Entry, ProviderStatus, ThreadSummary } from "../ui/model";
import { useAgent, type AgentApi, type AgentViewContext } from "../ui/useAgent";

export const PROVIDERS: ProviderStatus[] = [
  { id: "codex", label: "Codex", available: true, path: "/bin/codex", version: "0.163.0", install: null, problem: null },
  { id: "claude", label: "Claude Code", available: false, path: null, version: null, install: { summary: "", command: "curl -fsSL https://claude.ai/install.sh | bash", url: "https://docs.anthropic.com/en/docs/claude-code/setup" }, problem: null },
  { id: "acp", label: "ACP agent", available: true, path: null, version: null, install: { summary: "", command: null, url: "https://agentclientprotocol.com/overview/agents" }, problem: null },
];

export type FakeApi = AgentApi & { emit(event: Entry): Promise<void>; [K: string]: unknown };

export function fakeApi(entries: Entry[] = [], options: { providers?: ProviderStatus[]; threads?: ThreadSummary[]; running?: boolean } = {}): FakeApi {
  let listener: ((message: { threadId: string; event: Entry }) => void) | undefined;
  const threads = options.threads ?? [{ id: "t1", title: "Fix citations", provider: "codex" as const, updatedAt: Date.now(), workspaceId: "w", status: "idle" as const }];
  const api = {
    providers: vi.fn(async () => options.providers ?? PROVIDERS),
    threads: vi.fn(async () => threads),
    thread: vi.fn(async (id: string) => ({ session: { id, title: threads.find((t) => t.id === id)?.title ?? "New thread", contextRevision: 1 }, entries, running: options.running ?? false })),
    create: vi.fn(async () => ({ session: { id: "t1" } })),
    send: vi.fn(async () => ({ turnId: "x" })),
    interrupt: vi.fn(async () => ({})),
    respond: vi.fn(async () => ({})),
    context: vi.fn(async () => ({ contextRevision: 2 })),
    installHelp: vi.fn(async () => undefined),
    openWindow: vi.fn(async () => undefined),
    rename: vi.fn(async () => ({})),
    archive: vi.fn(async () => ({})),
    remove: vi.fn(async () => ({})),
    configure: vi.fn(async () => ({})),
    openLink: vi.fn(async () => undefined),
    onEvent: (callback: (message: { threadId: string; event: Entry }) => void) => { listener = callback; return () => { listener = undefined; }; },
    emit: async (event: Entry) => { await act(async () => { listener?.({ threadId: "t1", event }); await frame(); }); },
  };
  return api as unknown as FakeApi;
}

/** Live events are applied once per animation frame. */
export const frame = () => new Promise((resolve) => setTimeout(resolve, 40));
export const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); await frame(); });

let cleanups: (() => void)[] = [];
export function cleanup() { for (const c of cleanups.splice(0)) c(); localStorage.clear(); }

export async function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await settle();
  cleanups.push(() => { act(() => root.unmount()); host.remove(); });
  return host;
}

export const CONTEXT: AgentViewContext = { workspaceId: "w", view: "document", documentKind: "docx", activeResourceId: "d1", selection: null };

export async function mount(api: AgentApi, kind: "panel" | "window", context: AgentViewContext = CONTEXT) {
  function Harness() {
    const agent = useAgent(api, context);
    return kind === "panel" ? <AgentPanel agent={agent} onClose={() => {}} /> : <AgentWindow agent={agent} />;
  }
  const host = await render(<Harness />);
  return { host };
}

export const click = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).click(); await Promise.resolve(); });
export const byLabel = (root: ParentNode, label: string) => root.querySelector<HTMLElement>(`[aria-label="${label}"]`);
export const button = (root: ParentNode, name: string) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name) as HTMLButtonElement | undefined;

export async function type(field: HTMLTextAreaElement | HTMLInputElement, text: string) {
  await act(async () => {
    const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, text);
    field.setSelectionRange?.(text.length, text.length);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
export const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); await Promise.resolve(); });

/** Opens thread t1 in either surface. */
export async function openThread(host: HTMLElement, kind: "panel" | "window") {
  if (kind === "window") await click(host.querySelector('[data-thread="t1"]'));
  else {
    await click(host.querySelector(".kx-agent-switcher"));
    await click(document.querySelector('[data-thread="t1"]'));
  }
  await settle();
}
