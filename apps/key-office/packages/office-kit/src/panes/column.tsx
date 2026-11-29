// The open panes of one side, stacked in a column with Key's pane chrome: a title bar with
// "move to the other side" and close, a resize edge toward the document, the width kept per side.
import { useEffect, useRef, useState } from "react";
import { canvasOf } from "../canvas/DocumentView";
import type { EditorController, PaneDefinition } from "../state/editor";
import { useEditorState } from "../state/editor";
import { closePane, Glyph, IconButton, paneSpec, syncPanes } from "./kit";

const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* per-viewer convenience only */
    }
  },
};

/** Where a pane sits: the user's choice, else its default. */
export function paneSide(id: string, def: PaneDefinition | undefined): "left" | "right" | undefined {
  const saved = store.get(`kdx.pane.side.${id}`);
  if (saved === "left" || saved === "right") return saved;
  return def?.side;
}
const sideListeners = new Set<() => void>();
function setPaneSide(id: string, side: "left" | "right") {
  store.set(`kdx.pane.side.${id}`, side);
  for (const l of sideListeners) l();
}

/** The open panes on one side of the document (the editor places one left and one right of the canvas). */
export function PaneColumn({ side, editor }: { side: "left" | "right"; editor: EditorController }) {
  const open = useEditorState((s) => s.panes);
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    sideListeners.add(l);
    return () => void sideListeners.delete(l);
  }, []);
  // One column keeps the panes in step with the engine's view flags.
  useEffect(() => (side === "right" ? syncPanes(editor) : undefined), [editor, side]);

  const paneFor = (id: string) => editor.registry.paneFor(id);
  const ids = open.filter((id) => paneFor(id) && paneSide(id, paneFor(id)) === side);
  const defaultWidth = Math.max(240, ...ids.map((id) => paneSpec(editor, id)?.width ?? 260));
  const [width, setWidth] = useState(() => Number(store.get(`kdx.pane.width.${side}`)) || 0);
  const shown = Math.min(560, Math.max(200, width || defaultWidth));
  // A drag moves the column's edge without React: the width goes straight to the element once a
  // frame, the canvas keeps its tiles (stretched) until the drag ends, and the width is stored then.
  const column = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; w: number; now: number; frame: number; id: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const clamp = (w: number) => Math.min(560, Math.max(200, w));
  const endDrag = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    cancelAnimationFrame(d.frame);
    if (column.current) column.current.style.width = `${d.now}px`;
    setDragging(false);
    setWidth(d.now);
    store.set(`kdx.pane.width.${side}`, String(Math.round(d.now)));
    canvasOf(editor)?.setLiveResize(false);
  };

  const Accessory = side === "right" ? editor.registry.columnAccessory : undefined;
  const player = Accessory ? <Accessory editor={editor} /> : null;
  if (!ids.length) return player ? <div className="kdxp-column" data-side="right" style={{ width: 0, border: 0 }}>{player}</div> : null;
  return (
    <aside ref={column} className="kdxp-column" data-side={side} data-resizing={dragging || undefined} style={{ width: shown }} aria-label={side === "left" ? "Left panes" : "Right panes"}>
      {player}
      {ids.map((id) => {
        const def = paneFor(id)!;
        const Body = editor.host.panes?.[id] ?? def.component;
        const close = () => void closePane(editor, id);
        return (
          <section key={id} className="kdxp-pane" aria-label={def.title} data-pane={id}>
            <div className="kdxp-bar">
              <span>{def.title}</span>
              <IconButton label={side === "left" ? "Move to the right" : "Move to the left"} onClick={() => setPaneSide(id, side === "left" ? "right" : "left")}>
                <Glyph name="swap" size={11} />
              </IconButton>
              <IconButton label={`Close ${def.title}`} onClick={close}>
                <Glyph name="close" size={10} />
              </IconButton>
            </div>
            <div className="kdxp-scroll">
              <Body editor={editor} close={close} />
            </div>
          </section>
        );
      })}
      <div
        className="kdxp-resize"
        data-active={dragging || undefined}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panes"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, w: shown, now: shown, frame: 0, id: e.pointerId };
          canvasOf(editor)?.setLiveResize(true);
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || e.pointerId !== d.id) return;
          const dx = e.clientX - d.x;
          d.now = clamp(d.w + (side === "left" ? dx : -dx));
          d.frame ||= requestAnimationFrame(() => {
            d.frame = 0;
            if (drag.current === d && column.current) column.current.style.width = `${d.now}px`;
          });
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onDoubleClick={() => {
          setWidth(0);
          store.set(`kdx.pane.width.${side}`, "");
        }}
      />
    </aside>
  );
}
