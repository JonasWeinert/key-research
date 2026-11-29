// The editor: opens the document in the host, makes the EditorController and lays out the
// ribbon (top), the document between the left and right pane columns, the status bar, and over
// them the dialog sheet, the backstage, the ribbon's overlays (mini toolbar, context menus) and the
// citation layer.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Backstage, fileByHost } from "./backstage";
import { DocumentView } from "@key/office-kit/canvas";
import type { TileSurface } from "@key/office-kit/canvas/tiles";
import { CitationLayer } from "./citations";
import "./dialogs";
import type { EngineClient } from "@key/office-kit/engine/client";
import type { DocInfo, Patch } from "./engine/protocol";
import type { HostIntegration } from "@key/office-kit/host/integration";
import { flushCommentDrafts, PaneColumn } from "./panes";
import { Ribbon, RibbonOverlays, StatusBar } from "./ribbon";
import { dialogFor, docxRegistry, EditorContext, EditorController, type OpenDialog, registeredUiCommands, registerUiCommand, useEditorState } from "./state/editor";
import "./docx-editor.css";

/** What the editor opens: a file, bytes, a new document, a crash recovery copy (`recovered`, a
 *  `doc.recoverable` id: it opens dirty, with the file it had), or a document the host already
 *  has open (`attach`: one a command made, announced by an `openDocument` UI request). */
export type DocxOpen =
  | { path: string }
  | { bytes: Uint8Array; name: string }
  | { recovered: string }
  | { attach: number }
  | { new: true; template?: string }
  | { template?: string };

export interface DocxEditorProps {
  client: EngineClient;
  host: HostIntegration;
  open: DocxOpen;
  onReady?(editor: EditorController): void;
  onError?(message: string): void;
  className?: string;
  /** How page tiles reach the screen: "canvas" (default, fastest) or "image" (plain images: no compositor layers per tile, slower to show changes). */
  tiles?: TileSurface;
  /** The document is put away (a background tab the host app no longer keeps warm): its tiles,
   *  thumbnails and the host's cached tiles go; the document, its undo and the UI stay. Showing
   *  it again draws it from the host. */
  suspended?: boolean;
}

interface Shell {
  setBackstage(state: { open: boolean; page?: string; params?: Record<string, unknown> }): void;
  replace(open: DocxOpen): void;
}
const shells = new WeakMap<EditorController, Shell>();

// ── ui.* commands the shell implements ─────────────────────────────────
// Dialogs A registers ui.dialog itself; this is the fallback without it.
if (!registeredUiCommands().includes("ui.dialog"))
  registerUiCommand("ui.dialog", (editor, params) => {
    const p = (params ?? {}) as { name?: string; id?: string } & Record<string, unknown>;
    const id = p.name ?? p.id;
    if (id) editor.openDialog(id, p);
  });
registerUiCommand("ui.backstage", (editor, params) => {
  const p = (params ?? {}) as { open?: boolean; page?: string } & Record<string, unknown>;
  if ((p.open ?? true) && fileByHost(editor, p.page ?? "home", p)) return;
  shells.get(editor)?.setBackstage({ open: p.open ?? true, page: p.page, params: p });
});
registerUiCommand("ui.pane", (editor, params) => {
  const p = (params ?? {}) as { id?: string; show?: boolean };
  if (p.id) editor.togglePane(p.id, p.show);
});
registerUiCommand("ui.focusDocument", (editor) => editor.focus());
registerUiCommand("ui.openDocument", (editor, params) => {
  const path = (params as { path?: string } | undefined)?.path;
  if (!path) return;
  if (editor.host.openDocument) editor.host.openDocument({ path });
  else shells.get(editor)?.replace({ path });
});
registerUiCommand("ui.newDocument", (editor, params) => {
  const template = (params as { template?: string } | undefined)?.template;
  if (editor.host.openDocument) editor.host.openDocument({ new: true, template });
  else shells.get(editor)?.replace({ new: true, template });
});

const byteIds = new WeakMap<Uint8Array, number>();
let nextByteId = 1;
function openKey(open: DocxOpen): string {
  if ("path" in open) return `path:${open.path}`;
  if ("bytes" in open) {
    let id = byteIds.get(open.bytes);
    if (!id) byteIds.set(open.bytes, (id = nextByteId++));
    return `bytes:${id}:${open.name}`;
  }
  if ("recovered" in open) return `recovered:${open.recovered}`;
  if ("attach" in open) return `attach:${open.attach}`;
  return `new:${open.template ?? ""}`;
}

async function openDoc(client: EngineClient, open: DocxOpen): Promise<DocInfo & { patch: Patch }> {
  if ("path" in open) return client.run("doc.open", { path: open.path });
  if ("bytes" in open) return client.run("doc.openBytes", { name: open.name }, open.bytes);
  if ("recovered" in open) return client.run("doc.openRecovered", { id: open.recovered });
  if ("attach" in open) return client.run("doc.attach", { doc: open.attach });
  return client.run("doc.new", { template: open.template });
}

export function DocxEditor({ client, host, open, onReady, onError, className, tiles, suspended }: DocxEditorProps) {
  const [current, setCurrent] = useState<DocxOpen>(open);
  const [editor, setEditor] = useState<EditorController | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A new `open` object with the same target (a parent re-render) doesn't reopen the document.
  const key = openKey(open);
  useEffect(() => setCurrent(open), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const callbacks = useRef({ onReady, onError });
  callbacks.current = { onReady, onError };

  useEffect(() => {
    let cancelled = false;
    let opened: EditorController | null = null;
    setError(null);
    (async () => {
      const [info, commands] = await Promise.all([openDoc(client, current), client.run("commands.list", {}).catch(() => [])]);
      if (cancelled) {
        void client.run("doc.close", { doc: info.doc }).catch(() => {});
        return;
      }
      const ed = new EditorController(client, host, { doc: info.doc, title: info.title, pages: info.pages, patch: info.patch }, docxRegistry);
      ed.commandList = commands;
      opened = ed;
      setEditor(ed);
      host.onStatus?.({ dirty: info.patch.dirty, title: info.title });
      // Every command's state (the open patch may carry only some).
      client
        .run("doc.state", { doc: info.doc })
        .then((p) => !cancelled && ed.apply(p))
        .catch(() => {});
      callbacks.current.onReady?.(ed);
    })().catch((e: unknown) => {
      if (cancelled) return;
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      callbacks.current.onError?.(message);
    });
    return () => {
      cancelled = true;
      if (opened) {
        const doc = opened.state.doc;
        const ed = opened;
        void Promise.resolve()
          .then(() => flushCommentDrafts(ed))
          .catch(() => {})
          .then(() => client.run("doc.close", { doc }))
          .catch(() => {});
      }
      setEditor(null);
    };
  }, [client, host, current]);

  if (error) return <div className={`kdx-editor kdx-editor-error ${className ?? ""}`}>{`Couldn't open the document. ${error}`}</div>;
  if (!editor) return <div className={`kdx-editor kdx-editor-loading ${className ?? ""}`} aria-busy="true" />;
  return <EditorShell key={editor.state.doc} editor={editor} className={className} onReplace={setCurrent} tiles={tiles} suspended={suspended} />;
}

function EditorShell({ editor, className, onReplace, tiles, suspended }: { editor: EditorController; className?: string; onReplace(open: DocxOpen): void; tiles?: TileSurface; suspended?: boolean }) {
  const [backstage, setBackstage] = useState<{ open: boolean; page?: string; params?: Record<string, unknown> }>({ open: false });
  const [closed, setClosed] = useState(false);
  useLayoutEffect(() => {
    shells.set(editor, {
      setBackstage,
      replace: (open) => {
        setBackstage({ open: false });
        onReplace(open);
      },
    });
    return () => void shells.delete(editor);
  }, [editor, onReplace]);
  // Engine requests the UI handles itself.
  useEffect(
    () =>
      editor.onUiRequest((r) => {
        if (r.kind === "message" || r.kind === "notify") {
          editor.host.notify?.(String(r.text ?? r.message ?? ""), (r.level as "info" | "warning" | "error") ?? "info");
          return true;
        }
        if ((r.kind === "openLink" || r.kind === "link") && typeof r.href === "string") {
          editor.host.openLink?.(r.href);
          return true;
        }
        // A command made a document (Labels / Envelopes › New Document, Merge to New Document,
        // Compare into a new document): the host has it open on its own; it gets a tab of its own
        // (without the host app's tabs, it takes this editor's place).
        if (r.kind === "openDocument" && typeof r.doc === "number") {
          const title = typeof r.title === "string" ? r.title : undefined;
          if (editor.host.openDocument) editor.host.openDocument({ doc: r.doc, title });
          else shells.get(editor)?.replace({ attach: r.doc });
          return true;
        }
        if (r.kind === "backstage") {
          const page = typeof r.page === "string" ? r.page : undefined;
          if (!fileByHost(editor, page ?? "home")) setBackstage({ open: true, page });
          return true;
        }
        return false;
      }),
    [editor],
  );
  useEffect(
    () =>
      editor.client.onEvent((e) => {
        if (e.event === "doc.closed" && e.doc === editor.state.doc) setClosed(true);
      }),
    [editor],
  );
  const closeBackstage = useCallback(() => {
    setBackstage({ open: false });
    editor.focus();
  }, [editor]);

  return (
    <EditorContext.Provider value={editor}>
      <div className={`kdx-editor key-ui-root ${className ?? ""}`} data-backstage={backstage.open || undefined}>
        {/* Side panes run the editor's full height beside the ribbon; the ribbon and the document
            share the width between them (the ribbon folds its groups to that width). */}
        <div className="kdx-editor-body">
          <PaneColumn side="left" editor={editor} />
          <div className="kdx-editor-center">
            <div className="kdx-editor-ribbon">
              <Ribbon />
            </div>
            <div className="kdx-editor-document">
              <DocumentView editor={editor} className="kdx-editor-canvas" tiles={tiles} suspended={suspended} />
              <CitationLayer />
              {closed && <div className="kdx-editor-closed">This document was closed.</div>}
            </div>
          </div>
          <PaneColumn side="right" editor={editor} />
        </div>
        <div className="kdx-editor-status">
          <StatusBar />
        </div>
        <RibbonOverlays />
        <DialogHost editor={editor} />
        <Backstage open={backstage.open} onClose={closeBackstage} page={backstage.page} params={backstage.params} />
      </div>
    </EditorContext.Provider>
  );
}

/** The open dialogs, each over the one it was opened from. Each dialog draws its own Key sheet
 *  (dialogs/shared/Sheet: backdrop, Esc, focus); this only mounts them and gives focus back to the
 *  document when the last one closes. */
function DialogHost({ editor }: { editor: EditorController }) {
  const dialogs = useEditorState((s) => s.dialogs);
  return (
    <>
      {dialogs.map((d) => (
        <OpenDialogView key={d.key} editor={editor} entry={d} />
      ))}
    </>
  );
}

function OpenDialogView({ editor, entry }: { editor: EditorController; entry: OpenDialog }) {
  const Component = dialogFor(entry.id);
  const close = useCallback(() => {
    editor.closeDialog(entry.key);
    if (!editor.state.dialogs.length) editor.focus();
  }, [editor, entry.key]);
  if (!Component) return null;
  return <Component editor={editor} props={entry.props} close={close} />;
}
