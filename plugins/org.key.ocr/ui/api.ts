// org.key.ocr's renderer seam (`org.key.ocr.recognizer`), as other plugins' UI may import it
// (types only): the PDF reader offers Recognize Text through it while this plugin is on, and
// reads the recognised pages' text through it.
export const RECOGNIZER_SEAM = "org.key.ocr.recognizer";

export interface RecognizedCharacter {
  value: string;
  bounds?: { left: number; top: number; right: number; bottom: number };
}

/** A recognised page, in the reader's `NativeTextPage` shape. */
export interface RecognizedPage {
  page: number;
  text: string;
  characters: RecognizedCharacter[];
}

export interface Recognized {
  source: string;
  hash: string;
  /** vision or tesseract. */
  engine: string;
  /** The pages text was found on. */
  pages: number[];
  /** The pages read. */
  read: number;
  characters: number;
}

export interface Recognizer {
  /** Recognises the text of a PDF source's pages without text (or `pages`) on this computer. */
  recognize(workspaceId: string, sourceId: string, options?: { pages?: number[]; languages?: string[] }): Promise<Recognized>;
  /** Stops the recognition running for the source. */
  cancel(workspaceId: string, sourceId: string): Promise<void>;
  /** The recognised pages of the PDF file `hash`. */
  text(workspaceId: string, hash: string): Promise<RecognizedPage[]>;
}
