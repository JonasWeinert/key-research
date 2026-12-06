// Comments pane (egui panes/comments.rs): New Comment, then one card per thread — the comment,
// its replies, editable in place (one undo step per edit), Reply, Resolve/Reopen, Delete, Go to.
import { useEffect, useMemo, useState } from "react";
import type { EditorController } from "../state/editor";
import { useEditorState } from "../state/editor";
import { engine, errorText } from "../dialogs/b/kit";
import { CommentMessage, ReplyBox as KitReplyBox, draftBody, type Drafts } from "@key/office-kit/panes/threads";
import { Glyph, Notice, PaneButton, Placeholder, pane, read, useLive } from "./kit";

interface Comment {
  id: number;
  author: string;
  date?: string | null;
  resolved: boolean;
  parent?: number | null;
  text: string;
  /** The comment's note Markdown (review.comments). */
  markdown?: string | null;
  anchor?: unknown;
}

// Drafts typed but not yet written (egui #1348): flushed on blur, and before a save.
const drafts: Drafts = new Map();

/** Writes every pending comment and reply draft (call before saving or closing). */
export async function flushCommentDrafts(editor: EditorController): Promise<void> {
  for (const [key, d] of [...drafts]) {
    try {
      if (d.kind === "edit") await engine(editor, "review.editComment", { id: d.id, ...draftBody(d) });
      else if (d.text.trim()) await engine(editor, "review.reply", { id: d.id, ...draftBody({ ...d, text: d.text.trimEnd() }) });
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
          <Glyph name="chevronUp" size={10} />
        </PaneButton>
        <PaneButton onClick={() => void act("review.nextComment", {})} aria-label="Next comment" title="Next comment">
          <Glyph name="chevronDown" size={10} />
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
                <Glyph name="arrowRight" size={10} /> Go to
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

// The comment and Reply blocks are the kit's (`@key/office-kit/panes/threads`), shared with
// PowerPoint's Comments pane.
function Message({ editor, c, editable, onDone, onError, focus, onFocused }: { editor: EditorController; c: Comment; editable: boolean; onDone: () => void; onError: (e: string | null) => void; focus?: boolean; onFocused?: () => void }) {
  return <CommentMessage c={c} editable={editable} drafts={drafts} commit={(id, body) => engine(editor, "review.editComment", { id, ...body })} onDone={onDone} onError={onError} focus={focus} onFocused={onFocused} comments={editor.host.comments} />;
}

function ReplyBox({ editor, root, autoFocus, onDone, onError }: { editor: EditorController; root: number; autoFocus: boolean; onDone: () => void; onError: (e: string | null) => void }) {
  return <KitReplyBox root={root} drafts={drafts} post={(body) => engine(editor, "review.reply", { id: root, ...body })} autoFocus={autoFocus} onDone={onDone} onError={onError} comments={editor.host.comments} />;
}

pane({ id: "comments", title: "Comments", side: "right", width: 290, toggle: "view.commentsPane", component: CommentsPane });
