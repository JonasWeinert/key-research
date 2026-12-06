// What the File pages share: recent documents, file-type filters, saving and the page frame.
import { useState, type ReactNode } from "react";
import type { EditorController } from "../state/editor";
import { registeredUiCommands } from "../state/editor";
import { engine, errorText } from "../dialogs/b/kit";
import { flushCommentDrafts } from "../panes/comments";

// ── recent documents (Key has no recent API for DOCX yet: kept per viewer) ───────────────────

const RECENT_KEY = "key-docx.recent";
export const MAX_RECENT = 50;

export function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((p): p is string => typeof p === "string").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}
function writeRecent(list: string[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
  } catch {
    /* private window */
  }
}
export function addRecent(path: string) {
  writeRecent([path, ...readRecent().filter((p) => p !== path)]);
}
export function removeRecent(path: string) {
  writeRecent(readRecent().filter((p) => p !== path));
}
export function clearRecent() {
  writeRecent([]);
}

const PREFS_KEY = "key-docx.backstage";
export function readPref<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    return key in v ? (v[key] as T) : fallback;
  } catch {
    return fallback;
  }
}
export function writePref(key: string, value: unknown) {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}");
    v[key] = value;
    localStorage.setItem(PREFS_KEY, JSON.stringify(v));
  } catch {
    /* private window */
  }
}

export const fileName = (path: string) => path.split(/[\\/]/).pop() || path;
export const folderOf = (path: string) => {
  const parts = path.split(/[\\/]/);
  parts.pop();
  const dir = parts.join("/");
  const home = dir.match(/^\/Users\/[^/]+/)?.[0];
  return home ? "~" + dir.slice(home.length) : dir;
};
export const extOf = (path: string) => (path.match(/\.([^./\\]+)$/)?.[1] ?? "").toLowerCase();
export const stemOf = (title: string) => title.replace(/\.[^.]+$/, "") || "Document";

// ── file types ─────────────────────────────────────────────────────────

export const OPEN_FILTERS = [
  { name: "Documents", extensions: ["docx", "docm", "dotx", "dotm", "doc", "odt", "ott", "fodt", "rtf", "xml", "html", "htm", "md", "txt"] },
  { name: "Word documents", extensions: ["docx", "docm", "doc"] },
  { name: "Word templates", extensions: ["dotx", "dotm"] },
  { name: "OpenDocument text", extensions: ["odt", "ott", "fodt"] },
  { name: "All files", extensions: ["*"] },
];

/** Save As types: label, extension. */
export const SAVE_TYPES: [string, string][] = [
  ["Word Document (*.docx)", "docx"],
  ["Word Macro-Enabled Document (*.docm)", "docm"],
  ["Word Template (*.dotx)", "dotx"],
  ["OpenDocument Text (*.odt)", "odt"],
  ["Rich Text Format (*.rtf)", "rtf"],
];

/** Export formats (egui print_page EXPORT_FORMATS): label, format id. */
export const EXPORT_WORD_2003 = "wordml2003";
export const EXPORT_FORMATS: { label: string; detail: string; format: string }[] = [
  { label: "PDF", detail: "Fixed layout, for sharing and printing", format: "pdf" },
  { label: "Word Document", detail: ".docx", format: "docx" },
  { label: "Word XML Document", detail: ".xml, a single file", format: "xml" },
  { label: "Word 2003 XML Document", detail: ".xml, for older Word", format: EXPORT_WORD_2003 },
  { label: "OpenDocument Text", detail: ".odt", format: "odt" },
  { label: "OpenDocument Text Template", detail: ".ott", format: "ott" },
  { label: "Flat OpenDocument Text", detail: ".fodt", format: "fodt" },
  { label: "Rich Text Format", detail: ".rtf", format: "rtf" },
  { label: "Web Page", detail: ".html", format: "html" },
  { label: "Markdown", detail: ".md", format: "md" },
  { label: "LaTeX", detail: ".tex", format: "tex" },
  { label: "Plain Text", detail: ".txt", format: "txt" },
  { label: "Page Image", detail: ".png, the current page", format: "png" },
];
export const exportExt = (format: string) => (format === EXPORT_WORD_2003 ? "xml" : format);

/** `name` with the extension `format` saves as (egui export_name). */
export function exportName(name: string, format: string): string {
  const want = exportExt(format);
  const ext = extOf(name);
  if (ext === want) return name;
  const docExts = ["doc", "htm", ...EXPORT_FORMATS.map((f) => exportExt(f.format))];
  if (ext && docExts.includes(ext)) return name.slice(0, -ext.length) + want;
  return `${name.replace(/\.$/, "")}.${want}`;
}

// ── saving ─────────────────────────────────────────────────────────────

export interface FileInfo {
  path?: string | null;
  dirty?: boolean;
  pages?: number;
  words?: number;
  paragraphs?: number;
  sections?: number;
  comments?: number;
  encrypted?: boolean;
  trackChanges?: boolean;
  properties?: Record<string, unknown>;
}

export async function fileInfo(editor: EditorController): Promise<FileInfo> {
  return (await engine<FileInfo>(editor, "file.info")) ?? {};
}

/** Saves the document to `path` (host `doc.save`, atomic), remembering it as recent. */
export async function saveTo(editor: EditorController, path: string, format?: string): Promise<void> {
  const { patch } = await editor.client.run("doc.save", { doc: editor.state.doc, path, format });
  editor.apply(patch);
  addRecent(path);
}

/** Asks where to save, then saves; false when cancelled. */
export async function saveAs(editor: EditorController, ext = "docx"): Promise<boolean> {
  await flushCommentDrafts(editor);
  const files = editor.host.files;
  if (!files) throw new Error("Saving needs Key's file dialogs.");
  const info = await fileInfo(editor).catch(() => ({}) as FileInfo);
  const base = info.path ? info.path.replace(/\.[^./\\]+$/, "") : stemOf(editor.state.title);
  const first = SAVE_TYPES.find(([, e]) => e === ext) ?? SAVE_TYPES[0];
  const filters = [first, ...SAVE_TYPES.filter((t) => t !== first)].map(([name, e]) => ({ name, extensions: [e] }));
  const path = await files.save({ defaultPath: `${base}.${ext}`, filters });
  if (!path) return false;
  const chosen = extOf(path);
  if (chosen === "dotx" || chosen === "dotm") {
    await engine(editor, "file.saveTemplate", { path });
    addRecent(path);
  } else {
    await saveTo(editor, path);
  }
  return true;
}

/** File › Save: to where it was opened, or Save As for a new document. False when cancelled. */
export async function saveDocument(editor: EditorController): Promise<boolean> {
  await flushCommentDrafts(editor);
  const info = await fileInfo(editor).catch(() => ({}) as FileInfo);
  if (!info.path) return saveAs(editor);
  const { patch } = await editor.client.run("doc.save", { doc: editor.state.doc });
  editor.apply(patch);
  addRecent(info.path);
  return true;
}

/** Runs a `ui.*` command when some part registered it; false otherwise. */
export async function runUi(editor: EditorController, id: string, params?: unknown): Promise<boolean> {
  if (!registeredUiCommands().includes(id)) return false;
  await editor.run(id, params);
  return true;
}
export const hasUi = (id: string) => registeredUiCommands().includes(id);

// ── page frame ─────────────────────────────────────────────────────────

export function Page({ title, children, wide, actions }: { title: string; children: ReactNode; wide?: boolean; actions?: ReactNode }) {
  return (
    <div className="kbs-page" data-wide={wide || undefined}>
      <header className="kbs-page-head">
        <h1>{title}</h1>
        {actions}
      </header>
      {children}
    </div>
  );
}

export function Heading({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="kbs-heading">
      <h2>{children}</h2>
      {aside}
    </div>
  );
}

export function ErrorLine({ error }: { error?: string | null }) {
  return error ? <div className="kbs-error" role="alert">{error}</div> : null;
}

/** A busy/error wrapper for async page actions. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = async (name: string, fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(name);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, setError, act };
}

/** The backstage draws the editor's icons (and the app's by name: home, folder, print, history…). */
export { InlineIcon as Icon } from "@key/office-kit/icons";
