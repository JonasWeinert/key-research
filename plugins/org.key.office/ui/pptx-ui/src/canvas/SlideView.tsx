// The slide canvas: the current slide on its pasteboard, fit to the window until the user zooms,
// drawn by the office kit's CanvasView (tiles at the zoom, caret, selection and handles from
// the patches, pointer, text editing through the kit's input sink).
import { useLayoutEffect, useRef } from "react";
import { canvasOf, registerCanvas } from "@key/office-kit/canvas/DocumentView";
import { CanvasView } from "@key/office-kit/canvas/view";
import type { TileSurface } from "@key/office-kit/canvas/tiles";
import { useDeck, type PptxController } from "../state/controller";

export function SlideView({ editor, className, tiles, suspended }: { editor: PptxController; className?: string; tiles?: TileSurface; suspended?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const current = useDeck((d) => d.current, editor);
  useLayoutEffect(() => {
    const view = new CanvasView(ref.current!, editor, { tiles, single: { page: editor.deck.current, fit: "slide", pad: 28 }, reportZoom: false, pointerZoom: true, onShownZoom: (shownZoom) => editor.setChrome({ shownZoom }) });
    const off = registerCanvas(editor, view);
    view.focus();
    return () => {
      off();
      view.destroy();
    };
    // Made once per editor; the slide shown follows `current` below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);
  useLayoutEffect(() => {
    canvasOf(editor)?.showPage(current);
  }, [editor, current]);
  useLayoutEffect(() => {
    const view = canvasOf(editor);
    if (suspended) view?.suspend();
    else view?.resume();
  }, [editor, suspended]);
  return <div ref={ref} className={`kpx-slideview ${className ?? ""}`} data-testid="kpx-slide" />;
}
