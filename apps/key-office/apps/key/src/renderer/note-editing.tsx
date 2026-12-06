// The note editor where the shell and other areas show Markdown as notes do (a database row's
// body, a Markdown file, previews): org.key.notes's editor through its `org.key.notes.editing`
// seam, never an import. While notes is turned off the Markdown stays as it is: shown as plain
// text where it is only read, and editable as Markdown where it was editable, so nothing is lost
// and nothing is rewritten.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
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

// R21: one comment editor everywhere. A comment is note Markdown, written in org.key.notes's
// `CommentEditor` (compact toolbar, @ to cite, [[ to link, ⌘↩ saves, Escape cancels) and shown
// with its note editor read-only, so a comment reads the same wherever it is shown. While notes
// is off (or there is no workspace to cite from) the reader's own box and display stand in.
type Sources = ReturnType<NotesEditing["noteSources"]>;
const commentSources = new Map<string, Sources>();
function commentSourcesFor(notes: NotesEditing, workspaceId: string | undefined): Sources | undefined {
  const invoke = (window as unknown as { key?: { invoke?: Parameters<NotesEditing["noteSources"]>[0] } }).key?.invoke;
  if (!workspaceId || !invoke) return undefined;
  if (!commentSources.has(workspaceId)) commentSources.set(workspaceId, notes.noteSources(invoke, workspaceId));
  return commentSources.get(workspaceId);
}

export interface CommentNoteEditorProps {
  workspaceId?: string;
  value: string;
  /** The Markdown as it is typed (the note editor sends it after a pause and on leaving). */
  onChange: (markdown: string) => void;
  /** ⌘↩. */
  onSubmit: (markdown: string) => void;
  /** Escape. */
  onCancel?: () => void;
  autoFocus?: boolean;
  placeholder?: string;
  className?: string;
  /** What stands in while notes is off. */
  fallback: () => ReactNode;
}

export function CommentNoteEditor({ workspaceId, fallback, ...props }: CommentNoteEditorProps) {
  const notes = useNotesEditing();
  const sources = notes && commentSourcesFor(notes, workspaceId);
  if (!notes || !sources) return <>{fallback()}</>;
  return <notes.CommentEditor {...sources} {...props} />;
}

/** A comment as notes show it (read-only); `fallback` while notes is off. */
export function CommentNote({ markdown, workspaceId, className, fallback }: { markdown: string; workspaceId?: string; className?: string; fallback: () => ReactNode }) {
  const notes = useNotesEditing();
  const sources = notes && commentSourcesFor(notes, workspaceId);
  if (!notes || !sources) return <>{fallback()}</>;
  return <notes.NoteEditor {...sources} value={markdown} onChange={() => {}} readOnly compact variant="comment" className={["ne-comment", "kx-comment-note", className].filter(Boolean).join(" ")} />;
}

/** Part of a note editor or of what it opens over the page (its slash and @ menus, link prompt,
 *  citation picker): a popover holding a comment editor counts these as inside it. */
export function withinNoteEditor(target: Node | null): boolean {
  for (let node = target instanceof Element ? target : (target?.parentElement ?? null); node; node = node.parentElement) {
    for (const name of node.classList) if (name.startsWith("ne-") || name.startsWith("kx-cite-finder")) return true;
  }
  return false;
}
