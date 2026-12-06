// What the host application (Key) gives the editor. Everything Key-specific — the library,
// the citation picker, key-cite formatting, file dialogs, the design system — comes through
// here, so the editor never imports Key's app code directly.
import type { ComponentType } from "react";
import type { CitationPiece, CiteItemRef, DocCitation } from "../engine/protocol";
import type { CitationsApi } from "../citations/api";
import type { EditorController } from "../state/editor";

export interface CitationFormatResult {
  /** One per citation, in the order asked: its pieces are one link per work (cut in Rust). */
  citations: { text: string; html: string; href?: string; pieces?: CitationPiece[]; group?: string }[];
  bibliography?: { entries: { id: string; html: string; text: string }[]; hangingIndent: boolean };
  /** Ids neither the library nor `options.items` could format (the citations keep their text). */
  missing?: string[];
}

export interface CitationPickOptions {
  /** Where the citation is (screen rect); the modal may ignore it and centre itself. */
  anchor: DOMRect;
  /** Prefilled search text (e.g. what followed `@`). */
  query?: string;
  /** The citation being edited, in order (edit mode), or works to start with. */
  initial?: CiteItemRef[];
  /** "insert" a new citation (default) or "edit" an existing one (offers Remove citation). */
  mode?: "insert" | "edit";
  /** Why it opens: "add" works to the citation (the bubble's +, `;` after a citation: focus the
   *  search), "edit" the citation (the bubble's Edit…), "replace" a work everywhere (the Citations
   *  pane: one work is expected). Optional; the finder may treat them alike. */
  intent?: "add" | "edit" | "replace";
  /** Works already cited in this document with their counts, offered first ("Cited in this document"). */
  cited?: { id: string; count: number }[];
  /** Text around the caret, for context in the modal's header. */
  context?: { before: string; after: string };
  /** The document's style class, so the modal can label locators/footnotes sensibly. */
  styleClass?: "in-text" | "note";
  /** The document's citation style and locale ("" = Settings), for the finder's live preview. */
  style?: string;
  locale?: string;
  /** CSL-JSON of the document-only works (`doc:` ids) among `cited` and `initial`, so the finder
   *  can show and keep them (they aren't in the library). */
  documentItems?: unknown[];
}

export interface CitedWork {
  id: string;
  title: string;
  /** "Doe & Lee", "Doe et al." */
  authors: string;
  year?: string;
  container?: string;
  /** Item type for an icon ("article-journal", "book", …). */
  type?: string;
  /** Reference-check state, if known. */
  flag?: "retracted" | "incomplete" | "preprint" | null;
  /** Its DOI, if known (the host's card can look the work up by it). */
  doi?: string;
}

/** What `CitationProvider.showWork` shows: the host's card for cited works (Key: the reader's
 *  citation card), placed at `anchor`. Its works and actions come from `citations`. */
export interface WorkCardRequest {
  citations: CitationsApi;
  /** Screen rect to place the card at (the citation, or the row it was opened from). */
  anchor: DOMRect;
  /** A citation: its works are the card's (several: one tab each). */
  citationId?: string;
  /** Or one work (`WorkInfo.key`). */
  workKey?: string;
  /** The work shown first (its place in the citation). */
  index?: number;
  /** "hover": goes when the pointer leaves the citation and the card (the editor says when);
   *  "pinned": stays until dismissed (Escape, a press outside, its close button). */
  mode: "hover" | "pinned";
  /** The host tells when the pointer enters or leaves the card (a hover card stays while over it). */
  onPointer?(over: boolean): void;
  /** The card closed itself. */
  onClose?(): void;
}
export interface WorkCardHandle {
  /** The citation moved (scroll, reflow). */
  move(anchor: DOMRect): void;
  close(): void;
}

/** A pane the host renders itself in the editor's pane column (`HostIntegration.panes`). */
export type HostPaneComponent = ComponentType<{ editor: EditorController; close: () => void }>;

export interface CitationProvider {
  /** Opens Key's citation finder (a modal like Key's search): search the library, pick several works
   *  at once, set each one's locator/prefix/suffix/suppress-author, reorder them. Resolves with the
   *  works in order, `[]` when the user removed the citation (edit mode), or null on cancel. */
  pick(options: CitationPickOptions): Promise<CiteItemRef[] | null>;
  /** Short labels for works (chips, panes, popovers): one call for many ids. Unknown ids are left out. */
  describe?(ids: string[]): Promise<CitedWork[]>;
  /** Inline `@` suggestions while typing (Key's library search). */
  suggest(query: string): Promise<{ id: string; title: string; detail: string }[]>;
  /** Formats every citation of a document in one call (numbering, ibid, disambiguation).
   *  `options.items`: the CSL-JSON the document carries (`cite.getData`), for works not in this
   *  library (a document from a colleague); library works win over them. */
  format(citations: { items: CiteItemRef[]; noteIndex: number; group?: string }[], options: { style?: string; locale?: string; bibliography: boolean; items?: unknown[] }): Promise<CitationFormatResult>;
  /** The link address Key uses for these works (same as in notes). */
  href(items: CiteItemRef[], cslItems?: unknown[]): string | Promise<string>;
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
  open(item: CiteItemRef, placement?: "tab" | "split"): void;
  /** Reference checks (retracted, missing details, preprint with a published version). */
  check?(ids: string[]): Promise<{ id: string; severity: "info" | "warning" | "error"; message: string }[]>;
  /** Imports works embedded in foreign citations into the library; returns their Key ids by index. */
  importEmbedded?(items: unknown[]): Promise<(string | null)[]>;
  /** Whether works a document carries (CSL-JSON from foreign citations or the document's data)
   *  are in the library: "certain" (same DOI/PMID/ISBN, a Zotero item Key synced, or the same
   *  Key id), "likely" (title, first author and year agree), or "none". One call for many works;
   *  results by index. */
  match?(items: unknown[]): Promise<LibraryMatch[]>;
  /** Adds works (CSL-JSON) to the library or to the Inbox for review; returns their Key ids by
   *  index (null where it couldn't). Works already in the library are not duplicated: their id
   *  comes back. */
  addWorks?(items: unknown[], options: { to: "library" | "inbox" }): Promise<(string | null)[]>;
  /** Called when formatting may differ now (library edits, default style or language changed in
   *  Settings): open documents render their citations again. */
  subscribe?(listener: () => void): () => void;
  /** Shows the host's card for a citation's works (hover over a citation, or pinned from the
   *  bubble or a pane). Without it the editor draws its own hover card. */
  showWork?(request: WorkCardRequest): WorkCardHandle | void;
  /** Hover card content for a citation. */
  preview?(item: CiteItemRef): Promise<{ title: string; authors: string; year?: string; journal?: string; abstract?: string } | null>;
}

export interface LibraryMatch {
  status: "certain" | "likely" | "none";
  /** The library work it matches. */
  id?: string;
  /** Why ("Same DOI", "Synced from Zotero", "Title, author and year agree"). */
  reason?: string;
  /** Where a likely match lives, for the user to compare ("Doe 2020 — Measuring attention"). */
  label?: string;
}

/* Document-only works: a Key citation can cite a work that is not in the library. Its id starts
 * with "doc:" (e.g. "doc:3f2a…", a hash of its CSL-JSON), its CSL-JSON lives in the document's
 * citation data (`cite.setData` items), and `format` gets it through `options.items`. Converting a
 * foreign citation "without adding" makes such citations; adding the work later swaps the ids. */

export interface FileDialogs {
  open(options: { filters: { name: string; extensions: string[] }[] }): Promise<string | null>;
  save(options: { defaultPath?: string; filters: { name: string; extensions: string[] }[] }): Promise<string | null>;
}

/** The host's own status bar (Key's window bar), for the editor's status items: `start` takes the
 *  document's (page or slide x of y, words, proofing, language, Track Changes), `end` the view's
 *  (Focus, Notes, the view buttons, zoom). The editor renders into them (React portals) and draws
 *  no bar of its own; without this it draws its own under the document (harnesses, standalone).
 *
 *  Each item is a cell `[data-status-item="office:<key>"][data-priority="0–100"]`, laid out in a
 *  row: the host may hide cells that don't fit (their `hidden` attribute, lowest priority first);
 *  the editor never sets it. Items keep the focus in the document. Both places may sit outside
 *  the page while the tab is in the background: the host moves them into its bar for the active
 *  tab. More items: `registerStatusItem` (office-kit/ribbon/status) for both editors at once. */
export interface StatusBarHost {
  start: HTMLElement;
  end: HTMLElement;
}

/** The host's own spelling and AutoCorrect setup (Key: Settings › Spelling & AutoCorrect, one for
 *  every editor). With it the editors' Proofing options, AutoCorrect Options, Custom Dictionary
 *  and Language Preferences open the host's settings instead of their own dialogs, and Add to
 *  AutoCorrect adds to the host's list. */
export interface ProofingHost {
  /** Opens the host's settings at `topic`. */
  openSettings(topic?: "spelling" | "dictionary" | "autocorrect" | "language"): void;
  /** Adds an entry to the host's AutoCorrect list (the engine gets it from the host). */
  addAutoCorrect?(from: string, to: string): Promise<void>;
}

/** What a rich comment field takes: the comment's Markdown in and out. */
export interface CommentFieldProps {
  value: string;
  onChange(markdown: string): void;
  /** ⌘↩. */
  onSubmit?(markdown: string): void;
  /** Escape. */
  onCancel?(): void;
  /** Focus left the field (its toolbar and menus count as inside). */
  onBlur?(): void;
  autoFocus?: boolean;
  readOnly?: boolean;
  label: string;
  placeholder?: string;
  className?: string;
}

/** A PowerPoint comment's rich form, kept outside the file (key-office pptx/src/comments.rs). */
export interface RichCommentRecord { collection: string; id: string; data: { markdown: string; text: string } }

export interface HostComments {
  Field: ComponentType<CommentFieldProps>;
  /** The comment as plain text, for files whose comments are plain (citations keep their formatted text). */
  text(markdown: string): string;
  /** Where a deck's rich comments are kept (Key: the office plugin's records on the deck's file).
   *  Without it, or for a deck Key keeps nothing for, comments read from the file. */
  records?: {
    list(): Promise<Record<string, { markdown: string; text: string }>>;
    put(record: RichCommentRecord): Promise<void>;
  };
}

export interface HostIntegration {
  citations?: CitationProvider;
  proofing?: ProofingHost;
  /** The host's status bar; without it the editor draws its own. */
  statusBar?: StatusBarHost;
  /** Panes the host renders itself, by pane id: one replaces the built-in pane with that id in the
   *  pane column (title bar, side and width stay the editor's). Key renders the Citations pane
   *  (`key-citations.pane`) with its reader's reference list, through `citationsApi(editor)`. */
  panes?: Record<string, HostPaneComponent>;
  files?: FileDialogs;
  /** The user's name for comments and tracked changes. */
  author?: string;
  /** A rich comment field for the Comments panes and the New Comment dialog (Key: the notes'
   *  comment editor); without it they use a plain text box. */
  comments?: HostComments;
  /** Open a link the document contains (http/mailto/key://…). */
  openLink?(href: string): void;
  /** Report the document's dirty state and title (tab label, close prompt). */
  onStatus?(status: { dirty: boolean; title: string }): void;
  /** Key's toast/notice surface. */
  notify?(message: string, kind?: "info" | "warning" | "error"): void;
  /** The person is typing, scrolling or zooming in the document: the host's background work
   *  gives way (Key: `processing_interaction` to every workspace host). Called per event; the
   *  host throttles. */
  userBusy?(): void;
  /** Key manages files: no File tab. What would open a File page (ui.backstage, the Share button, engine
   *  requests for Print/Save As/Open/Export…) comes here with the page id (home, new, open, info, save,
   *  saveAs, print, export, close, options). Answer false to let the editor show that one page itself,
   *  without the File rail. */
  file?(request: { page: string; params?: Record<string, unknown> }): boolean;
  /** The host draws Share in its own chrome (Key: one Share button in every tab strip, for every
   *  kind of content): the ribbon leaves out its own Share button. Export requests still come
   *  through `file` (page "export"). */
  shareInChrome?: boolean;
  /** Opens a document elsewhere (Key: a new tab) for File › Open / New, and for a document a command made
   *  (`doc`: a document the host already has open, which a `DocxEditor` shows with `open: { attach: doc }`;
   *  untitled and unsaved). Without it the editor replaces its document. */
  openDocument?(open: { path: string } | { new: true; template?: string } | { doc: number; title?: string }): void;
  /** Presents a deck (Slide Show from the start or a slide): the host's show window on the chosen
   *  display and its presenter view. Without it the editor shows Reading View full screen. */
  present?(request: { doc: number; from: number; rehearse?: boolean }): void;
  /** The system clipboard with RTF (Electron's clipboard); without it the editor uses the web clipboard (text and HTML). */
  clipboard?: {
    write(data: { text: string; html?: string; rtf?: string }): void;
    /** RTF on the clipboard, if any (the paste event carries text and HTML only). */
    readRtf?(): string | null;
    /** A citation copied in the host app (Copy reference, Copy in-text citation): the works a
     *  paste cites at the caret instead of pasting their text; null for anything else. */
    citation?(data: Pick<DataTransfer, "getData">): CiteItemRef[] | null;
  };
  /** The host's entries for a text selection (Key: its `text/selection` menu: Look up, plugins'
   *  actions), drawn after the editor's own in the mini toolbar. A React hook: called on every
   *  render with the selected text, or null without one. */
  useSelectionMenu?(text: string | null): readonly SelectionMenuEntry[];
}

/** One host entry for a text selection. */
export interface SelectionMenuEntry {
  label: string;
  icon?: string;
  disabled?: boolean;
  run(): void;
}

export type { DocCitation };
