// The document canvas: pages, tiles, caret, selection, handles, rulers, keyboard and pointer.
import { registerUiCommand } from "../state/editor";
import { canvasOf } from "./DocumentView";

export { DocumentView, canvasOf } from "./DocumentView";
export { CanvasView } from "./view";
export { perf } from "./perf";
export { setTileBudget, DEFAULT_TILE_BUDGET } from "./tiles";
export { PX_PER_PT, MIN_ZOOM, MAX_ZOOM } from "./geometry";

// File › Options › Advanced › Animation: the caret glides and fades, or jumps and blinks.
registerUiCommand("ui.caretAnimation", (editor, params) => {
  const view = canvasOf(editor);
  if (!view) return;
  const value = (params as { value?: boolean } | undefined)?.value;
  view.caret.animations = typeof value === "boolean" ? value : !view.caret.animations;
});
