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

export function Icon({ name, size = 16 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

const ICONS = {
  back: <path d="M10 3L5 8l5 5" />,
  home: <path d="M2.5 7.5L8 3l5.5 4.5M4 6.5V13h3V9.5h2V13h3V6.5" />,
  new: <><path d="M4 2h5l3 3v9H4z" /><path d="M9 2v3h3M8 7.5v4M6 9.5h4" /></>,
  open: <path d="M2 4.5V12.5h10.5l1.5-5H4.5L3 12.5M2 4.5V3.5h4l1 1h5v3" />,
  info: <><circle cx="8" cy="8" r="6" /><path d="M8 7.2V11M8 5v.01" /></>,
  save: <><path d="M3 2.5h8l2 2v9H3z" /><path d="M5 2.5v3h5v-3M5 13.5v-4h6v4" /></>,
  saveAs: <><path d="M3 2.5h7l2 2V8M3 2.5v11h5" /><path d="M5 2.5v3h4v-3M9.5 13.5l4-4-1.5-1.5-4 4v1.5z" /></>,
  print: <><path d="M4.5 6V2.5h7V6M4.5 11H2.5V6h11v5h-2" /><path d="M4.5 9h7v4.5h-7z" /></>,
  export: <><path d="M8 10V2.5M5 5.5l3-3 3 3" /><path d="M3 9v4.5h10V9" /></>,
  close: <><path d="M4 2h5l3 3v9H4z" /><path d="M6.5 8.5l3 3M9.5 8.5l-3 3" /></>,
  options: <><circle cx="8" cy="8" r="2" /><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" /></>,
  doc: <><path d="M4 1.5h5.5l3 3v10H4z" /><path d="M9.5 1.5v3h3M6 8h4.5M6 10.5h4.5" /></>,
  search: <><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2L13.5 13.5" /></>,
  x: <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />,
  lock: <><rect x="3.5" y="7" width="9" height="6.5" rx="1.2" /><path d="M5.5 7V5a2.5 2.5 0 015 0v2" /></>,
  shield: <path d="M8 1.8l5 2v4c0 3-2.2 5.2-5 6.4-2.8-1.2-5-3.4-5-6.4v-4z" />,
  inspect: <><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2L13.5 13.5M5.5 7h3" /></>,
  history: <><path d="M2.5 8a5.5 5.5 0 105.5-5.5A5.6 5.6 0 003.5 5" /><path d="M2.5 2.5V5H5M8 5v3.2l2 1.3" /></>,
  recover: <><path d="M13.5 8A5.5 5.5 0 113 5" /><path d="M2.5 2v3.2h3.2" /></>,
  folder: <path d="M2 4V12.5h12V5.5H7.5L6 4z" />,
  check: <path d="M3.5 8.5l3 3 6-7" />,
  warn: <><path d="M8 2l6.2 11H1.8z" /><path d="M8 6.5v3M8 11.3v.01" /></>,
  pencil: <path d="M10.5 2.5l3 3-8 8H2.5v-3z" />,
} as const;
