// Files in linked folders as items (`key://file/<id>`): what they are called and where they
// live, and how they open — PDFs in the reader, detected text in the source editor,
// and binary files in a preview. The folders themselves are listed by LinkedFolders.
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { isDocumentFile, notesEditing, openDocumentFile } from "./others";
import type { ItemInfo } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { bridge, type Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { ItemLink } from "../../../apps/key-office/apps/key/src/renderer/item-link";
import "./actions";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";

export interface LinkedFolder {
  id: string;
  path: string;
  name: string;
  tracked: boolean;
  indexed: boolean;
  missing: boolean;
  scannedAt?: number;
  files: number;
  indexedFiles: number;
  pendingFiles: number;
}

export interface LinkedFile {
  /** Empty for a file of an untracked folder until it is opened or linked. */
  id: string;
  folderId: string;
  /** Relative to the folder. */
  path: string;
  name: string;
  absPath: string;
  size: number;
  mtime: number;
  /** markdown | text | pdf | document | other */
  kind: string;
  missing: boolean;
  indexed: boolean;
  indexError?: string;
  sourceId?: string;
}

export interface LinkedEntries {
  dirs: { path: string; name: string }[];
  files: LinkedFile[];
  truncated: boolean;
}

export const linkedFolders = (workspaceId: string) => libraryAction("library.folder.list", { workspaceId });
export const linkedEntries = (workspaceId: string, folderId: string, dir = "") => libraryAction("library.folder.entries", { workspaceId, folderId, dir });
export const linkedFile = (workspaceId: string, id: string) => libraryAction("library.file.get", { workspaceId, id });

/** A file's id, giving it one first when its folder is not tracked. */
export async function ensureFileId(workspaceId: string, file: LinkedFile) {
  if (file.id) return file;
  return libraryAction("library.file.at", { workspaceId, folderId: file.folderId, path: file.path });
}

const IMAGE = /\.(png|jpe?g|gif|webp|heic|tiff?|bmp|svg)$/i;
/** markdown | text | pdf | image | other: what the file shows as. */
export const fileShowsAs = (file: Pick<LinkedFile, "kind" | "name">) => (file.kind === "other" && IMAGE.test(file.name) ? "image" : file.kind);

const KIND_LABEL: Record<string, string> = { markdown: "Markdown", text: "Text file", pdf: "PDF", document: "Document", image: "Image", other: "File" };

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

export async function describeLinkedFile(workspaceId: string, item: ItemLink): Promise<ItemInfo | undefined> {
  const file = await linkedFile(workspaceId, item.id);
  if (!file) return undefined;
  const folders = await linkedFolders(workspaceId).catch(() => []);
  const folder = folders.find((f) => f.id === file.folderId);
  const shows = fileShowsAs(file);
  const dir = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "";
  let body: string | undefined;
  if (shows === "markdown" && !file.missing && file.size < 256 * 1024)
    body = await libraryAction("library.file.read", { workspaceId, id: file.id })
      .then((r) => r.text)
      .catch(() => undefined);
  return {
    item,
    title: file.name,
    kindLabel: KIND_LABEL[shows] ?? "File",
    icon: shows === "markdown" ? "note" : shows === "image" ? "image" : shows === "pdf" ? "filePdf" : shows === "text" || shows === "document" ? "doc" : "file",
    subtitle: [[folder?.name, dir].filter(Boolean).join("/"), formatSize(file.size)].filter(Boolean).join(" · "),
    body,
    file: { path: file.absPath, kind: shows, folder: folder?.name ?? "", missing: file.missing || !!folder?.missing },
    exists: !file.missing,
  };
}

/** PDFs open in the reader (as a source that points at the file in place); others in a file pane.
 *  A document opens in the editor at `place` (a heading of it, a passage a search found). */
export async function openLinkedFile(invoke: Invoke, workspaceId: string, id: string, title?: string, where: Record<string, unknown> = {}, place: { anchor?: string; text?: string } = {}) {
  const file = await linkedFile(workspaceId, id);
  if (!file) return;
  void libraryAction("library.file.prioritize", { workspaceId, id }).catch(() => {});
  if (file.kind === "pdf" && !file.missing) {
    try {
      const source = await libraryAction("library.file.openPdf", { workspaceId, id });
      const notes = notesEditing();
      if (notes) return notes.noteSources(invoke, workspaceId).onOpenSource(source.id);
    } catch {
      // Unreadable as a PDF: shown in the file pane with its preview instead.
    }
  }
  // Word, OpenDocument and RTF files open in the document editor, where they are.
  if (isDocumentFile(file.name) && !file.missing) return openDocumentFile(file.absPath, workspaceId, place);
  return shellUi.openContent({ section: "file", workspaceId, fileId: id, title: title || file.name, ...where });
}
