// Public surface of @key/pptx-ui: the presentation editor on @key/office-kit.
export { PptxEditor, type PptxEditorProps, type PptxOpen } from "./PptxEditor";
export { PptxController, pptxRegistry, usePptx, useDeck, type Chrome, type DeckMode } from "./state/controller";
export type { DeckPatch, DeckState, SectionInfo, SlideInfo } from "./engine/deck";
export { slideIndex } from "./engine/deck";
export { pptxRibbon } from "./ribbon/spec";
export { TABS, CONTEXTUAL, ALL_TABS, findCommand, searchEntries } from "./ribbon/tabs";
export { EngineClient, WebSocketTransport, type Transport } from "@key/office-kit";
export type { HostIntegration } from "@key/office-kit";
