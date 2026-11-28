// Public surface of @key/docx-ui.
export * from "./engine/protocol";
export { EngineClient, type Transport, type Reply, type CallOptions } from "./engine/client";
export { WebSocketTransport, HostError } from "./engine/transport-ws";
export type * from "./host/integration";
export { EditorController, EditorContext, useEditor, useEditorState, registerDialog, registerPane, registerUiCommand, registerRibbonGroup, registerInputDialog } from "./state/editor";
export type { DocumentViewport, DocumentPointerEvent, ContextMenuRequest, EditorSnapshot } from "./state/editor";
export { DocxEditor, type DocxEditorProps, type DocxOpen } from "./DocxEditor";
export { DocumentView, perf, PX_PER_PT, setTileBudget, DEFAULT_TILE_BUDGET } from "./canvas";
export { citationsApi, CITATIONS_PANE, type CitationsApi, type CitationsSnapshot, type CitationInfo, type WorkInfo, type ConvertMode } from "./citations";
export type { CiteStatus, LibStatus } from "./citations/library";
export type { Origin } from "./citations/model";
