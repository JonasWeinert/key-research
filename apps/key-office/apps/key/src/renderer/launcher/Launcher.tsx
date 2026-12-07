// The workspaces window: one field that opens a workspace, finds a source in every workspace or
// adds one from a DOI or link; the quick actions under it; the workspaces and recent tabs on the
// left and a guidance column (What's new, Start here, a tip) on the right. Sheets (create,
// rename, look, settings) load on first use (sheets.tsx).
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ListRow } from "@key/design-system";
import { Icon, type IconName } from "../icons";
import appIcon from "../../../build/icon.png";
import { Explain } from "../explain";
import { Waiting } from "../motion";
import { DemoFigure } from "../demos/Demo";
import { currentRelease, readSeen, releaseUnread, START_HERE, TIPS, writeSeen } from "../help/guidance";
import { identifierKind } from "../../shared/identifier-kind";
import type { TabRef } from "../../shared/tab-ref";
import { key, launcher, ltr, message, tilde, type LauncherState, type LauncherWorkspace, type RecentTab } from "./api";
import type { Sheet } from "./sheets";

const Sheets = lazy(() => import("./sheets"));

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
function opened(at?: number) {
  if (!at) return "Not opened yet";
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days < 7) return `Opened ${relative.format(-days, "day")}`;
  return `Opened ${new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(days > 300 ? { year: "numeric" } : {}) })}`;
}
const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const textField = (target: EventTarget | null) => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;

/** A hit from `library.find.all`. */
interface Hit {
  kind?: string;
  id?: string;
  title?: string;
  byline?: string;
  detail?: string;
  workspaceId?: string;
  workspaceName?: string;
}
interface AddOutcome {
  status: "added" | "exists" | "notFound" | "invalid" | "failed";
  sourceId?: string;
  title?: string;
  message?: string;
  pdf?: boolean;
}
interface Command {
  id: string;
  label: string;
  icon: IconName;
  hint?: string;
  run: () => void;
  disabled?: boolean;
}
/** One row the arrow keys move through. */
type Item = { kind: "workspace"; w: LauncherWorkspace } | { kind: "tab"; tab: RecentTab } | { kind: "hit"; hit: Hit } | { kind: "command"; command: Command };

const TAB_ICON: Partial<Record<string, IconName>> = { pdf: "filePdf", web: "globe", "web-pdf": "filePdf", office: "fileDoc", view: "layers", note: "note", source: "doc", canvas: "canvas", webpage: "globe", search: "search", databases: "database", record: "table", inbox: "inbox" };
const tabIcon = (ref: TabRef): IconName => TAB_ICON[ref.type === "content" ? ref.section : ref.type] ?? "tabs";
const tabTitle = (ref: TabRef) => ("title" in ref && ref.title) || ("path" in ref ? ref.path.split("/").pop() : "") || "Tab";
const hitRef = (hit: Hit): TabRef =>
  hit.kind === "note"
    ? { type: "content", section: "note", workspaceId: hit.workspaceId, noteId: hit.id, title: hit.title ?? "Note" }
    : { type: "content", section: "source", workspaceId: hit.workspaceId, sourceId: hit.id, title: hit.title ?? "Source" };

export default function Launcher() {
  const [state, setState] = useState<LauncherState>();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [sheet, setSheet] = useState<Sheet>();
  const [error, setError] = useState("");
  const [dropping, setDropping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hits, setHits] = useState<{ text: string; hits: Hit[]; pending: boolean }>({ text: "", hits: [], pending: false });
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Sheets stay mounted once used, so they can animate out.
  const sheetsUsed = useRef(false);
  if (sheet) sheetsUsed.current = true;

  // Reading the state can be slow (workspace summaries): an older answer that lands after a
  // newer one would bring back the list from before a change, so only the latest counts.
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const ask = ++latest.current;
    return launcher<LauncherState>("state").then(
      (next) => void (ask === latest.current && setState(next)),
      (e) => void (ask === latest.current && setError(message(e))),
    );
  }, []);
  useEffect(() => {
    void refresh();
    return key().on("launcher-changed", () => void refresh());
  }, [refresh]);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(""), 6000);
    return () => clearTimeout(timer);
  }, [error]);

  const run = useCallback(async (work: () => Promise<unknown>) => {
    setError("");
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }, []);
  const open = useCallback(
    (w: LauncherWorkspace | undefined, newWindow = false) => {
      if (!w) return;
      if (w.missing) return void run(() => launcher("locate", { id: w.id }));
      void run(() => launcher("open", { id: w.id, newWindow }));
    },
    [run],
  );
  const openTab = useCallback((ref: TabRef, newWindow = false) => void run(() => launcher("open-tab", { ref, newWindow })), [run]);
  const command = useCallback((name: string) => void run(() => launcher("command", { command: name })), [run]);
  const addFolder = () => void run(() => launcher("add-folder"));
  const importZotero = () => void run(() => launcher("import-zotero"));

  const workspaces = state?.workspaces ?? [];
  const info = state?.info;
  const q = query.trim();
  const identifier = identifierKind(q);

  // Sources and notes in every workspace, from three letters on, a moment after typing stops.
  useEffect(() => {
    if (q.length < 3 || identifier) return setHits({ text: "", hits: [], pending: false });
    setHits((h) => ({ ...h, pending: true }));
    let live = true;
    const timer = setTimeout(() => {
      launcher<{ titles?: Hit[]; text?: Hit[] }>("find", { text: q }).then(
        (r) => live && setHits({ text: q, hits: [...(r.titles ?? []), ...(r.text ?? [])].slice(0, 8), pending: false }),
        () => live && setHits({ text: q, hits: [], pending: false }),
      );
    }, 220);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, identifier]);

  const commands: Command[] = useMemo(
    () => [
      { id: "new", label: "New workspace…", icon: "plus", hint: "⌘N", run: () => setSheet({ kind: "new" }) },
      { id: "folder", label: "Open folder as workspace…", icon: "folder", hint: "⌘O", run: addFolder },
      { id: "zotero", label: "Import from Zotero…", icon: "zotero", run: importZotero, disabled: !!info && !info.zoteroFound },
      { id: "capture", label: "Quick capture", icon: "quickCapture", hint: "⌃⌥Space", run: () => void run(() => launcher("quick-capture")) },
      { id: "search", label: "Search the library", icon: "search", hint: "⌘⇧F", run: () => command("search") },
      { id: "help", label: "Help", icon: "help", run: () => command("help") },
      { id: "settings", label: "Settings", icon: "gear", hint: "⌘,", run: () => setSheet({ kind: "settings" }) },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [info, run, command],
  );

  const items: Item[] = useMemo(() => {
    const lower = q.toLowerCase();
    if (!lower) return [...workspaces.map((w) => ({ kind: "workspace" as const, w })), ...(state?.recentTabs ?? []).map((tab) => ({ kind: "tab" as const, tab }))];
    if (identifier) return [];
    return [
      ...workspaces.filter((w) => w.name.toLowerCase().includes(lower) || w.root.toLowerCase().includes(lower)).map((w) => ({ kind: "workspace" as const, w })),
      ...(hits.text === q ? hits.hits : []).map((hit) => ({ kind: "hit" as const, hit })),
      ...commands.filter((c) => !c.disabled && c.label.toLowerCase().includes(lower)).map((command) => ({ kind: "command" as const, command })),
    ];
  }, [q, identifier, workspaces, state?.recentTabs, hits, commands]);
  const current = items[Math.min(selected, items.length - 1)];
  useEffect(() => setSelected(0), [query]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selected, items.length]);

  const activate = useCallback(
    (item: Item | undefined, newWindow = false) => {
      if (!item) return;
      if (item.kind === "workspace") open(item.w, newWindow);
      else if (item.kind === "tab") openTab(item.tab.ref, newWindow);
      else if (item.kind === "hit") openTab(hitRef(item.hit), newWindow);
      else item.command.run();
    },
    [open, openTab],
  );

  // Commands from the app menu, the Dock menu and the row's context menu.
  useEffect(
    () =>
      key().on("launcher-command", (value) => {
        const { command, id, message: text } = (value ?? {}) as { command?: string; id?: string; message?: string };
        if (command === "error") setError(text ?? "");
        else if (command === "new") setSheet({ kind: "new" });
        else if (command === "settings") setSheet({ kind: "settings" });
        else if (command === "add-folder") addFolder();
        else if ((command === "rename" || command === "appearance") && id) setSheet({ kind: command, id });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (sheet || e.defaultPrevented) return;
      const meta = e.metaKey || e.ctrlKey;
      const inOtherField = textField(e.target) && e.target !== search.current;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (inOtherField) return;
        e.preventDefault();
        if (!items.length) return;
        setSelected((i) => Math.max(0, Math.min(items.length - 1, Math.min(i, items.length - 1) + (e.key === "ArrowDown" ? 1 : -1))));
      } else if (e.key === "Enter") {
        if (inOtherField) return;
        e.preventDefault();
        // The first run's main button is the default one.
        if (!workspaces.length) document.querySelector<HTMLButtonElement>(".kx-launcher-welcome .kx-button-primary")?.click();
        else if (identifier) document.querySelector<HTMLButtonElement>(".kx-launcher-add .kx-button-primary")?.click();
        else activate(current, meta);
      } else if (meta && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setSheet({ kind: "new" });
      } else if (meta && e.key.toLowerCase() === "o") {
        e.preventDefault();
        addFolder();
      } else if (meta && (e.key.toLowerCase() === "f" || e.key.toLowerCase() === "k")) {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      } else if (meta && e.key === ",") {
        e.preventDefault();
        setSheet({ kind: "settings" });
      } else if ((e.key === "Backspace" || e.key === "Delete") && current?.kind === "workspace" && (meta || !textField(e.target) || !query)) {
        e.preventDefault();
        void run(() => launcher("remove", { id: current.w.id }));
      } else if (e.key === "Escape" && query) {
        setQuery("");
      } else if (!meta && !e.altKey && e.key.length === 1 && !textField(e.target)) {
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, items, current, query, identifier, activate, run, workspaces.length]);

  // A folder dragged onto the window joins the list.
  const drop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDropping(false);
    const paths = Array.from(e.dataTransfer.files).map((f) => key().pathForFile(f)).filter(Boolean);
    await run(async () => {
      let added: { id: string } | null = null;
      for (const path of paths) added = await launcher<{ id: string } | null>("add-folder", { path, open: false });
      await refresh();
      if (added) setQuery("");
    });
  };

  const empty = !!state && !workspaces.length;
  const index = (item: Item) => items.indexOf(item);
  const rowProps = (item: Item) => ({
    selected: item === current,
    onSelect: () => setSelected(index(item)),
  });
  const wsItems = items.filter((i): i is Extract<Item, { kind: "workspace" }> => i.kind === "workspace");
  const tabItems = items.filter((i): i is Extract<Item, { kind: "tab" }> => i.kind === "tab");
  const hitItems = items.filter((i): i is Extract<Item, { kind: "hit" }> => i.kind === "hit");
  const commandItems = items.filter((i): i is Extract<Item, { kind: "command" }> => i.kind === "command");
  const workspaceName = (id?: string) => workspaces.find((w) => w.id === id)?.name ?? "";

  return (
    <div
      className="kx-launcher"
      data-dropping={dropping || undefined}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false);
      }}
      onDrop={(e) => void drop(e)}
    >
      <header className="kx-launcher-bar">
        <span className="kx-launcher-bar-title">Key</span>
        <button type="button" className="kx-launcher-bar-button" title="Settings (⌘,)" aria-label="Settings" onClick={() => setSheet({ kind: "settings" })}>
          <Icon name="gear" size={14} />
        </button>
      </header>
      {empty ? (
        <main className="kx-launcher-main" aria-label="Welcome">
          <Welcome
            busy={busy}
            zotero={!!info?.zoteroFound}
            onCreate={() =>
              // The first library goes where Key has always put it; the welcome in its window takes over.
              void run(() => launcher("create", { name: "Personal", path: `${info!.workspaceParent}/Personal`, adopt: true }))
            }
            onChoose={() => setSheet({ kind: "new", name: "Personal" })}
            onOpen={addFolder}
            onZotero={importZotero}
          />
        </main>
      ) : (
        <main className="kx-launcher-main">
          <div className="kx-launcher-hero">
            <label className="kx-launcher-omni">
              <img src={appIcon} alt="" width={28} height={28} draggable={false} />
              <input
                ref={search}
                autoFocus
                type="search"
                aria-label="Open a workspace, find a source, or add one from a DOI or link"
                placeholder="Open a workspace, find a source, or paste a DOI or link"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {hits.pending && <Waiting kind="search" size={14} />}
              <kbd>⌘K</kbd>
            </label>
            <nav className="kx-launcher-quick" aria-label="Start">
              {commands
                .filter((c) => c.id !== "settings" && c.id !== "search")
                .map((c) => (
                  <button key={c.id} type="button" className="kx-launcher-chip" disabled={busy || c.disabled} title={c.id === "zotero" && c.disabled ? "No Zotero library was found on this Mac" : c.hint ? `${c.label} (${c.hint})` : c.label} onClick={c.run}>
                    <Icon name={c.icon} size={13} />
                    <span>{c.label.replace("…", "")}</span>
                    {c.hint && <kbd>{c.hint}</kbd>}
                  </button>
                ))}
            </nav>
          </div>
          {!!state?.pendingFiles.length && (
            <div className="kx-launcher-banner" role="status">
              <Icon name="file" size={14} />
              <span>Choose a workspace for {state.pendingFiles.length === 1 ? `“${state.pendingFiles[0]}”` : `${state.pendingFiles.length} files`}</span>
              <button type="button" className="kx-settings-button" onClick={() => void launcher("discard-files")}>
                Cancel
              </button>
            </div>
          )}
          <div className="kx-launcher-body">
            <div ref={list} className="kx-launcher-list kui-list key-ui-root" role="listbox" aria-label={q ? "Results" : "Workspaces and recent tabs"} tabIndex={-1}>
              {identifier && <AddCard key={q} text={q} kind={identifier} workspaces={workspaces.filter((w) => !w.missing)} first={state?.recentTabs[0]?.workspaceId} onOpen={openTab} />}
              {!!wsItems.length && <h2 className="kx-launcher-section">Workspaces</h2>}
              {wsItems.map((item) => (
                <Row
                  key={item.w.id}
                  workspace={item.w}
                  {...rowProps(item)}
                  onOpen={(newWindow) => open(item.w, newWindow)}
                  onLocate={() => void run(() => launcher("locate", { id: item.w.id }))}
                  onMenu={() => {
                    setSelected(index(item));
                    void launcher("context-menu", { id: item.w.id }).catch((e) => setError(message(e)));
                  }}
                />
              ))}
              {!!tabItems.length && <h2 className="kx-launcher-section">Recently open</h2>}
              {tabItems.map((item) => (
                <Line key={`${item.tab.workspaceId}:${JSON.stringify(item.tab.ref)}`} icon={tabIcon(item.tab.ref)} label={tabTitle(item.tab.ref)} meta={workspaceName(item.tab.workspaceId)} {...rowProps(item)} onRun={(nw) => openTab(item.tab.ref, nw)} />
              ))}
              {q.length >= 3 && !identifier && <h2 className="kx-launcher-section">Sources and notes, in every workspace</h2>}
              {hitItems.map((item, i) => (
                <Line
                  key={`${item.hit.workspaceId}:${item.hit.id}:${i}`}
                  icon={item.hit.kind === "note" ? "note" : "doc"}
                  label={item.hit.title || "Untitled"}
                  detail={item.hit.byline || item.hit.detail}
                  meta={item.hit.workspaceName}
                  {...rowProps(item)}
                  onRun={(nw) => openTab(hitRef(item.hit), nw)}
                />
              ))}
              {q.length >= 3 && !identifier && !hits.pending && hits.text === q && !hitItems.length && <p className="kx-launcher-quiet">No source or note title matches “{q}”.</p>}
              {!!commandItems.length && <h2 className="kx-launcher-section">Commands</h2>}
              {commandItems.map((item) => (
                <Line key={item.command.id} icon={item.command.icon} label={item.command.label} meta={item.command.hint} {...rowProps(item)} onRun={() => item.command.run()} />
              ))}
              {!!q && !identifier && !items.length && !hits.pending && q.length < 3 && <p className="kx-launcher-none">No workspace matches “{q}”</p>}
            </div>
            <Guidance hasWorkspaces={workspaces.length > 0} onHelp={command} />
          </div>
          <footer className="kx-launcher-keys">
            <span aria-hidden="true">↩ Open</span>
            <span aria-hidden="true">⌘↩ Open in new window</span>
            <span aria-hidden="true">⌫ Remove workspace from list</span>
            <span className="kx-launcher-keys-help">
              <Explain help="launcher.remove" label="Removing" />
              <Explain help="launcher.move" label="Moving" />
              <button type="button" disabled={!info?.notices} onClick={() => void run(() => launcher("acknowledgements"))}>
                Acknowledgements
              </button>
              <span>{info ? `Version ${info.version}` : ""}</span>
            </span>
          </footer>
        </main>
      )}
      {error && (
        <p className="kx-launcher-error" role="alert">
          <Icon name="warning" size={13} />
          {error}
        </p>
      )}
      {dropping && (
        <div className="kx-launcher-drop" aria-hidden="true">
          <Icon name="folder" size={28} />
          <strong>Drop a folder to add it as a workspace</strong>
        </div>
      )}
      <Suspense fallback={null}>{state && (sheet || sheetsUsed.current) && <Sheets sheet={sheet} state={state} onClose={() => setSheet(undefined)} />}</Suspense>
    </div>
  );
}

/** A compact row: a recent tab, a found source or note, a command. */
function Line({ icon, label, detail, meta, selected, onSelect, onRun }: { icon: IconName; label: string; detail?: string; meta?: string; selected: boolean; onSelect: () => void; onRun: (newWindow: boolean) => void }) {
  return (
    <ListRow
      role="option"
      selected={selected}
      aria-selected={selected}
      aria-label={label}
      className="kx-launcher-line"
      onMouseDown={onSelect}
      onClick={(e) => onRun(e.metaKey)}
      leading={<Icon name={icon} size={15} />}
      detail={detail ? <span>{detail}</span> : undefined}
      trailing={meta ? <span className="kx-launcher-line-meta">{meta}</span> : undefined}
    >
      <span className="kx-launcher-line-label">{label}</span>
    </ListRow>
  );
}

/** A DOI or link in the field: add it to a workspace's library. */
function AddCard({ text, kind, workspaces, first, onOpen }: { text: string; kind: string; workspaces: LauncherWorkspace[]; first?: string; onOpen: (ref: TabRef) => void }) {
  const [target, setTarget] = useState(() => workspaces.find((w) => w.id === first)?.id ?? workspaces[0]?.id ?? "");
  const [adding, setAdding] = useState(false);
  const [outcome, setOutcome] = useState<AddOutcome>();
  const label = kind === "url" ? "link" : kind === "doi" ? "DOI" : kind === "arxiv" ? "arXiv id" : kind === "isbn" ? "ISBN" : "PMC id";
  const add = async () => {
    setAdding(true);
    try {
      setOutcome(await launcher<AddOutcome>("add-identifier", { id: target, text }));
    } catch (e) {
      setOutcome({ status: "failed", message: message(e) });
    } finally {
      setAdding(false);
    }
  };
  const done = outcome && (outcome.status === "added" || outcome.status === "exists");
  return (
    <section className="kx-launcher-add" aria-label={`Add from ${label}`}>
      <Icon name={kind === "url" ? "link" : "doi"} size={16} />
      <div className="kx-launcher-add-text">
        {outcome ? (
          <>
            <strong>{outcome.status === "added" ? "Added" : outcome.status === "exists" ? "Already in the library" : outcome.status === "notFound" ? "Nothing found for this " + label : "Not added"}</strong>
            <span>{outcome.title || outcome.message || text}</span>
            {outcome.status === "added" && outcome.pdf === false && <span>No PDF was found yet.</span>}
          </>
        ) : (
          <>
            <strong>Add this {label} to a library</strong>
            <span>{text}</span>
          </>
        )}
      </div>
      {done && outcome.sourceId ? (
        <button type="button" className="kx-button-primary" onClick={() => onOpen({ type: "content", section: "source", workspaceId: target, sourceId: outcome.sourceId, title: outcome.title ?? "Source" })}>
          Open
        </button>
      ) : (
        <>
          {workspaces.length > 1 && (
            <select aria-label="Workspace" value={target} onChange={(e) => setTarget(e.target.value)} disabled={adding}>
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="kx-button-primary" disabled={adding || !target} onClick={() => void add()}>
            {adding ? <Waiting kind="details" size={13} /> : workspaces.length > 1 ? "Add" : `Add to ${workspaces[0]?.name ?? "library"}`}
          </button>
        </>
      )}
    </section>
  );
}

/** What's new once per release, then Start here while it is unfinished, then a tip. */
function Guidance({ hasWorkspaces, onHelp }: { hasWorkspaces: boolean; onHelp: (command: string) => void }) {
  const [seen, setSeen] = useState(readSeen);
  useEffect(() => {
    const sync = () => setSeen(readSeen());
    window.addEventListener("key:help-seen", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("key:help-seen", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const done = new Set(seen.done ?? []);
  const startLeft = START_HERE.filter((s) => !done.has(s.id));
  const help = (lesson?: string) => hasWorkspaces && onHelp(lesson ? `help:${lesson}` : "help");

  if (releaseUnread()) {
    const lead = currentRelease.items[0];
    return (
      <aside className="kx-launcher-guide" aria-label="What's new">
        <h2 className="kx-launcher-section">What's new in {currentRelease.version}</h2>
        {lead.demo && <DemoFigure id={lead.demo} />}
        <h3>{lead.title}</h3>
        <p>{lead.body}</p>
        {currentRelease.items.length > 1 && (
          <ul className="kx-launcher-guide-more">
            {currentRelease.items.slice(1).map((i) => (
              <li key={i.id}>{i.title}</li>
            ))}
          </ul>
        )}
        <div className="kx-launcher-guide-actions">
          <button type="button" className="kx-settings-button" onClick={() => setSeen(writeSeen({ release: currentRelease.version }))}>
            Got it
          </button>
          {hasWorkspaces && (
            <button type="button" className="kx-launcher-link" onClick={() => help("new")}>
              All changes in Help
            </button>
          )}
        </div>
      </aside>
    );
  }
  if (startLeft.length) {
    const next = startLeft[0];
    return (
      <aside className="kx-launcher-guide" aria-label="Start here">
        <h2 className="kx-launcher-section">
          Start here <span>{START_HERE.length - startLeft.length} of {START_HERE.length} done</span>
        </h2>
        <DemoFigure id={next.demo} caption={false} />
        <ol className="kx-launcher-steps">
          {START_HERE.map((s) => (
            <li key={s.id} data-done={done.has(s.id) || undefined} data-next={s === next || undefined}>
              <button type="button" disabled={!hasWorkspaces} onClick={() => help(s.lesson)}>
                <Icon name={done.has(s.id) ? "checkCircle" : "circle"} size={13} />
                <span>{s.title}</span>
              </button>
            </li>
          ))}
        </ol>
      </aside>
    );
  }
  const tip = TIPS[(seen.tip ?? 0) % TIPS.length];
  return (
    <aside className="kx-launcher-guide" aria-label="Tip">
      <h2 className="kx-launcher-section">Tip</h2>
      <DemoFigure id={tip.demo} caption={false} />
      <p>{tip.text}</p>
      <div className="kx-launcher-guide-actions">
        <button type="button" className="kx-settings-button" onClick={() => setSeen(writeSeen({ tip: ((seen.tip ?? 0) + 1) % TIPS.length }))}>
          Next tip
        </button>
        {hasWorkspaces && (
          <button type="button" className="kx-launcher-link" onClick={() => help()}>
            Open Help
          </button>
        )}
      </div>
    </aside>
  );
}

export function WorkspaceIcon({ workspace, size = 36 }: { workspace: Pick<LauncherWorkspace, "icon" | "color">; size?: number }) {
  const color = workspace.color || "var(--kx-text-2)";
  return (
    <span className="kx-launcher-icon" style={{ width: size, height: size, color, background: `color-mix(in srgb, ${color} 14%, transparent)`, fontSize: Math.round(size * 0.5) }}>
      {workspace.icon || <Icon name="workspace" size={Math.round(size * 0.45)} />}
    </span>
  );
}

function Row({
  workspace: w,
  selected,
  onSelect,
  onOpen,
  onLocate,
  onMenu,
}: {
  workspace: LauncherWorkspace;
  selected: boolean;
  onSelect: () => void;
  onOpen: (newWindow: boolean) => void;
  onLocate: () => void;
  onMenu: () => void;
}) {
  const counts = [w.sources !== undefined && plural(w.sources, "source", "sources"), w.notes !== undefined && plural(w.notes, "note", "notes")].filter(Boolean).join(" · ");
  return (
    <ListRow
      role="option"
      selected={selected}
      aria-selected={selected}
      aria-label={w.name}
      data-workspace-id={w.id}
      data-missing={w.missing || undefined}
      className="kx-launcher-row"
      title={w.missing ? `${w.root} is missing` : w.open ? `${w.name} is open: show its window` : `Open ${w.name} · ⌘-click to keep this window open`}
      onMouseDown={onSelect}
      onClick={(e) => (w.missing ? onLocate() : onOpen(e.metaKey))}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu();
      }}
      leading={<WorkspaceIcon workspace={w} size={32} />}
      detail={<span title={w.root}>{ltr(tilde(w.root))}</span>}
      trailing={
        <span className="kx-launcher-row-meta">
          {w.missing ? (
            <button
              type="button"
              className="kx-settings-button"
              onClick={(e) => {
                e.stopPropagation();
                onLocate();
              }}
            >
              Locate…
            </button>
          ) : (
            <>
              <span>{opened(w.lastOpened)}</span>
              {counts && <span>{counts}</span>}
            </>
          )}
        </span>
      }
    >
      <strong className="kx-launcher-row-name">
        <span>{w.name}</span>
        {w.open && (
          <span className="kx-launcher-badge" data-kind="open">
            Open
          </span>
        )}
        {w.missing && (
          <span className="kx-launcher-badge" data-kind="missing">
            Folder missing
          </span>
        )}
      </strong>
    </ListRow>
  );
}

function Welcome({ busy, zotero, onCreate, onChoose, onOpen, onZotero }: { busy: boolean; zotero: boolean; onCreate: () => void; onChoose: () => void; onOpen: () => void; onZotero: () => void }) {
  return (
    <section className="kx-launcher-welcome" aria-label="Welcome">
      <div className="kx-launcher-welcome-art" aria-hidden="true">
        <span>
          <Icon name="books" size={26} />
        </span>
      </div>
      <h2>Welcome to Key</h2>
      <p>A workspace is a folder on this Mac that holds a library: sources, notes and highlights. Start with one; you can add more any time.</p>
      <button type="button" className="kx-button-primary" disabled={busy} onClick={onCreate}>
        {busy ? "Creating…" : "Create your first workspace"}
      </button>
      <div className="kx-launcher-welcome-more">
        <button type="button" onClick={onChoose}>
          Choose a name and place…
        </button>
        <button type="button" onClick={onOpen}>
          Open a folder…
        </button>
        {zotero && (
          <button type="button" onClick={onZotero}>
            Import from Zotero…
          </button>
        )}
      </div>
      <Explain help="launcher.workspaces" label className="kx-launcher-welcome-explain" />
    </section>
  );
}
