// Share's main-process half (renderer/share): the macOS share sheet (Electron's ShareMenu) for
// files, links and text, and the copies made only to be shared (a document's PDF, a note's
// Markdown). Those copies live in a folder of their own under the system's temporary folder,
// one sub-folder per share: each goes a while after its sheet closed (Mail, AirDrop and
// Messages read the file after the sheet is gone), what is left goes when Key quits, and a
// sweep at start-up removes what a crash left behind. In test mode the sheet is recorded in
// `__keyTest.shared` (main/test-mode.ts) instead of shown.
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** What one share sheet offers. */
export interface ShareContent {
  filePaths?: string[];
  urls?: string[];
  texts?: string[];
}

/** How long a copy made for a share stays after its sheet closed. */
export const SHARE_COPY_TTL_MS = 10 * 60_000;

/** A file name that is safe on macOS and not empty. */
export function shareFileName(name: string, extension: string): string {
  const base = name.replace(/[\/:\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";
  const ext = extension.replace(/^\.+/, "");
  return ext && !base.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? `${base}.${ext}` : base;
}

/** The sharable links of a share's content: web and key:// addresses only. */
export function sharableUrls(urls: unknown): string[] {
  if (!Array.isArray(urls)) return [];
  return urls.filter((u): u is string => typeof u === "string" && /^(https?|key|mailto):/i.test(u)).slice(0, 50);
}

export class ShareCopies {
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly dirs = new Set<string>();
  constructor(
    private readonly root: string,
    private readonly ttlMs = SHARE_COPY_TTL_MS,
  ) {}

  /** A new folder for one share's copies. */
  async folder(): Promise<string> {
    await mkdir(this.root, { recursive: true });
    const dir = await mkdtemp(join(this.root, "share-"));
    this.dirs.add(dir);
    return dir;
  }

  /** A text file (a note's Markdown) to share; its path. */
  async text(name: string, extension: string, text: string): Promise<string> {
    const dir = await this.folder();
    const path = join(dir, shareFileName(name, extension));
    await writeFile(path, text, "utf8");
    return path;
  }

  /** The share sheet closed: its copies go after a while. */
  release(dir: string) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      void this.remove(dir);
    }, this.ttlMs);
    timer.unref?.();
    this.timers.add(timer);
  }

  async remove(dir: string) {
    this.dirs.delete(dir);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }

  /** Start-up: what an earlier run left (it crashed, or quit before the timers). */
  async sweep(olderThanMs = this.ttlMs): Promise<number> {
    const names = await readdir(this.root).catch(() => [] as string[]);
    let removed = 0;
    for (const name of names) {
      const path = join(this.root, name);
      if (this.dirs.has(path)) continue;
      const at = await stat(path).then((s) => s.mtimeMs).catch(() => 0);
      if (Date.now() - at < olderThanMs) continue;
      await rm(path, { recursive: true, force: true }).catch(() => undefined);
      removed++;
    }
    return removed;
  }

  /** Quit: every copy goes now. */
  async clear() {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    await Promise.all([...this.dirs].map((dir) => this.remove(dir)));
  }
}

/** Shows the share sheet at a point of `window`, or hands it to `record` (test mode). `closed`
 *  runs once it is gone. False where there is no share sheet (not macOS). */
export async function showShareSheet(
  window: Electron.BrowserWindow,
  content: ShareContent,
  options: { at?: { x: number; y: number }; closed?: () => void; record?: (job: Required<ShareContent>) => void } = {},
): Promise<boolean> {
  const { at, closed, record } = options;
  const filePaths = (content.filePaths ?? []).filter(Boolean);
  const urls = sharableUrls(content.urls);
  const texts = (content.texts ?? []).filter((t) => typeof t === "string" && t);
  if (!filePaths.length && !urls.length && !texts.length) throw Error("There is nothing to share");
  if (record) {
    record({ filePaths, urls, texts });
    closed?.();
    return true;
  }
  if (process.platform !== "darwin") {
    closed?.();
    return false;
  }
  const { ShareMenu } = await import("electron");
  // One kind per sheet, as macOS asks: files, else links, else text.
  const sharingItem = filePaths.length ? { filePaths } : urls.length ? { urls } : { texts };
  new ShareMenu(sharingItem).popup({
    window,
    ...(at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: Math.round(at.x), y: Math.round(at.y) } : {}),
    callback: () => closed?.(),
  });
  return true;
}
