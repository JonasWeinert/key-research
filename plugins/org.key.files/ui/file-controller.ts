import "./actions";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
export type Encoding = "utf8" | "utf8-bom" | "utf16-le" | "utf16-be";
export interface Revision { size: number; modified: string; identity: string; changed: string; hash: string | null }
export interface TextWindow { text: string; encoding: Encoding; revision: Revision; offset: number; nextOffset: number; complete: boolean; editable: boolean }
export interface FileState { document?: TextWindow; version: number; dirty: boolean; saving: boolean; conflict: boolean; error: string }

/** One controller per mounted file identity. All asynchronous completions are generation
 * checked. Saves serialize and receive the revision from the preceding successful save. */
export class FileController {
  state: FileState = { version: 0, dirty: false, saving: false, conflict: false, error: "" };
  private generation = 0;
  private edits = 0;
  private queue: Promise<void> = Promise.resolve();
  private disposed = false;
  constructor(private workspaceId: string, private id: string, private changed: (state: FileState) => void) {}
  /** React StrictMode replays effect setup after cleanup on the same instance. */
  activate() { this.disposed = false; ++this.generation; }
  private publish(patch: Partial<FileState>) { this.state = { ...this.state, ...patch }; if (!this.disposed) this.changed(this.state); }
  async load(offset = 0, force = false) {
    if (!force && (this.state.dirty || this.state.saving)) return;
    const generation = ++this.generation;
    try {
      const document = await libraryAction("library.file.text.read", { workspaceId: this.workspaceId, id: this.id, offset, ...(offset ? { expected: this.state.document?.revision } : {}) });
      if (this.disposed || generation !== this.generation) return;
      this.publish({ document, version: this.state.version + 1, dirty: false, saving: false, conflict: false, error: "" });
    } catch (e) { if (!this.disposed && generation === this.generation) this.publish({ error: String(e).replace(/^Error: /, "") }); }
  }
  async diskChanged() {
    if (this.state.dirty || this.state.saving) return; // A queued save checks the exact disk revision.
    await this.load();
  }
  save(text: string) {
    if (!this.state.document?.editable || !this.state.document.complete || this.state.conflict) return this.queue;
    // Cancel outstanding watcher reads before they can replace the document being edited.
    ++this.generation;
    const edit = ++this.edits;
    this.publish({ dirty: true, saving: true, error: "" });
    this.queue = this.queue.then(async () => {
      if (this.state.conflict || edit !== this.edits) return;
      const document = this.state.document!;
      try {
        const revision = await libraryAction("library.file.text.save", { workspaceId: this.workspaceId, id: this.id, text, encoding: document.encoding, expected: document.revision });

        this.publish({ document: { ...document, text, revision }, ...(edit === this.edits ? { dirty: false, saving: false } : {}) });
      } catch (e) {
        const error = String(e).replace(/^Error: /, "");
        this.publish({ saving: false, dirty: true, conflict: /changed in another app|not a regular file|no such file/i.test(error), error });
      }
    });
    return this.queue;
  }
  async flush() {
    await this.queue;
    if (this.state.dirty || this.state.conflict || this.state.error) throw Error(this.state.error || "Save this file before running it");
    if (!this.state.document?.editable || !this.state.document.complete) throw Error("This file cannot be run from a partial or read-only editor");
  }
  async reload() { await this.queue; return this.load(0, true); }
  dispose() { this.disposed = true; ++this.generation; }
}
