import "./actions";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
export interface TerminalPoll { data: number[]; dropped: number; exitCode: number | null; eof: boolean }
export interface TerminalTarget { session?: number; folderId?: string; dir?: string; ownsSession?: boolean }
/** Own one Rust PTY through StrictMode replay and late open/poll replies. */
export class TerminalController {
  private active = false;
  private closed = false;
  private opening?: Promise<number>;
  private timer?: ReturnType<typeof setTimeout>;
  private polling = false;
  private sink?: { data(bytes: Uint8Array): void; status(poll: TerminalPoll): void; error(error: string): void };
  constructor(private workspaceId: string, private target: TerminalTarget) {}
  private session() {
    return this.opening ??= this.target.session !== undefined ? Promise.resolve(this.target.session) : libraryAction("library.terminal.open", { workspaceId: this.workspaceId, folderId: this.target.folderId!, dir: this.target.dir ?? "" }).then(result => result.session);
  }
  connect(sink: NonNullable<TerminalController["sink"]>) {
    this.active = true; this.sink = sink;
    if (!this.closed) void this.poll();
    return () => {
      this.active = false; clearTimeout(this.timer);
      // React replays effects synchronously; do not kill a PTY being reattached.
      queueMicrotask(() => { if (!this.active) void this.close(); });
    };
  }
  private async poll() {
    if (this.polling || !this.active || this.closed) return;
    this.polling = true;
    try {
      const session = await this.session();
      if (!this.active || this.closed) return;
      const result = await libraryAction("library.terminal.poll", { workspaceId: this.workspaceId, session });
      if (!this.active || this.closed) return;
      if (result.data.length) this.sink?.data(Uint8Array.from(result.data));
      this.sink?.status(result);
      if (!(result.eof && result.exitCode !== null)) this.timer = setTimeout(() => void this.poll(), 60);
    } catch (error) { if (this.active && !this.closed) this.sink?.error(String(error).replace(/^Error: /, "")); }
    finally { this.polling = false; }
  }
  async input(text: string) { if (!this.active || this.closed) return; const session = await this.session(); if (this.active && !this.closed) await libraryAction("library.terminal.input", { workspaceId: this.workspaceId, session, text }); }
  async resize(cols: number, rows: number) {
    if (!this.active || this.closed) return;
    const session = await this.session();
    if (this.active && !this.closed) await libraryAction("library.terminal.resize", { workspaceId: this.workspaceId, session, cols: Math.max(1, Math.min(1000, cols)), rows: Math.max(1, Math.min(1000, rows)) });
  }
  async close() {
    if (this.closed) return; this.closed = true; this.active = false; clearTimeout(this.timer);
    if (this.opening && this.target.ownsSession !== false) { try { await libraryAction("library.terminal.close", { workspaceId: this.workspaceId, session: await this.opening }); } catch { /* An exited/restarted host already owns cleanup. */ } }
  }
}
