// Comments pane (egui panes/comments.rs): New Comment, then one card per thread — the comment,
// its replies, editable in place (one undo step per edit), Reply, Resolve/Reopen, Delete, Go to.
import { useEffect, useMemo, useRef, useState } from "react";
import type { EditorController } from "../state/editor";
import { useEditorState } from "../state/editor";
import { engine, errorText } from "../dialogs/b/kit";
import { Glyph, IconButton, Notice, PaneButton, Placeholder, initials, pane, read, useLive, when } from "./kit";

interface Comment {
  id: number;
  author: string;
  date?: string | null;
  resolved: boolean;
  parent?: number | null;
  text: string;
  anchor?: unknown;
}

// Drafts typed but not yet written (egui #1348): flushed on blur, and before a save.
const drafts = new Map<string, { id: number; kind: "edit" | "reply"; text: string }>();

/** Writes every pending comment and reply draft (call before saving or closing). */
export async function flushCommentDrafts(editor: EditorController): Promise<void> {
  for (const [key, d] of [...drafts]) {
    try {
      if (d.kind === "edit") await engine(editor, "review.editComment", { id: d.id, text: d.text });
      else if (d.text.trim()) await engine(editor, "review.reply", { id: d.id, text: d.text.trimEnd() });
      drafts.delete(key);
    } catch {
      /* the draft stays */
    }
  }
}

function CommentsPane({ editor }: { editor: EditorController }) {
  const { data, error, reload } = useLive(editor, () => read<Comment[]>(editor, "review.comments"));
  const [showResolved, setShowResolved] = useState(true);
  const [active, setActive] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // New Comment: the new, empty comment's field takes the focus (as Word's balloon does).
  const [focusNew, setFocusNew] = useState(false);
  const newest = (data ?? []).reduce((m, c) => Math.max(m, c.id), -1);
  const canEdit = useEditorState((s) => s.commands["review.editComment"]?.enabled ?? true);
  const canReply = useEditorState((s) => s.commands["review.reply"]?.enabled ?? true);
  const canNew = useEditorState((s) => s.commands["review.newComment"]?.enabled ?? true);
  useEffect(() => void editor.refreshStates(["review.editComment", "review.reply", "review.newComment", "review.deleteComment"]).catch(() => {}), [editor]);

  const threads = useMemo(() => {
    const list = data ?? [];
    const ids = new Set(list.map((c) => c.id));
    const rootOf = (c: Comment): number => (c.parent != null && ids.has(c.parent) ? rootOf(list.find((x) => x.id === c.parent)!) : c.id);
    const roots = list.filter((c) => rootOf(c) === c.id);
    return roots.map((root) => ({ root, replies: list.filter((c) => c.id !== root.id && rootOf(c) === root.id).sort((a, b) => a.id - b.id) }));
  }, [data]);
  const shown = threads.filter((t) => showResolved || !t.root.resolved);

  const act = async (id: string, params: unknown) => {
    try {
      setProblem(null);
      await engine(editor, id, params);
      reload();
    } catch (e) {
      setProblem(errorText(e));
    }
  };

  return (
    <div>
      <div className="kdxp-actions" style={{ marginTop: 0, marginBottom: 10 }}>
        <PaneButton variant="primary" disabled={!canNew} onClick={() => {
            setFocusNew(true);
            void act("review.newComment", { text: "" });
          }}>
          <Glyph name="plus" size={10} /> New Comment
        </PaneButton>
        <PaneButton onClick={() => void act("review.previousComment", {})} aria-label="Previous comment" title="Previous comment">
          <Glyph name="up" size={10} />
        </PaneButton>
        <PaneButton onClick={() => void act("review.nextComment", {})} aria-label="Next comment" title="Next comment">
          <Glyph name="down" size={10} />
        </PaneButton>
        <label className="kdxp-check" style={{ marginLeft: "auto" }}>
          <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
          <span>Resolved</span>
        </label>
      </div>
      {(error || problem) && <Notice tone="bad">{problem ?? error}</Notice>}
      {data && !shown.length && <Placeholder>{threads.length ? "Every comment is resolved." : "No comments yet. Select text and choose New Comment to start a conversation."}</Placeholder>}
      {shown.map(({ root, replies }) => (
        <article key={root.id} className="kdxp-card" data-active={active === root.id || undefined} data-dim={root.resolved || undefined} onMouseDown={() => setActive(root.id)}>
          <Message editor={editor} c={root} editable={canEdit && !root.resolved} onDone={reload} onError={setProblem} focus={focusNew && root.id === newest && !root.text} onFocused={() => setFocusNew(false)} />
          {replies.map((r) => (
            <div key={r.id} className="kdxp-reply">
              <Message editor={editor} c={r} editable={canEdit && !root.resolved} onDone={reload} onError={setProblem} />
            </div>
          ))}
          {!root.resolved && canReply && <ReplyBox editor={editor} root={root.id} autoFocus={false} onDone={reload} onError={setProblem} />}
          <div className="kdxp-actions">
            {root.anchor != null && (
              <PaneButton onClick={() => void act("caret.set", { pos: root.anchor })}>
                <Glyph name="jump" size={10} /> Go to
              </PaneButton>
            )}
            <PaneButton onClick={() => void act("review.resolveComment", { id: root.id })}>
              <Glyph name="check" size={10} /> {root.resolved ? "Reopen" : "Resolve"}
            </PaneButton>
            <PaneButton variant="danger" onClick={() => void act("review.deleteComment", { id: root.id })}>
              Delete
            </PaneButton>
          </div>
        </article>
      ))}
      {threads.length > 1 && (
        <div className="kdxp-actions">
          <PaneButton variant="danger" onClick={() => void act("review.deleteComment", { all: true })}>
            Delete All Comments
          </PaneButton>
        </div>
      )}
    </div>
  );
}

function Message({ editor, c, editable, onDone, onError, focus, onFocused }: { editor: EditorController; c: Comment; editable: boolean; onDone: () => void; onError: (e: string | null) => void; focus?: boolean; onFocused?: () => void }) {
  const key = `edit:${c.id}`;
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focus) return;
    field.current?.focus();
    field.current?.scrollIntoView({ block: "nearest" });
    onFocused?.();
  }, [focus, onFocused]);
  const [text, setText] = useState(drafts.get(key)?.text ?? c.text);
  const original = useRef(c.text);
  useEffect(() => {
    if (!drafts.has(key)) {
      setText(c.text);
      original.current = c.text;
    }
  }, [c.text, key]);
  const commit = async () => {
    const d = drafts.get(key);
    if (!d) return;
    if (d.text === original.current) {
      drafts.delete(key);
      return;
    }
    try {
      await engine(editor, "review.editComment", { id: c.id, text: d.text });
      drafts.delete(key);
      original.current = d.text;
      onError(null);
      onDone();
    } catch (e) {
      onError(errorText(e));
    }
  };
  return (
    <div>
      <header>
        <span className="kdxp-avatar" aria-hidden="true">
          {initials(c.author)}
        </span>
        <b>{c.author || "Unknown"}</b>
        <small>{when(c.date)}</small>
        {c.resolved && <span className="kdxp-badge">Resolved</span>}
      </header>
      <textarea
        ref={field}
        className="kdxp-text"
        aria-label={`Comment by ${c.author}`}
        value={text}
        readOnly={!editable}
        placeholder="Add a comment"
        rows={1}
        onChange={(e) => {
          setText(e.target.value);
          drafts.set(key, { id: c.id, kind: "edit", text: e.target.value });
        }}
        onBlur={() => void commit()}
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

function ReplyBox({ editor, root, autoFocus, onDone, onError }: { editor: EditorController; root: number; autoFocus: boolean; onDone: () => void; onError: (e: string | null) => void }) {
  const key = `reply:${root}`;
  const [text, setText] = useState(drafts.get(key)?.text ?? "");
  const [open, setOpen] = useState(!!text);
  const post = async () => {
    const t = text.trimEnd();
    if (!t.trim()) {
      drafts.delete(key);
      setOpen(false);
      return;
    }
    try {
      await engine(editor, "review.reply", { id: root, text: t });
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
  return (
    <div className="kdxp-reply" style={{ display: "flex", gap: 4, alignItems: "flex-end" }}>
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
            void post();
          } else if (e.key === "Escape") {
            drafts.delete(key);
            setText("");
            setOpen(false);
          }
        }}
      />
      <IconButton label="Post reply" disabled={!text.trim()} onClick={() => void post()}>
        <Glyph name="reply" />
      </IconButton>
    </div>
  );
}

pane({ id: "comments", title: "Comments", side: "right", width: 290, toggle: "view.commentsPane", component: CommentsPane });
