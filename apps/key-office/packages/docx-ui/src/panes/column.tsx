// The open panes of one side, stacked in a column with Key's pane chrome: a title bar with
// "move to the other side" and close, a resize edge toward the document, the width kept per side.
import { useEffect, useRef, useState } from "react";
import type { EditorController } from "../state/editor";
import { paneFor, useEditorState } from "../state/editor";
import { closePane, Glyph, IconButton, paneSpec, syncPanes } from "./kit";
import { ReadAloudPlayer } from "./read-aloud";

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
export function paneSide(id: string): "left" | "right" | undefined {
  const saved = store.get(`kdx.pane.side.${id}`);
  if (saved === "left" || saved === "right") return saved;
  return paneFor(id)?.side;
}
const sideListeners = new Set<() => void>();
function setPaneSide(id: string, side: "left" | "right") {
  store.set(`kdx.pane.side.${id}`, side);
  for (const l of sideListeners) l();
}

/** The open panes on one side of the document (DocxEditor places one left and one right of the canvas). */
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

  const ids = open.filter((id) => paneFor(id) && paneSide(id) === side);
  const defaultWidth = Math.max(240, ...ids.map((id) => paneSpec(id)?.width ?? 260));
  const [width, setWidth] = useState(() => Number(store.get(`kdx.pane.width.${side}`)) || 0);
  const shown = Math.min(560, Math.max(200, width || defaultWidth));
  const drag = useRef<{ x: number; w: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const player = side === "right" ? <ReadAloudPlayer editor={editor} /> : null;
  if (!ids.length) return player ? <div className="kdxp-column" data-side="right" style={{ width: 0, border: 0 }}>{player}</div> : null;
  return (
    <aside className="kdxp-column" data-side={side} style={{ width: shown }} aria-label={side === "left" ? "Left panes" : "Right panes"}>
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
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, w: shown };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const dx = e.clientX - drag.current.x;
          setWidth(Math.min(560, Math.max(200, drag.current.w + (side === "left" ? dx : -dx))));
        }}
        onPointerUp={() => {
          drag.current = null;
          setDragging(false);
          store.set(`kdx.pane.width.${side}`, String(Math.round(shown)));
        }}
        onDoubleClick={() => {
          setWidth(0);
          store.set(`kdx.pane.width.${side}`, "");
        }}
      />
    </aside>
  );
}
