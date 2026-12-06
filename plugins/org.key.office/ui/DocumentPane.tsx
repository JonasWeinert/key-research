import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { registerEditorCommands } from "../../../apps/key-office/apps/key/src/renderer/commands/registry";
import { attachOfficeVim } from "../../../apps/key-office/apps/key/src/renderer/vim/office";
// A document tab: Word, OpenDocument and RTF files in the DOCX editor (@key/docx-ui,
// plugins/org.key.office/ui/docx-ui), PowerPoint decks in the presentation editor (@key/pptx-ui,
// plugins/org.key.office/ui/pptx-ui). Both engines run in key-office-host behind the main
// process; this pane gives the editor Key's transport and integration, shows Key's citation
// finder when it asks, and keeps the tab's title and unsaved state in step. Everything below is
// the same for both kinds: only the editor, where a link opens it (a heading or a slide) and
// some words differ.
//
// Files are Key's, like notes: the editor has no File tab (integration.ts `filePage`), and the
// document saves itself (main/document-files.ts) a moment after the writing pauses, when the
// editor loses the focus and when the window goes to the background; closing and quitting
// save what is left. A file another app changed reloads, or (with unsaved changes) asks; a
// copy of unsaved changes the engine kept through a crash is offered back.
//
// The engine restarting (it crashed, or Key ended it while no window was open) is not the
// tab's business: the document opens again by itself, from the recovery copy the engine kept
// of it when it had unsaved changes (`doc.recovery` names it), and saves itself as usual. A
// document that brings the engine down again at once gets the banner instead.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DocxEditor, EngineClient, setTileBudget, type DocxOpen, type EditorController } from "@key/docx-ui";
import { MAX_RENDER_BYTES } from "@key-reader/performance/render-budget";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { bridge, type Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { useCitationsFinder } from "../../../apps/key-office/apps/key/src/renderer/contributions/citations";
import { hostIntegration, type PickRequest } from "./integration";
import { DocumentWorkCard, WorkCards } from "./work-card";
import { DOCUMENT_REVEAL_EVENT, revealInDeck, revealInDocument, takeDocumentReveal, type DocumentPlace } from "./reveal";
import type { PptxController, PptxOpen } from "@key/pptx-ui";
import { isPresentationFile } from "./open";
import { docxAvailable, docxTransport, onDocxEvent } from "./transport";
import { setDocumentEditor } from "./editors";
import { useStatusSlot } from "../../../apps/key-office/apps/key/src/renderer/status-bar";
import "./docx.css";

// The presentation editor is its own chunk, loaded when the first deck opens: Word tabs don't pay
// for PowerPoint's ribbon, panes and dialogs.
const PptxEditor = lazy(() => import("@key/pptx-ui").then((m) => ({ default: m.PptxEditor })));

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
  /** A new document reopened from the copy the engine kept of it (`doc.recoverable` id). */
  recovered?: string;
  /** A new document a command made (Labels, Envelopes, Merge, Compare into a new document): the
   *  engine has it open already, with this id; the tab shows it rather than open another. */
  hostDoc?: number;
  /** "pptx": a deck (an untitled one has no file to say so). */
  format?: "docx" | "pptx";
}

/** Either editor, as this pane uses it. */
type OfficeEditor = EditorController | PptxController;

/** The engine stopping again this soon after the tab reopened its document: the banner asks. */
const RESTART_WINDOW_MS = 30_000;

/** A pause this long in the writing saves. */
const IDLE_MS = 1500;
/** Writing without a pause saves this often anyway (in the background: typing never waits). */
const MAX_WAIT_MS = 20_000;

type AutosaveResult = { saved: boolean; reason?: string; conflict?: "changed" | "missing"; error?: string; path?: string };
type Recovered = { id: string; name: string; savedAt: string };

export default function DocumentPane({ invoke, workspaceId, viewId, path, template, suspended, recovered: recoveredCopy, hostDoc, format }: DocumentPaneProps) {
  // The editor is chosen once: Save As keeps a deck a deck.
  const [deck] = useState(() => format === "pptx" || (!!path && isPresentationFile(path)));
  const noun = deck ? "presentation" : "document";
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
  const editorRef = useRef<OfficeEditor | null>(null);
  const disposeCommands = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => disposeCommands.current?.(), []);
  const automationRelease = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => automationRelease.current?.(), []);
  const status = useRef({ dirty: false, title: "" });
  const root = useRef<HTMLDivElement>(null);
  // Save As gives an untitled document its file: the open editor keeps its document.
  const latestPath = useRef(path);
  latestPath.current = path;

  const report = () =>
    void shellUi.paneState({ viewId, docId: doc.current, dirty: status.current.dirty, title: status.current.title }).catch(() => {});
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
      const result = await shellUi.autosaveDocument<AutosaveResult>(viewId, force);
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

  // The editor's status items (page, words, views, zoom…) are in the window's status bar.
  const statusBar = useStatusSlot(viewId);
  const integration = useMemo(
    () =>
      hostIntegration({
        statusBar,
        invoke,
        workspaceId,
        viewId,
        cards,
        format: deck ? "pptx" : "docx",
        path: () => latestPath.current,
        showPicker: setPick,
        saveNow: () => void saveNow(),
        onStatus: (next) => {
          status.current = next;
          report();
        },
      }),
    [invoke, workspaceId, viewId, cards, saveNow, deck, statusBar],
  );
  const client = useMemo(() => new EngineClient(docxTransport), []);
  /** The record the engine keeps this document's recovery copy in (`doc.recovery`). */
  const copyId = useRef<string | null>(null);
  /** What the next opening opens instead of the file (a recovery copy), once. */
  const reopen = useRef<DocxOpen | null>(recoveredCopy ? { recovered: recoveredCopy } : hostDoc !== undefined ? { attach: hostDoc } : null);
  const restartedAt = useRef(0);
  const open = useMemo((): DocxOpen => {
    const next = reopen.current;
    reopen.current = null;
    return next ?? (latestPath.current ? { path: latestPath.current } : deck ? { new: true as const } : { new: true as const, template });
  }, [epoch]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    void docxAvailable().then((ok) => live && setAvailable(ok));
    return () => {
      live = false;
    };
  }, []);
  // The engine stopped: its documents went with it (unsaved changes are in its recovery
  // copies). The document opens again by itself, from its copy when it had unsaved changes.
  useEffect(
    () =>
      onDocxEvent((event) => {
        if (event.event === "doc.recovery") {
          if (event.doc === doc.current) copyId.current = event.id;
          return;
        }
        if (event.event !== "host.exited" || doc.current === undefined) return;
        const dirty = status.current.dirty;
        const copy = copyId.current;
        doc.current = undefined;
        disposeCommands.current?.(); disposeCommands.current = undefined;
        editorRef.current = null;
        setDocumentEditor(viewId, null);
        status.current = { ...status.current, dirty: false };
        report();
        if (Date.now() - restartedAt.current < RESTART_WINDOW_MS) return setStopped(event.message);
        restartedAt.current = Date.now();
        // A copy older than the last save would undo it: only an unsaved document's is taken.
        if (copy && (dirty || !latestPath.current)) reopen.current = { recovered: copy };
        copyId.current = null;
        setEpoch((n) => n + 1);
        toast(reopen.current ? `The document engine restarted. This ${noun} reopened with the changes it had kept.` : `The document engine restarted. This ${noun} reopened.`);
      }),
    [viewId],
  );
  useEffect(() => () => setDocumentEditor(viewId, null), [viewId]);
  // A slide show of this deck ended (main/slide-show.ts): the deck shows the slide it ended on.
  useEffect(
    () =>
      bridge().on("show-ended", (value) => {
        const { viewId: target, slide } = (value ?? {}) as { viewId?: string; slide?: number };
        const editor = editorRef.current;
        if (target !== viewId || !deck || !editor || typeof slide !== "number") return;
        void (editor as PptxController).goTo(slide);
        editor.focus();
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
          toast(`Reloaded “${status.current.title || `the ${noun}`}”: it was changed in another app.`);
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
    if (deck)
      void revealInDeck(editor as PptxController, next).then((found) => {
        if (!found && next.anchor?.startsWith("slide:")) toast("That slide is no longer in the presentation.");
      });
    else
      void revealInDocument(editor as EditorController, next).then((found) => {
        if (!found && next.anchor?.startsWith("heading:")) toast("That heading is no longer in the document.");
      });
  }, []);
  useEffect(() => {
    const onReveal = (e: Event) => (e as CustomEvent<string>).detail === latestPath.current && revealPending();
    window.addEventListener(DOCUMENT_REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(DOCUMENT_REVEAL_EVENT, onReveal);
  }, [revealPending]);

  const ready = (editor: OfficeEditor) => {
    doc.current = editor.state.doc;
    editorRef.current = editor;
    disposeCommands.current?.();
    if (root.current) disposeCommands.current = registerEditorCommands(deck ? "pptx" : "docx", root.current, editor.commandList.map(info => ({
      id: info.id, title: info.label || info.id, category: info.location || "Commands", shortcut: info.shortcut,
      enabled: () => editor.command(info.id).enabled,
      run: () => { editor.focus(); return editor.run(info.id); },
    })));
    // Vim (Settings › Keyboard), through the canvas's ordered input queue.
    if (root.current) {
      const offCommands = disposeCommands.current, offVim = attachOfficeVim(editor as EditorController, deck ? "pptx" : "docx", root.current, (message) => toast(message));
      disposeCommands.current = () => { offCommands?.(); offVim(); };
    }

    // Key's Document panels (the inspector's Info) read the tab's editor.
    setDocumentEditor(viewId, editor as EditorController);
    status.current = { dirty: editor.state.dirty, title: editor.state.title };
    saver.current.paused = false;
    setDisk(null);
    setError("");
    report();
    // A reopened recovery copy has changes to save already.
    if (editor.state.dirty) schedule();
    // Each edit (a new revision with unsaved changes, or unsaved changes where there were none:
    // a property set in the inspector draws nothing new) puts the next save back.
    let rev = editor.state.rev;
    let dirty = editor.state.dirty;
    (editor.onPatch as (listener: (patch: { rev: number; dirty: boolean }) => void) => unknown)((patch) => {
      const edited = patch.rev !== rev || (patch.dirty && !dirty);
      rev = patch.rev;
      dirty = patch.dirty;
      if (edited && patch.dirty) schedule();
    });
    revealPending();
    // Unsaved changes kept through a crash.
    if (latestPath.current)
      void shellUi
        .documentRecovery(viewId)
        .then((r) => setRecovered(((r as { copies?: Recovered[] })?.copies ?? [])[0] ?? null))
        .catch(() => {});
    // Automated checks (scripts/smoke-docx.cjs, smoke-pptx.cjs) drive the editor through its controller.
    const page = window as unknown as { key?: { automation?: boolean }; __keyDocx?: Record<string, OfficeEditor>; __keyDeck?: Record<string, OfficeEditor> };
    if (page.key?.automation) {
      const registry = deck ? (page.__keyDeck ??= {}) : (page.__keyDocx ??= {});
      registry[viewId] = editor;
      // Closed: the registry must not keep the editor (and its whole canvas) alive.
      automationRelease.current = () => {
        if (registry[viewId] === editor) delete registry[viewId];
      };
    }
  };

  // A recovery copy that can't be opened (its write never finished): the file, or a new document.
  const failed = (message: string) => {
    if ("recovered" in open || "attach" in open) {
      setEpoch((n) => n + 1);
      return;
    }
    setError(message);
  };

  const recover = async (action: "restore" | "discard") => {
    const copy = recovered;
    setRecovered(null);
    if (!copy) return;
    try {
      const r = await shellUi.documentRecovery<{ restored?: boolean }>(viewId, { action, id: copy.id });
      if (r?.restored) setEpoch((n) => n + 1);
    } catch (e) {
      toast(String(e).replace(/^Error: /, ""));
    }
  };

  if (available === false)
    return (
      <div className="kx-docx-message" role="status">
        <Icon name="doc" size={32} />
        <p>The {noun} editor isn't built in this copy of Key.</p>
        <p className="kx-docx-hint">Run npm run build:backend in apps/key-office/apps/key, then open the {noun} again.</p>
        {path && <button onClick={() => void shellUi.openPath(path)}>Open in default app</button>}
      </div>
    );
  if (available === null) return <div className="kx-docx-pane" aria-busy="true" />;
  const title = status.current.title || (deck ? "This presentation" : "This document");
  return (
    <div className="kx-docx-pane" ref={root}>
      {stopped && (
        <div className="kx-docx-banner" role="alert">
          <span>The document engine stopped, and this {noun} closed with it.</span>
          <button
            onClick={() => {
              if (copyId.current) reopen.current = { recovered: copyId.current };
              copyId.current = null;
              setStopped(null);
              setEpoch((n) => n + 1);
            }}
          >
            {latestPath.current ? "Reopen" : deck ? "New presentation" : "New document"}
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
            <button onClick={() => void shellUi.saveDocument(viewId, true).then(() => (setDisk(null), (saver.current.paused = false)))}>Save As…</button>
          )}
          <button onClick={() => void saveNow(true)}>{disk === "changed" ? "Keep Mine" : "Save Again"}</button>
        </div>
      )}
      {!stopped && !disk && recovered && (
        <div className="kx-docx-banner" role="status">
          <span>Key kept changes to this {noun} that weren't saved when it last closed unexpectedly ({new Date(recovered.savedAt).toLocaleString()}).</span>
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
          {path && <button onClick={() => void shellUi.openPath(path)}>Open in default app</button>}
        </div>
      )}
      {!stopped &&
        (deck ? (
          <Suspense fallback={<div className="kdx-editor kdx-editor-loading kx-docx-editor" aria-busy="true" />}>
            <PptxEditor key={epoch} className="kx-docx-editor" client={client} host={integration} open={open as PptxOpen} onReady={ready} onError={failed} suspended={suspended} />
          </Suspense>
        ) : (
          <DocxEditor key={epoch} className="kx-docx-editor" client={client} host={integration} open={open} onReady={ready} onError={failed} suspended={suspended} />
        ))}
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
  // org.key.citations' finder (integration.ts asks only while it is on; turned off meanwhile, nothing is inserted).
  const CiteFinder = useCitationsFinder()?.CiteFinder;
  useEffect(() => {
    if (!CiteFinder) settle(null);
  }, [CiteFinder]);
  if (!CiteFinder) return null;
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
