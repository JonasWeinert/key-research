// org.key.ocr in the renderer (docs/architecture/plugin-packages.md): loaded by the shell from
// the packages' ui/index.tsx, never imported. It provides the `org.key.ocr.recognizer` seam over
// its typed actions (pdf.ocr, pdf.ocr.cancel, pdf.ocr.text); the PDF reader draws Recognize
// Text from it, and it goes when Text Recognition is switched off.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { RECOGNIZER_SEAM, type Recognized, type RecognizedPage, type Recognizer } from "./api";

export const recognizer: Recognizer = {
  recognize: (workspaceId, source, options) =>
    bridge().action("pdf.ocr", { workspaceId, source, ...(options?.pages ? { pages: options.pages } : {}), ...(options?.languages?.length ? { languages: options.languages } : {}) }) as Promise<Recognized>,
  cancel: async (workspaceId, source) => {
    await bridge().action("pdf.ocr.cancel", { workspaceId, source });
  },
  text: async (workspaceId, hash) => ((await bridge().action("pdf.ocr.text", { workspaceId, hash })) as { pages?: RecognizedPage[] }).pages ?? [],
};

provideSeam<Recognizer>("org.key.ocr", RECOGNIZER_SEAM, recognizer);
