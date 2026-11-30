import type { Invoke } from "../library-api";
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
  constructor(private invoke: Invoke, private workspaceId: string, private target: TerminalTarget) {}
  private session() {
    return this.opening ??= this.target.session !== undefined ? Promise.resolve(this.target.session) : this.invoke<{ session: number }>("file_terminal_open", { folderId: this.target.folderId, dir: this.target.dir ?? "" }, this.workspaceId).then(result => result.session);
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
      const result = await this.invoke<TerminalPoll>("file_terminal_poll", { session }, this.workspaceId);
      if (!this.active || this.closed) return;
      if (result.data.length) this.sink?.data(Uint8Array.from(result.data));
      this.sink?.status(result);
      if (!(result.eof && result.exitCode !== null)) this.timer = setTimeout(() => void this.poll(), 60);
    } catch (error) { if (this.active && !this.closed) this.sink?.error(String(error).replace(/^Error: /, "")); }
    finally { this.polling = false; }
  }
  async input(text: string) { if (!this.active || this.closed) return; const session = await this.session(); if (this.active && !this.closed) await this.invoke("file_terminal_input", { session, text }, this.workspaceId); }
  async resize(cols: number, rows: number) {
    if (!this.active || this.closed) return;
    const session = await this.session();
    if (this.active && !this.closed) await this.invoke("file_terminal_resize", { session, cols: Math.max(1, Math.min(1000, cols)), rows: Math.max(1, Math.min(1000, rows)) }, this.workspaceId);
  }
  async close() {
    if (this.closed) return; this.closed = true; this.active = false; clearTimeout(this.timer);
    if (this.opening && this.target.ownsSession !== false) { try { await this.invoke("file_terminal_close", { session: await this.opening }, this.workspaceId); } catch { /* An exited/restarted host already owns cleanup. */ } }
  }
}
