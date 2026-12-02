// The bytes of page pixels one renderer process keeps for its viewers, shared by every viewer in
// it: PDF readers (pdfjs/PdfJsBenchmarkApp's tile controller) and the DOCX editor's document
// canvases (@key/docx-ui's TileStore, set from renderer/docx). Each splits it between its
// viewers that are not suspended, never below what one of them shows. Which viewers stay warm
// at all is decided across windows by the main process (main/viewer-residency.ts).
export const MAX_RENDER_BYTES = 96 * 1024 * 1024;
