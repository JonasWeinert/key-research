// Files from the system, before any workspace takes them: files given to Key before it can show
// them, and Finder's files on the clipboard (Copy and Paste in the sidebar). The shell's (main/shell-main.ts); what
// a workspace does with them is the library's (plugins/org.key.library/main/workspace-drop.ts).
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
