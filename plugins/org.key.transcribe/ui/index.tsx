// org.key.transcribe in the renderer (docs/architecture/plugin-packages.md): loaded by the shell
// from the packages' ui/index.tsx, never imported. It provides the `org.key.transcribe.transcriber`
// seam over its typed actions (media.transcribe, media.transcribe.cancel); Media's transcript
// draws Transcribe from it, and it goes when Transcription is switched off.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { TRANSCRIBER_SEAM, type Transcribed, type Transcriber } from "./api";

export const transcriber: Transcriber = {
  transcribe: (workspaceId, source, language) => bridge().action("media.transcribe", { workspaceId, source, ...(language ? { language } : {}) }) as Promise<Transcribed>,
  cancel: async (workspaceId, source) => {
    await bridge().action("media.transcribe.cancel", { workspaceId, source });
  },
};

provideSeam<Transcriber>("org.key.transcribe", TRANSCRIBER_SEAM, transcriber);
