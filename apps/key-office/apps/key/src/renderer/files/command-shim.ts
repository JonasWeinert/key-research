/** D2 compatibility seam. A5 can replace registerCommand with the shared registry;
 * this shim installs no global keyboard handler and cannot steal existing shortcuts. */
export interface FileCommand {
  id: string; title: string; category: string;
  keys: { mac: string[]; windows: string[]; linux: string[] };
  when: string; enabled(): boolean; run(): unknown;
}
const commands = new Set<FileCommand>();
export function registerCommand(spec: FileCommand): () => void { commands.add(spec); return () => { commands.delete(spec); }; }
export function registeredCommands(): FileCommand[] { return [...commands]; }
export interface FileActions {
  find?: () => unknown; wrap?: () => unknown; reload?: () => unknown;
  openDefault?: () => unknown; reveal?: () => unknown; terminal?: () => unknown; run?: () => unknown;
}
export function fileCommands(actions: FileActions, active: () => boolean = () => true): Record<keyof FileActions, FileCommand> {
  const define = (id: keyof FileActions, title: string, when: string, mac: string[] = [], other = mac): FileCommand => ({
    id: `files.${id}`, title, category: "Files", keys: { mac, windows: other, linux: other }, when,
    enabled: () => active() && !!actions[id], run: () => active() && actions[id]?.(),
  });
  return {
    find: define("find", "Find and replace", "fileEditorFocus", ["Meta+f"], ["Ctrl+f"]),
    wrap: define("wrap", "Wrap lines", "fileEditorFocus"),
    reload: define("reload", "Reload from disk", "fileFocus"),
    openDefault: define("openDefault", "Open in default app", "fileFocus"),
    reveal: define("reveal", "Reveal in Finder", "fileFocus"),
    terminal: define("terminal", "Open terminal here", "connectedFolderFocus", ["Ctrl+`"]),
    run: define("run", "Run file", "fileFocus"),
  };
}
export function registerFileCommands(specs: Record<keyof FileActions, FileCommand>): () => void {
  const cleanup = Object.values(specs).map(registerCommand); return () => cleanup.forEach((off) => off());
}
