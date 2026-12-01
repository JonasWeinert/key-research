// Files and terminal in the shell specimens (`shell-files`): a linked folder in the sidebar, open
// on its files, and one of them, a text file, in a file tab. The action specimen finds this file
// by glob, as the shell finds the package's ui/, and answers the folder's and file's typed calls.
const workspaceId = "b1-specimen";
const folder = { id: "lf-analysis", path: "/fixture/Analysis", name: "Analysis", tracked: true, indexed: true, missing: false, scannedAt: 1764504000, files: 3, indexedFiles: 3, pendingFiles: 0 };
const file = (id: string, path: string, kind: string, size: number) => ({
  id, folderId: folder.id, path, name: path.slice(path.lastIndexOf("/") + 1), absPath: `${folder.path}/${path}`, size, mtime: 1764504000, kind, missing: false, indexed: true,
});
const notes = file("file-notes", "notes.txt", "text", 412);
const files = [notes, file("file-readme", "README.md", "markdown", 1280), file("file-results", "results.csv", "text", 2048)];
const text = [
  "Sleep and memory: analysis notes",
  "",
  "Participants: 48 adults, two nights in the lab.",
  "Outcome: overnight change in word-pair recall.",
  "",
  "Next: compare spindle density with recall gains.",
  "",
].join("\n");
const revision = { size: text.length, modified: "2026-11-30T12:00:00Z", identity: "specimen", changed: "2026-11-30T12:00:00Z", hash: "specimen" };

export const shellSpecimen = {
  section: "file",
  /** The tab's content: the linked folder's text file. */
  content: { fileId: notes.id, title: notes.name },
  /** Answers the linked folder's and file's calls; undefined for anything else. */
  actions() {
    try { localStorage.setItem(`key:linked-open:${workspaceId}`, JSON.stringify([folder.id])); } catch { /* the folder shows closed */ }
    const answers: Record<string, (params: Record<string, unknown>) => unknown> = {
      "library.folder.list": () => [folder],
      "library.folder.entries": () => ({ dirs: [{ path: "figures", name: "figures" }], files, truncated: false }),
      "library.file.get": (p) => files.find((f) => f.id === p.id) ?? null,
      "library.file.prioritize": () => true,
      "library.file.text.read": () => ({ text, encoding: "utf8", revision, offset: 0, nextOffset: text.length, complete: true, editable: true }),
      "library.file.run.plan": () => ({ supported: false, plan: null, environments: [], refreshing: false }),
      "library.cite.citedIn": () => [],
      // Open in (the kernel's os.files): the applications that open a text file.
      "os.file.openWith": (p) => ({ menu: p.app === undefined ? { apps: [{ id: "textedit", title: "TextEdit" }, { id: "finder", title: "Finder" }], preferred: "textedit" } : null }),
    };
    return (name: string, params: Record<string, unknown>) => (Object.hasOwn(answers, name) ? Promise.resolve(answers[name](params)) : undefined);
  },
};
