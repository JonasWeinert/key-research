// Public surface of @key/office-kit: the office editors' shared frame. Subpaths reach the rest
// (`@key/office-kit/ribbon/model`, `…/dialogs` (Sheet, fields, prompts), `…/dialogs/form`,
// `…/panes/kit`, `…/canvas/view`…).
export * from "./engine/protocol";
export { EngineClient, type Transport, type Reply, type CallOptions } from "./engine/client";
export { WebSocketTransport, HostError } from "./engine/transport-ws";
export type * from "./host/integration";
export {
  EditorController,
  EditorContext,
  EditorRegistry,
  kitRegistry,
  useEditor,
  useEditorState,
  registerDialog,
  registerPane,
  registerUiCommand,
  registerRibbonGroup,
  registerInputDialog,
} from "./state/editor";
export type { DocumentViewport, DocumentPointerEvent, ContextMenuRequest, EditorSnapshot, OpenDialog, DialogComponent, PaneDefinition, RibbonGroupDefinition, InputDialog, UiCommand, Decoration } from "./state/editor";
export { DocumentView, canvasOf, CanvasView, perf, PX_PER_PT, MIN_ZOOM, MAX_ZOOM, setTileBudget, DEFAULT_TILE_BUDGET } from "./canvas";
export type { TileSurface } from "./canvas/tiles";
export { Icon, iconFor, hasIcon, type IconName } from "./icons";
export { Ribbon, ribbonSpec, StatusBarFrame, StatusItem, ZoomSlider, registerStatusItem, type StatusBarItemSpec, MenuPopover, Popover, runCommand, type RibbonSpec, type TabDef, type GroupDef, type Control, type MenuItem, type MenuSpec } from "./ribbon";
export { PaneColumn } from "./panes/column";
export { CitationLayer, registerCitations, citationsApi, controllerFor, CITATIONS_PANE, CHECK_PANE, type CitationTarget, type CitationsApi, type CitationsSnapshot, type CitationInfo, type WorkInfo, type ConvertMode } from "./citations";
