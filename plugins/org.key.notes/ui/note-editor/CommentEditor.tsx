// R21: one comment editor everywhere (PDF and web readers, reading mode, media, Word and
// PowerPoint panes). It is the note editor with the `comment` preset: the same extensions,
// schema and Markdown (`serializeNote`), a compact bubble toolbar, no block gutter, a shorter
// slash menu, ⌘↩ to save and Escape to cancel. A comment is note Markdown; the readers' older
// comment dialect (`**`, `_`, `` ` ``) is a subset of it, so existing comments read unchanged.
import type { JSX } from "react";
import NoteEditor from "./LazyNoteEditor";
import type { NoteEditorProps } from "./types";

export const COMMENT_PLACEHOLDER = "Comment… @ to cite, [[ to link";

export type CommentEditorProps = Omit<NoteEditorProps, "variant" | "compact"> & {
  /** ⌘↩: the comment's Markdown. */
  onSubmit: (markdown: string) => void;
  /** Escape. */
  onCancel?: () => void;
};

export function commentEditorProps(props: CommentEditorProps): NoteEditorProps {
  return {
    ...props,
    variant: "comment",
    compact: true,
    placeholder: props.placeholder ?? COMMENT_PLACEHOLDER,
    className: ["ne-comment", props.className].filter(Boolean).join(" "),
  };
}

export default function CommentEditor(props: CommentEditorProps): JSX.Element | null {
  return <NoteEditor {...commentEditorProps(props)} />;
}
