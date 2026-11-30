// What the reference managers' plugins share (org.key.zotero, org.key.endnote, org.key.bibtex)
// with the Add sheet that shows their panels: a sync's conflicts and progress, how a failed
// command reads, and the words their status lines use. The plugins' own calls are in their
// packages (plugins/<id>/ui/api.ts).

// ── Sync ──────────────────────────────────────────────────────────────────────

export interface SyncConflict {
  title: string;
  what: string;
  detail: string;
}
export interface SyncProgress {
  stage: string;
  done: number;
  total: number;
}

// ── Errors ────────────────────────────────────────────────────────────────────

export const errorText = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error: /, "");
/** The host has no such command (an older host, or one still being built). */
export const isMissingCommand = (e: unknown) => /unknown command|unsupported command|no such command|no such (desktop )?action|not (yet )?implemented|unknown variant|unknown method/i.test(errorText(e));
/** What to say when a command failed: plainly "not available" when the host lacks it. */
export const unavailable = (e: unknown, what: string) => (isMissingCommand(e) ? `${what} is not available in this version of Key yet.` : errorText(e));

// ── Words ─────────────────────────────────────────────────────────────────────

const n = (value: number) => value.toLocaleString();
export const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`;
/** A path as people read it: the home folder as ~. */
export const tidyPath = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");
export const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
/** "just now", "4 minutes ago", "2 hours ago", or the date and time. */
export function ago(at: number | null | undefined, now = Date.now()): string {
  if (!at) return "never";
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
