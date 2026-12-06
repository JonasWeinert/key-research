// What org.key.ereader's menu entries do: import KOReader highlights (a file or folder chosen in
// the open panel; a book no source matched is offered to its closest title, or imported into a
// source chosen from the item menu) and send sources' books to the device folder (chosen first
// when there is none). The work is the plugin's Rust actions; this only asks and reports.
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { endToast, stayingToast, toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { errorText, tidyPath } from "../../../apps/key-office/apps/key/src/renderer/reference-managers-api";
import { ereader, type ImportReport } from "./api";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const quoted = (title?: string | null) => `“${title || "Untitled"}”`;

/** The open panel for KOReader's highlights: a book's .sdr folder, its metadata file, a folder
 *  of books, or KOReader's highlights export. */
export async function chooseHighlights(): Promise<string | null> {
  const [path] = await shellUi.openDialog({ title: "Import KOReader highlights", buttonLabel: "Import", kinds: [{ name: "KOReader highlights", extensions: ["lua", "json"] }], folders: true });
  return path ?? null;
}

/** The toast after an import. */
export function importSummary(report: ImportReport): string {
  const matched = report.books.filter((b) => b.source);
  const already = matched.reduce((n, b) => n + (b.result?.alreadyThere ?? 0), 0);
  const byQuote = matched.reduce((n, b) => n + (b.result?.byQuoteOnly ?? 0), 0);
  const into = matched.length === 1 ? ` to ${quoted(matched[0].source!.title)}` : matched.length > 1 ? ` to ${plural(matched.length, "source")}` : "";
  const parts = [report.added ? `Added ${plural(report.added, "highlight")}${into}` : matched.length ? "No new highlights" : "No highlights imported"];
  if (already) parts.push(`${already} already there`);
  if (byQuote) parts.push(`${byQuote} not found on the page, kept by their text`);
  if (report.unmatched) parts.push(`${plural(report.unmatched, "book")} not in the library`);
  if (report.unreadable.length) parts.push(`${plural(report.unreadable.length, "file")} could not be read`);
  return parts.join(". ");
}

/** Imports from `path`; a book no source matched is offered to its closest title. */
export async function importHighlights(workspaceId: string, path: string, sourceId?: string): Promise<ImportReport | null> {
  stayingToast("ereader-import", "Importing KOReader highlights…");
  let report: ImportReport;
  try {
    report = await ereader.importKoreader(workspaceId, path, sourceId);
  } catch (e) {
    toast(errorText(e));
    return null;
  } finally {
    endToast("ereader-import");
  }
  for (const book of report.books.filter((b) => !b.source)) {
    const closest = book.candidates?.[0];
    if (closest && book.book.highlights && window.confirm(`No source in this library matched ${quoted(book.book.title)}.\n\nImport its ${plural(book.book.highlights, "highlight")} into ${quoted(closest.title)}?`)) {
      const into = await ereader.importKoreader(workspaceId, book.book.from, closest.id).catch((e) => (toast(errorText(e)), null));
      if (into) {
        report.added += into.added;
        report.unmatched -= 1;
        Object.assign(book, into.books[0]);
      }
    }
  }
  libraryChanged();
  const missing = report.books.filter((b) => !b.source);
  const hint = missing.length === 1 ? `. To import ${quoted(missing[0].book.title)}, right-click its source and choose Import KOReader highlights…` : "";
  toast(importSummary(report) + hint);
  return report;
}

/** File menu / palette: choose the highlights, then import them. */
export async function importKoreader(workspaceId: string | undefined, sourceId?: string) {
  if (!workspaceId) return toast("Open a workspace to import KOReader highlights.");
  const path = await chooseHighlights();
  if (path) await importHighlights(workspaceId, path, sourceId);
}

/** Asks for the device folder (the open panel, folders only) and keeps it. */
export async function chooseDeviceFolder(workspaceId: string, current?: string | null): Promise<string | null> {
  const [folder] = await shellUi.openDialog({ title: "Choose the folder your e-reader syncs", buttonLabel: "Choose", folders: "only", ...(current ? { defaultPath: current } : {}) });
  return folder ? ereader.setFolder(workspaceId, folder) : null;
}

/** Send to device: the sources' PDF or EPUB files copied into the device folder. */
export async function sendToDevice(workspaceId: string | undefined, sourceIds: string[]) {
  if (!workspaceId || !sourceIds.length) return;
  try {
    let folder = await ereader.folder(workspaceId);
    if (!folder) folder = await chooseDeviceFolder(workspaceId);
    if (!folder) return;
    const report = await ereader.send(workspaceId, sourceIds);
    const where = tidyPath(report.folder);
    const skipped = report.skipped.length ? ` ${plural(report.skipped.length, "source")} skipped: no PDF or EPUB file.` : "";
    if (!report.sent.length) return toast(`Nothing sent.${skipped}`);
    const what = report.sent.length === 1 ? quoted(report.sent[0].title) : plural(report.sent.length, "book");
    const fresh = report.sent.some((s) => s.copied);
    toast(`${fresh ? "Sent" : "Already sent"} ${what} to ${where}.${skipped}`);
  } catch (e) {
    toast(errorText(e));
  }
}
