/** Native OS services (plugin architecture §2.11, the `os.*` seams): the dialog requests. The
 *  kernel turns them into the panel main draws (crates/key-kernel/src/native.rs). Shared by the
 *  os.dialog actions and the legacy preload dialogs. */
export type OsFileKind = { name?: string; extensions: string[] };
export type OsOpenDialog = {
  title?: string; defaultPath?: string; buttonLabel?: string;
  /** File kinds to filter by; "All files" follows them. */
  kinds?: OsFileKind[];
  multiple?: boolean;
  /** true: files and folders; "only": folders only (a new one may be made there). */
  folders?: boolean | "only";
};
export type OsSaveDialog = { title?: string; defaultPath?: string; kinds?: OsFileKind[] };
/** The preload's older one-path request (choosePath): a file to open, a file to save or a folder. */
export interface PathRequest { mode: "open" | "save" | "folder"; title?: string; defaultPath?: string; extensions?: string[]; filterName?: string; allowFolders?: boolean }
/** Its file kinds: one, named Bibliography unless named (as it always was). */
const kindsOf = (request: PathRequest) => request.extensions?.length ? [{ name: request.filterName ?? "Bibliography", extensions: request.extensions }] : undefined;
export function pathRequestDialog(request: PathRequest): { save: OsSaveDialog } | { open: OsOpenDialog } {
  const { title, defaultPath } = request;
  if (request.mode === "save") return { save: defined({ title, defaultPath, kinds: kindsOf(request) }) };
  if (request.mode === "folder") return { open: defined({ title, defaultPath, buttonLabel: "Choose", folders: "only" as const }) };
  return { open: defined({ title, defaultPath, kinds: kindsOf(request), folders: request.allowFolders ? true : undefined }) };
}
/** The Add sheet's several paths (choosePaths). */
export const pathsRequestDialog = (request: { title?: string; allowFolders?: boolean } = {}): OsOpenDialog => defined({ title: request.title, multiple: true, folders: request.allowFolders ? true : undefined });
/** Add sources: the files the library imports. */
export const ADD_SOURCES_DIALOG: OsOpenDialog = {
  title: "Add sources", multiple: true,
  kinds: [{ name: "Sources", extensions: ["pdf", "html", "htm", "txt", "md", "mp4", "mov", "m4v", "webm", "mp3", "m4a", "wav", "aac", "flac", "png", "jpg", "jpeg", "gif", "webp", "heic", "tif", "tiff"] }],
};
/** Link a folder (linked folders): a folder, which may be made there. */
export const LINK_FOLDER_DIALOG: OsOpenDialog = { title: "Link a folder", buttonLabel: "Link Folder", folders: "only" };
function defined<T extends object>(value: T): T { return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T; }
/** Install a plugin (Settings › Plugins, M2): its package folder, the one with manifest.json. */
export const INSTALL_PLUGIN_DIALOG: OsOpenDialog = { title: "Choose a plugin's package folder", buttonLabel: "Choose", folders: "only" };
