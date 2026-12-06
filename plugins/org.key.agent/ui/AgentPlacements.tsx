// Where the agent opens (Settings › AI & agents › Where it opens): Show agent (⌘J, the palette,
// the activity bar and the status item) picks the placement for the focused view and the
// window's width, and hides whichever surface shows. The ask bar (B) is a field in the title
// band (the shell's `app.title` host) whose answers open as a strip under the band (the
// `content.top` host): docked, it pushes the content down, so PDFs and web pages (native views,
// painted above the renderer) keep running beside it. The floating card (C) floats over the
// window from the app's `app.end` host; the status item says when a thread is working or needs
// you, notifies, and lets old threads go.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { isPanelOpen, setPanelOpenState, useWindowPanelContext, windowPanelContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/panels";
import { showInspectorTab } from "../../../apps/key-office/apps/key/src/renderer/contributions/inspector";
import type { ContributedStatus, StatusContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/status";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { useOverlayFrames } from "../../../apps/key-office/apps/key/src/renderer/overlay-frames";
import { AgentPanel } from "./AgentViews";
import { agentContext } from "./agent-context";
import { effectivePlacement, notifyWhen, placementChoice, retentionDays, usePrefs, type Placement } from "./agent-prefs";
import { agentMounted, readerAgentMounted, keySearch, onMountChanged, openAgentWindow, useAgentApi, useContextChips } from "./AgentSurfaces";
import type { ThreadSummary } from "./model";
import { acpCommand } from "./Setup";
import { agentApi, defaultAccess, defaultModel, defaultProvider, useAgent, type AgentApi, type AgentState } from "./useAgent";
import "./agent-placements.css";
import { ActionMark, Waiting, useActionOn } from "../../../apps/key-office/apps/key/src/renderer/motion";

/** The panels the agent docks as: the inspector's Agent tab (A) and the bottom panel (E). */
export const INSPECTOR_PANEL = "agent";
export const BOTTOM_PANEL = "agent.bottom";

// The ask bar's and floating card's state: which one shows (B or C), whether C is collapsed,
// and the question the ask field sent that the strip has yet to start a thread with.
type Overlay = { kind: "ask" | "floating"; collapsed: boolean; question?: { text: string; seq: number } } | null;
let overlay: Overlay = null;
const overlayListeners = new Set<() => void>();
const setOverlay = (next: Overlay) => { overlay = next; overlayListeners.forEach((l) => l()); };
function useOverlay() {
  const [, set] = useState(0);
  useEffect(() => { const l = () => set((n) => n + 1); overlayListeners.add(l); return () => void overlayListeners.delete(l); }, []);
  return overlay;
}
/** Re-renders when any agent surface shows or hides (the palette's and activity bar's state). */
export function useAgentShown() {
  useWindowPanelContext(); // a reader in front with its Agent tab open
  const [, set] = useState(0);
  useEffect(() => {
    const l = () => set((n) => n + 1);
    overlayListeners.add(l);
    const off = onMountChanged(l);
    return () => { overlayListeners.delete(l); off(); };
  }, []);
  return agentShown();
}

/** Whether the agent shows anywhere in this window. */
export const agentShown = () => agentMounted(windowPanelContext()?.reader?.viewId) || (overlay !== null && !overlay.collapsed);
const lastThread = (workspaceId: string) => { try { return localStorage.getItem(`key.agent.thread.${workspaceId}`); } catch { return null; } };

/** Shows the agent where it belongs now (placement A–E). */
export function showAgent(workspaceId = windowPanelContext()?.workspaceId, place: Placement = effectivePlacement(windowPanelContext()?.content?.section)) {
  // In a reader (a library PDF, a saved web page) the agent is a tab of its side panel, beside
  // Details and References; the ask bar and the floating card still float over it.
  const reader = windowPanelContext()?.reader;
  if (reader && place !== "ask" && place !== "floating") return void shellUi.webPanel(reader.viewId, "agent").catch(() => undefined);
  if (place === "inspector") return void showInspectorTab(INSPECTOR_PANEL);
  if (place === "bottom") return setPanelOpenState(BOTTOM_PANEL, true);
  if (place === "tab") return void (workspaceId && openAgentWindow(workspaceId, lastThread(workspaceId)).catch(() => undefined));
  if (place === "ask") {
    // ⌘J focuses the field; the answers strip opens on the last thread when there is one.
    const field = askField();
    if (field) field.focus();
    if (!field || (workspaceId && lastThread(workspaceId))) setOverlay({ kind: "ask", collapsed: false });
    return;
  }
  setOverlay({ kind: place, collapsed: false });
}
/** Hides every docked or floating agent surface (a thread tab stays: it is closed like a tab). */
export function hideAgent() {
  const reader = windowPanelContext()?.reader;
  if (reader && readerAgentMounted(reader.viewId)) void shellUi.panelTab(reader.viewId, "details").catch(() => undefined);
  setPanelOpenState(INSPECTOR_PANEL, false);
  setPanelOpenState(BOTTOM_PANEL, false);
  if (overlay?.kind === "floating") setOverlay({ kind: "floating", collapsed: true });
  else setOverlay(null);
}
/** Show agent / Hide agent (⌘J). */
export function toggleAgent(workspaceId?: string) {
  const reader = windowPanelContext()?.reader;
  const docked = isPanelOpen(INSPECTOR_PANEL) || isPanelOpen(BOTTOM_PANEL) || Boolean(reader && readerAgentMounted(reader.viewId));
  if (agentShown() && (docked || overlay)) hideAgent();
  else showAgent(workspaceId);
}

/** The floating card (C), over the window. */
export function AgentOverlays() {
  const shown = useOverlay();
  const api = agentApi();
  const cx = useWindowPanelContext();
  if (!shown || shown.kind !== "floating" || !api || !cx) return null;
  return <OverlaySurface api={api} collapsed={shown.collapsed} context={cx} />;
}

// ── B: the ask field in the title band and its answers strip ─────────────────

const askField = () => document.querySelector<HTMLInputElement>(".kx-agent-askfield input");
let askSeq = 0;

/** The ask field (`app.title`), shown while Where it opens is Ask bar. */
export function AgentAskField() {
  usePrefs();
  const shown = useOverlay();
  const [text, setText] = useState("");
  if (placementChoice() !== "ask" || !agentApi()) return null;
  const open = shown?.kind === "ask" && !shown.collapsed;
  const key = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (text) setText("");
      else { e.currentTarget.blur(); if (open) hideAgent(); }
      return;
    }
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const question = text.trim();
    setText("");
    setOverlay({ kind: "ask", collapsed: false, ...(question ? { question: { text: question, seq: ++askSeq } } : {}) });
  };
  return (
    <label className="kx-agent-askfield" data-open={open || undefined} title="Ask Key’s agent (⌘J)">
      <Icon name="sparkle" size={13} />
      <input type="text" value={text} placeholder="Ask Key" aria-label="Ask Key’s agent" spellCheck={false}
        onChange={(e) => setText(e.target.value)} onKeyDown={key} />
      {!text && <kbd>⌘J</kbd>}
    </label>
  );
}

/** The ask field's answers (`content.top`): a strip under the title band, the content below it. */
export function AgentAskStrip() {
  const shown = useOverlay();
  const api = agentApi();
  const cx = useWindowPanelContext();
  if (!shown || shown.kind !== "ask" || shown.collapsed || !api || !cx) return null;
  return <AskStrip api={api} context={cx} question={shown.question} />;
}

/** The provider, model and access a question from the ask field starts its thread with. */
function askChoice(agent: AgentState) {
  const available = agent.providers?.filter((p) => p.available) ?? [];
  const chosen = defaultProvider();
  const provider = chosen && available.some((p) => p.id === chosen) ? chosen : (available.find((p) => p.id === "claude") ?? available.find((p) => p.id === "codex"))?.id ?? null;
  if (!provider) return null;
  if (provider === "acp") { const command = acpCommand(); return command.length ? { provider, options: { command } } : null; }
  const model = defaultModel(provider);
  return { provider, options: model ? { model } : {} };
}

function AskStrip({ api, context, question }: { api: AgentApi; context: NonNullable<ReturnType<typeof windowPanelContext>>; question?: { text: string; seq: number } }) {
  const viewContext = useMemo(() => agentContext(context), [context]);
  const { shared, chips } = useContextChips(viewContext);
  const agent = useAgent(useAgentApi(api), shared, { remember: true });
  const search = useMemo(() => keySearch(context.workspaceId), [context.workspaceId]);
  const running = agent.conversation.running;
  // A question typed into the field starts a thread of its own once the agents are known;
  // follow-ups typed into the strip's composer continue it.
  const asked = useRef(0);
  useEffect(() => {
    if (!question || asked.current === question.seq || !agent.providers) return;
    asked.current = question.seq;
    const choice = askChoice(agent);
    if (choice) void agent.start(choice.provider, defaultAccess(), question.text, choice.options);
    else void agent.open(null);
  }, [question, agent]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !running) hideAgent(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [running]);
  const keep = () => { setOverlay(null); showAgent(context.workspaceId, window.innerWidth >= 1180 ? "inspector" : "tab"); };
  const openTab = () => { setOverlay(null); void openAgentWindow(context.workspaceId, agent.selected).catch(() => undefined); };
  return (
    <section className="kx-agent-askstrip key-ui-root" aria-label="Ask Key’s agent">
      <div className="kx-agent-float-bar">
        <span className="kx-agent-float-title">Ask Key’s agent</span>
        <span className="kx-agent-spring" />
        <button type="button" className="kx-agent-float-button" onClick={keep} title="Keep this thread in the inspector or a tab">Keep</button>
        <button type="button" className="kx-agent-icon" aria-label="Close" title="Close" onClick={hideAgent}><Icon name="close" size={14} /></button>
      </div>
      <AgentPanel agent={agent} context={chips} search={search} onOpenWindow={openTab} />
    </section>
  );
}

const POSITION_KEY = "key.agent.floating.position";
const storedPosition = (): { right: number; bottom: number } => {
  try { const v = JSON.parse(localStorage.getItem(POSITION_KEY) ?? "null"); if (v && Number.isFinite(v.right) && Number.isFinite(v.bottom)) return v; } catch { /* none */ }
  return { right: 20, bottom: 44 };
};

/** C: the floating card. Native views (PDFs, web pages) paint above the renderer, so HTML cannot
 *  draw over them: while the card is open they stand still as pictures (overlay frames). */
function OverlaySurface({ api, collapsed, context }: { api: AgentApi; collapsed: boolean; context: NonNullable<ReturnType<typeof windowPanelContext>> }) {
  const viewContext = useMemo(() => agentContext(context), [context]);
  const { shared, chips } = useContextChips(viewContext);
  const agent = useAgent(useAgentApi(api), shared, { remember: true });
  const search = useMemo(() => keySearch(context.workspaceId), [context.workspaceId]);
  const frames = useOverlayFrames("agent", !collapsed);
  const [position, setPosition] = useState(storedPosition);
  const drag = useRef<{ x: number; y: number; right: number; bottom: number } | null>(null);
  const running = agent.conversation.running;
  const waiting = agent.threads.some((t) => t.status === "waiting");
  // The spark flares once when the run ends while the capsule is showing.
  const finished = useActionOn(!running && !waiting);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !running) hideAgent(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [running]);
  const keep = () => { setOverlay(null); showAgent(context.workspaceId, window.innerWidth >= 1180 ? "inspector" : "tab"); };
  const openTab = () => { setOverlay(null); void openAgentWindow(context.workspaceId, agent.selected).catch(() => undefined); };

  if (collapsed)
    return (
      <button type="button" className="kx-agent-capsule key-ui-root" style={{ right: position.right, bottom: position.bottom }} onClick={() => setOverlay({ kind: "floating", collapsed: false })}
        aria-label="Show agent" title="Show agent">
        {running && !waiting ? <Waiting kind="agent" size={14} /> : finished ? <ActionMark kind="agentDone" size={14} /> : <Icon name="sparkle" size={14} />}
        <span>{waiting ? "Needs you" : running ? "Working…" : "Agent"}</span>
        {(waiting || running) && <span className="kx-agent-capsule-dot" data-tone={waiting ? "waiting" : "running"} />}
      </button>
    );

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    setPosition({ right: Math.max(8, d.right - (e.clientX - d.x)), bottom: Math.max(32, d.bottom - (e.clientY - d.y)) });
  };
  return (
    <>
      {frames.map((frame) => (
        <img key={frame.id} className="key-native-overlay-frame" alt="" draggable={false} src={frame.image} style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }} />
      ))}
      <div className="kx-agent-float key-ui-root is-floating" role="dialog" aria-label="Agent"
        style={{ right: position.right, bottom: position.bottom }}>
        <div className="kx-agent-float-bar"
          onPointerDown={(e) => { if ((e.target as HTMLElement).closest("button")) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, ...position }; }}
          onPointerMove={move}
          onPointerUp={() => { drag.current = null; try { localStorage.setItem(POSITION_KEY, JSON.stringify(position)); } catch { /* private mode */ } }}>
          <span className="kx-agent-float-title">Agent</span>
          <span className="kx-agent-spring" />
          <button type="button" className="kx-agent-float-button" onClick={keep} title="Keep this thread in the inspector or a tab">Keep</button>
          <button type="button" className="kx-agent-icon" aria-label="Collapse" title="Collapse" onClick={hideAgent}>
            <Icon name="minus" size={14} />
          </button>
        </div>
        <AgentPanel agent={agent} context={chips} search={search} onOpenWindow={openTab} />
      </div>
    </>
  );
}

// ── The status item: working, needs you ─────────────────────────────────────

const threadListeners = new Set<(threads: ThreadSummary[]) => void>();
let threadsNow: ThreadSummary[] = [];
let watching: (() => void) | null = null;
let pruned = false;
/** One watch per window: the thread list, refreshed on thread events, with notifications. */
function watchThreads(api: AgentApi) {
  if (watching) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => api.threads().then((list) => {
    const before = new Map(threadsNow.map((t) => [t.id, t.status]));
    threadsNow = list;
    threadListeners.forEach((l) => l(list));
    for (const t of list) {
      const was = before.get(t.id);
      if (was === undefined || was === t.status) continue;
      if (t.status === "waiting") notify(t, "needs you");
      else if (was === "running" && t.status === "idle") notify(t, "finished");
      else if (was === "running" && t.status === "failed") notify(t, "stopped with an error");
    }
    if (!pruned) { pruned = true; void prune(api, list); }
  }, () => undefined);
  const off = api.onEvent(({ event }) => {
    if (event.type !== "thread.changed" && event.type !== "turn.completed" && event.type !== "turn.started" && event.type !== "approval.requested" && event.type !== "approval.resolved") return;
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 120);
  });
  watching = () => { off(); clearTimeout(timer); watching = null; };
  void refresh();
}
/** Settings › Threads › Notify me. */
function notify(thread: ThreadSummary, what: string) {
  const when = notifyWhen();
  if (when === "never" || (when === "background" && document.hasFocus())) return;
  try {
    if (typeof Notification === "undefined") return;
    const note = new Notification(`${thread.title || "Agent thread"} ${what}`, { body: thread.preview ?? undefined, silent: false });
    note.onclick = () => { window.focus(); showAgent(thread.workspaceId); };
  } catch { /* not allowed */ }
}
/** Settings › Threads › Keep threads: older ones go when Key opens. */
async function prune(api: AgentApi, list: ThreadSummary[]) {
  const days = retentionDays();
  if (!days || !api.remove) return;
  const cutoff = Date.now() - days * 86_400_000;
  for (const t of list) if (t.updatedAt && t.updatedAt < cutoff && t.status !== "running" && t.status !== "waiting") await api.remove(t.id).catch(() => undefined);
}

export function useAgentStatus(cx: StatusContext): ContributedStatus | undefined {
  const api = agentApi();
  const [threads, setThreads] = useState<ThreadSummary[]>(threadsNow);
  useEffect(() => {
    if (!api) return;
    watchThreads(api);
    threadListeners.add(setThreads);
    return () => void threadListeners.delete(setThreads);
  }, [api]);
  const here = threads.filter((t) => !cx.workspaceId || t.workspaceId === cx.workspaceId);
  const waiting = here.filter((t) => t.status === "waiting").length;
  const running = here.filter((t) => t.status === "running").length;
  if (!waiting && !running) return undefined;
  return {
    item: {
      id: "agent",
      label: waiting ? "Agent · needs you" : running > 1 ? `Agent · ${running} working` : "Agent · working",
      icon: "sparkle",
      title: waiting ? "A thread is waiting for your answer: show the agent" : "Show the agent",
      tone: waiting ? "warning" : "ready",
      busy: running > 0 && !waiting,
      priority: waiting ? 80 : 60,
    },
    onClick: () => showAgent(cx.workspaceId),
  };
}

/** The sparkle in the title band: shows and hides the agent where it opens (⌘J). The ask bar
 *  has its own field there, so it shows none. */
export function AgentButton() {
  usePrefs();
  const shown = useAgentShown();
  if (placementChoice() === "ask" || !agentApi()) return null;
  return (
    <button type="button" className="kx-agent-titlebutton" aria-pressed={shown} aria-label={shown ? "Hide agent" : "Show agent"}
      title={shown ? "Hide agent (⌘J)" : "Show agent (⌘J)"} onClick={() => toggleAgent(windowPanelContext()?.workspaceId)}>
      <Icon name="sparkle" />
    </button>
  );
}
