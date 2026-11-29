// The notes pane under the slide (Normal view): the current slide's speaker notes, typed as
// plain text and written to the slide as the typing pauses or the pane loses focus
// (`slide.notes`, one undo step each). Its top edge drags to resize; View › Notes and the status
// bar's Notes button show and hide it. Notes cite as slides do: `@` after a space and ⌃⌘C open
// Key's finder at the caret; notes holding citations are written as the edit itself (the text
// changed between the same start and end), so their citations keep their links.
import { useEffect, useRef, useState } from "react";
import { useEditorState } from "@key/office-kit/state/editor";
import { controllerFor } from "@key/office-kit/citations";
import { useDeck, type PptxController } from "../state/controller";
import { citeInNotes, placeOf } from "../citations";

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

  /** The notes as the deck has them (what the draft is a change of). */
  const base = useRef<{ index: number; text: string } | null>(null);
  const flush = (): Promise<void> => {
    const d = draft.current;
    if (!d) return Promise.resolve();
    draft.current = null;
    window.clearTimeout(d.timer);
    const was = base.current?.index === d.index ? base.current.text : null;
    base.current = { index: d.index, text: d.text };
    const cited = controllerFor(editor)?.session.state.citations.some((c) => c.notes && c.slide === d.index);
    const write = cited && was !== null ? editNotes(editor, d.index, was, d.text) : editor.client.run("cmd.run", { doc: editor.state.doc, id: "slide.notes", params: { text: d.text, index: d.index } }).then((r) => editor.apply(r.patch));
    return write.catch((e: unknown) => editor.host.notify?.(e instanceof Error ? e.message : String(e), "error"));
  };
  /** `@` after a space (the `@` goes) or ⌃⌘C: Key's finder for a citation at the caret. */
  const cite = async (value: string, offset: number) => {
    await flush();
    const index = current;
    try {
      await citeInNotes(editor, value, offset);
    } finally {
      await editor.client.run("cmd.run", { doc: editor.state.doc, id: "text.exit", params: {} }).then((r) => editor.apply(r.patch)).catch(() => undefined);
      const t = await readNotes(editor, index).catch(() => value);
      base.current = { index, text: t };
      if (!draft.current) setText(t);
      area.current?.focus();
    }
  };

  // The shown slide's notes, unless the user is typing in them.
  useEffect(() => {
    if (draft.current && draft.current.index !== current) flush();
    if (draft.current) return;
    if (known !== null) {
      base.current = { index: current, text: known };
      return setText(known);
    }
    let live = true;
    readNotes(editor, current).then(
      (t) => {
        if (!live || draft.current) return;
        base.current = { index: current, text: t };
        setText(t);
      },
      () => live && setText(""),
    );
    return () => {
      live = false;
    };
  }, [current, known, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => void flush(), []); // eslint-disable-line react-hooks/exhaustive-deps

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
          const value = e.target.value;
          const caret = e.target.selectionStart ?? value.length;
          // `@` typed after a space or at the start: the finder instead of the character.
          if (value.length === text.length + 1 && value[caret - 1] === "@" && (caret === 1 || /[\s(\[{"“‘'—–-]/.test(value[caret - 2] ?? "")) && controllerFor(editor)) {
            const without = value.slice(0, caret - 1) + value.slice(caret);
            setText(without);
            const d = draft.current ?? { index: current, text: "", timer: 0 };
            d.text = without;
            draft.current = d;
            void cite(without, caret - 1);
            return;
          }
          setText(value);
          const d = draft.current ?? { index: current, text: "", timer: 0 };
          window.clearTimeout(d.timer);
          d.text = e.target.value;
          d.timer = window.setTimeout(flush, SAVE_MS);
          draft.current = d;
        }}
        onBlur={flush}
        onKeyDown={(e) => {
          // ⌃⌘C: cite here, as in the slide's text.
          if (e.code === "KeyC" && e.metaKey && e.ctrlKey && !e.altKey) {
            e.preventDefault();
            const value = e.currentTarget.value;
            if (!draft.current && value !== (base.current?.text ?? value)) draft.current = { index: current, text: value, timer: 0 };
            void cite(value, e.currentTarget.selectionEnd ?? value.length);
            return;
          }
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

/** Writes the notes' change as an edit of the text between the first and last characters that
 *  differ (`text.edit` in the notes, select, type or delete), so runs outside it, citations among
 *  them, keep their formatting and links. One undo step, as `slide.notes` is. */
async function editNotes(editor: PptxController, index: number, was: string, now: string): Promise<void> {
  const a = [...was];
  const b = [...now];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const from = placeOf(was, a.slice(0, start).join("").length);
  const to = placeOf(was, a.slice(0, a.length - end).join("").length);
  const insert = b.slice(start, b.length - end).join("");
  if (from[0] === to[0] && from[1] === to[1] && !insert) return;
  // One request, so a click on the slide meanwhile can't come between the steps; one undo step.
  const commands = [
    { id: "slide.go", params: { index } },
    { id: "text.edit", params: { notes: true, at: from } },
    { id: "text.select", params: { anchor: from, caret: to } },
    insert ? { id: "text.insert", params: { text: insert } } : { id: "text.delete", params: {} },
    { id: "text.exit", params: {} },
    // The slide shown stays (the notes may be those of the slide just left).
    ...(editor.deck.current !== index ? [{ id: "slide.go", params: { index: editor.deck.current } }] : []),
  ];
  const r = (await (editor.client.run as unknown as (c: string, a: unknown) => Promise<{ patch: never }>)("cmd.runSteps", { doc: editor.state.doc, label: "Edit Notes", commands }));
  editor.apply(r.patch);
}
