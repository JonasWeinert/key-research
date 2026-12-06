// org.key.ereader's typed actions, as the renderer calls them (manifest.json): KOReader highlight
// import and the device folder Send to device copies books into.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";

export interface ImportedBook {
  book: { title?: string | null; authors?: string | null; file?: string | null; from: string; highlights: number };
  source: { id: string; title: string } | null;
  matchedBy?: "checksum" | "fileName" | "title" | "chosen";
  result?: { added: number; alreadyThere: number; anchored: number; approximate: number; byQuoteOnly: number; skipped: number; pageTextError?: string };
  /** For a book no source matched: the closest titles. */
  candidates?: { id: string; title: string }[];
}
export interface ImportReport {
  books: ImportedBook[];
  added: number;
  unmatched: number;
  unreadable: { file: string; error: string }[];
}
export interface SendReport {
  folder: string;
  sent: { sourceId: string; title: string; path: string; copied: boolean }[];
  skipped: { sourceId: string; title?: string; reason: string }[];
}

const run = <T>(name: string, params: Record<string, unknown>) => bridge().action(name, params) as Promise<T>;

export const ereader = {
  importKoreader: (workspaceId: string, path: string, sourceId?: string) => run<ImportReport>("ereader.koreader.import", { workspaceId, path, ...(sourceId ? { sourceId } : {}) }),
  folder: async (workspaceId: string) => (await run<{ folder: string | null }>("ereader.device.folder", { workspaceId })).folder,
  setFolder: async (workspaceId: string, folder: string | null) => (await run<{ folder: string | null }>("ereader.device.setFolder", { workspaceId, folder })).folder,
  send: (workspaceId: string, sources: string[]) => run<SendReport>("ereader.device.send", { workspaceId, sources }),
};
