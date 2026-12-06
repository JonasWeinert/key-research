// The PDF reader's app-wide preferences (Settings › General › Reading), shared by the main
// process, the Settings page and every reader view.

/** How a PDF is sized when it opens: to the window's width, or so a whole page fits its height. */
export type ReaderFit = "width" | "page";

export interface ReaderSettings {
  /** Show a card for a citation when the pointer rests on it. */
  citationHover: boolean;
  /** Mark links and citations in the page text. */
  linkHighlights: boolean;
  /** The zoom a PDF opens at when it has no saved view. */
  fit: ReaderFit;
  /** Read Aloud (Annotate › Read Aloud) in the PDF reader and reading mode. */
  readAloud: ReadAloudSettings;
}

export interface ReadAloudSettings {
  /** A system voice by its id; empty: the voice of each sentence's language. */
  voice: string;
  /** A speech command of the user's own (a local or self-hosted text-to-speech program) that
   *  gets each sentence on stdin; empty: the system's speech. */
  command: string;
  /** Speed, 0.5 to 3 (1 = normal). */
  rate: number;
  skipHeadings: boolean;
  skipFootnotes: boolean;
  skipLineNumbers: boolean;
  /** In-text citations and the reference list. */
  skipCitations: boolean;
}

export const DEFAULT_READ_ALOUD: ReadAloudSettings = { voice: "", command: "", rate: 1, skipHeadings: false, skipFootnotes: true, skipLineNumbers: true, skipCitations: true };

export const DEFAULT_READER: ReaderSettings = { citationHover: true, linkHighlights: true, fit: "width", readAloud: DEFAULT_READ_ALOUD };

export function sanitizeReadAloud(input: unknown): ReadAloudSettings {
  const value = (input && typeof input === "object" ? input : {}) as Partial<ReadAloudSettings>;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const rate = typeof value.rate === "number" && Number.isFinite(value.rate) ? Math.min(3, Math.max(0.5, value.rate)) : 1;
  const flag = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  return {
    voice: text(value.voice, 100),
    command: text(value.command, 2000),
    rate,
    skipHeadings: flag(value.skipHeadings, DEFAULT_READ_ALOUD.skipHeadings),
    skipFootnotes: flag(value.skipFootnotes, DEFAULT_READ_ALOUD.skipFootnotes),
    skipLineNumbers: flag(value.skipLineNumbers, DEFAULT_READ_ALOUD.skipLineNumbers),
    skipCitations: flag(value.skipCitations, DEFAULT_READ_ALOUD.skipCitations),
  };
}

export function sanitizeReader(input: unknown): ReaderSettings {
  const value = (input && typeof input === "object" ? input : {}) as Partial<ReaderSettings>;
  return {
    citationHover: value.citationHover !== false,
    linkHighlights: value.linkHighlights !== false,
    fit: value.fit === "page" ? "page" : "width",
    readAloud: sanitizeReadAloud(value.readAloud),
  };
}
