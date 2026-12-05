// A record's full text, found the way the library's Find PDF finds one: an open copy straight
// away (the host's open-access chain), else the publisher's page in the person's own browser
// through Key's extension (org.key.access's browser route), where they sign in if asked and Key
// captures the PDF. "Open the record's page" goes to that browser at once. What comes is kept
// with the review (never added to the library). No Key tab: the page needs the person's sign-in.
import type { ReviewApi } from "./review-api";
import { afterAttach } from "./review-library-link";

const listeners = new Set<() => void>();
/** A record's full text changed here: lists showing it reload. */
export function fullTextChanged() {
  for (const l of listeners) l();
}
export function onFullTextChanged(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** What web_find_pdf_for answers (apps/key-electron/src/main/web-search). */
export interface FullTextFound {
  status: string;
  path?: string;
  url?: string;
  via?: string;
  browser?: string;
  /** The browser was tried and brought no PDF: why, in a sentence. */
  browserRoute?: { reason: string; browser?: string; message: string };
  /** Opened in the default browser: none with Key's extension is connected. */
  openedOutside?: boolean;
}
export type FullTextOutcome = { attached: true; text: string } | { attached: false; text: string; page?: string; openedOutside?: boolean };

/** Finds one record's full text and attaches it. `page`: open that page in the person's browser
 * and capture from there (no open-access lookup first). `through`: "many" in a bulk run, where
 * nobody waits to sign in. */
export async function fetchFullText(
  ctx: { api: ReviewApi; invoke: <T>(command: string, args: Record<string, unknown>, workspaceId: string) => Promise<T>; workspaceId: string; viewer: string },
  record: { id: string; title?: string | null; doi?: string | null; url?: string | null },
  options: { page?: string; through?: "one" | "many" } = {},
): Promise<FullTextOutcome> {
  const { api, invoke, workspaceId, viewer } = ctx;
  const result = await invoke<FullTextFound>(
    "web_find_pdf_for",
    { doi: record.doi || undefined, title: record.title || undefined, url: record.url || undefined, through: options.page ? "one" : (options.through ?? "one"), ...(options.page ? { page: options.page } : {}) },
    workspaceId,
  );
  if (result.status === "downloaded" && result.path) {
    const done = await api.attach(record.id, result.path, `${(record.title || "Full text").slice(0, 80)}.pdf`, result.via === "browser" ? "browser" : "find", viewer, true);
    afterAttach(done, record.id);
    const same = (done as { same?: boolean }).same;
    return { attached: true, text: same ? "This full text was attached already" : result.via === "browser" ? `Full text added, through ${result.browser ?? "your browser"}` : "Full text added" };
  }
  await api.fulltext(record.id, { status: "sought" }, viewer);
  fullTextChanged();
  const page = result.status === "browser" && result.url ? result.url : undefined;
  if (result.openedOutside) return { attached: false, text: result.browserRoute?.message || "Opened in your browser.", openedOutside: true };
  if (result.browserRoute?.message) return { attached: false, text: result.browserRoute.message, page };
  if (page) return { attached: false, text: "No open copy was found. The PDF is behind the publisher’s page: open it to sign in there, and Key takes the PDF.", page };
  return { attached: false, text: "No PDF found automatically. Attach a file you have." };
}
