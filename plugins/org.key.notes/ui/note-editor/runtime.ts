import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import type { CitedWork, DraggedItem, ItemLink, NoteCheckIssue, NoteCheckRequest, NoteCiteItem, NoteCiteRequest, NoteCiteResult, NoteCiteStyle, SourceRef, WorkCardHandle, WorkCardRequest } from "./types";

/** What the @ source picker inserts when an item is chosen. */
export type PickMode = "link" | "embed" | "quote" | "cite" | "map";

export interface UrlPromptRequest {
  title: string;
  placeholder: string;
  initial?: string;
  submit: (url: string) => void;
}

/**
 * Bridge between the ProseMirror side (extensions, node views) and the React
 * component that owns the props. One per mounted NoteEditor.
 */
export interface NoteRuntime {
  placeholder(): string;
  search(query: string, mode: PickMode): Promise<SourceRef[]>;
  /** Matches in the text and by meaning, which take longer; empty when not offered. */
  searchMore(query: string, mode: PickMode): Promise<SourceRef[]>;
  cite(ref: SourceRef, page?: number): Promise<string | undefined>;
  /** The note's in-text citations rendered together (numbering, disambiguation), in order. */
  citeMany?(cites: { id: string; page?: number }[]): Promise<string[]>;
  /** The reference list of these sources in the chosen style (HTML of its entries). */
  bibliography?(ids: string[]): Promise<{ entries: { id: string; html: string; text: string }[]; hangingIndent: boolean } | undefined>;
  /** The note's citations and reference list in one engine call, in the note's style. */
  renderNote?(request: NoteCiteRequest): Promise<NoteCiteResult>;
  /** The reference checker. */
  checkNote?(request: NoteCheckRequest): Promise<NoteCheckIssue[]>;
  /** The note's own style and language (empty: Settings › Citations). */
  citationStyle(): NoteCiteStyle;
  /** Saves the note's own style (absent where a note can't keep one). */
  setCitationStyle?(style: NoteCiteStyle): void;
  listStyles?(): Promise<{ styles: { id: string; title: string; shortTitle?: string }[]; locales: { code: string; name: string }[]; style: string; locale?: string }>;
  restoreSource?(id: string): Promise<void>;
  /** Opens the citation picker: a new citation at `range` (a trigger to replace), or the citation there. */
  pickCitation(range: { from: number; to: number }): void;
  /** Works picked in the citation finder (the Citations pane's Replace); null when cancelled. */
  chooseWorks(initial: NoteCiteItem[], at: { from: number; to: number }): Promise<NoteCiteItem[] | null>;
  /** Short details of cited works (absent: the host gives none). */
  describeWorks?(ids: string[]): Promise<CitedWork[]>;
  /** The host's card over a citation's works. */
  showWork?(request: WorkCardRequest): WorkCardHandle | void;
  /** Opens the "Check references" panel. */
  openCheck(): void;
  /** Items dropped in at [from, to): offers to turn the links into embeds or citations. */
  dropped(items: DraggedItem[], from: number, to: number): void;
  resolve(id: string): Promise<SourceRef | null>;
  /** `placement: "split"` opens it beside the note (a cited work, S10). */
  open(id: string, page?: number, quote?: string, placement?: "tab" | "split"): void;
  openItem(item: ItemLink): void;
  promptUrl(request: UrlPromptRequest): void;
  /** Stores an image file in the workspace and answers its `media/…` path; null when notes can't store files here. */
  saveImage: ((file: File) => Promise<string>) | null;
  /** A URL the editor can load for an image's `src`. */
  mediaUrl(src: string): string;
  pickMode: PickMode;
  /** query the latest finished source search was for (drives the "Searching…" row) */
  lastSourceQuery: string | null;
  /** The query whose text and meaning matches are on their way. */
  moreQuery: string | null;
  morePending: boolean;
}

export const NoteRuntimeExtension = Extension.create<{ runtime: NoteRuntime | null }>({
  name: "noteRuntime",
  addOptions() {
    return { runtime: null };
  },
});

export function getRuntime(editor: Editor): NoteRuntime | null {
  const ext = editor.extensionManager.extensions.find((e) => e.name === "noteRuntime");
  return (ext?.options as { runtime: NoteRuntime | null } | undefined)?.runtime ?? null;
}
