// The agent where the app shows it: the inspector's Agent tab (A) and the bottom panel (E), both
// AgentSidebar; a thread as a tab (D, AgentTab) and the agent window (AgentWindowPage), both the
// `agent` view; the ask bar (B) and the floating card (C) are AgentPlacements.tsx. ui/index.tsx
// contributes each. What the agent sees and is never shown is decided here (useContextChips).
import { useCallback, useEffect, useMemo, useState } from "react";
import "./agent.css";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import type { IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { ViewContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/views";
import { AgentPanel, AgentWindow } from "./AgentViews";
import type { ContextChip, MentionSearch } from "./Composer";
import type { ReaderAgentProps } from "./api";
import { neverShare, onPrefsChanged, ownSetup, sees, standingInstructions, usePrefs, workingFolder } from "./agent-prefs";
import { agentApi, useAgent, type AgentApi, type AgentViewContext, type Attachment } from "./useAgent";
import { PDF_HASH } from "./agent-context";

/** The old edge column's width (specimens still draw it at the agent-sidebar edge). */
export const AGENT_SIDEBAR_WIDTH = 380;
export const AGENT_SIDEBAR_MIN = 300;
export const AGENT_SIDEBAR_MAX = 720;

const VIEW_LABEL: Record<string, { label: string; icon: IconName }> = {
  home: { label: "Home", icon: "home" },
  library: { label: "Library", icon: "books" },
  database: { label: "Database", icon: "database" },
  source: { label: "Open source", icon: "doc" },
  note: { label: "Open note", icon: "note" },
  document: { label: "Open document", icon: "fileDoc" },
  files: { label: "Open file", icon: "file" },
  terminal: { label: "Terminal", icon: "terminal" },
};
const KIND_ICON: Record<string, IconName> = { source: "doc", note: "note", canvas: "canvas", record: "database", file: "file", person: "person", venue: "journal", topic: "topic", tag: "tag" };

/** @-mentions: Key's title search (library.find), as attachments with key:// links. */
export function keySearch(workspaceId: string): MentionSearch {
  return async (query) => {
    const found = await libraryAction("library.find", { workspaceId, text: query, phase: "titles", titlesOnly: true, limit: 8 } as never);
    return (found.titles ?? []).map((item): Attachment => ({
      id: `${item.kind}:${item.id}`, kind: "item", title: item.title, href: `key://${item.kind}/${encodeURIComponent(item.id)}`, icon: KIND_ICON[item.kind] ?? "doc",
    }));
  };
}

/** The agent's API with Settings › Agents applied to new threads: the workspace's working
 *  folder and the standing instructions (Key's, then the workspace's). */
export function withSettings(api: AgentApi): AgentApi {
  return {
    ...api,
    create: (options) => {
      const workspaceId = options.context.workspaceId;
      const cwd = options.cwd || workingFolder(workspaceId);
      const instructions = standingInstructions(workspaceId);
      return api.create({ ...options, ...(cwd ? { cwd } : {}), ...(instructions ? { instructions } : {}), ...(ownSetup() ? { ownSetup: true } : {}) } as Parameters<AgentApi["create"]>[0]);
    },
  };
}
export function useAgentApi(api: AgentApi) {
  return useMemo(() => withSettings(api), [api]);
}

// What each selected item is labelled with, so the never-share list can leave it out. Items that
// are not sources (notes, cards) carry no tags or collections here and are shared as before.
type Labels = { tags: string[]; collections: string[] } | null;
const labelCache = new Map<string, Promise<Labels>>();
const labelsOf = (workspaceId: string, id: string) => {
  const key = `${workspaceId}\u0000${id}`;
  let found = labelCache.get(key);
  if (!found) {
    found = libraryAction("library.source.get", { workspaceId, id } as never).then(
      (source) => (source ? { tags: (source as { tags?: string[] }).tags ?? [], collections: (source as { collections?: string[] }).collections ?? [] } : null),
      () => null,
    );
    labelCache.set(key, found);
    setTimeout(() => labelCache.delete(key), 60_000);
  }
  return found;
};
/** The open item's title, for its context chip (null until read, or for an item with none). */
const titleCache = new Map<string, Promise<string | null>>();
function useItemTitle(workspaceId: string, view: string, id: string | null): string | null {
  const [state, setState] = useState<{ key: string; title: string | null } | null>(null);
  const key = `${workspaceId}\u0000${view}\u0000${id ?? ""}`;
  useEffect(() => {
    if (!id || (view !== "source" && view !== "note")) return;
    let found = titleCache.get(key);
    if (!found) {
      found = libraryAction((view === "note" ? "note.get" : "library.source.get") as never, { workspaceId, id } as never).then(
        (item) => { const title = (item as { title?: unknown } | null)?.title; return typeof title === "string" && title.trim() ? title.trim() : null; },
        () => null,
      );
      titleCache.set(key, found);
      setTimeout(() => titleCache.delete(key), 60_000);
    }
    let live = true;
    void found.then((title) => { if (live) setState({ key, title }); });
    return () => { live = false; };
  }, [key, id, view, workspaceId]);
  return state?.key === key ? state.title : null;
}

/** Whether an item's labels put it on the never-share list. */
export function neverShared(labels: Labels, list = neverShare()): boolean {
  if (!labels) return false;
  const tags = new Set(list.tags.map((t) => t.toLowerCase()));
  const collections = new Set(list.collections.flatMap((c) => [c.id, c.name.toLowerCase()]));
  return labels.tags.some((t) => tags.has(t.replace(/^#/, "").toLowerCase())) || labels.collections.some((c) => collections.has(c) || collections.has(c.toLowerCase()));
}
/** The selected ids the never-share list withholds (null while they are being checked). */
function useWithheld(workspaceId: string, ids: string[]): Set<string> | null {
  const [state, setState] = useState<{ key: string; withheld: Set<string> } | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => onPrefsChanged(() => setRevision((n) => n + 1)), []);
  const key = `${workspaceId}:${ids.join(",")}:${revision}`;
  useEffect(() => {
    const list = neverShare();
    if (!ids.length || (!list.tags.length && !list.collections.length)) { setState({ key, withheld: new Set() }); return; }
    let live = true;
    void Promise.all(ids.map((id) => labelsOf(workspaceId, id))).then((labels) => {
      if (live) setState({ key, withheld: new Set(ids.filter((_, i) => neverShared(labels[i], list))) });
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state?.key === key ? state.withheld : null;
}

/** A library PDF in front: its source, found by the file's hash (agent-context's marker). */
function useOpenPdf(context: AgentViewContext): AgentViewContext {
  const marker = context.activeResourceId?.startsWith(PDF_HASH) ? context.activeResourceId : null;
  const [found, setFound] = useState<{ marker: string; id: string | null } | null>(null);
  useEffect(() => {
    const invoke = shellInvoke();
    if (!marker || !invoke) return;
    let live = true;
    invoke<{ items: { id: string }[] }>("store_sources", { ids: [marker.slice(PDF_HASH.length)], limit: 1, scope: "all" }, context.workspaceId)
      .then((page) => { if (live) setFound({ marker, id: page.items[0]?.id ?? null }); }, () => { if (live) setFound({ marker, id: null }); });
    return () => { live = false; };
  }, [marker, context.workspaceId]);
  return useMemo(() => {
    if (!marker) return context;
    const id = found?.marker === marker ? found.id : null;
    return { ...context, activeResourceId: id, ...(id && !context.selection ? { selection: { resourceIds: [id], text: null } } : {}) };
  }, [context, marker, found]);
}

/** What the agent sees as chips: the view and the selection, each of which the user can withhold;
 *  Settings › Agents decides what is shared by default and what is never shared. */
export function useContextChips(given: AgentViewContext) {
  usePrefs();
  const context = useOpenPdf(given);
  const defaults = sees();
  const [hidden, setHidden] = useState<{ view: string | null; selection: string | null }>({ view: null, selection: null });
  const [noticeHidden, setNoticeHidden] = useState<string | null>(null);
  const viewKey = `${context.view}:${context.activeResourceId ?? ""}`;
  const ids = useMemo(() => context.selection?.resourceIds ?? [], [context.selection]);
  const selectionKey = ids.join(",");
  const withheld = useWithheld(context.workspaceId, ids);
  // A new view or selection is shown again; withholding applies to what was there.
  const viewHidden = !defaults.view || hidden.view === viewKey;
  const selectionHidden = !defaults.selection || hidden.selection === selectionKey;
  // Until the never-share check answers, nothing selected is shared.
  const allowed = useMemo(() => (withheld ? ids.filter((id) => !withheld.has(id)) : []), [ids, withheld]);
  const shared: AgentViewContext = useMemo(() => ({
    ...context,
    title: undefined,
    ...(viewHidden ? { view: "home", documentKind: null, activeResourceId: null } : {}),
    selection: selectionHidden || !allowed.length ? null : { resourceIds: allowed, text: context.selection?.text ?? null },
  }), [context, viewHidden, selectionHidden, allowed]);
  const chips: ContextChip[] = [];
  const view = VIEW_LABEL[context.view];
  const openTitle = useItemTitle(context.workspaceId, context.view, context.activeResourceId);
  if (view && context.view !== "home" && !viewHidden) {
    chips.push({ id: "view", icon: view.icon, label: openTitle ?? context.title ?? view.label, title: "The agent sees this view and gets the tools that fit it", onRemove: () => setHidden((h) => ({ ...h, view: viewKey })) });
  }
  // The open item selected in its own view is one thing: its chip says it once.
  const onlyOpen = allowed.length === 1 && allowed[0] === context.activeResourceId && !viewHidden;
  if (allowed.length && !selectionHidden && !onlyOpen) {
    chips.push({ id: "selection", icon: "selection", label: allowed.length === 1 ? "1 selected item" : `${allowed.length} selected items`, title: "The agent sees what you selected", onRemove: () => setHidden((h) => ({ ...h, selection: selectionKey })) });
  }
  const held = withheld?.size ?? 0;
  if (held && noticeHidden !== selectionKey) {
    chips.push({ id: "withheld", icon: "lock", label: held === 1 ? "1 item not shared" : `${held} items not shared`, title: "A tag or collection on the never-share list in Settings › Agents keeps these from the agent", onRemove: () => setNoticeHidden(selectionKey), removeLabel: "Hide this note" });
  }
  return { shared, chips };
}

// Which docked surfaces are on screen, so Show agent knows whether to hide or show.
const mounted = new Set<string>();
const mountListeners = new Set<() => void>();
/** Whether a docked surface is on screen: a reader's Agent tab counts only for `readerId`, the
 *  reader in front (other readers keep theirs in the tabs behind). */
export const agentMounted = (readerId?: string) => [...mounted].some((id) => !id.startsWith("reader:") || id === `reader:${readerId}`);
/** Whether this reader's side panel shows the agent (other readers' panels, in tabs behind,
 *  keep theirs). */
export const readerAgentMounted = (readerId: string) => mounted.has(`reader:${readerId}`);
export const onMountChanged = (listener: () => void) => { mountListeners.add(listener); return () => void mountListeners.delete(listener); };
function useMounted(id: string) {
  useEffect(() => {
    mounted.add(id);
    mountListeners.forEach((l) => l());
    return () => { mounted.delete(id); mountListeners.forEach((l) => l()); };
  }, [id]);
}

/** Opens a thread (or a new one) in the agent window, the research desk: placement D and the
 *  place long work moves up to. (Agent tabs saved before still open as tabs.) */
export function openAgentWindow(workspaceId: string, threadId: string | null) {
  const api = agentApi();
  return api ? Promise.resolve(api.openWindow(workspaceId, threadId)) : Promise.reject(Error("The agent is not available in this window"));
}

/** The agent docked in the window: the inspector's Agent tab or the bottom panel. */
export function AgentSidebar({ api, context, onClose, surface = "inspector", mountId, about }: { api: AgentApi; context: AgentViewContext; onClose: () => void; surface?: string; mountId?: string; about?: string | null }) {
  useMounted(mountId ?? surface);
  const { shared, chips } = useContextChips(context);
  const bound = about !== undefined;
  const agent = useAgent(useAgentApi(api), shared, { remember: !bound });
  // A reader's Agent tab opens on the document's own thread: the newest one started on this
  // source, or a new thread (the composer) when there is none. The person can still switch.
  const { open } = agent;
  useEffect(() => {
    if (!bound) return;
    let live = true;
    if (!about) { void open(null); return; }
    api.threads().then((threads) => {
      if (!live) return;
      const own = threads.filter((t) => t.about === about && !t.archived && t.workspaceId === context.workspaceId)
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
      void open(own?.id ?? null).catch(() => undefined);
    }, () => undefined);
    return () => { live = false; };
  }, [api, bound, about, context.workspaceId, open]);
  const search = useMemo(() => keySearch(context.workspaceId), [context.workspaceId]);
  // The thread moves up into the agent window (D), the place for long work.
  const openTab = useCallback(() => void api.openWindow(context.workspaceId, agent.selected), [api, context.workspaceId, agent.selected]);
  return (
    <div className="kx-agent-dock" data-surface={surface}>
      <AgentPanel agent={agent} context={chips} search={search} onClose={surface === "inspector" || surface === "reader" ? undefined : onClose} onOpenWindow={openTab} />
    </div>
  );
}

/** A thread as a tab (placement D): the `agent` view in a main window tab, on the thread its
 *  tab names (none: a new one). The tab takes the thread's title. */
export function AgentTab({ api, cx }: { api: AgentApi; cx: ViewContext<{ key?: string }> }) {
  useMounted(`tab:${cx.viewId}`);
  const [context] = useState<AgentViewContext>(() => ({ workspaceId: cx.workspaceId, view: "agent", documentKind: null, activeResourceId: null, selection: null }));
  const agent = useAgent(useAgentApi(api), context);
  const search = useMemo(() => keySearch(cx.workspaceId), [cx.workspaceId]);
  const threadId = cx.spec.key;
  useEffect(() => { if (threadId) void agent.open(threadId).catch(() => undefined); }, [threadId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The tab takes the thread's title and names the thread, so it is saved and reopens on it.
  useEffect(() => { if (agent.title || agent.selected) void shellUi.title(cx.viewId, agent.title || "Agent", undefined, agent.selected ?? undefined).catch(() => undefined); }, [cx.viewId, agent.title, agent.selected]);
  return <div className="kx-agent-tab"><AgentWindow agent={agent} search={search} /></div>;
}

/** `#view/agent/<workspace>/<thread>` */
const fromHash = () => {
  const [, , workspaceId = "", threadId = ""] = location.hash.split("/").map(decodeURIComponent);
  return { workspaceId, threadId };
};

function WindowSurface({ api }: { api: AgentApi }) {
  const [{ workspaceId, threadId }] = useState(fromHash);
  const [context] = useState<AgentViewContext>(() => ({ workspaceId, view: "agent", documentKind: null, activeResourceId: null, selection: null }));
  const agent = useAgent(useAgentApi(api), context);
  const search = useMemo(() => keySearch(workspaceId), [workspaceId]);
  useEffect(() => { if (threadId) void agent.open(threadId); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <AgentWindow agent={agent} search={search} />;
}

export function AgentWindowPage() {
  const api = agentApi();
  return api ? <WindowSurface api={api} /> : null;
}

type Invoke = <T>(command: string, args?: Record<string, unknown>, workspaceId?: string) => Promise<T>;
const shellInvoke = () => (window as unknown as { key?: { invoke?: Invoke } }).key?.invoke;

/** The agent as a tab of a reader's side panel (the `org.key.agent.reader` seam): it sees the
 *  source the reader shows, as if it were selected. */
export function ReaderAgent({ workspaceId, readerId, kind, sourceId, documentHash }: ReaderAgentProps) {
  const api = agentApi();
  const [found, setFound] = useState<string | null>(sourceId ?? null);
  useEffect(() => {
    if (sourceId) { setFound(sourceId); return; }
    const invoke = shellInvoke();
    if (!documentHash || !invoke) return;
    let live = true;
    invoke<{ items: { id: string }[] }>("store_sources", { ids: [documentHash], limit: 1, scope: "all" }, workspaceId)
      .then((page) => { if (live) setFound(page.items[0]?.id ?? null); }, () => undefined);
    return () => { live = false; };
  }, [workspaceId, sourceId, documentHash]);
  const context = useMemo<AgentViewContext>(() => ({
    workspaceId, view: "source", documentKind: kind === "pdf" ? "pdf" : null, activeResourceId: found,
    selection: found ? { resourceIds: [found], text: null } : null,
  }), [workspaceId, kind, found]);
  if (!api) return null;
  return <AgentSidebar api={api} context={context} onClose={() => undefined} surface="reader" mountId={`reader:${readerId}`} about={found} />;
}
