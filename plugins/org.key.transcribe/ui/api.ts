// org.key.transcribe's renderer seam (`org.key.transcribe.transcriber`), as other plugins' UI
// may import it (types only): Media's transcript offers Transcribe through it while this
// plugin is on.
export const TRANSCRIBER_SEAM = "org.key.transcribe.transcriber";

export interface Transcribed {
  source: string;
  cues: number;
  language?: string | null;
  model: string;
}

export interface Transcriber {
  /** Recognises the source's speech on this computer and keeps it as its transcript. */
  transcribe(workspaceId: string, sourceId: string, language?: string): Promise<Transcribed>;
  /** Stops the transcription running for the source. */
  cancel(workspaceId: string, sourceId: string): Promise<void>;
}
