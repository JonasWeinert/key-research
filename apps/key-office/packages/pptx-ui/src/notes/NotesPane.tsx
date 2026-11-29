// The notes pane under the slide (Normal view): the current slide's speaker notes, edited in the
// host as a text story of their own (`NotesStory`: laid out at the pane's width, drawn by the
// host on a paper surface, with the caret, selection, input method and spelling marks over it).
// Its top edge drags to resize (`chrome.notesHeight`); View › Notes and the status bar's Notes
// button show and hide it. Notes cite as slides do: typing goes through the editor, so `@` after
// a space and ⌃⌘C open Key's citations at the notes' caret (see `citations/index.ts`).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useDeck, type PptxController } from "../state/controller";
import { NotesStory } from "./story";

/** The pane's height range in px (the slide keeps the rest). */
export const NOTES_MIN_HEIGHT = 48;
export const NOTES_DEFAULT_HEIGHT = 96;
export const clampNotesHeight = (h: number, viewport: number) => Math.max(NOTES_MIN_HEIGHT, Math.min(viewport * 0.6, h));

/** Notes of a slide from `query.text` (one section per slide), when no patch said yet. */
async function readNotes(editor: PptxController, index: number): Promise<string> {
  const r = await editor.client.run("query.text", { doc: editor.state.doc });
  return (r.sections?.[index]?.notes ?? []).join("\n");
}

export function NotesPane({ editor }: { editor: PptxController }) {
  const current = useDeck((d) => d.current, editor);
  const known = useDeck((d) => d.notes, editor);
  const height = useDeck((_d, c) => c.notesHeight, editor);
  const pane = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const story = useRef<NotesStory | null>(null);
  const [read, setRead] = useState<{ index: number; text: string } | null>(null);

  useLayoutEffect(() => {
    const s = new NotesStory(body.current!, editor);
    story.current = s;
    return () => {
      story.current = null;
      s.destroy();
    };
  }, [editor]);

  // The prompt shows over empty notes: the patches' plain text (`deck.notes`), else asked for.
  useEffect(() => {
    if (known !== null) return;
    let live = true;
    readNotes(editor, current).then(
      (text) => live && setRead({ index: current, text }),
      () => live && setRead({ index: current, text: "" }),
    );
    return () => {
      live = false;
    };
  }, [editor, current, known]);
  const text = known ?? (read?.index === current ? read.text : null);
  useEffect(() => {
    story.current?.setEmpty(text === null || text.trim() === "");
  }, [text]);

  return (
    <div ref={pane} className="kpx-notes" style={{ height }} aria-label={`Notes for slide ${current + 1}`} role="region">
      <div
        className="kpx-notes-edge"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize notes"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const el = e.currentTarget;
          el.setPointerCapture(e.pointerId);
          const y0 = e.clientY;
          const h0 = height;
          const move = (ev: PointerEvent) => {
            if (pane.current) pane.current.style.height = `${clampNotesHeight(h0 - (ev.clientY - y0), window.innerHeight)}px`;
          };
          const up = (ev: PointerEvent) => {
            el.removeEventListener("pointermove", move);
            el.removeEventListener("pointerup", up);
            editor.setChrome({ notesHeight: clampNotesHeight(h0 - (ev.clientY - y0), window.innerHeight) });
          };
          el.addEventListener("pointermove", move);
          el.addEventListener("pointerup", up);
        }}
        onDoubleClick={() => editor.setChrome({ notesHeight: NOTES_DEFAULT_HEIGHT })}
      />
      <div ref={body} />
    </div>
  );
}
