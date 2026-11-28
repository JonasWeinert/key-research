// Public surface of @key/docx-ui. DocxEditor is added by the canvas work.
export * from "./engine/protocol";
export { EngineClient, type Transport, type Reply } from "./engine/client";
export type * from "./host/integration";
export { EditorController, EditorContext, useEditor, useEditorState, registerDialog, registerPane, registerUiCommand, registerRibbonGroup } from "./state/editor";
export type { DocumentViewport, DocumentPointerEvent } from "./state/editor";
