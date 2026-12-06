// R21: the comment field outside the notes plugin (media annotations, Word and PowerPoint
// comment panes, the readers): org.key.notes's CommentEditor through its `org.key.notes.editing`
// seam, never an import. A comment is note Markdown. While notes is off it is a plain box with
// the same keys (⌘↩ saves, Escape cancels), so nothing is lost.
import { type FocusEvent, type JSX, type KeyboardEvent } from "react";
import { useNotesEditing, type NotesEditing } from "./note-editing";
import { markdownToPlainText } from "./markdown-plain-text";
import { invoke as shimInvoke } from "./tauri-shim";
import type { Invoke } from "./library-api";
import "./comment-field.css";

export interface CommentFieldProps {
  workspaceId?: string;
  invoke?: Invoke;
  /** The comment's Markdown. */
  value: string;
  onChange: (markdown: string) => void;
  /** ⌘↩. */
  onSubmit?: (markdown: string) => void;
  /** Escape. */
  onCancel?: () => void;
  /** Focus left the field (its toolbar and menus count as inside). */
  onBlur?: () => void;
  autoFocus?: boolean;
  readOnly?: boolean;
  /** The field's accessible name. */
  label: string;
  placeholder?: string;
  className?: string;
}

/** What a comment says without its formatting: what files that hold plain comments get (citations
 *  keep their formatted text). */
export function commentText(markdown: string): string {
  return markdownToPlainText(markdown).trim();
}

/** Whether focus moved outside `from` (a toolbar or menu inside the field does not count). */
export function leftField(from: Element, to: EventTarget | null): boolean {
  return !(to instanceof Node && from.contains(to));
}

export function CommentField(props: CommentFieldProps) {
  const notes = useNotesEditing();
  const { workspaceId, value, onChange, onSubmit, onCancel, onBlur, autoFocus, readOnly, label, placeholder, className } = props;
  const blur = (e: FocusEvent<HTMLElement>) => {
    if (onBlur && leftField(e.currentTarget, e.relatedTarget)) onBlur();
  };
  const sources = notes && workspaceId ? sourcesFor(notes, props.invoke ?? (shimInvoke as Invoke), workspaceId) : undefined;
  if (notes && sources)
    return (
      <div className={`kx-comment-field ${className ?? ""}`} role="group" aria-label={label} onBlur={blur} onKeyDown={(e) => e.stopPropagation()}>
        <notes.CommentEditor
          value={value}
          onChange={onChange}
          onSubmit={(md) => onSubmit?.(md)}
          onCancel={onCancel}
          autoFocus={autoFocus}
          readOnly={readOnly}
          placeholder={placeholder}
          searchSources={sources.searchSources}
          resolveSource={sources.resolveSource}
          citationFinder={sources.citationFinder}
          onOpenSource={sources.onOpenSource}
          media={sources.media}
          searchItems={sources.searchItems}
          searchItemsMore={sources.searchItemsMore}
          citeLabel={sources.citeLabel}
          formatCitations={sources.formatCitations}
          renderCitations={sources.renderCitations}
          checkCitations={sources.checkCitations}
          restoreSource={sources.restoreSource}
          formatBibliography={sources.formatBibliography}
          onOpenItem={sources.onOpenItem}
        />
      </div>
    );
  return <PlainComment {...props} onBlurField={blur} />;
}

function PlainComment({ value, onChange, onSubmit, onCancel, autoFocus, readOnly, label, placeholder, className, onBlurField }: CommentFieldProps & { onBlurField: (e: FocusEvent<HTMLElement>) => void }) {
  if (readOnly) return <p className={`kx-comment-field kx-comment-plain ${className ?? ""}`}>{markdownToPlainText(value)}</p>;
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === "Escape" && onCancel) {
      e.preventDefault();
      onCancel();
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && onSubmit) {
      e.preventDefault();
      onSubmit(e.currentTarget.value);
    }
  };
  return (
    <textarea
      className={`kx-comment-field kx-comment-plain ${className ?? ""}`}
      aria-label={label}
      value={value}
      placeholder={placeholder}
      autoFocus={autoFocus}
      rows={2}
      spellCheck
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlurField}
      onKeyDown={keys}
    />
  );
}

/** Moves focus into a comment field drawn inside `root` (the editor or the plain box). */
export function focusCommentField(root: Element | null): boolean {
  const target = root?.querySelector<HTMLElement>('[contenteditable="true"], textarea');
  target?.focus();
  return !!target;
}

const sourcesCache = new Map<string, ReturnType<NotesEditing["noteSources"]>>();
function sourcesFor({ noteSources }: NotesEditing, invoke: Invoke, workspaceId: string) {
  if (!sourcesCache.has(workspaceId)) sourcesCache.set(workspaceId, noteSources(invoke, workspaceId));
  return sourcesCache.get(workspaceId)!;
}

/** A comment field bound to a workspace, for hosts that take one (office-kit's `HostIntegration.comments`).
 *  One component per workspace, so a re-render keeps the editor. */
export type BoundCommentField = (props: Omit<CommentFieldProps, "workspaceId" | "invoke">) => JSX.Element;
const bound = new Map<string, BoundCommentField>();
export function commentFieldFor(workspaceId: string, invoke?: Invoke): { Field: BoundCommentField; text: (markdown: string) => string } {
  let Field = bound.get(workspaceId);
  if (!Field) {
    Field = (props) => <CommentField {...props} workspaceId={workspaceId} invoke={invoke} />;
    bound.set(workspaceId, Field);
  }
  return { Field, text: commentText };
}
