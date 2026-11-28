// A document tab: Word, OpenDocument and RTF files in the DOCX editor (@key/docx-ui, from
// vendor/key-docx). The engine runs in key-docx-host behind the main process; this pane gives
// the editor Key's transport and integration, shows Key's citation picker when it asks, and
// keeps the tab's title and unsaved state in step. Saving is the main process's (File › Save,
// the close and quit prompts), so it reports the editor's document id with that state.
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DocxEditor, EngineClient, type EditorController } from "@key/docx-ui";
import { Icon } from "../icons";
import { bridge, type Invoke } from "../library-api";
import { CitationPicker } from "../note-editor/CitationPicker";
import { noteSources } from "../note-sources";
import { hostIntegration, type PickRequest } from "./integration";
import { docxAvailable, docxTransport, onDocxEvent } from "./transport";
import "../note-editor/note-editor.css";
import "./docx.css";

export interface DocumentPaneProps {
  invoke: Invoke;
  workspaceId: string;
  viewId: string;
  /** The file; none for a new document until it is saved. */
  path?: string;
  template?: string;
}

export default function DocumentPane({ invoke, workspaceId, viewId, path, template }: DocumentPaneProps) {
  const [available, setAvailable] = useState<boolean | null>(null);
  /** Bumped to open the file again (after the engine stopped). */
  const [epoch, setEpoch] = useState(0);
  const [stopped, setStopped] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pick, setPick] = useState<PickRequest | null>(null);
  const doc = useRef<number | undefined>(undefined);
  const status = useRef({ dirty: false, title: "" });
  // Save As gives an untitled document its file: the open editor keeps its document.
  const latestPath = useRef(path);
  latestPath.current = path;

  const report = () =>
    void bridge()
      .tabAction("content-state", { viewId, docId: doc.current, dirty: status.current.dirty, title: status.current.title })
      .catch(() => {});
  const sources = useMemo(() => noteSources(invoke, workspaceId), [invoke, workspaceId]);
  const integration = useMemo(
    () =>
      hostIntegration({
        invoke,
        workspaceId,
        viewId,
        showPicker: setPick,
        onStatus: (next) => {
          status.current = next;
          report();
        },
      }),
    [invoke, workspaceId, viewId],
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
  // The engine stopped: its documents went with it (unsaved changes too).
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

  const ready = (editor: EditorController) => {
    doc.current = editor.state.doc;
    status.current = { dirty: editor.state.dirty, title: editor.state.title };
    setError("");
    report();
    // Automated checks (scripts/smoke-docx.cjs) drive the editor through its controller.
    const page = window as unknown as { key?: { automation?: boolean }; __keyDocx?: Record<string, EditorController> };
    if (page.key?.automation) (page.__keyDocx ??= {})[viewId] = editor;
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
  return (
    <div className="kx-docx-pane">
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
      {error && !stopped && (
        <div className="kx-docx-banner" role="alert">
          <span>{error}</span>
          {path && <button onClick={() => void bridge().openPath(path)}>Open in default app</button>}
        </div>
      )}
      {!stopped && (
        <DocxEditor key={epoch} className="kx-docx-editor" client={client} host={integration} open={open} onReady={ready} onError={setError} />
      )}
      {pick && createPortal(<PickerFor request={pick} sources={sources} onDone={() => setPick(null)} />, document.body)}
    </div>
  );
}

/** Key's citation picker, exactly as notes show it; answers the editor's `pick` once. */
function PickerFor({ request, sources, onDone }: { request: PickRequest; sources: ReturnType<typeof noteSources>; onDone(): void }) {
  const settled = useRef(false);
  const settle = (items: Parameters<PickRequest["resolve"]>[0]) => {
    if (settled.current) return;
    settled.current = true;
    request.resolve(items);
  };
  return (
    <CitationPicker
      rect={request.rect}
      initial={request.initial}
      search={(query) => sources.searchItems(query)}
      resolve={async (id) => (await sources.resolveSource(id)) ?? null}
      onOpen={(id) => sources.onOpenSource(id)}
      onSubmit={(items) => settle(items)}
      // An empty answer removes the citation.
      onRemove={request.initial.length ? () => settle([]) : undefined}
      onClose={() => {
        onDone();
        // The picker closes before it submits: a choice made just now wins.
        queueMicrotask(() => settle(null));
      }}
    />
  );
}
