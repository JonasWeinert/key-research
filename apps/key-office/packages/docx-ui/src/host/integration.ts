// What the host application (Key) gives the editor. Everything Key-specific — the library,
// the citation picker, key-cite formatting, file dialogs, the design system — comes through
// here, so the editor never imports Key's app code directly.
import type { CiteItemRef, DocCitation } from "../engine/protocol";

export interface CitationFormatResult {
  /** One per citation, in the order asked. */
  citations: { text: string; html: string }[];
  bibliography?: { entries: { id: string; html: string; text: string }[]; hangingIndent: boolean };
  /** Ids neither the library nor `options.items` could format (the citations keep their text). */
  missing?: string[];
}

export interface CitationProvider {
  /** Opens Key's citation picker (anchored at a screen rect); resolves with the chosen works, or null. */
  pick(options: { anchor: DOMRect; query?: string; initial?: CiteItemRef[] }): Promise<CiteItemRef[] | null>;
  /** Inline `@` suggestions while typing (Key's library search). */
  suggest(query: string): Promise<{ id: string; title: string; detail: string }[]>;
  /** Formats every citation of a document in one call (numbering, ibid, disambiguation).
   *  `options.items`: the CSL-JSON the document carries (`cite.getData`), for works not in this
   *  library (a document from a colleague); library works win over them. */
  format(citations: { items: CiteItemRef[]; noteIndex: number }[], options: { style?: string; locale?: string; bibliography: boolean; items?: unknown[] }): Promise<CitationFormatResult>;
  /** The link address Key uses for these works (same as in notes). */
  href(items: CiteItemRef[]): string;
  /** Parses a Key citation address back into works. */
  parse(href: string): CiteItemRef[] | null;
  /** CSL-JSON for these works (stored in the document so it can be re-formatted elsewhere). */
  cslJson(ids: string[]): Promise<unknown[]>;
  /** Styles to choose from, and the current default. */
  styles(): Promise<{ id: string; title: string; class: "in-text" | "note" }[]>;
  defaultStyle(): string;
  /** Citation languages to choose from (CSL locales); without it the style's default is used. */
  locales?(): Promise<{ code: string; name: string }[]>;
  /** Opens a cited source in Key (click on a citation). */
  open(item: CiteItemRef): void;
  /** Reference checks (retracted, missing details, preprint with a published version). */
  check?(ids: string[]): Promise<{ id: string; severity: "info" | "warning" | "error"; message: string }[]>;
  /** Imports works embedded in foreign citations into the library; returns their Key ids by index. */
  importEmbedded?(items: unknown[]): Promise<(string | null)[]>;
  /** Called when formatting may differ now (library edits, default style or language changed in
   *  Settings): open documents render their citations again. */
  subscribe?(listener: () => void): () => void;
  /** Hover card content for a citation. */
  preview?(item: CiteItemRef): Promise<{ title: string; authors: string; year?: string; journal?: string; abstract?: string } | null>;
}

export interface FileDialogs {
  open(options: { filters: { name: string; extensions: string[] }[] }): Promise<string | null>;
  save(options: { defaultPath?: string; filters: { name: string; extensions: string[] }[] }): Promise<string | null>;
}

export interface HostIntegration {
  citations?: CitationProvider;
  files?: FileDialogs;
  /** The user's name for comments and tracked changes. */
  author?: string;
  /** Open a link the document contains (http/mailto/key://…). */
  openLink?(href: string): void;
  /** Report the document's dirty state and title (tab label, close prompt). */
  onStatus?(status: { dirty: boolean; title: string }): void;
  /** Key's toast/notice surface. */
  notify?(message: string, kind?: "info" | "warning" | "error"): void;
  /** Opens a document elsewhere (Key: a new tab) for File › Open / New; without it the editor replaces its document. */
  openDocument?(open: { path: string } | { new: true; template?: string }): void;
  /** The system clipboard with RTF (Electron's clipboard); without it the editor uses the web clipboard (text and HTML). */
  clipboard?: {
    write(data: { text: string; html?: string; rtf?: string }): void;
    /** RTF on the clipboard, if any (the paste event carries text and HTML only). */
    readRtf?(): string | null;
  };
}

export type { DocCitation };
