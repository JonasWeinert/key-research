import { useLayoutEffect, useRef } from "react";
import type { EditorController } from "../state/editor";
import { useEditorState } from "../state/editor";
import "./canvas.css";
import type { TileSurface } from "./tiles";
import { CanvasView } from "./view";

const views = new WeakMap<EditorController, CanvasView>();

/** The canvas showing `editor`'s document, if one is mounted (ui.* commands, the dev harness). */
export function canvasOf(editor: EditorController): CanvasView | undefined {
  return views.get(editor);
}

/** Makes `view` the canvas `canvasOf(editor)` answers (a view an editor mounts itself, as
 *  pptx-ui's slide canvas does); the returned function forgets it. */
export function registerCanvas(editor: EditorController, view: CanvasView): () => void {
  views.set(editor, view);
  return () => {
    if (views.get(editor) === view) views.delete(editor);
  };
}

/** The document: pages, caret, selection, rulers and keyboard input. */
export function DocumentView({ editor, className, tiles, suspended }: { editor: EditorController; className?: string; tiles?: TileSurface; suspended?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const dark = useEditorState((s) => !!(s.view.darkPage ?? s.view.extra?.darkMode));
  useLayoutEffect(() => {
    const view = new CanvasView(ref.current!, editor, { dark, tiles });
    views.set(editor, view);
    view.focus();
    return () => {
      view.destroy();
      if (views.get(editor) === view) views.delete(editor);
    };
    // The view follows `dark` itself (below); it is made once per editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);
  useLayoutEffect(() => {
    const view = views.get(editor);
    if (suspended) view?.suspend();
    else view?.resume();
  }, [editor, suspended]);
  useLayoutEffect(() => {
    views.get(editor)?.setDark(dark);
    ref.current?.classList.toggle("kdx-dark-pages", dark);
  }, [editor, dark]);
  return <div ref={ref} className={className} data-testid="kdx-document" />;
}
