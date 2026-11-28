// A document tab: Word, OpenDocument and RTF files in the DOCX editor (@key/docx-ui, from
// vendor/key-docx). The engine runs in key-docx-host behind the main process; this pane gives
// the editor Key's transport and integration, shows Key's citation finder when it asks, and
// keeps the tab's title and unsaved state in step.
//
// Files are Key's, like notes: the editor has no File tab (integration.ts `filePage`), and the
// document saves itself (main/document-files.ts) a moment after the writing pauses, when the
// editor loses the focus and when the window goes to the background; closing and quitting
// save what is left. A file another app changed reloads, or (with unsaved changes) asks; a
// copy of unsaved changes the engine kept through a crash is offered back.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DocxEditor, EngineClient, setTileBudget, type EditorController } from "@key/docx-ui";
import { MAX_RENDER_BYTES } from "@key-reader/performance/render-budget";
import { Icon } from "../icons";
import { bridge, type Invoke } from "../library-api";
import { toast } from "../item-actions";
import { CiteFinder } from "../cite-finder/CiteFinder";
import { hostIntegration, type PickRequest } from "./integration";
import { DocumentWorkCard, WorkCards } from "./work-card";
import { DOCUMENT_REVEAL_EVENT, revealInDocument, takeDocumentReveal, type DocumentPlace } from "./reveal";
import { docxAvailable, docxTransport, onDocxEvent } from "./transport";
import "./docx.css";

// Document canvases share the page-pixel budget PDF readers use (performance/render-budget.ts).
setTileBudget(MAX_RENDER_BYTES);

export interface DocumentPaneProps {
  invoke: Invoke;
  workspaceId: string;
  viewId: string;
  /** The file; none for a new document until it is saved. */
  path?: string;
  template?: string;
  /** Put away by the viewer residency policy (main/viewer-residency.ts): a background tab beyond
   *  the warm ones. Its tiles go; it draws again when shown. */
  suspended?: boolean;
}

/** A pause this long in the writing saves. */
const IDLE_MS = 1500;
/** Writing without a pause saves this often anyway (in the background: typing never waits). */
const MAX_WAIT_MS = 20_000;

type AutosaveResult = { saved: boolean; reason?: string; conflict?: "changed" | "missing"; error?: string; path?: string };
type Recovered = { id: string; name: string; savedAt: string };

export default function DocumentPane({ invoke, workspaceId, viewId, path, template, suspended }: DocumentPaneProps) {
  const [available, setAvailable] = useState<boolean | null>(null);
  /** Bumped to open the file again (after the engine stopped, or another app changed it). */
  const [epoch, setEpoch] = useState(0);
  const [stopped, setStopped] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pick, setPick] = useState<PickRequest | null>(null);
  /** The file changed in another app (or went) while there were unsaved changes here. */
  const [disk, setDisk] = useState<"changed" | "missing" | null>(null);
  const [saveError, setSaveError] = useState("");
  const [recovered, setRecovered] = useState<Recovered | null>(null);
  const doc = useRef<number | undefined>(undefined);
  const editorRef = useRef<EditorController | null>(null);
  const status = useRef({ dirty: false, title: "" });
  const root = useRef<HTMLDivElement>(null);
  // Save As gives an untitled document its file: the open editor keeps its document.
  const latestPath = useRef(path);
  latestPath.current = path;

  const report = () =>
    void bridge()
      .tabAction("content-state", { viewId, docId: doc.current, dirty: status.current.dirty, title: status.current.title })
      .catch(() => {});
  // The readers' card over cited works, one per tab.
  const cards = useMemo(() => new WorkCards(), []);
  useEffect(() => () => cards.close(), [cards]);
  // The card hangs over the whole window: it goes when its tab is put away.
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver(([entry]) => entry && !entry.isIntersecting && cards.close());
    watch.observe(el);
    return () => watch.disconnect();
  }, [cards, available]);

  // ── Autosave ────────────────────────────────────────────────────────────────
  const saver = useRef({ timer: 0, first: 0, busy: false, again: false, paused: false });
  const saveNow = useCallback(async (force = false) => {
    const s = saver.current;
    window.clearTimeout(s.timer);
    s.timer = 0;
    s.first = 0;
    if (doc.current === undefined || (!force && (s.paused || !status.current.dirty))) return;
    if (s.busy) {
      s.again = true;
      return;
    }
    s.busy = true;
    try {
      const result = (await bridge().tabAction("autosave-document", { viewId, force })) as AutosaveResult;
      if (result.conflict) {
        s.paused = true;
        setDisk(result.conflict);
      } else if (result.error) {
        // Kept unsaved: tried again after the next edit (a full disk, an offline drive).
        setSaveError(result.error);
      } else if (result.saved) {
        s.paused = false;
        setDisk(null);
        setSaveError("");
      }
    } catch (e) {
      setSaveError(String(e).replace(/^Error: /, ""));
    } finally {
      s.busy = false;
      if (s.again) {
        s.again = false;
        schedule();
      }
    }
  }, [viewId]);
  const schedule = useCallback(() => {
    const s = saver.current;
    if (s.paused) return;
    const now = Date.now();
    s.first ||= now;
    window.clearTimeout(s.timer);
    const wait = Math.max(0, Math.min(IDLE_MS, s.first + MAX_WAIT_MS - now));
    s.timer = window.setTimeout(() => void saveNow(), wait);
  }, [saveNow]);
  useEffect(() => () => window.clearTimeout(saver.current.timer), []);
  // Leaving the document (another tab, another app, a hidden window) saves at once.
  useEffect(() => {
    const leave = () => void saveNow();
    const hidden = () => document.visibilityState === "hidden" && leave();
    const out = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (!next || !root.current?.contains(next)) leave();
    };
    const pane = root.current;
    window.addEventListener("blur", leave);
    document.addEventListener("visibilitychange", hidden);
    pane?.addEventListener("focusout", out);
    return () => {
      window.removeEventListener("blur", leave);
      document.removeEventListener("visibilitychange", hidden);
      pane?.removeEventListener("focusout", out);
    };
  }, [saveNow, available]);

  const integration = useMemo(
    () =>
      hostIntegration({
        invoke,
        workspaceId,
        viewId,
        cards,
        showPicker: setPick,
        saveNow: () => void saveNow(),
        onStatus: (next) => {
          status.current = next;
          report();
        },
      }),
    [invoke, workspaceId, viewId, cards, saveNow],
  );
  const client = useMemo(() => new EngineClient(docxTransport), []);
  const open = useMemo(() => (latestPath.current ? { path: latestPath.current } : { new: true as const, template }), [epoch]);

  useEffect(() => {
    let live = true;
    void docxAvailable().then((ok) => live && setAvailable(ok));
    return () => {
      live = false;
    };
  }, []);
  // The engine stopped: its documents went with it (unsaved changes are in its recovery copies).
  useEffect(
    () =>
      onDocxEvent((event) => {
        if (event.event !== "host.exited" || doc.current === undefined) return;
        doc.current = undefined;
        status.current = { ...status.current, dirty: false };
        report();
        setStopped(event.message);
      }),
    [viewId],
  );
  // Another app changed the file (main/document-files.ts watches it): reload, or ask.
  useEffect(
    () =>
      bridge().on("document-disk", (value) => {
        const { viewId: target, change } = (value ?? {}) as { viewId?: string; change?: "changed" | "missing" };
        if (target !== viewId || !change) return;
        if (change === "changed" && !status.current.dirty && !saver.current.busy) {
          toast(`Reloaded “${status.current.title || "the document"}”: it was changed in another app.`);
          setEpoch((n) => n + 1);
          return;
        }
        saver.current.paused = true;
        setDisk(change);
      }),
    [viewId],
  );

  // ── Opening at a place (links to headings, search hits) ───────────────────
  const place = useRef<DocumentPlace | undefined>(undefined);
  const revealPending = useCallback(() => {
    const editor = editorRef.current;
    const next = takeDocumentReveal(latestPath.current) ?? place.current;
    place.current = undefined;
    if (!next) return;
    if (!editor) {
      place.current = next;
      return;
    }
    void revealInDocument(editor, next).then((found) => {
      if (!found && next.anchor?.startsWith("heading:")) toast("That heading is no longer in the document.");
    });
  }, []);
  useEffect(() => {
    const onReveal = (e: Event) => (e as CustomEvent<string>).detail === latestPath.current && revealPending();
    window.addEventListener(DOCUMENT_REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(DOCUMENT_REVEAL_EVENT, onReveal);
  }, [revealPending]);

  const ready = (editor: EditorController) => {
    doc.current = editor.state.doc;
    editorRef.current = editor;
    status.current = { dirty: editor.state.dirty, title: editor.state.title };
    saver.current.paused = false;
    setDisk(null);
    setError("");
    report();
    // Each edit (a new revision with unsaved changes) puts the next save back.
    let rev = editor.state.rev;
    editor.onPatch((patch) => {
      if (patch.rev === rev) return;
      rev = patch.rev;
      if (patch.dirty) schedule();
    });
    revealPending();
    // Unsaved changes kept through a crash.
    if (latestPath.current)
      void bridge()
        .tabAction("document-recovery", { viewId })
        .then((r) => setRecovered(((r as { copies?: Recovered[] })?.copies ?? [])[0] ?? null))
        .catch(() => {});
    // Automated checks (scripts/smoke-docx.cjs) drive the editor through its controller.
    const page = window as unknown as { key?: { automation?: boolean }; __keyDocx?: Record<string, EditorController> };
    if (page.key?.automation) (page.__keyDocx ??= {})[viewId] = editor;
  };

  const recover = async (action: "restore" | "discard") => {
    const copy = recovered;
    setRecovered(null);
    if (!copy) return;
    try {
      const r = (await bridge().tabAction("document-recovery", { viewId, action, id: copy.id })) as { restored?: boolean };
      if (r?.restored) setEpoch((n) => n + 1);
    } catch (e) {
      toast(String(e).replace(/^Error: /, ""));
    }
  };

  if (available === false)
    return (
      <div className="kx-docx-message" role="status">
        <Icon name="doc" size={32} />
        <p>The document editor isn't built in this copy of Key.</p>
        <p className="kx-docx-hint">Run npm run build:backend in apps/key-office/apps/key, then open the document again.</p>
        {path && <button onClick={() => void bridge().openPath(path)}>Open in default app</button>}
      </div>
    );
  if (available === null) return <div className="kx-docx-pane" aria-busy="true" />;
  const title = status.current.title || "This document";
  return (
    <div className="kx-docx-pane" ref={root}>
      {stopped && (
        <div className="kx-docx-banner" role="alert">
          <span>The document engine stopped, and this document closed with it.</span>
          <button
            onClick={() => {
              setStopped(null);
              setEpoch((n) => n + 1);
            }}
          >
            {latestPath.current ? "Reopen" : "New document"}
          </button>
        </div>
      )}
      {!stopped && disk && (
        <div className="kx-docx-banner" role="alert">
          <span>
            {disk === "changed"
              ? `“${title}” was changed in another app. Reload it, or keep your version (it replaces the other).`
              : `“${title}” is no longer where Key opened it. Save it there again, or save it somewhere else.`}
          </span>
          {disk === "changed" ? (
            <button onClick={() => (setDisk(null), setEpoch((n) => n + 1))}>Reload</button>
          ) : (
            <button onClick={() => void bridge().tabAction("save-document", { viewId, saveAs: true }).then(() => (setDisk(null), (saver.current.paused = false)))}>Save As…</button>
          )}
          <button onClick={() => void saveNow(true)}>{disk === "changed" ? "Keep Mine" : "Save Again"}</button>
        </div>
      )}
      {!stopped && !disk && recovered && (
        <div className="kx-docx-banner" role="status">
          <span>Key kept changes to this document that weren't saved when it last closed unexpectedly ({new Date(recovered.savedAt).toLocaleString()}).</span>
          <button onClick={() => void recover("restore")}>Restore</button>
          <button onClick={() => void recover("discard")}>Discard</button>
        </div>
      )}
      {!stopped && !disk && saveError && (
        <div className="kx-docx-banner" role="alert">
          <span>Couldn't save “{title}”: {saveError}</span>
          <button onClick={() => void saveNow(true)}>Try Again</button>
        </div>
      )}
      {error && !stopped && (
        <div className="kx-docx-banner" role="alert">
          <span>{error}</span>
          {path && <button onClick={() => void bridge().openPath(path)}>Open in default app</button>}
        </div>
      )}
      {!stopped && (
        <DocxEditor key={epoch} className="kx-docx-editor" client={client} host={integration} open={open} onReady={ready} onError={setError} suspended={suspended} />
      )}
      <DocumentWorkCard cards={cards} invoke={invoke} workspaceId={workspaceId} />
      {pick && <FinderFor key={pickKey(pick)} request={pick} invoke={invoke} workspaceId={workspaceId} onDone={() => setPick((p) => (p === pick ? null : p))} />}
    </div>
  );
}

const keys = new WeakMap<PickRequest, number>();
let nextKey = 0;
const pickKey = (request: PickRequest) => {
  if (!keys.has(request)) keys.set(request, ++nextKey);
  return keys.get(request)!;
};

/** Key's citation finder for one `pick`: answers it once (the works, [] to remove, null). */
function FinderFor({ request, invoke, workspaceId, onDone }: { request: PickRequest; invoke: Invoke; workspaceId: string; onDone(): void }) {
  const settled = useRef(false);
  const settle = (items: Parameters<PickRequest["resolve"]>[0]) => {
    if (settled.current) return;
    settled.current = true;
    onDone();
    request.resolve(items);
  };
  // A pane that goes away (the tab closed) cancels its question; a remount (StrictMode) doesn't.
  const mounts = useRef(0);
  useEffect(() => {
    const mount = ++mounts.current;
    return () => void window.setTimeout(() => mounts.current === mount && settle(null));
  }, []);
  const { options } = request;
  return (
    <CiteFinder
      invoke={invoke}
      workspaceId={workspaceId}
      mode={options.mode}
      initial={options.initial}
      query={options.query}
      cited={options.cited}
      context={options.context}
      styleClass={options.styleClass}
      style={options.style}
      locale={options.locale}
      documentItems={options.documentItems}
      onCommit={(items) => settle(items)}
      onCancel={() => settle(null)}
    />
  );
}
