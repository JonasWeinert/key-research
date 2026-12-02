// Documents brought into a workspace from outside Key: dropped from Finder on the sidebar or
// the window, or pasted after a Copy in Finder. A Word, OpenDocument, RTF or PowerPoint file
// is copied into the workspace (its Documents folder, or the linked folder and subfolder it was
// dropped on), named the way Finder names a copy that would clash ("Report 2.docx"), synced into
// that folder's listing at once (so it is indexed and linkable) and answered with its linked
// file id. Other files are left to the caller (the library's Inbox, as before).
//
// A file Key already tracks — inside one of the workspace's linked folders, a library source's
// file, or in Zotero's storage — is not copied without asking: with `tracked: "ask"` nothing is
// done and the files are answered for the renderer's sheet (copy them, or keep them where they
// are and open the tracked original). A file already in the target folder is not copied again.
import { constants } from "node:fs";
import { copyFile, readdir, readFile, realpath, rename, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { isDocumentPath } from "../../../apps/key-office/apps/key/src/shared/document-kinds";

type Invoke = <T = unknown>(command: string, args: Record<string, unknown>, workspaceId: string) => Promise<T>;
interface Folder {
  id: string;
  path: string;
  name: string;
  builtin?: boolean;
}

/** Where Key keeps track of a file already. */
export interface TrackedPlace {
  kind: "linked" | "library" | "zotero";
  /** "Documents", a linked folder's name, a source's title, "Zotero". */
  label: string;
  folderId?: string;
  sourceId?: string;
}
export type TrackedChoice = "ask" | "copy" | "keep";
export interface AddFilesRequest {
  workspaceId: string;
  paths: string[];
  /** A linked folder (default: the workspace's Documents folder) and a folder inside it. */
  folderId?: string;
  dir?: string;
  tracked?: TrackedChoice;
}
export interface AddedFile {
  from: string;
  /** Where the file is now (the copy, or the tracked original). */
  path: string;
  name: string;
  copied: boolean;
  fileId?: string;
  place?: TrackedPlace;
}
export interface AddFilesResult {
  /** Tracked files to ask about (`tracked: "ask"`): nothing was done. */
  ask?: { path: string; name: string; place: TrackedPlace }[];
  added: AddedFile[];
  /** Not a document Key opens: for the caller's usual handling. */
  unsupported: string[];
  failed: { path: string; error: string }[];
  /** The folder copies went to. */
  folder?: { id: string; name: string; dir: string };
}

/** Splits a file name into stem and extension the way Finder does (".docx", not ".tar.gz"). */
export function splitName(name: string): [string, string] {
  const ext = extname(name);
  return ext && ext !== name ? [name.slice(0, -ext.length), ext] : [name, ""];
}

/** The name Finder gives a copy that would clash: "Report.docx", then "Report 2.docx",
 *  "Report 3.docx" … ("Report 2.docx" itself goes on to "Report 3.docx"). */
export function finderCopyName(name: string, taken: (candidate: string) => boolean): string {
  if (!taken(name)) return name;
  const [stem, ext] = splitName(name);
  const numbered = /^(.*\S) (\d+)$/.exec(stem);
  const base = numbered ? numbered[1] : stem;
  let n = numbered ? Math.max(2, Number(numbered[2]) + 1) : 2;
  while (taken(`${base} ${n}${ext}`)) n++;
  return `${base} ${n}${ext}`;
}

/** True when `path` is `dir` or inside it (both already resolved). */
export const isInside = (path: string, dir: string) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

/** A relative folder inside a linked folder, never outside it ("" for its top). */
export function safeDir(dir: string | undefined): string | undefined {
  const clean = (dir ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!clean) return "";
  return clean.split("/").some((part) => part === ".." || part === "." || !part) ? undefined : clean;
}

/** Zotero's data folder (where `storage/` keeps its attachments): KEY_ZOTERO_DATA_DIR, the
 *  `extensions.zotero.dataDir` pref of a Zotero profile, else ~/Zotero (as key-zotero finds it). */
export async function zoteroDataDir(env: NodeJS.ProcessEnv = process.env, home = homedir()): Promise<string | undefined> {
  if (env.KEY_ZOTERO_DATA_DIR) return env.KEY_ZOTERO_DATA_DIR;
  const profiles = env.KEY_ZOTERO_PROFILE_ROOT ? join(env.KEY_ZOTERO_PROFILE_ROOT, "Profiles") : join(home, "Library/Application Support/Zotero/Profiles");
  for (const entry of await readdir(profiles).catch(() => [] as string[])) {
    const prefs = await readFile(join(profiles, entry, "prefs.js"), "utf8").catch(() => "");
    const match = /^user_pref\("extensions\.zotero\.dataDir", "(.*)"\);$/m.exec(prefs);
    if (match) return match[1].replace(/\\\\/g, "\\");
  }
  return join(home, "Zotero");
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );
const real = (path: string) => realpath(path).catch(() => resolve(path));

export interface WorkspaceDropDeps {
  invoke: Invoke;
  /** Zotero's data folder, when there is one (tests pass their own). */
  zoteroDir?: () => Promise<string | undefined>;
}

/** Where Key already tracks a file: the innermost linked folder that holds it, a library
 *  source whose file it is, or Zotero's storage. */
export async function trackedPlace(deps: WorkspaceDropDeps, workspaceId: string, path: string, folders: Folder[]): Promise<TrackedPlace | undefined> {
  const holders = (await Promise.all(folders.map(async (f) => ({ folder: f, root: await real(f.path) })))).filter(({ root }) => isInside(path, root));
  const folder = holders.sort((a, b) => b.root.length - a.root.length)[0]?.folder;
  if (folder) return { kind: "linked", label: folder.name, folderId: folder.id };
  const source = await deps.invoke<{ id?: string; title?: string } | null>("store_document_source", { path }, workspaceId).catch(() => null);
  if (source?.id) return { kind: "library", label: source.title || "your library", sourceId: source.id };
  const zotero = await (deps.zoteroDir ?? zoteroDataDir)();
  if (zotero && isInside(path, join(await real(zotero), "storage"))) return { kind: "zotero", label: "Zotero" };
  return undefined;
}

/** Copies documents into the workspace (or, for tracked files, asks or keeps them). */
export async function addFilesToWorkspace(deps: WorkspaceDropDeps, request: AddFilesRequest): Promise<AddFilesResult> {
  const { invoke } = deps;
  const { workspaceId } = request;
  const result: AddFilesResult = { added: [], unsupported: [], failed: [] };
  const documents = request.paths.filter((p) => isDocumentPath(p));
  result.unsupported = request.paths.filter((p) => !isDocumentPath(p));
  if (!documents.length) return result;

  // The linked folders are org.key.files' (none while it is off); the Documents folder is the library's.
  const folders = await invoke<Folder[]>("store_linked_folders", {}, workspaceId).catch(() => [] as Folder[]);
  const target = request.folderId ? folders.find((f) => f.id === request.folderId) : await invoke<Folder>("store_documents_folder", {}, workspaceId);
  if (!target) throw Error("That folder is no longer linked to the workspace");
  const dir = safeDir(request.dir);
  if (dir === undefined) throw Error("Key can only copy into a folder inside the linked folder");
  const targetDir = join(await real(target.path), dir);
  result.folder = { id: target.id, name: target.name, dir };

  const plan: { from: string; name: string; place?: TrackedPlace; here: boolean }[] = [];
  for (const path of documents) {
    const from = await real(path);
    if (!(await exists(from))) {
      result.failed.push({ path, error: `${basename(path)} is no longer there` });
      continue;
    }
    const here = dirname(from) === targetDir;
    plan.push({ from, name: basename(from), here, place: here ? undefined : await trackedPlace(deps, workspaceId, from, folders) });
  }
  const tracked = plan.filter((p) => p.place);
  if (tracked.length && (request.tracked ?? "ask") === "ask") return { ...result, ask: tracked.map((p) => ({ path: p.from, name: p.name, place: p.place! })) };

  const fileId = async (path: string) => (await invoke<{ id?: string } | null>("store_document_file", { path }, workspaceId).catch(() => null))?.id || undefined;
  const copied: string[] = [];
  for (const item of plan) {
    if (item.here || (item.place && request.tracked === "keep")) {
      result.added.push({ from: item.from, path: item.from, name: item.name, copied: false, place: item.place });
      continue;
    }
    try {
      const names = new Set(await readdir(targetDir).catch(() => [] as string[]));
      const name = finderCopyName(item.name, (n) => names.has(n));
      const to = join(targetDir, name);
      // COPYFILE_EXCL: never over a file that appeared meanwhile.
      await copyFile(item.from, to, constants.COPYFILE_EXCL);
      copied.push(to);
      result.added.push({ from: item.from, path: to, name, copied: true, place: item.place });
    } catch (e) {
      result.failed.push({ path: item.from, error: e instanceof Error ? e.message : String(e) });
    }
  }
  // Listed (and queued for indexing) now rather than when the folder's watcher reports it.
  if (copied.length) {
    const root = await real(target.path);
    await invoke("store_document_listed", { folderId: target.id, paths: copied.map((p) => relative(root, p).split(sep).join("/")) }, workspaceId).catch(() => undefined);
  }
  for (const added of result.added) added.fileId = await fileId(added.path);
  return result;
}

/** Files given to Key before it can show them (macOS sends `open-file` before `ready` on a
 *  cold start): kept in order until `ready()`, then each goes to `open`; later ones go at once. */
export class OpenFileQueue {
  private pending: string[] | undefined = [];
  constructor(private readonly open: (path: string) => void) {}
  add(path: string) {
    if (this.pending) this.pending.push(path);
    else this.open(path);
  }
  ready() {
    const waiting = this.pending ?? [];
    this.pending = undefined;
    for (const path of waiting) this.open(path);
  }
}

const unescapeXml = (text: string) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The files on the clipboard after a Copy in Finder: the `NSFilenamesPboardType` property
 *  list (every file), else a `public.file-url` (one). */
export function clipboardFilePaths(filenames: string, fileUrl: string): string[] {
  const listed = [...filenames.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => unescapeXml(m[1])).filter((p) => p.startsWith("/"));
  if (listed.length) return listed;
  if (/^file:\/\//.test(fileUrl.trim())) {
    try {
      return [decodeURIComponent(new URL(fileUrl.trim()).pathname)];
    } catch {}
  }
  return [];
}

/** The `NSFilenamesPboardType` property list for files, so Finder can paste them. */
export function filePathsPlist(paths: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><array>${paths.map((p) => `<string>${escapeXml(p)}</string>`).join("")}</array></plist>\n`;
}

/** Finder's Duplicate: "Report copy.docx", then "Report copy 2.docx" … */
export function finderDuplicateName(name: string, taken: (candidate: string) => boolean): string {
  const [stem, ext] = splitName(name);
  const first = `${stem} copy${ext}`;
  if (!taken(first)) return first;
  let n = 2;
  while (taken(`${stem} copy ${n}${ext}`)) n++;
  return `${stem} copy ${n}${ext}`;
}

/** Why a file name can't be used (empty, a path, too long), or undefined when it can. */
export function fileNameProblem(name: string): string | undefined {
  const clean = name.trim();
  if (!clean) return "A name can’t be empty";
  if (/[/:\u0000-\u001f]/.test(clean)) return "A name can’t contain “/” or “:”";
  if (clean === "." || clean === "..") return "That name is reserved";
  if (Buffer.byteLength(clean) > 255) return "That name is too long";
  return undefined;
}

/** Renames a file in its folder (never over another one); a linked file keeps its id. */
export async function renameFile(invoke: Invoke, workspaceId: string, path: string, name: string): Promise<string> {
  const problem = fileNameProblem(name);
  if (problem) throw Error(problem);
  const from = await real(path);
  const to = join(dirname(from), name.trim());
  if (to === from) return from;
  // A different case of the same name is the same file on macOS: that rename is allowed.
  const names = await readdir(dirname(from));
  if (names.some((n) => n === name.trim() || (n.toLowerCase() === name.trim().toLowerCase() && n !== basename(from)))) throw Error(`“${name.trim()}” is already taken in this folder`);
  await rename(from, to);
  await invoke("store_document_moved", { from, to }, workspaceId).catch(() => undefined);
  return to;
}

/** Duplicates files beside themselves, named as Finder does; answers the copies. */
export async function duplicateFiles(invoke: Invoke, workspaceId: string, paths: string[]): Promise<string[]> {
  const copies: string[] = [];
  for (const path of paths) {
    const from = await real(path);
    const names = new Set(await readdir(dirname(from)));
    const to = join(dirname(from), finderDuplicateName(basename(from), (n) => names.has(n)));
    await copyFile(from, to, constants.COPYFILE_EXCL);
    copies.push(to);
  }
  // The copies are listed in their folders now (the watchers would see them shortly).
  const folders = await invoke<Folder[]>("store_linked_folders", {}, workspaceId).catch(() => [] as Folder[]);
  for (const folder of folders) {
    const root = await real(folder.path);
    const inside = copies.filter((c) => isInside(c, root)).map((c) => relative(root, c).split(sep).join("/"));
    if (inside.length) await invoke("store_linked_sync", { id: folder.id, paths: inside }, workspaceId).catch(() => undefined);
  }
  return copies;
}
