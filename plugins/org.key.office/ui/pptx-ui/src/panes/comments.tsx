// Comments pane (egui panels/comments.rs): the current slide's threads, or every slide's grouped by
// slide; New Comment (a draft box, posted with `comment.add`), Reply, Resolve / Reopen and Delete
// on each thread, Previous / Next through the deck's comments. A thread on another slide shows
// that slide before it is changed (the engine's comment commands act on the current slide).
// The comment and reply blocks are the kit's (`@key/office-kit/panes/threads`), shared with Word.
// R21: with the host's rich comment field, comments show and post note Markdown; the file keeps
// plain text and the Markdown is a record the host keeps (`comment.list` takes them back as `rich`).
import { useEffect, useMemo, useRef, useState } from "react";
import { CommentMessage, ReplyBox, type CommentBody, type Drafts } from "@key/office-kit/panes/threads";
import { Glyph, Notice, PaneButton, PaneTabs, Placeholder, read, useLive } from "@key/office-kit/panes/kit";
import { useEditorState, type EditorController } from "@key/office-kit/state/editor";
import { pptxRegistry, useDeck, type PptxController } from "../state/controller";
import { errorOf, pane, remember, remembered, runIn } from "./common";
import { keepRichComment } from "../dialogs/format/comment";

interface DeckComment {
  author: string;
  date?: string;
  initials?: string;
  text: string;
  /** Its Markdown: the kept record's while the file's text is what was written with it. */
  markdown?: string;
  key?: string;
  resolved: boolean;
  replies?: DeckComment[];
  shape?: number | null;
}
interface Thread {
  slide: number;
  index: number;
  comment: DeckComment;
}

/** Comment ids for the shared blocks and drafts: unique per slide and index. */
const idOf = (slide: number, index: number, reply = -1) => slide * 1_000_000 + index * 1000 + (reply + 1);
const drafts: Drafts = new Map();

/** New Comment started from elsewhere (`ui.comments.draft`: the ribbon, the context menu), per editor. */
const pendingDraft = new WeakMap<EditorController, Record<string, unknown>>();
const draftListeners = new Set<(editor: EditorController) => void>();
pptxRegistry.registerUiCommand("ui.comments.draft", (editor, params) => {
  const p = (params ?? {}) as Record<string, unknown>;
  const anchor: Record<string, unknown> = {};
  for (const k of ["x", "y", "id"]) if (p[k] != null) anchor[k] = p[k];
  pendingDraft.set(editor, anchor);
  editor.togglePane("comments", true);
  for (const l of draftListeners) l(editor);
});

async function load(editor: PptxController, all: boolean): Promise<Thread[]> {
  const current = editor.deck.current;
  const slides = all ? editor.deck.slides.filter((s) => s.hasComments !== false).map((s) => s.index) : [current];
  const rich = (await editor.host.comments?.records?.list().catch(() => undefined)) ?? undefined;
  const lists = await Promise.all(slides.map((slide) => read<DeckComment[]>(editor, "comment.list", { slide, ...(rich ? { rich } : {}) }).then((l) => (Array.isArray(l) ? l : [])).catch(() => [] as DeckComment[])));
  return slides.flatMap((slide, k) => lists[k]!.map((comment, index) => ({ slide, index, comment })));
}

function CommentsPane({ editor: base }: { editor: EditorController }) {
  const editor = base as PptxController;
  const slide = useDeck((d) => d.current, editor);
  const slideCount = useDeck((d) => d.slides.length, editor);
  const [all, setAll] = useState<boolean>(() => remembered("comments.all", false));
  const { data, error, reload } = useLive(editor, () => load(editor, all), [all, slide, slideCount]);
  const [active, setActive] = useState<{ slide: number; index: number } | null>(null);
  const [showResolved, setShowResolved] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ text: string; anchor: Record<string, unknown> } | null>(null);
  const draftField = useRef<HTMLTextAreaElement>(null);
  const draftBox = useRef<HTMLElement>(null);
  const comments = editor.host.comments;
  const focusDraft = () => (draftField.current ?? draftBox.current?.querySelector<HTMLElement>('[contenteditable="true"], textarea'))?.focus();
  const canAdd = useEditorState((s) => s.commands["comment.add"]?.enabled ?? true);
  useEffect(() => void editor.refreshStates(["comment.add", "comment.next", "comment.prev"]).catch(() => {}), [editor]);

  // New Comment from the ribbon or a menu starts a draft here.
  useEffect(() => {
    const take = (e: EditorController) => {
      if (e !== editor) return;
      const anchor = pendingDraft.get(editor);
      if (!anchor) return;
      pendingDraft.delete(editor);
      setDraft((d) => d ?? { text: "", anchor });
      // Focus once the box is drawn (and after whatever opened the pane is done with the focus).
      setTimeout(focusDraft, 60);
    };
    take(editor);
    draftListeners.add(take);
    return () => void draftListeners.delete(take);
  }, [editor]);

  const threads = useMemo(() => (data ?? []).filter((t) => showResolved || !t.comment.resolved), [data, showResolved]);
  const fail = (e: unknown) => setProblem(errorOf(e));
  const onSlide = async (t: { slide: number }) => {
    if (editor.deck.current !== t.slide) await editor.goTo(t.slide);
  };
  const act = async (t: Thread | null, id: string, params: unknown) => {
    try {
      setProblem(null);
      if (t) await onSlide(t);
      await runIn(editor, id, params);
    } catch (e) {
      fail(e);
    }
    reload();
  };
  const draftText = (md: string) => (comments ? comments.text(md) : md).trim();
  const post = async () => {
    const text = draft?.text.trim();
    if (!draft || !text || !draftText(text)) return setDraft(null);
    try {
      setProblem(null);
      await keepRichComment(editor, await runIn(editor, "comment.add", { ...draft.anchor, ...(comments ? { markdown: text } : { text }) }));
      setDraft(null);
    } catch (e) {
      fail(e);
    }
    reload();
  };
  const step = async (forward: boolean) => {
    try {
      setProblem(null);
      const at = active ?? null;
      const r = (await runIn(editor, forward ? "comment.next" : "comment.prev", at ? { slide: at.slide, index: at.index } : {})) as { slide?: number; index?: number } | undefined;
      if (r && typeof r.slide === "number" && typeof r.index === "number") setActive({ slide: r.slide, index: r.index });
      setEnd(null);
    } catch (e) {
      // At either end (or with no comments) the engine says so: a calm note, not an error.
      const m = errorOf(e);
      if (/no (more )?comments/i.test(m)) setEnd(/no comments/i.test(m) ? "There are no comments in this presentation." : forward ? "That was the last comment." : "That was the first comment.");
      else fail(e);
    }
  };

  let lastSlide = -1;
  return (
    <div className="kpxp-comments">
      <PaneTabs
        value={all ? "all" : "slide"}
        tabs={[
          ["slide", "This Slide"],
          ["all", "All Slides"],
        ]}
        onChange={(v) => {
          setAll(v === "all");
          remember("comments.all", v === "all");
        }}
      />
      <div className="kdxp-actions" style={{ marginTop: 0, marginBottom: 10 }}>
        <PaneButton
          variant="primary"
          disabled={!canAdd || !!draft}
          onClick={() => {
            setDraft({ text: "", anchor: {} });
            requestAnimationFrame(focusDraft);
          }}
        >
          <Glyph name="plus" size={10} /> New Comment
        </PaneButton>
        <PaneButton onClick={() => void step(false)} aria-label="Previous comment" title="Previous comment">
          <Glyph name="chevronUp" size={10} />
        </PaneButton>
        <PaneButton onClick={() => void step(true)} aria-label="Next comment" title="Next comment">
          <Glyph name="chevronDown" size={10} />
        </PaneButton>
        <label className="kdxp-check" style={{ marginLeft: "auto" }}>
          <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
          <span>Resolved</span>
        </label>
      </div>
      {(error || problem) && <Notice tone="bad">{problem ?? error}</Notice>}
      {end && !problem && <Notice>{end}</Notice>}
      {draft && (
        <article className="kdxp-card" data-active ref={draftBox}>
          {comments ? (
            <comments.Field
              className="kdxp-rich"
              label="New comment"
              placeholder={`Comment on slide ${slide + 1}`}
              autoFocus
              value={draft.text}
              onChange={(md) => setDraft((d) => (d ? { ...d, text: md } : d))}
              onSubmit={() => void post()}
              onCancel={() => setDraft(null)}
            />
          ) : (
          <textarea
            ref={draftField}
            autoFocus
            className="kdxp-text"
            aria-label="New comment"
            placeholder={`Comment on slide ${slide + 1}`}
            rows={2}
            value={draft.text}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
                e.preventDefault();
                void post();
              } else if (e.key === "Escape") setDraft(null);
            }}
          />
          )}
          <div className="kdxp-actions">
            <PaneButton onClick={() => setDraft(null)}>Cancel</PaneButton>
            <PaneButton variant="primary" disabled={!draftText(draft.text)} onClick={() => void post()}>
              Post
            </PaneButton>
          </div>
        </article>
      )}
      {data && !threads.length && !draft && <Placeholder>{data.length ? "Every comment is resolved." : all ? "No comments in this presentation." : "No comments on this slide. Choose New Comment to start a conversation."}</Placeholder>}
      {threads.map((t) => {
        const c = t.comment;
        const isActive = active?.slide === t.slide && active.index === t.index;
        const heading = all && t.slide !== lastSlide ? <h4 className="kpxp-slide-head">Slide {t.slide + 1}</h4> : null;
        lastSlide = t.slide;
        const root = idOf(t.slide, t.index);
        return (
          <div key={`${t.slide}:${t.index}`}>
            {heading}
            <article className="kdxp-card" data-active={isActive || undefined} data-dim={c.resolved || undefined} onMouseDown={() => setActive({ slide: t.slide, index: t.index })}>
              <CommentMessage c={{ id: root, author: c.author, date: c.date, resolved: c.resolved, text: c.text, markdown: c.markdown }} editable={false} drafts={drafts} onDone={reload} onError={setProblem} comments={comments} />
              {(c.replies ?? []).map((r, k) => (
                <div key={k} className="kdxp-reply">
                  <CommentMessage c={{ id: idOf(t.slide, t.index, k), author: r.author, date: r.date, resolved: false, text: r.text, markdown: r.markdown }} editable={false} drafts={drafts} onDone={reload} onError={setProblem} comments={comments} />
                </div>
              ))}
              {!c.resolved && (
                <ReplyBox
                  root={root}
                  drafts={drafts}
                  post={async (body: CommentBody) => {
                    await onSlide(t);
                    await keepRichComment(editor, await runIn(editor, "comment.reply", { index: t.index, ...body }));
                  }}
                  onDone={reload}
                  onError={setProblem}
                  comments={comments}
                />
              )}
              <div className="kdxp-actions">
                {t.slide !== slide && (
                  <PaneButton onClick={() => void editor.goTo(t.slide)}>
                    <Glyph name="arrowRight" size={10} /> Go to
                  </PaneButton>
                )}
                <PaneButton onClick={() => void act(t, "comment.resolve", { index: t.index, resolved: !c.resolved })}>
                  <Glyph name="check" size={10} /> {c.resolved ? "Reopen" : "Resolve"}
                </PaneButton>
                <PaneButton variant="danger" onClick={() => void act(t, "comment.delete", { index: t.index })}>
                  Delete
                </PaneButton>
              </div>
            </article>
          </div>
        );
      })}
      {(data?.length ?? 0) > 1 && (
        <div className="kdxp-actions">
          <PaneButton variant="danger" onClick={() => void act(null, "comment.delete", all ? { all: true } : {})}>
            {all ? "Delete All Comments in Presentation" : "Delete All Comments on Slide"}
          </PaneButton>
        </div>
      )}
    </div>
  );
}

pane({ id: "comments", title: "Comments", side: "right", width: 290, component: CommentsPane });
