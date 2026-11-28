// The editor: opens the document in the host, makes the EditorController and lays out the
// ribbon (top), the document between the left and right pane columns, the status bar, and over
// them the dialog sheet, the backstage, the ribbon's overlays (mini toolbar, context menus) and the
// citation layer.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Backstage } from "./backstage";
import { DocumentView } from "./canvas";
import { CitationLayer } from "./citations";
import "./dialogs";
import type { EngineClient } from "./engine/client";
import type { DocInfo, Patch } from "./engine/protocol";
import type { HostIntegration } from "./host/integration";
import { PaneColumn } from "./panes";
import { Ribbon, RibbonOverlays, StatusBar } from "./ribbon";
import { dialogFor, EditorContext, EditorController, registerUiCommand, useEditorState } from "./state/editor";
import "./docx-editor.css";

export type DocxOpen = { path: string } | { bytes: Uint8Array; name: string } | { new: true; template?: string } | { template?: string };

export interface DocxEditorProps {
  client: EngineClient;
  host: HostIntegration;
  open: DocxOpen;
  onReady?(editor: EditorController): void;
  onError?(message: string): void;
  className?: string;
}

interface Shell {
  setBackstage(state: { open: boolean; page?: string; params?: Record<string, unknown> }): void;
  replace(open: DocxOpen): void;
}
const shells = new WeakMap<EditorController, Shell>();

// ── ui.* commands the shell implements ─────────────────────────────────
registerUiCommand("ui.dialog", (editor, params) => {
  const p = (params ?? {}) as { id?: string } & Record<string, unknown>;
  if (p.id) editor.openDialog(p.id, p);
});
registerUiCommand("ui.backstage", (editor, params) => {
  const p = (params ?? {}) as { open?: boolean; page?: string } & Record<string, unknown>;
  shells.get(editor)?.setBackstage({ open: p.open ?? true, page: p.page, params: p });
});
registerUiCommand("ui.pane", (editor, params) => {
  const p = (params ?? {}) as { id?: string; show?: boolean };
  if (p.id) editor.togglePane(p.id, p.show);
});
registerUiCommand("ui.focusDocument", (editor) => editor.focus());
registerUiCommand("ui.contextMenu", (editor) => {
  const r = editor.caretRect();
  if (r) editor.openContextMenu({ clientX: r.left, clientY: r.bottom, hover: null, at: null });
});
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
  return `new:${open.template ?? ""}`;
}

async function openDoc(client: EngineClient, open: DocxOpen): Promise<DocInfo & { patch: Patch }> {
  if ("path" in open) return client.run("doc.open", { path: open.path });
  if ("bytes" in open) return client.run("doc.openBytes", { name: open.name }, open.bytes);
  return client.run("doc.new", { template: open.template });
}

export function DocxEditor({ client, host, open, onReady, onError, className }: DocxEditorProps) {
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
      const ed = new EditorController(client, host, { doc: info.doc, title: info.title, pages: info.pages, patch: info.patch });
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
      if (opened) void client.run("doc.close", { doc: opened.state.doc }).catch(() => {});
      setEditor(null);
    };
  }, [client, host, current]);

  if (error) return <div className={`kdx-editor kdx-editor-error ${className ?? ""}`}>{`Couldn't open the document. ${error}`}</div>;
  if (!editor) return <div className={`kdx-editor kdx-editor-loading ${className ?? ""}`} aria-busy="true" />;
  return <EditorShell key={editor.state.doc} editor={editor} className={className} onReplace={setCurrent} />;
}

function EditorShell({ editor, className, onReplace }: { editor: EditorController; className?: string; onReplace(open: DocxOpen): void }) {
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
        if (r.kind === "backstage") {
          setBackstage({ open: true, page: typeof r.page === "string" ? r.page : undefined });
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
        <div className="kdx-editor-ribbon">
          <Ribbon />
        </div>
        <div className="kdx-editor-body">
          <PaneColumn side="left" editor={editor} />
          <div className="kdx-editor-document">
            <DocumentView editor={editor} className="kdx-editor-canvas" />
            <CitationLayer />
            {closed && <div className="kdx-editor-closed">This document was closed.</div>}
          </div>
          <PaneColumn side="right" editor={editor} />
        </div>
        <div className="kdx-editor-status">
          <StatusBar />
        </div>
        <RibbonOverlays />
        <DialogHost editor={editor} />
        <Backstage open={backstage.open} onClose={closeBackstage} page={backstage.page} />
      </div>
    </EditorContext.Provider>
  );
}

/** The open dialog as a Key sheet: modal, dropping from the top of the editor like a macOS sheet. */
function DialogHost({ editor }: { editor: EditorController }) {
  const dialog = useEditorState((s) => s.dialog);
  const Component = dialog ? dialogFor(dialog.id) : undefined;
  const sheet = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    editor.closeDialog();
    editor.focus();
  }, [editor]);
  useEffect(() => {
    if (!Component) return;
    const node = sheet.current;
    const first = node?.querySelector<HTMLElement>("[autofocus], input, select, textarea, button, [tabindex]:not([tabindex='-1'])");
    (first ?? node)?.focus({ preventScroll: true });
  }, [Component, dialog]);
  if (!dialog || !Component) return null;
  return (
    <SheetFrame onClose={close} label={dialog.id} sheetRef={sheet}>
      <Component editor={editor} props={dialog.props} close={close} />
    </SheetFrame>
  );
}

function SheetFrame({ children, onClose, label, sheetRef }: { children: ReactNode; onClose(): void; label: string; sheetRef: React.RefObject<HTMLDivElement | null> }) {
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented) {
      e.stopPropagation();
      onClose();
    }
    if (e.key === "Tab") trapFocus(e, sheetRef.current);
  };
  return (
    <div className="kdx-sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && e.preventDefault()}>
      <div className="kdx-sheet" role="dialog" aria-modal="true" aria-label={label} ref={sheetRef} tabIndex={-1} onKeyDown={onKeyDown}>
        {children}
      </div>
    </div>
  );
}

function trapFocus(e: React.KeyboardEvent, root: HTMLElement | null): void {
  if (!root) return;
  const items = [...root.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])")].filter((n) => n.offsetParent !== null);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}
