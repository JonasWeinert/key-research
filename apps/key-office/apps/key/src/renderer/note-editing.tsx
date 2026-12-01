// The note editor where the shell and other areas show Markdown as notes do (a database row's
// body, a Markdown file, previews): org.key.notes's editor through its `org.key.notes.editing`
// seam, never an import. While notes is turned off the Markdown stays as it is: shown as plain
// text where it is only read, and editable as Markdown where it was editable, so nothing is lost
// and nothing is rewritten.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useSeam } from "./contributions/seams";
import { isPluginEnabled, subscribePlugins } from "./contributions/lifecycle";
import { markdownToPlainText } from "./markdown-plain-text";
import "./note-editing.css";
import type { NotesEditing, NoteEditorProps } from "../../../../../../plugins/org.key.notes/ui/api";

export type { NotesEditing, NoteEditorProps };

/** Whether org.key.notes is on: where the shell offers to make or list notes (Home's New note,
 *  the sidebar's notes, New note with these), which need no editor. */
export function useNotesOn(): boolean {
  return useSyncExternalStore(subscribePlugins, () => isPluginEnabled("org.key.notes"));
}

/** The notes plugin's editing seam while it is on, else undefined. */
export function useNotesEditing(): NotesEditing | undefined {
  return useSeam<NotesEditing>("org.key.notes.editing");
}

/** Markdown without the editor, while notes is off: the text where it is only read, the source
 *  where it is edited (saved like the editor saves, after a pause and on leaving). */
export function PlainMarkdown({ value, onChange, readOnly, placeholder, className }: Pick<NoteEditorProps, "value" | "onChange" | "readOnly" | "placeholder" | "className">) {
  const [text, setText] = useState(value);
  const sent = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (value !== sent.current) setText((sent.current = value));
  }, [value]);
  const flush = (next: string) => {
    clearTimeout(timer.current);
    if (next !== sent.current) onChange((sent.current = next));
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  if (readOnly || !onChange) return <p className={`kx-note-plain ${className ?? ""}`}>{markdownToPlainText(value)}</p>;
  return (
    <div className="kx-note-plain-wrap">
      <p className="kx-note-plain-hint">Notes is turned off in Settings › Plugins, so this shows its Markdown.</p>
    <textarea
      className={`kx-note-plain kx-note-plain-source ${className ?? ""}`}
      aria-label="Markdown"
      value={text}
      placeholder={placeholder}
      spellCheck
      onChange={(e) => {
        const next = e.target.value;
        setText(next);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => flush(next), 400);
      }}
      onBlur={(e) => flush(e.target.value)}
    />
    </div>
  );
}
