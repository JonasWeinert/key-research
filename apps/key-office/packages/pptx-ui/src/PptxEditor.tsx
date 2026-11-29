// The presentation editor: opens the deck in the host, makes the PptxController and lays out
// PowerPoint's Normal view on the office kit's frame: the ribbon on top, the slide rail, the
// slide on its pasteboard with the notes under it, the pane columns either side, the status bar
// below; Slide Sorter and Reading View in its place; dialogs and the slide's context menu over
// them.
import { useEffect, useRef, useState } from "react";
import type { TileSurface } from "@key/office-kit/canvas/tiles";
import { DialogHost } from "@key/office-kit/dialogs/host";
import type { EngineClient } from "@key/office-kit/engine/client";
import type { DocInfo } from "@key/office-kit/engine/protocol";
import type { HostIntegration } from "@key/office-kit/host/integration";
import { PaneColumn } from "@key/office-kit/panes/column";
import { Ribbon } from "@key/office-kit/ribbon";
import { EditorContext } from "@key/office-kit/state/editor";
import "@key/office-kit/frame.css";
import { SlideView } from "./canvas/SlideView";
import { CitationLayer } from "@key/office-kit/citations";
import "./citations";
import "./dialogs";
import type { DeckPatch } from "./engine/deck";
import { NotesPane } from "./notes/NotesPane";
import "./panes";
import { releaseThumbs } from "./rail/thumbs";
import { ThumbnailRail } from "./rail/ThumbnailRail";
import { SlideMenus } from "./ribbon/menus";
import "./ribbon/spec";
import { StatusBar } from "./ribbon/StatusBar";
import { SlideSorter } from "./sorter/SlideSorter";
import "./state/commands";
import { PptxController, useDeck } from "./state/controller";
import "./pptx-editor.css";

/** What the editor opens: a file, bytes (named `*.pptx`), a new deck, a crash recovery copy, or a
 *  deck the host already has open (`attach`). */
export type PptxOpen = { path: string } | { bytes: Uint8Array; name: string } | { recovered: string } | { attach: number } | { new: true; theme?: string; template?: string };

export interface PptxEditorProps {
  client: EngineClient;
  host: HostIntegration;
  open: PptxOpen;
  onReady?(editor: PptxController): void;
  onError?(message: string): void;
  className?: string;
  /** How slide tiles reach the screen ("canvas", default, or "image"). */
  tiles?: TileSurface;
  /** The deck is put away (a background tab): its tiles go; the deck and the UI stay. */
  suspended?: boolean;
}

type Opened = DocInfo & { patch: DeckPatch };

const byteIds = new WeakMap<Uint8Array, number>();
let nextByteId = 1;
function openKey(open: PptxOpen): string {
  if ("path" in open) return `path:${open.path}`;
  if ("bytes" in open) {
    let id = byteIds.get(open.bytes);
    if (!id) byteIds.set(open.bytes, (id = nextByteId++));
    return `bytes:${id}:${open.name}`;
  }
  if ("recovered" in open) return `recovered:${open.recovered}`;
  if ("attach" in open) return `attach:${open.attach}`;
  return `new:${open.theme ?? ""}:${open.template ?? ""}`;
}

/** Requests that name no document go to the engine their `format` or file name says (DOCX otherwise). */
async function openDeck(client: EngineClient, open: PptxOpen): Promise<Opened> {
  const run = client.run.bind(client) as (command: string, args: unknown, binary?: Uint8Array) => Promise<unknown>;
  if ("path" in open) return (await run("doc.open", { path: open.path })) as Opened;
  if ("bytes" in open) return (await run("doc.openBytes", { name: /\.(pptx|potx|ppsx|pptm|ppt)$/i.test(open.name) ? open.name : `${open.name}.pptx` }, open.bytes)) as Opened;
  if ("recovered" in open) return (await run("doc.openRecovered", { id: open.recovered, format: "pptx" })) as Opened;
  if ("attach" in open) return (await run("doc.attach", { doc: open.attach })) as Opened;
  return (await run("doc.new", { format: "pptx", theme: open.theme, template: open.template })) as Opened;
}

export function PptxEditor({ client, host, open, onReady, onError, className, tiles, suspended }: PptxEditorProps) {
  const [editor, setEditor] = useState<PptxController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = openKey(open);
  const [current, setCurrent] = useState(open);
  useEffect(() => setCurrent(open), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const [callbacks] = useState(() => ({ onReady, onError }));
  callbacks.onReady = onReady;
  callbacks.onError = onError;

  useEffect(() => {
    let cancelled = false;
    let opened: PptxController | null = null;
    setError(null);
    (async () => {
      const [info, commands] = await Promise.all([openDeck(client, current), client.run("commands.list", { format: "pptx" }).catch(() => [])]);
      if (cancelled) {
        void client.run("doc.close", { doc: info.doc }).catch(() => {});
        return;
      }
      const ed = new PptxController(client, host, { doc: info.doc, title: info.title, pages: info.pages, patch: info.patch });
      ed.commandList = commands;
      opened = ed;
      setEditor(ed);
      host.onStatus?.({ dirty: info.patch.dirty, title: info.title });
      client
        .run("doc.state", { doc: info.doc })
        .then((p) => !cancelled && ed.apply(p))
        .catch(() => {});
      callbacks.onReady?.(ed);
    })().catch((e: unknown) => {
      if (cancelled) return;
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      callbacks.onError?.(message);
    });
    return () => {
      cancelled = true;
      if (opened) {
        const doc = opened.state.doc;
        releaseThumbs(opened);
        void client.run("doc.close", { doc }).catch(() => {});
      }
      setEditor(null);
    };
  }, [client, host, current]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <div className={`kdx-editor kdx-editor-error ${className ?? ""}`}>{`Couldn't open the presentation. ${error}`}</div>;
  if (!editor) return <div className={`kdx-editor kdx-editor-loading ${className ?? ""}`} aria-busy="true" />;
  return <DeckShell key={editor.state.doc} editor={editor} className={className} tiles={tiles} suspended={suspended} onReplace={setCurrent} />;
}

function DeckShell({ editor, className, tiles, suspended, onReplace }: { editor: PptxController; className?: string; tiles?: TileSurface; suspended?: boolean; onReplace(open: PptxOpen): void }) {
  const mode = useDeck((_d, c) => c.mode, editor);
  const notes = useDeck((_d, c) => c.notes, editor);
  const [closed, setClosed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // Leaving full screen (Esc) ends the show.
  useEffect(() => {
    const off = () => {
      if (!document.fullscreenElement && editor.chrome.mode === "reading") editor.setChrome({ mode: "normal" });
    };
    document.addEventListener("fullscreenchange", off);
    return () => document.removeEventListener("fullscreenchange", off);
  }, [editor]);

  // Engine requests the UI handles itself.
  useEffect(
    () =>
      editor.onUiRequest((r) => {
        if (r.kind === "message" || r.kind === "notify") {
          editor.host.notify?.(String(r.text ?? r.message ?? ""), (r.level as "info" | "warning" | "error") ?? "info");
          return true;
        }
        if ((r.kind === "openLink" || r.kind === "link" || r.kind === "openUrl") && typeof (r.href ?? r.url) === "string") {
          editor.host.openLink?.(String(r.href ?? r.url));
          return true;
        }
        if (r.kind === "citation" && typeof r.href === "string") {
          editor.host.openLink?.(r.href);
          return true;
        }
        // Slide Show: the host's show window (Key: full screen on the chosen display, with the
        // presenter view); without one, Reading View at the slide, full screen.
        if (r.kind === "startShow") {
          const from = typeof r.from === "number" ? r.from : editor.deck.current;
          if (editor.host.present) {
            editor.host.present({ doc: editor.state.doc, from, ...(r.rehearse ? { rehearse: true } : {}) });
            return true;
          }
          void editor.goTo(from).then(() => {
            editor.setChrome({ mode: "reading" });
            void root.current?.requestFullscreen?.().catch(() => {});
          });
          return true;
        }
        if (r.kind === "pane" && typeof r.id === "string") {
          editor.togglePane(r.id, true);
          return true;
        }
        if (r.kind === "openDocument" && typeof r.doc === "number") {
          if (editor.host.openDocument) editor.host.openDocument({ doc: r.doc, title: typeof r.title === "string" ? r.title : undefined });
          else onReplace({ attach: r.doc });
          return true;
        }
        return false;
      }),
    [editor, onReplace],
  );
  useEffect(() => editor.client.onEvent((e) => void (e.event === "doc.closed" && e.doc === editor.state.doc && setClosed(true))), [editor]);
  // Page Up / Page Down move between slides; in Reading View the arrows, Space and Esc too.
  useEffect(
    () =>
      editor.onKey((e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return false;
        const m = editor.chrome.mode;
        const next = e.key === "PageDown" || (m === "reading" && (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === " " || e.key === "Enter"));
        const prev = e.key === "PageUp" || (m === "reading" && (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "Backspace"));
        if (next || prev) {
          void editor.goTo(editor.deck.current + (next ? 1 : -1));
          return true;
        }
        if (m === "reading" && e.key === "Escape") {
          void editor.run("view.normal");
          return true;
        }
        return false;
      }),
    [editor],
  );
  useEffect(() => {
    if (mode !== "sorter") requestAnimationFrame(() => editor.focus());
  }, [editor, mode]);

  return (
    <EditorContext.Provider value={editor}>
      <div ref={root} className={`kdx-editor kpx-editor key-ui-root ${className ?? ""}`} data-mode={mode}>
        <div className="kdx-editor-body">
          {mode !== "reading" && <PaneColumn side="left" editor={editor} />}
          <div className="kdx-editor-center">
            {mode !== "reading" && (
              <div className="kdx-editor-ribbon">
                <Ribbon />
              </div>
            )}
            <div className="kpx-workspace">
              {mode === "normal" && <ThumbnailRail editor={editor} />}
              <div className="kpx-stage">
                {mode === "sorter" && <SlideSorter editor={editor} />}
                <div className="kdx-editor-document kpx-document" hidden={mode === "sorter"}>
                  <SlideView editor={editor} className="kdx-editor-canvas" tiles={tiles} suspended={suspended} />
                  {closed && <div className="kdx-editor-closed">This presentation was closed.</div>}
                  <CitationLayer />
                </div>
                {mode === "normal" && notes && <NotesPane editor={editor} />}
              </div>
            </div>
          </div>
          {mode !== "reading" && <PaneColumn side="right" editor={editor} />}
        </div>
        <div className="kdx-editor-status">
          <StatusBar />
        </div>
        <SlideMenus editor={editor} />
        <DialogHost editor={editor} />
      </div>
    </EditorContext.Provider>
  );
}
