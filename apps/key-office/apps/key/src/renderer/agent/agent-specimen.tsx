// Static specimen of the agent sidebar and window over a mocked window.keyAgent.
// ?view=window|panel &state=setup|approval|long|running|error &theme=light|dark
import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import "../native.css";
import "./agent.css";
import { AgentPanel, AgentWindow } from "./AgentViews";
import type { Entry, ProviderStatus, ThreadSummary } from "./model";
import { useAgent, type AgentApi } from "./useAgent";

const params = new URLSearchParams(location.search);
const view = params.get("view") ?? "window";
const state = params.get("state") ?? "approval";
document.documentElement.dataset.theme = params.get("theme") === "dark" ? "dark" : "light";

const now = Date.now();
const providers: ProviderStatus[] = [
  { id: "codex", label: "Codex", available: true, path: "/opt/homebrew/bin/codex", version: "0.163.0", install: null, problem: null },
  { id: "claude", label: "Claude Code", available: state !== "setup", path: state !== "setup" ? "/Users/me/.local/bin/claude" : null, version: state !== "setup" ? "2.1.330" : null,
    install: state === "setup" ? { summary: "Install Claude Code, then run `claude` once in Terminal to sign in.", command: "curl -fsSL https://claude.ai/install.sh | bash", url: "https://docs.anthropic.com/en/docs/claude-code/setup" } : null, problem: null },
  { id: "acp", label: "ACP agent", available: true, path: null, version: null, install: { summary: "", command: null, url: "https://agentclientprotocol.com/overview/agents" }, problem: null },
];
const threads: ThreadSummary[] = [
  { id: "t1", title: "Tidy the methods section citations", provider: "claude", updatedAt: now - 2 * 60_000, workspaceId: "w" },
  { id: "t2", title: "Rename figure files to match captions", provider: "codex", updatedAt: now - 3 * 3_600_000, workspaceId: "w" },
  { id: "t3", title: "Summarise reviewer comments into a table", provider: "codex", updatedAt: now - 26 * 3_600_000, workspaceId: "w" },
  { id: "t4", title: "Check the analysis script runs on the new data", provider: "acp", updatedAt: now - 4 * 86_400_000, workspaceId: "w" },
];

const patch = "--- a/chapters/methods.md\n+++ b/chapters/methods.md\n@@ -12,4 +12,4 @@\n Participants completed the survey online.\n-Responses were weighted (Smith 2019, p. 4).\n+Responses were weighted [@smith2019, p. 4].\n-Missing values were imputed (Lee and Park 2021).\n+Missing values were imputed [@lee2021].\n The final sample had 1,204 respondents.\n";
const base: Entry[] = [
  { type: "thread", provider: "claude", access: "ask", model: "sonnet" },
  { type: "session.ready", nativeId: "x", model: "sonnet" },
  { type: "user", text: "The methods section mixes citation styles. Convert the author–year citations in chapters/methods.md to citation keys from references.bib." },
  { type: "tool.started", itemId: "a", kind: "command", title: "rg -n \"\\(([A-Z][a-z]+).*[0-9]{4}\" chapters/methods.md", detail: null },
  { type: "tool.completed", itemId: "a", status: "completed", output: "13:Responses were weighted (Smith 2019, p. 4).\n14:Missing values were imputed (Lee and Park 2021)." },
  { type: "tool.started", itemId: "b", kind: "tool", title: "Read references.bib", detail: null },
  { type: "tool.completed", itemId: "b", status: "completed", output: "" },
  { type: "message.completed", itemId: "m1", text: "Two author–year citations match entries in `references.bib`: `smith2019` and `lee2021`. I'll replace them with citation keys and keep the page locator." },
  { type: "tool.started", itemId: "e1", kind: "fileChange", title: "Edit chapters/methods.md", detail: null },
  { type: "diff", itemId: "e1", path: "chapters/methods.md", patch },
];
const approval: Entry[] = [...base, { type: "approval.requested", requestId: "r1", kind: "fileChange", title: "Edit chapters/methods.md", detail: "Replace 2 author–year citations with citation keys.", cwd: "/Users/me/Documents/Key/Thesis" }];
const long: Entry[] = [
  ...base,
  { type: "approval.requested", requestId: "r1", kind: "fileChange", title: "Edit chapters/methods.md", detail: null, cwd: null },
  { type: "approval.resolved", requestId: "r1", decision: "allow" },
  { type: "tool.completed", itemId: "e1", status: "completed", output: "" },
  { type: "tool.started", itemId: "c", kind: "command", title: "pandoc chapters/methods.md --citeproc --bibliography references.bib -o /tmp/methods.html", detail: null },
  { type: "tool.completed", itemId: "c", status: "completed", output: "[WARNING] Citeproc: citation lee2021 has no page locator" },
  { type: "message.completed", itemId: "m2", text: "Done. Both citations now use keys, and the chapter still builds:\n\n```\npandoc chapters/methods.md --citeproc\n```\n\nPandoc warns that `lee2021` has no page locator; the original had none either, so I left it." },
  { type: "turn.completed", status: "completed", error: null },
  { type: "user", text: "Also check chapter 3 for the same issue." },
  { type: "tool.started", itemId: "d", kind: "command", title: "rm -rf chapters/_build", detail: null },
  { type: "approval.requested", requestId: "r2", kind: "command", title: "rm -rf chapters/_build", detail: null, cwd: null },
  { type: "approval.resolved", requestId: "r2", decision: "deny" },
  { type: "tool.completed", itemId: "d", status: "declined", output: "" },
  { type: "message.completed", itemId: "m3", text: "Chapter 3 has no author–year citations; every reference already uses a key. I didn't clear the build folder, since you declined." },
  { type: "turn.completed", status: "completed", error: null },
];
const running: Entry[] = [...base.slice(0, 3), { type: "tool.started", itemId: "a", kind: "command", title: "rg -n \"\\(([A-Z][a-z]+).*[0-9]{4}\" chapters/methods.md", detail: null }];
const error: Entry[] = [...base.slice(0, 3), { type: "turn.completed", status: "failed", error: "Claude Code is not signed in. Run `claude` once in Terminal and sign in, then try again." }];
const fixtures: Record<string, Entry[]> = { approval, long, running, error };

const api: AgentApi = {
  providers: async () => providers,
  threads: async () => (state === "setup" ? [] : threads),
  thread: async (id) => ({ session: { id, title: threads.find((t) => t.id === id)?.title ?? "New thread", contextRevision: 1 }, entries: fixtures[state] ?? [], running: state === "running" }),
  create: async () => ({ session: { id: "t1" } }),
  send: async () => undefined, interrupt: async () => undefined, respond: async () => undefined,
  context: async () => ({ contextRevision: 1 }), installHelp: async () => undefined, openWindow: async () => undefined,
  onEvent: () => () => {},
};
(window as unknown as { keyAgent: AgentApi }).keyAgent = api;
const context = { workspaceId: "w", view: "document", documentKind: "docx", activeResourceId: "doc-1", selection: null };

function Specimen() {
  const agent = useAgent(api, context);
  useEffect(() => { if (state !== "setup") void agent.open("t1"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return view === "panel" ? (
    <div style={{ display: "flex", height: "100vh", background: "var(--kx-bg-sunken)" }}>
      <div style={{ flex: 1 }} />
      <div style={{ width: 360, height: "100%" }}><AgentPanel agent={agent} onClose={() => {}} onOpenWindow={() => {}} /></div>
    </div>
  ) : (
    <div style={{ height: "100vh" }}><AgentWindow agent={agent} /></div>
  );
}
createRoot(document.getElementById("root")!).render(<Specimen />);
