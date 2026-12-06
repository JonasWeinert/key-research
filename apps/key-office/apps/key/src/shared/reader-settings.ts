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
}

export const DEFAULT_READER: ReaderSettings = { citationHover: true, linkHighlights: true, fit: "width" };

export function sanitizeReader(input: unknown): ReaderSettings {
  const value = (input && typeof input === "object" ? input : {}) as Partial<ReaderSettings>;
  return {
    citationHover: value.citationHover !== false,
    linkHighlights: value.linkHighlights !== false,
    fit: value.fit === "page" ? "page" : "width",
  };
}
