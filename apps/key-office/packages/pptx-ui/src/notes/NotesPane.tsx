// The notes pane under the slide (Normal view): the current slide's speaker notes, typed as
// plain text and written to the slide as the typing pauses or the pane loses focus
// (`slide.notes`, one undo step each). Its top edge drags to resize; View › Notes and the status
// bar's Notes button show and hide it.
import { useEffect, useRef, useState } from "react";
import { useEditorState } from "@key/office-kit/state/editor";
import { useDeck, type PptxController } from "../state/controller";

const SAVE_MS = 700;

/** Notes of every slide from `query.text` (one section per slide), when patches don't carry them. */
async function readNotes(editor: PptxController, index: number): Promise<string> {
  const r = await editor.client.run("query.text", { doc: editor.state.doc });
  return (r.sections?.[index]?.notes ?? []).join("\n");
}

export function NotesPane({ editor }: { editor: PptxController }) {
  const current = useDeck((d) => d.current, editor);
  const known = useDeck((d) => d.notes, editor);
  const height = useDeck((_d, c) => c.notesHeight, editor);
  const rev = useEditorState((s) => s.rev);
  const [text, setText] = useState("");
  const draft = useRef<{ index: number; text: string; timer: number } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const pane = useRef<HTMLDivElement>(null);

  const flush = () => {
    const d = draft.current;
    if (!d) return;
    draft.current = null;
    window.clearTimeout(d.timer);
    void editor.client
      .run("cmd.run", { doc: editor.state.doc, id: "slide.notes", params: { text: d.text, index: d.index } })
      .then((r) => editor.apply(r.patch))
      .catch((e: unknown) => editor.host.notify?.(e instanceof Error ? e.message : String(e), "error"));
  };

  // The shown slide's notes, unless the user is typing in them.
  useEffect(() => {
    if (draft.current && draft.current.index !== current) flush();
    if (draft.current) return;
    if (known !== null) return setText(known);
    let live = true;
    readNotes(editor, current).then(
      (t) => live && !draft.current && setText(t),
      () => live && setText(""),
    );
    return () => {
      live = false;
    };
  }, [current, known, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={pane} className="kpx-notes" style={{ height }} aria-label="Notes">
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
            const h = Math.max(48, Math.min(window.innerHeight * 0.6, h0 - (ev.clientY - y0)));
            if (pane.current) pane.current.style.height = `${h}px`;
          };
          const up = (ev: PointerEvent) => {
            el.removeEventListener("pointermove", move);
            el.removeEventListener("pointerup", up);
            editor.setChrome({ notesHeight: Math.max(48, Math.min(window.innerHeight * 0.6, h0 - (ev.clientY - y0))) });
          };
          el.addEventListener("pointermove", move);
          el.addEventListener("pointerup", up);
        }}
        onDoubleClick={() => editor.setChrome({ notesHeight: 96 })}
      />
      <textarea
        ref={area}
        className="kpx-notes-text"
        value={text}
        placeholder="Click to add notes"
        spellCheck
        aria-label={`Notes for slide ${current + 1}`}
        onChange={(e) => {
          setText(e.target.value);
          const d = draft.current ?? { index: current, text: "", timer: 0 };
          window.clearTimeout(d.timer);
          d.text = e.target.value;
          d.timer = window.setTimeout(flush, SAVE_MS);
          draft.current = d;
        }}
        onBlur={flush}
        onKeyDown={(e) => {
          // Esc goes back to the slide, as in PowerPoint.
          if (e.key === "Escape") {
            e.preventDefault();
            flush();
            editor.focus();
          }
        }}
      />
    </div>
  );
}
