// R16: the files open PDF readers show, watched while they are open. A change is reported
// once the file has been quiet for a moment (an app saving it writes it in parts, or replaces
// it); what changed is the host's to say (`library_source_refresh` re-hashes it). A file
// replaced by a save (renamed over) ends the old watch, so it is watched again by its path.
import { watch, type FSWatcher } from "node:fs";

const SETTLE_MS = 700;

type Entry = { path: string; watcher?: FSWatcher; timer?: ReturnType<typeof setTimeout>; changed: () => void };

export class ReaderFileWatch {
  private entries = new Map<string, Entry>();

  constructor(private readonly settleMs = SETTLE_MS) {}

  /** Watches `path` for the reader `id` (again: the same path is left as it is). */
  watch(id: string, path: string, changed: () => void) {
    const current = this.entries.get(id);
    if (current?.path === path) {
      current.changed = changed;
      return;
    }
    this.forget(id);
    const entry: Entry = { path, changed };
    this.entries.set(id, entry);
    this.attach(id, entry);
  }

  forget(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.watcher?.close();
    this.entries.delete(id);
  }

  forgetAll() {
    for (const id of [...this.entries.keys()]) this.forget(id);
  }

  watching(id: string) {
    return this.entries.get(id)?.path;
  }

  private attach(id: string, entry: Entry) {
    try {
      entry.watcher = watch(entry.path, { persistent: false }, (event) => {
        if (this.entries.get(id) !== entry) return;
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
          if (this.entries.get(id) !== entry) return;
          // Saved by replacing the file: the old watch ends with it.
          if (event === "rename") {
            entry.watcher?.close();
            this.attach(id, entry);
          }
          entry.changed();
        }, this.settleMs);
      });
      entry.watcher.on("error", () => {
        entry.watcher?.close();
        entry.watcher = undefined;
      });
    } catch {
      // Gone (or not readable) now: nothing to watch until the reader opens it again.
      entry.watcher = undefined;
    }
  }
}
