// Recognize Text (OCR) in the PDF reader, while Text Recognition (org.key.ocr) is on: the text
// recognised in a scanned PDF's pages is read in when the PDF opens, so its pages select, find
// and anchor highlights; a PDF whose analysis found no text (`no_text`) offers to recognise it,
// and the palette has Recognize Text for any library PDF. The pages are drawn as they are.
import { useCallback, useEffect, useRef, useState } from "react";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { setRecognizedText } from "@key-reader/pdfjs/reader-model";
import type { NativeTextPage } from "@key-reader/engines/types";

/** What the reader uses of `org.key.ocr.recognizer` (org.key.ocr's ui/api.ts), by name. */
export interface Recognizer {
  recognize(workspaceId: string, sourceId: string, options?: { pages?: number[]; languages?: string[] }): Promise<{ pages: number[]; engine: string }>;
  cancel(workspaceId: string, sourceId: string): Promise<void>;
  text(workspaceId: string, hash: string): Promise<NativeTextPage[]>;
}
export const RECOGNIZER_SEAM = "org.key.ocr.recognizer";

export interface RecognizeText {
  /** Text Recognition is on and the PDF is in a library. */
  available: boolean;
  running: boolean;
  /** Pages with recognised text. */
  recognized: number;
  run(): Promise<void>;
  cancel(): void;
}

/** Loads the PDF `hash`'s recognised text into the reader and runs recognition for it. */
export function useRecognizeText({ hash, workspaceId, sourceId, reload, onNotice }: {
  hash?: string;
  workspaceId?: string;
  /** The library source of this PDF. */
  sourceId: () => Promise<string | undefined>;
  /** Reads these pages' text layers again. */
  reload: (pages: number[]) => void;
  onNotice: (message: string) => void;
}): RecognizeText {
  const recognizer = useSeam<Recognizer>(RECOGNIZER_SEAM);
  const [running, setRunning] = useState(false);
  const [recognized, setRecognized] = useState(0);
  const source = useRef<string | undefined>(undefined);
  const load = useCallback(async () => {
    if (!recognizer || !hash || !workspaceId) return [];
    const pages = await recognizer.text(workspaceId, hash).catch(() => [] as NativeTextPage[]);
    setRecognizedText(hash, pages);
    setRecognized(pages.length);
    return pages.map((p) => p.page);
  }, [recognizer, hash, workspaceId]);
  useEffect(() => {
    void load().then((pages) => pages.length && reload(pages));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);
  const run = useCallback(async () => {
    if (!recognizer || !workspaceId || running) return;
    setRunning(true);
    try {
      source.current = await sourceId();
      if (!source.current) throw new Error("This PDF is not in the library");
      const done = await recognizer.recognize(workspaceId, source.current);
      const pages = await load();
      reload(pages);
      onNotice(done.pages.length ? `Text recognised on ${done.pages.length} ${done.pages.length === 1 ? "page" : "pages"}` : "No text was found on the pages without text");
    } catch (error) {
      onNotice(String(error).replace(/^Error: /, ""));
    } finally {
      setRunning(false);
    }
  }, [recognizer, workspaceId, running, sourceId, load, reload, onNotice]);
  const cancel = useCallback(() => {
    if (recognizer && workspaceId && source.current) void recognizer.cancel(workspaceId, source.current);
  }, [recognizer, workspaceId]);
  return { available: !!recognizer && !!workspaceId && !!hash, running, recognized, run, cancel };
}

/** The offer where the PDF has no text: Recognize Text, or the wait with Stop while it runs. */
export function RecognizeOffer({ recognize }: { recognize: RecognizeText }) {
  if (!recognize.available || (!recognize.running && recognize.recognized > 0)) return null;
  return (
    <div className="key-pdf-ocr" role="status">
      {recognize.running ? (
        <>
          <Waiting size={12} />
          <span>Recognizing text on this computer…</span>
          <button type="button" className="key-pdf-ocr-button" onClick={recognize.cancel}>
            Stop
          </button>
        </>
      ) : (
        <>
          <Icon name="text" />
          <span>This PDF has no text to select or search.</span>
          <button type="button" className="key-pdf-ocr-button accent" title="Read the text in the page images on this computer" onClick={() => void recognize.run()}>
            Recognize Text
          </button>
        </>
      )}
    </div>
  );
}
