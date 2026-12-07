// @vitest-environment jsdom
// The sidebar and the window over a fake host: setup, composer, pickers, approvals, threads,
// panes, and recorded sessions replayed event by event.
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Composer, ITEM_DRAG_TYPE } from "../ui/Composer";
import { FIXTURES, streamOf } from "../ui/specimen-fixtures";
import { button, byLabel, cleanup, click, fakeApi, key, mount, openThread, PROVIDERS, render, settle, type } from "./test-harness";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
afterEach(cleanup);

type FakeApiWithExtras = ReturnType<typeof fakeApi> & { catalog: unknown; edit: unknown; revertFile: unknown; revokeRule: unknown };
const field = (host: ParentNode) => host.querySelector<HTMLTextAreaElement>(".kx-agent-composer textarea")!;

describe("setup and new threads", () => {
  it("shows steps with commands to copy when no agent is installed, and checks again", async () => {
    const providers = PROVIDERS.map((p) => (p.id === "codex" ? { ...p, available: false, version: null, install: { summary: "", command: "npm install -g @openai/codex", url: "https://developers.openai.com/codex/cli" } } : p));
    const api = fakeApi([], { providers, threads: [] });
    const { host } = await mount(api, "panel");
    expect(host.textContent).toContain("Set up an agent");
    expect(host.textContent).toContain("npm install -g @openai/codex");
    expect(host.textContent).toContain("codex login");
    expect(field(host).disabled).toBe(true);
    await click(button(host, "Check again"));
    await settle();
    expect(api.providers).toHaveBeenCalledTimes(2);
  });

  it("starts a thread with the chosen agent, model and permissions from the first message", async () => {
    const api = fakeApi([], { threads: [] });
    const { host } = await mount(api, "panel");
    expect(host.textContent).toContain("Ask the agent");
    // Codex is the installed agent; pick its model by typing a name in the picker.
    await click(host.querySelector(".kx-agent-model-button"));
    const search = document.querySelector<HTMLInputElement>('[aria-label="Search models"]')!;
    await type(search, "gpt-test");
    await key(search, "ArrowDown");
    await key(search, "Enter");
    expect(host.querySelector(".kx-agent-model-button")?.textContent).toContain("gpt-test");
    // Permissions sit in the same quiet menu as the agent and model.
    await click(host.querySelector(".kx-agent-model-button"));
    await click([...document.querySelectorAll('[role="radio"]')].find((o) => o.textContent === "Full access"));
    await type(field(host), "Summarise my notes");
    await key(field(host), "Enter");
    await settle();
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ provider: "codex", access: "full", model: "gpt-test", title: "Summarise my notes", context: expect.objectContaining({ view: "document" }) }));
    expect(api.send).toHaveBeenCalledWith("t1", "Summarise my notes");
  });

  it("offers Set up… for an agent that is not installed, from the picker", async () => {
    const api = fakeApi([], { threads: [] });
    const { host } = await mount(api, "window");
    await click(host.querySelector(".kx-agent-model-button"));
    await click(button(document, "Set up…"));
    expect(host.querySelector('[role="dialog"][aria-label="Set up Claude Code"]')?.textContent).toContain("curl -fsSL https://claude.ai/install.sh | bash");
  });
});

describe("the composer", () => {
  const props = { providers: PROVIDERS, threads: [], picker: { provider: "codex" as const, model: null }, access: "ask" as const, inThread: true, running: false, onPick: vi.fn(), onAccess: vi.fn(), onSetup: vi.fn(), onStop: vi.fn() };

  it("sends on Return, breaks lines with Shift-Return, and runs slash commands", async () => {
    const onSend = vi.fn();
    const run = vi.fn();
    const host = await render(<Composer {...props} onSend={onSend} commands={[{ name: "new", description: "Start a new thread", run }]} />);
    await type(field(host), "line one");
    await key(field(host), "Enter", { shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    await key(field(host), "Enter");
    expect(onSend).toHaveBeenCalledWith("line one", []);
    await type(field(host), "/ne");
    expect(document.querySelector('[role="listbox"][aria-label="Commands"]')?.textContent).toContain("/new");
    await key(field(host), "Enter");
    expect(run).toHaveBeenCalled();
    expect(field(host).value).toBe("");
  });

  it("attaches Key items found with @ and dropped files and items as chips", async () => {
    const onSend = vi.fn();
    const search = vi.fn(async (q: string) => [{ id: "source:s3", kind: "item" as const, title: `Peer effects (${q})`, href: "key://source/s3" }]);
    const host = await render(<Composer {...props} onSend={onSend} search={search} pathOf={() => "/Users/me/data.csv"} />);
    await type(field(host), "Compare @peer");
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
    expect(search).toHaveBeenLastCalledWith("peer");
    await key(field(host), "Enter");
    expect(host.querySelector(".kx-agent-chips")?.textContent).toContain("Peer effects (peer)");
    // The item's name stays in the sentence where it was mentioned.
    expect(field(host).value).toBe("Compare @Peer effects (peer) ");
    const data = { types: [ITEM_DRAG_TYPE, "Files"], getData: (t: string) => (t === ITEM_DRAG_TYPE ? JSON.stringify([{ kind: "note", id: "n1", title: "My note" }]) : ""), files: [new File(["x"], "data.csv")] };
    await act(async () => {
      const drop = new Event("drop", { bubbles: true, cancelable: true });
      Object.assign(drop, { dataTransfer: data });
      host.querySelector("form")!.dispatchEvent(drop);
    });
    expect([...host.querySelectorAll(".kx-agent-chip")].map((c) => c.textContent)).toEqual(["Peer effects (peer)", "My note", "data.csv"]);
    await type(field(host), "Compare these");
    await key(field(host), "Enter");
    expect(onSend.mock.calls[0][1].map((a: { href: string }) => a.href)).toEqual(["key://source/s3", "key://note/n1", "/Users/me/data.csv"]);
  });

  it("shows the context the agent sees as removable chips, and Stop while a turn runs", async () => {
    const onRemove = vi.fn();
    const onStop = vi.fn();
    const host = await render(<Composer {...props} running onStop={onStop} onSend={vi.fn()} context={[{ id: "view", icon: "books", label: "Library", onRemove }]} />);
    await click(byLabel(host, "Don’t share Library"));
    expect(onRemove).toHaveBeenCalled();
    await click(byLabel(host, "Stop"));
    expect(onStop).toHaveBeenCalled();
    expect(host.querySelector(".kx-agent-model-button")?.hasAttribute("disabled")).toBe(true);
  });
});

describe("approvals", () => {
  const entries = [
    { type: "thread", provider: "claude", access: "ask", model: null },
    { type: "user", text: "Write it" },
    { type: "tool.started", itemId: "e", kind: "fileChange", title: "Edit notes.md", detail: null },
    { type: "diff", itemId: "e", path: "notes.md", patch: "@@ -1 +1 @@\n-old\n+new\n" },
    { type: "approval.requested", requestId: "r1", kind: "fileChange", title: "Edit notes.md", detail: "Fix the heading.", cwd: "/w" },
  ];

  it("pins one card above the composer with the diff, focuses the named action, and answers with Return", async () => {
    const api = fakeApi(entries, { running: true });
    const { host } = await mount(api, "window");
    await openThread(host, "window");
    const cards = host.querySelectorAll(".kx-agent-approval");
    expect(cards).toHaveLength(1);
    expect(cards[0].closest(".kx-agent-dock-approval")).toBeTruthy();
    expect(cards[0].getAttribute("aria-label")).toBe("Edit notes.md?");
    expect(cards[0].querySelector(".kx-agent-diff-line.is-add")?.textContent).toContain("new");
    expect(document.activeElement?.textContent).toBe("Edit notes.md");
    await key(cards[0], "Enter");
    expect(api.respond).toHaveBeenCalledWith("t1", "r1", "allowOnce", {});
    await api.emit({ type: "approval.resolved", requestId: "r1", decision: "allow" });
    expect(host.querySelector(".kx-agent-approval")).toBeNull();
    await api.emit({ type: "tool.completed", itemId: "e", status: "completed", output: "" });
    await api.emit({ type: "turn.completed", status: "completed", error: null });
    await click(host.querySelector(".kx-agent-trace-summary"));
    expect(host.querySelector(".kx-agent-trace-group.is-changed")?.textContent).toContain("You allowed");
  });

  it("allows for the thread from the scope menu, or declines with Esc and a note", async () => {
    const api = fakeApi(entries, { running: true });
    const { host } = await mount(api, "panel");
    await openThread(host, "panel");
    await key(host.querySelector(".kx-agent-approval")!, "Escape");
    expect(api.respond).toHaveBeenLastCalledWith("t1", "r1", "deny", {});
    await click(button(host, "Just this time"));
    await click([...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find((b) => b.textContent?.includes("For this thread")));
    await click(button(host, "Edit notes.md"));
    expect(api.respond).toHaveBeenLastCalledWith("t1", "r1", "allowThread", {});
    await click(button(host, "Add a note…"));
    await type(host.querySelector<HTMLTextAreaElement>('[aria-label="Note to the agent"]')!, "Use the template instead");
    await click(button(host, "Decline with note"));
    expect(api.respond).toHaveBeenLastCalledWith("t1", "r1", "deny", { note: "Use the template instead" });
  });

  it("shows Key's action with its arguments, and no thread-wide allow for destructive ones", async () => {
    const api = fakeApi([...entries.slice(0, 2), { type: "approval.requested", requestId: "key-1", kind: "tool", title: "Delete collection", detail: null, cwd: null, action: "library.collection.delete", input: { id: "c1", workspaceId: "w" }, destructive: true }], { running: true });
    const { host } = await mount(api, "window");
    await openThread(host, "window");
    const card = host.querySelector(".kx-agent-approval")!;
    expect(card.textContent).toContain("This can’t be undone.");
    expect(card.querySelector("dl")?.textContent).toBe("idc1");
    expect(button(card, "Just this time")).toBeUndefined();
    expect(card.querySelector(".kx-agent-button.is-danger")?.textContent).toBe("Delete collection");
  });
});

describe("threads", () => {
  const threads = [
    { id: "t1", title: "Fix citations", provider: "codex" as const, updatedAt: Date.now() - 60_000, workspaceId: "w", status: "waiting" as const },
    { id: "t2", title: "Rename figures", provider: "claude" as const, updatedAt: Date.now() - 3 * 86_400_000, workspaceId: "w", status: "running" as const },
    { id: "t3", title: "Old work", provider: "claude" as const, updatedAt: Date.now() - 3 * 86_400_000, workspaceId: "w", archived: true },
  ];

  it("sorts by state (Needs you, Running, then by date) with live status, searches, renames, archives and deletes", async () => {
    const api = fakeApi([{ type: "thread", provider: "codex", access: "ask", model: null }], { threads });
    const { host } = await mount(api, "window");
    expect([...host.querySelectorAll(".kx-agent-section")].map((s) => s.textContent)).toEqual(["Needs you", "Running"]);
    expect(host.querySelector('[data-thread="t1"] .kx-agent-status.is-waiting')).toBeTruthy();
    expect(host.querySelector('[data-thread="t2"]')?.textContent).toContain("Running");
    expect(host.querySelector('[data-thread="t3"]')).toBeNull();
    await type(host.querySelector<HTMLInputElement>('[aria-label="Search threads"]')!, "rename");
    expect(host.querySelectorAll("[data-thread]")).toHaveLength(1);
    await type(host.querySelector<HTMLInputElement>('[aria-label="Search threads"]')!, "");
    await click(byLabel(host, "More for Fix citations"));
    await click(button(document, "Rename"));
    const input = host.querySelector<HTMLInputElement>('[aria-label="Thread name"]')!;
    await type(input, "Citations in chapter 2");
    await key(input, "Enter");
    await act(async () => input.blur());
    expect(api.rename).toHaveBeenCalledWith("t1", "Citations in chapter 2");
    await click(byLabel(host, "More for Rename figures"));
    await click(button(document, "Archive"));
    expect(api.archive).toHaveBeenCalledWith("t2", true);
    await click(byLabel(host, "More for Fix citations"));
    await click(button(document, "Delete…"));
    await click(button(host, "Delete"));
    expect(api.remove).toHaveBeenCalledWith("t1");
    await click(host.querySelector(".kx-agent-archive-toggle"));
    expect(host.querySelector('[data-thread="t3"]')).toBeTruthy();
  });

  it("opens a new thread with ⌘N in the window and moves between threads with the arrow keys", async () => {
    const api = fakeApi([{ type: "thread", provider: "codex", access: "ask", model: null }], { threads });
    const { host } = await mount(api, "window");
    await openThread(host, "window");
    expect(host.querySelector(".kx-agent-header-title")?.textContent).toBe("Fix citations");
    await key(host.querySelector('[data-thread="t1"]')!, "ArrowDown");
    await settle();
    expect(api.thread).toHaveBeenLastCalledWith("t2");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", metaKey: true })); });
    await settle();
    expect(host.querySelector(".kx-agent-main .kx-agent-header-title")?.textContent).toBe("New thread");
  });
});

describe("recorded sessions, replayed", () => {
  it("streams an answer, shows the Key call in words, and offers copy, retry and edit afterwards", async () => {
    const api = fakeApi(FIXTURES.stream.entries);
    const { host } = await mount(api, "panel");
    await openThread(host, "panel");
    const events = streamOf(undefined, 4);
    // The user's own message is shown as it is sent; the rest arrives from the host.
    await type(field(host), String(events[0].text));
    await key(field(host), "Enter");
    for (const event of events.slice(1, 12)) await api.emit(event);
    expect(host.querySelector(".kx-agent-assistant.is-streaming")).toBeTruthy();
    expect(host.querySelector(".kx-agent-live")).toBeTruthy();
    await click(host.querySelector(".kx-agent-trace-summary"));
    expect(host.querySelector(".kx-agent-trace-group.is-looked")?.textContent).toContain("Searched your library for “peer effects” — 12 sources");
    for (const event of events.slice(12)) await api.emit(event);
    expect(host.querySelector(".kx-agent-assistant.is-streaming")).toBeNull();
    expect(host.querySelector(".kx-agent-assistant table")).toBeTruthy();
    expect(byLabel(host, "Copy answer")).toBeTruthy();
    await click(byLabel(host, "Ask again"));
    expect(api.send).toHaveBeenLastCalledWith("t1", String(events[0].text));
    await api.emit({ type: "turn.completed", status: "completed", error: null });
    await click(byLabel(host, "Edit and send again"));
    await settle();
    expect(field(host).value).toBe(String(events[0].text));
  });

  it("stops a running turn with Esc and shows the error of a failed one with Try again", async () => {
    const api = fakeApi(FIXTURES.running.entries, { running: true });
    const { host } = await mount(api, "window");
    await openThread(host, "window");
    await key(field(host), "Escape");
    expect(api.interrupt).toHaveBeenCalledWith("t1");
    await api.emit({ type: "turn.completed", status: "failed", error: "Codex is not signed in. Run `codex login`." });
    const alert = host.querySelector(".kx-agent-notice")!;
    expect(alert.textContent).toContain("Codex is not signed in");
    await click(button(alert, "Try again"));
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  it("shows the thread's changes and commands in the side pane", async () => {
    const api = fakeApi(FIXTURES.long.entries);
    const { host } = await mount(api, "window");
    await openThread(host, "window");
    // The thread wrote a note, so the work pane opens on the draft; Files has the line diff.
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Draft");
    expect(host.querySelector(".kx-desk-ins")).toBeTruthy();
    await click([...host.querySelectorAll('[role="tab"]')].find((t) => t.textContent?.startsWith("Files")));
    expect(host.querySelector(".kx-agent-diff-stat")?.textContent).toBe("+4−2");
    await click([...host.querySelectorAll('[role="tab"]')].find((t) => t.textContent === "Terminal"));
    const terminal = host.querySelector(".kx-agent-terminal")!;
    expect(terminal.textContent).toContain("pandoc chapters/related-work.md");
    expect(terminal.querySelector(".fg-yellow")?.textContent).toBe("[WARNING]");
    expect(terminal.textContent).toContain("Failed");
  });

  it("tells the core when the window's context changes", async () => {
    const api = fakeApi([{ type: "thread", provider: "codex", access: "ask", model: null }]);
    const { host } = await mount(api, "window");
    await openThread(host, "window");
    expect(api.context).toHaveBeenLastCalledWith("t1", 1, expect.objectContaining({ view: "document" }));
  });
});

describe("provider lists, edit and resend, revert, thread rules", () => {
  it("offers the agent's own models and commands, rewinds an edited message, reverts a file and withdraws a rule", async () => {
    const api = fakeApi([
      { type: "thread", provider: "codex", access: "ask", model: null },
      { type: "user", text: "First" },
      { type: "turn.completed", status: "completed" },
      { type: "user", text: "Second" },
      { type: "tool.started", itemId: "e", kind: "fileChange", title: "Edit files", detail: "a.md" },
      { type: "diff", itemId: "e", path: "a.md", patch: "@@ -1 +1 @@\n-a\n+b\n" },
      { type: "file.snapshot", itemId: "e", path: "/w/a.md", snapshot: "s-1", existed: true },
      { type: "approval.rule", rule: "fileChange", label: "File edits" },
      { type: "turn.completed", status: "completed" },
    ]) as FakeApiWithExtras;
    api.catalog = vi.fn(async () => ({ models: [{ id: "gpt-9", label: "GPT 9", description: "Newest", isDefault: true }], commands: [{ name: "compact", description: "Summarise the conversation", hint: null }], rewind: true }));
    api.edit = vi.fn(async () => ({}));
    api.revertFile = vi.fn(async () => ({}));
    api.revokeRule = vi.fn(async () => ({}));
    const { host } = await mount(api, "window");
    await openThread(host, "window");
    expect(api.catalog).toHaveBeenCalledWith("codex");
    // Models: the list Codex reported.
    await click(host.querySelector(".kx-agent-model-button"));
    expect(document.querySelector('[aria-label="Models"]')?.textContent).toContain("GPT 9");
    await key(document.querySelector('[aria-label="Search models"]')!, "Escape");
    // Commands: /compact goes to the field, then to the agent.
    await type(field(host), "/comp");
    const option = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes("/compact"))!;
    expect(option.textContent).toContain("Codex");
    await click(option);
    expect(field(host).value).toBe("/compact ");
    await type(field(host), "");
    // Edit an earlier message: sending rewinds to it.
    const edits = [...host.querySelectorAll('[aria-label="Edit and send again"]')];
    expect(edits).toHaveLength(2);
    await click(edits[0]);
    expect(field(host).value).toBe("First");
    expect(host.textContent).toContain("Editing a message");
    await type(field(host), "First, again");
    await key(field(host), "Enter");
    expect(api.edit).toHaveBeenCalledWith("t1", 0, "First, again");
    expect(api.send).not.toHaveBeenCalled();
    // Revert one file from the Files tab: asks, then reverts.
    await click([...host.querySelectorAll('[role="tab"]')].find((t) => t.textContent?.startsWith("Files")));
    await click(byLabel(host, "Revert file"));
    await click(button(host, "Revert file?"));
    expect(api.revertFile).toHaveBeenCalledWith("t1", "s-1");
    // The thread's rule is in the header's "N allowed"; revoking it has the agent ask again.
    expect(byLabel(host, "Ask again: File edits")).toBeFalsy();
    await click(byLabel(host, "1 allowed without asking"));
    await click(button(document.body as HTMLElement, "Revoke"));
    expect(api.revokeRule).toHaveBeenCalledWith("t1", "fileChange");
  });
});

describe("the desk state", () => {
  it("moves what only this window kept to the thread, then saves changes with the thread", async () => {
    const { useDeskState } = await import("../ui/AgentDesk");
    localStorage.setItem("key.agent.desk.accepted.t9", JSON.stringify(["d:1"]));
    const saved: Record<string, unknown>[] = [];
    const agent = {
      selected: "t9",
      desk: vi.fn(async () => ({ accepted: [], checked: [], edits: {} })),
      saveDesk: vi.fn(async (_id: string, patch: Record<string, unknown>) => { saved.push(patch); return undefined; }),
    };
    let update: ((patch: { checked: string[] }) => void) | undefined;
    function Probe() {
      const [desk, set] = useDeskState(agent as never);
      update = set;
      return <span data-desk>{JSON.stringify(desk)}</span>;
    }
    const host = await render(<Probe />);
    expect(agent.desk).toHaveBeenCalledWith("t9");
    expect(saved[0]).toEqual({ accepted: ["d:1"], checked: [], edits: {} });
    await act(async () => update!({ checked: ["row"] }));
    expect(saved[1]).toEqual({ checked: ["row"] });
    expect(JSON.parse(host.querySelector("[data-desk]")!.textContent!)).toMatchObject({ accepted: ["d:1"], checked: ["row"] });
    expect(JSON.parse(localStorage.getItem("key.agent.desk.checked.t9")!)).toEqual(["row"]);
  });

  it("takes the thread's saved state over the window's cache", async () => {
    const { useDeskState } = await import("../ui/AgentDesk");
    localStorage.setItem("key.agent.desk.accepted.t8", JSON.stringify(["old"]));
    const agent = { selected: "t8", desk: vi.fn(async () => ({ accepted: ["new"], checked: [], edits: { c: "v" } })), saveDesk: vi.fn(async () => undefined) };
    function Probe() { const [desk] = useDeskState(agent as never); return <span data-desk>{JSON.stringify(desk)}</span>; }
    const host = await render(<Probe />);
    expect(agent.saveDesk).not.toHaveBeenCalled();
    expect(JSON.parse(host.querySelector("[data-desk]")!.textContent!)).toEqual({ accepted: ["new"], checked: [], edits: { c: "v" } });
  });
});

describe("the ask bar", () => {
  it("shows its field in the title band only when chosen, and opens the answers strip on Return", async () => {
    const { AgentAskField, agentShown, hideAgent } = await import("../ui/AgentPlacements");
    const { setPlacementChoice } = await import("../ui/agent-prefs");
    vi.stubGlobal("keyAgent", fakeApi());
    const host = await render(<AgentAskField />);
    expect(host.querySelector(".kx-agent-askfield")).toBeNull();
    await act(async () => setPlacementChoice("ask"));
    const field = host.querySelector<HTMLInputElement>(".kx-agent-askfield input")!;
    expect(field).not.toBeNull();
    await type(field, "Which sources disagree?");
    await key(field, "Enter");
    expect(agentShown()).toBe(true);
    expect(field.value).toBe("");
    await act(async () => hideAgent());
    expect(agentShown()).toBe(false);
    await act(async () => setPlacementChoice("auto"));
    vi.unstubAllGlobals();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });
});
