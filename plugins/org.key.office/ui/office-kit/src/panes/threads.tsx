// Comment thread building blocks, shared by Word's and PowerPoint's Comments panes (egui
// panes/comments.rs): a comment's header (initials, author, time, Resolved) and text — editable in
// place where the editor can edit comments, one write per edit on blur — and the Reply box. Drafts
// typed but not yet written live in the caller's `Drafts` map (flushed on blur, and before a save).
import { useEffect, useRef, useState } from "react";
import { errorText } from "../dialogs/form";
import { Glyph, IconButton, PaneButton, initials, when } from "./kit";
import type { HostComments } from "../host/integration";

export interface ThreadComment {
  id: number;
  author: string;
  date?: string | null;
  resolved: boolean;
  text: string;
}

/** Drafts not yet written, by `edit:<id>` and `reply:<root>`. */
export type Drafts = Map<string, { id: number; kind: "edit" | "reply"; text: string }>;

export function CommentHeader({ c }: { c: Pick<ThreadComment, "author" | "date" | "resolved"> }) {
  return (
    <header>
      <span className="kdxp-avatar" aria-hidden="true">
        {initials(c.author)}
      </span>
      <b>{c.author || "Unknown"}</b>
      <small>{when(c.date)}</small>
      {c.resolved && <span className="kdxp-badge">Resolved</span>}
    </header>
  );
}

/** One comment or reply: its header and its text (editable in place when `commit` is given). */
/** R21: with the host's `comments` the text is its rich comment field (the notes' comment
 *  editor); the file still gets plain text (`comments.text`), and a draft holds that text. */
export function CommentMessage({ c, editable, drafts, commit, onDone, onError, focus, onFocused, comments }: { c: ThreadComment; editable: boolean; drafts: Drafts; commit?: (id: number, text: string) => Promise<unknown>; onDone: () => void; onError: (e: string | null) => void; focus?: boolean; onFocused?: () => void; comments?: HostComments }) {
  const key = `edit:${c.id}`;
  const field = useRef<HTMLTextAreaElement>(null);
  const rich = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    if (comments) {
      rich.current?.querySelector<HTMLElement>('[contenteditable="true"], textarea')?.focus();
      rich.current?.scrollIntoView({ block: "nearest" });
    } else {
      field.current?.focus();
      field.current?.scrollIntoView({ block: "nearest" });
    }
    onFocused?.();
  }, [focus, onFocused, comments]);
  const [text, setText] = useState(drafts.get(key)?.text ?? c.text);
  const original = useRef(c.text);
  useEffect(() => {
    if (!drafts.has(key)) {
      setText(c.text);
      original.current = c.text;
    }
  }, [c.text, key, drafts]);
  const write = async () => {
    const d = drafts.get(key);
    if (!d || !commit) return;
    if (d.text === original.current) {
      drafts.delete(key);
      return;
    }
    try {
      await commit(c.id, d.text);
      drafts.delete(key);
      original.current = d.text;
      onError(null);
      onDone();
    } catch (e) {
      onError(errorText(e));
    }
  };
  const canEdit = editable && !!commit;
  if (comments) {
    const { Field } = comments;
    return (
      <div ref={rich}>
        <CommentHeader c={c} />
        <Field
          className="kdxp-rich"
          label={`Comment by ${c.author}`}
          value={text}
          readOnly={!canEdit}
          placeholder="Add a comment"
          onChange={(md) => {
            setText(md);
            drafts.set(key, { id: c.id, kind: "edit", text: comments.text(md) });
          }}
          onBlur={() => void write()}
          onCancel={() => {
            drafts.delete(key);
            setText(original.current);
            (document.activeElement as HTMLElement | null)?.blur();
          }}
          onSubmit={() => (document.activeElement as HTMLElement | null)?.blur()}
        />
      </div>
    );
  }
  return (
    <div>
      <CommentHeader c={c} />
      <textarea
        ref={field}
        className="kdxp-text"
        aria-label={`Comment by ${c.author}`}
        value={text}
        readOnly={!canEdit}
        placeholder="Add a comment"
        rows={1}
        onChange={(e) => {
          setText(e.target.value);
          drafts.set(key, { id: c.id, kind: "edit", text: e.target.value });
        }}
        onBlur={() => void write()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            drafts.delete(key);
            setText(original.current);
            (e.target as HTMLTextAreaElement).blur();
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            (e.target as HTMLTextAreaElement).blur();
          }
        }}
      />
    </div>
  );
}

/** Reply: a button that opens a field; Enter posts, Shift+Enter breaks the line, Esc drops it. */
/** With the host's `comments` the field is its rich comment field: ⌘↩ posts, Escape drops it. */
export function ReplyBox({ root, drafts, post, autoFocus, onDone, onError, comments }: { root: number; drafts: Drafts; post: (text: string) => Promise<unknown>; autoFocus?: boolean; onDone: () => void; onError: (e: string | null) => void; comments?: HostComments }) {
  const key = `reply:${root}`;
  const [text, setText] = useState(drafts.get(key)?.text ?? "");
  const [open, setOpen] = useState(!!text);
  const send = async () => {
    const t = comments ? comments.text(text) : text.trimEnd();
    if (!t.trim()) {
      drafts.delete(key);
      setOpen(false);
      return;
    }
    try {
      await post(t);
      drafts.delete(key);
      setText("");
      setOpen(false);
      onError(null);
      onDone();
    } catch (e) {
      onError(errorText(e));
    }
  };
  if (!open)
    return (
      <div className="kdxp-actions">
        <PaneButton onClick={() => setOpen(true)}>
          <Glyph name="reply" size={10} /> Reply
        </PaneButton>
      </div>
    );
  const drop = () => {
    drafts.delete(key);
    setText("");
    setOpen(false);
  };
  const plain = (md: string) => (comments ? comments.text(md) : md);
  return (
    <div className="kdxp-reply" style={{ display: "flex", gap: 4, alignItems: "flex-end" }}>
      {comments ? (
        <comments.Field
          className="kdxp-rich"
          label="Reply"
          placeholder="Write a reply"
          autoFocus
          value={text}
          onChange={(md) => {
            setText(md);
            drafts.set(key, { id: root, kind: "reply", text: plain(md) });
          }}
          onSubmit={() => void send()}
          onCancel={drop}
        />
      ) : (
      <textarea
        className="kdxp-text"
        aria-label="Reply"
        placeholder="Write a reply"
        rows={1}
        autoFocus={autoFocus || true}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          drafts.set(key, { id: root, kind: "reply", text: e.target.value });
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            void send();
          } else if (e.key === "Escape") {
            drop();
          }
        }}
      />
      )}
      <IconButton label="Post reply" disabled={!plain(text).trim()} onClick={() => void send()}>
        <Glyph name="reply" />
      </IconButton>
    </div>
  );
}
