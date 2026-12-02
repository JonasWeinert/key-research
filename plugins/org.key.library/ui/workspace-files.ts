// Documents brought into the workspace from Finder: dropped on the sidebar (a folder, a linked
// folder or one of its folders) or the window, or pasted after a Copy in Finder. Main copies them
// in (main/workspace-drop.ts: the Documents folder unless a linked folder was the target, Finder's
// "Report 2.docx" for a clash, listed and indexed at once) and opens a single one. A file Key
// already tracks (in a linked folder, a library source's file, Zotero's storage) is asked about
// first in a sheet (TrackedFileSheet): copy it, or keep it where it is and open the original.
// The answer can be remembered; the toast after a remembered answer offers to ask again.
import { isDocumentFile } from "../../../apps/key-office/apps/key/src/renderer/open-file";
import { describeCount, toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { hasExternalDrop, importDrop, inboxCollection, sourceItem } from "./item-links";
import { bridge, type Invoke, type Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";

/** Where Key already tracks a dropped file (main/workspace-drop.ts). */
export interface TrackedPlace {
  kind: "linked" | "library" | "zotero";
  label: string;
  folderId?: string;
  sourceId?: string;
}
export interface AddedFile {
  from: string;
  path: string;
  name: string;
  copied: boolean;
  fileId?: string;
  place?: TrackedPlace;
}
export interface AddFilesResult {
  ask?: { path: string; name: string; place: TrackedPlace }[];
  added: AddedFile[];
  unsupported: string[];
  failed: { path: string; error: string }[];
  folder?: { id: string; name: string; dir: string };
}
/** A linked folder (none: the workspace's Documents folder) and a folder inside it. */
export interface FileTarget {
  folderId?: string;
  dir?: string;
  /** What the sheet and toasts call it ("Documents", "Drafts"). */
  label?: string;
}
export type TrackedChoice = "copy" | "keep";

/** The files of a drop from Finder (read at once: the data is gone after the event). */
export function droppedFilePaths(data: DataTransfer | null): string[] {
  if (!data?.files?.length) return [];
  return [...data.files].map((file) => bridge().pathForFile(file)).filter(Boolean);
}
/** A drag from Finder that carries files (types only: the paths are readable at the drop). */
export const dragHasFiles = (data: DataTransfer | null) => !!data && data.types.includes("Files") && !data.types.some((t) => t.startsWith("application/x-key"));
export const documentPaths = (paths: string[]) => paths.filter(isDocumentFile);

export { dragPassedOn, onDragEnded } from "../../../apps/key-office/apps/key/src/renderer/drag-tracking";

const REMEMBER_KEY = "key.files.tracked-drop";
export function rememberedChoice(): TrackedChoice | undefined {
  try {
    const value = localStorage.getItem(REMEMBER_KEY);
    return value === "copy" || value === "keep" ? value : undefined;
  } catch {
    return undefined;
  }
}
export function rememberChoice(choice: TrackedChoice | undefined) {
  try {
    if (choice) localStorage.setItem(REMEMBER_KEY, choice);
    else localStorage.removeItem(REMEMBER_KEY);
  } catch {}
}

// The sheet asking about tracked files: one request at a time, answered through a promise.
export interface TrackedRequest {
  files: NonNullable<AddFilesResult["ask"]>;
  target: string;
  resolve: (answer: { choice: TrackedChoice; remember: boolean } | undefined) => void;
}
const askListeners = new Set<(request: TrackedRequest | undefined) => void>();
export function onTrackedRequest(listener: (request: TrackedRequest | undefined) => void) {
  askListeners.add(listener);
  return () => void askListeners.delete(listener);
}
function askTracked(files: TrackedRequest["files"], target: string): Promise<{ choice: TrackedChoice; remember: boolean } | undefined> {
  // No sheet in this window (a test page): nothing is done without an answer.
  if (!askListeners.size) return Promise.resolve(undefined);
  return new Promise((resolve) => askListeners.forEach((listener) => listener({ files, target, resolve })));
}

const quoted = (name: string) => `“${name}”`;
/** "Copied “Report.docx” into Documents", "Added 3 documents to Drafts" … */
export function addedMessage(result: AddFilesResult, target: string): string | undefined {
  const copied = result.added.filter((a) => a.copied);
  const kept = result.added.filter((a) => !a.copied);
  const parts: string[] = [];
  if (copied.length === 1) parts.push(`Copied ${quoted(copied[0].name)} into ${target}`);
  else if (copied.length) parts.push(`Copied ${copied.length} documents into ${target}`);
  if (kept.length === 1 && !copied.length) parts.push(`Opened ${quoted(kept[0].name)} where it is`);
  else if (kept.length) parts.push(`${kept.length} kept where they are`);
  if (result.failed.length) parts.push(`${result.failed.length === 1 ? quoted(result.failed[0].path.split("/").pop() ?? "") : `${result.failed.length} files`} couldn’t be copied`);
  return parts.length ? parts.join(" · ") : undefined;
}

/**
 * Copies the documents among `paths` into the workspace at `target` (asking about tracked ones)
 * and answers what became of them; undefined when the user cancelled the sheet. One document on
 * its own opens. `alwaysAsk` (⌥ held while dropping) asks even when an answer was remembered.
 */
export async function addDocuments(workspaceId: string, paths: string[], target: FileTarget = {}, options: { open?: boolean; tracked?: "ask" | TrackedChoice; alwaysAsk?: boolean; quiet?: boolean } = {}): Promise<AddFilesResult | undefined> {
  const documents = documentPaths(paths);
  if (!documents.length) return { added: [], unsupported: paths, failed: [] };
  const remembered = options.alwaysAsk ? undefined : rememberedChoice();
  const send = (tracked: "ask" | TrackedChoice) =>
    shellUi.addWorkspaceFiles<AddFilesResult>({ workspaceId, paths: documents, folderId: target.folderId, dir: target.dir, tracked, open: options.open });
  let result = await send(options.tracked ?? remembered ?? "ask");
  const label = target.label ?? result.folder?.name ?? "Documents";
  let usedRemembered = !options.tracked && !!remembered;
  if (result.ask) {
    const answer = await askTracked(result.ask, label);
    if (!answer) return undefined;
    if (answer.remember) rememberChoice(answer.choice);
    usedRemembered = false;
    result = await send(answer.choice);
  }
  const message = addedMessage(result, label);
  if (message && !options.quiet) {
    const tracked = result.added.some((a) => a.place);
    if (tracked && usedRemembered) toast(message, undefined, { label: "Ask next time", run: () => rememberChoice(undefined) });
    else toast(message);
  }
  return result;
}

/** The types a drag from Finder reports for documents (Chromium names a file's type from its
 *  extension; the paths themselves are only readable at the drop). */
const DOCUMENT_TYPES = /^application\/(vnd\.openxmlformats-officedocument\.(wordprocessingml|presentationml)\.|vnd\.ms-(word|powerpoint)|msword|vnd\.oasis\.opendocument\.text|rtf)|^text\/rtf/i;
/** Whether a drag from Finder carries documents: "all", "some" or "none". */
export function dragDocumentKind(data: DataTransfer | null): "all" | "some" | "none" {
  const files = [...(data?.items ?? [])].filter((item) => item.kind === "file");
  const documents = files.filter((item) => DOCUMENT_TYPES.test(item.type));
  // A file whose type the drag doesn't say may be a document: the drop finds out from its name.
  const unknown = files.filter((item) => !item.type).length;
  if (!files.length || (!documents.length && !unknown)) return "none";
  return documents.length === files.length ? "all" : "some";
}

/**
 * A drop from Finder: its documents are copied into the workspace at `target` (answered, for
 * placing them), everything else (other files, web links) goes to the library's Inbox as before.
 * Reads the drop at once, so call it from the drop handler itself.
 */
export function dropFiles(invoke: Invoke, workspaceId: string, data: DataTransfer, target: FileTarget = {}, options: { alwaysAsk?: boolean } = {}): Promise<AddFilesResult | undefined> {
  const paths = droppedFilePaths(data);
  const documents = documentPaths(paths);
  const rest = paths.filter((p) => !documents.includes(p));
  const inbox = !documents.length
    ? importDrop(invoke, workspaceId, data, () => inboxCollection(invoke, workspaceId))
    : rest.length
      ? inboxCollection(invoke, workspaceId).then(async (collection) => {
          const sources = (await shellUi.importPaths(workspaceId, rest, collection)) as Source[];
          if (sources.length) libraryChanged();
          return sources.map(sourceItem);
        })
      : Promise.resolve([]);
  void inbox.then((items) => items.length && toast(`Added ${describeCount(items)} to the Inbox`)).catch((e) => toast(String(e).replace(/^Error: /, "")));
  if (!documents.length) return Promise.resolve({ added: [], unsupported: rest, failed: [] });
  return addDocuments(workspaceId, documents, target, { alwaysAsk: options.alwaysAsk }).catch((e) => {
    toast(String(e).replace(/^Error: /, ""));
    return undefined;
  });
}

/** What a drop on the window (where nothing else takes it) does with this drag: Word,
 *  OpenDocument, RTF and PowerPoint files go to the Documents folder, anything else from outside
 *  the app (files, web links) to the Inbox. */
export function windowDropKind(data: DataTransfer | null): "documents" | "inbox" | false {
  if (!hasExternalDrop(data)) return false;
  return dragDocumentKind(data) === "all" ? "documents" : "inbox";
}
