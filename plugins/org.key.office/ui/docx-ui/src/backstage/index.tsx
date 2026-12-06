// File backstage (egui backstage.rs): a full-window page over the ribbon and the document, with
// the page rail on the left. DocxEditor owns whether it shows (`ui.backstage`) and renders it.
import "./backstage.css";
import "@key/office-kit/dialogs/form.css";
import { useEffect, useRef, useState } from "react";
import { useEditor, useEditorState } from "../state/editor";
import { engine, errorText } from "../dialogs/b/kit";
import { HomePage, NewPage, OpenPage, type FilePageProps } from "./home";
import { InfoPage } from "./info";
import { OptionsPage } from "./options";
import { PrintPage } from "./print";
import { ExportPage, SaveAsPage, SaveChangesPrompt, type SaveChoice } from "./save";
import { addRecent, fileInfo, hasUi, Icon, saveDocument } from "./shared";

export { SaveChangesPrompt, type SaveChoice } from "./save";
export { fileByHost } from "./host-file";
export { saveDocument, saveAs, readRecent, addRecent } from "./shared";

export interface BackstageProps {
  open: boolean;
  onClose: () => void;
  /** home, new, open, info, save, saveAs, print, export, options (recover shows Info). */
  page?: string;
  /** Extra `ui.backstage` params; Options takes `pane`. */
  params?: Record<string, unknown>;
}

const PAGES: [string, string, Parameters<typeof Icon>[0]["name"]][] = [
  ["home", "Home", "home"],
  ["new", "New", "blankPage"],
  ["open", "Open", "openFile"],
  ["-", "", "home"],
  ["info", "Info", "info"],
  ["save", "Save", "save"],
  ["saveAs", "Save As", "saveAs"],
  ["print", "Print", "print"],
  ["export", "Export", "export"],
  ["close", "Close", "closeDocument"],
  ["-", "", "home"],
  ["options", "Options", "gear"],
];
const PAGE_IDS = new Set(["home", "new", "open", "info", "saveAs", "print", "export", "options"]);
const normalize = (p?: string) => (p === "recover" ? "info" : p && PAGE_IDS.has(p) ? p : "home");

export function Backstage({ open, onClose, page, params }: BackstageProps) {
  return (
    <>
      <FileRequests />
      {open && <BackstageView onClose={onClose} page={page} params={params} />}
    </>
  );
}

/** Engine requests that open a File page (`{open: "print" | "options" | "saveAs" | "openFile" | "exportPdf" | "exportPng"}`). */
const FILE_PAGES: Record<string, string> = { print: "print", options: "options", saveAs: "saveAs", openFile: "open", exportPdf: "export", exportPng: "export" };
function FileRequests() {
  const editor = useEditor();
  useEffect(
    () =>
      editor.onUiRequest((r) => {
        const name = r.kind === "dialog" ? r.id : r.open;
        if (typeof name !== "string" || !FILE_PAGES[name]) return false;
        const { kind: _kind, id: _id, open: _open, ...rest } = r;
        void editor.run("ui.backstage", { ...rest, open: true, page: FILE_PAGES[name] });
        return true;
      }),
    [editor],
  );
  return null;
}

function BackstageView({ onClose, page, params }: Omit<BackstageProps, "open">) {
  const editor = useEditor();
  const title = useEditorState((s) => s.title);
  const [current, setCurrent] = useState(() => normalize(page));
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<{ action: string; resolve: (go: boolean) => void } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => setCurrent(normalize(page)), [page]);
  useEffect(() => {
    root.current?.focus();
    fileInfo(editor)
      .then((i) => i.path && addRecent(i.path))
      .catch(() => {});
  }, [editor]);
  useEffect(() => setError(null), [current]);

  /** Resolves true when the document may go (saved, discarded or clean). */
  const mayLeave = (action: string): Promise<boolean> =>
    editor.state.dirty ? new Promise((resolve) => setPrompt({ action, resolve })) : Promise.resolve(true);
  const answer = (choice: SaveChoice) => {
    prompt?.resolve(choice !== "cancelled");
    setPrompt(null);
  };
  const opensTabs = typeof (editor.host as { openDocument?: unknown }).openDocument === "function";
  // The host manages files: only the page it let the editor show, without the others.
  const single = !!editor.host.file;

  const openPath = async (path: string) => {
    if (!opensTabs && !(await mayLeave("opening another document"))) return;
    try {
      setError(null);
      if (hasUi("ui.openDocument")) await editor.run("ui.openDocument", { path });
      else {
        await engine(editor, "file.open", { path });
        onClose();
      }
      addRecent(path);
    } catch (e) {
      setError(errorText(e));
    }
  };
  const newDocument = async (template?: string) => {
    if (!opensTabs && !(await mayLeave("making a new document"))) return;
    try {
      setError(null);
      const fromFile = !!template && /[\\/]|\.dot[xm]$/i.test(template);
      if (hasUi("ui.newDocument")) await editor.run("ui.newDocument", fromFile ? { template, path: template } : { template });
      else {
        await engine(editor, fromFile ? "file.newFromTemplate" : "file.new", fromFile ? { path: template } : { template });
        onClose();
      }
    } catch (e) {
      setError(errorText(e));
    }
  };
  const go = async (id: string) => {
    setError(null);
    if (id === "save") {
      try {
        const info = await fileInfo(editor);
        if (!info.path) return setCurrent("saveAs");
        if (await saveDocument(editor)) onClose();
      } catch (e) {
        setCurrent("saveAs");
        setError(errorText(e));
      }
      return;
    }
    if (id === "close") {
      if (!(await mayLeave("closing it"))) return;
      try {
        if (hasUi("ui.closeDocument")) await editor.run("ui.closeDocument", {});
        else await engine(editor, "file.closeDocument", { force: true });
        onClose();
      } catch (e) {
        setError(errorText(e));
      }
      return;
    }
    setCurrent(id);
  };

  const props: FilePageProps = { editor, go: (p) => void go(p), openPath, newDocument, error };
  let body;
  switch (current) {
    case "new":
      body = <NewPage {...props} />;
      break;
    case "open":
      body = <OpenPage {...props} />;
      break;
    case "info":
      body = <InfoPage editor={editor} leave={onClose} />;
      break;
    case "saveAs":
      body = <SaveAsPage editor={editor} leave={onClose} />;
      break;
    case "print":
      body = <PrintPage editor={editor} leave={onClose} />;
      break;
    case "export":
      body = <ExportPage editor={editor} />;
      break;
    case "options":
      body = <OptionsPage editor={editor} pane={typeof params?.pane === "string" ? params.pane : undefined} leave={onClose} />;
      break;
    default:
      body = <HomePage {...props} />;
  }
  return (
    <div
      ref={root}
      className="kbs key-ui-root"
      role="dialog"
      aria-modal="true"
      aria-label="File"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !prompt) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <nav className="kbs-rail" aria-label="File">
        <button type="button" className="kbs-back" onClick={onClose} title="Back to the document (Esc)">
          <Icon name="chevronLeft" size={14} /> Back
        </button>
        {!single && <div className="kbs-rail-title">File</div>}
        {PAGES.filter(([id]) => !single || id === current).map(([id, label, icon], i) =>
          id === "-" ? (
            <div key={`sep${i}`} className="kbs-rail-sep" />
          ) : (
            <button key={id} type="button" className="kbs-nav" aria-current={current === id ? "page" : undefined} onClick={() => void go(id)}>
              <Icon name={icon} />
              {label}
            </button>
          ),
        )}
        <div className="kbs-rail-foot" title={title}>{title}</div>
      </nav>
      <main className="kbs-main" data-fill={current === "print" || undefined}>
        {body}
      </main>
      {prompt && <SaveChangesPrompt editor={editor} action={prompt.action} onDone={answer} />}
    </div>
  );
}
