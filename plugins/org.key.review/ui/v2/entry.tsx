// Ways into a review: the sidebar's Reviews row, "New systematic review…" and "Open review
// file…" in the palette, "Send to review…" for library and Inbox selections and for a database
// search run, and a source page's review links. A review opens as an ordinary tab (section
// "review").
import { useEffect, useState } from "react";
import { shellUi } from "../../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { Popover } from "../../../../apps/key-office/apps/key/src/renderer/shell-kit";
import { Icon } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import { toast } from "../../../../apps/key-office/apps/key/src/renderer/item-actions";
import { registerSelectionAction } from "../../../../apps/key-office/apps/key/src/renderer/selection-actions";
import type { Invoke } from "../../../../apps/key-office/apps/key/src/renderer/library-api";
import { List, ListRow } from "../../../../apps/key-office/packages/design-system/src";
import { Btn, Sheet, useLoad } from "./kit";
import { STAGE_LABEL, actorFor, errorText, plural, reviewCalls, type ReviewSpec, type SourceLink } from "./model";
import { importText } from "./searches";
import "./review-v2.css";

const OPEN = "key:review-sheet";
const CHANGED = "key:reviews-changed";

export const openReview = (workspaceId: string, reviewId: string, title = "Systematic review", extra: Record<string, unknown> = {}) =>
  shellUi.openContent({ section: "review", workspaceId, entityId: reviewId, title, ...extra });
const changed = () => window.dispatchEvent(new Event(CHANGED));

type Request = { kind: "new"; workspaceId: string; then?: (spec: ReviewSpec) => Promise<unknown> } | { kind: "send"; workspaceId: string; sourceIds: string[]; itemIds?: string[] };
const request = (detail: Request) => window.dispatchEvent(new CustomEvent<Request>(OPEN, { detail }));
/** "New systematic review…". */
export const newReview = (workspaceId: string) => request({ kind: "new", workspaceId });
/** "Send to review…" for library sources (or Inbox works, `itemIds`). */
export const sendToReview = (workspaceId: string, sourceIds: string[], itemIds?: string[]) => request({ kind: "send", workspaceId, sourceIds, itemIds });

/** "Open review file…": a review file exported from Key (`review.import`), then opens it. */
export function openReviewFile(workspaceId: string) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.onchange = () => {
    const f = input.files?.[0];
    if (!f) return;
    void f
      .text()
      .then((text) => reviewCalls(workspaceId).importReview(text))
      .then((r) => {
        changed();
        toast(r.added ? `Added ${plural(r.added, "change")} from the review file` : "This review is up to date");
        return openReview(workspaceId, r.reviewId);
      })
      .catch((e) => toast(errorText(e)));
  };
  input.click();
}

/** The library's and the Inbox's selection panels and the sources' context menu. */
export const registerSendToReview = () =>
  registerSelectionAction("org.key.review", {
    id: "review.send",
    label: "Send to review…",
    icon: "checklist",
    group: "organise",
    kinds: ["library", "inbox"],
    title: "Add these to a systematic review for screening",
    run: ({ workspaceId, kind, sourceIds, itemIds }) => void (kind === "inbox" ? sendToReview(workspaceId, [], itemIds ?? []) : sendToReview(workspaceId, sourceIds)),
  });

/** Mounted once by the shell: the new-review and send-to-review sheets. */
export function ReviewSheetsHost() {
  const [req, setReq] = useState<Request>();
  useEffect(() => {
    const listener = (e: Event) => setReq((e as CustomEvent<Request>).detail);
    window.addEventListener(OPEN, listener);
    return () => window.removeEventListener(OPEN, listener);
  }, []);
  if (!req) return null;
  const close = () => setReq(undefined);
  return req.kind === "new" ? <NewReviewSheet workspaceId={req.workspaceId} then={req.then} onClose={close} /> : <SendSheet workspaceId={req.workspaceId} sourceIds={req.sourceIds} itemIds={req.itemIds} onClose={close} />;
}

export function NewReviewSheet({ workspaceId, then, onClose }: { workspaceId: string; then?: (spec: ReviewSpec) => Promise<unknown>; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [owner, setOwner] = useState(() => {
    try {
      return localStorage.getItem("key.review.ownerName") ?? "";
    } catch {
      return "";
    }
  });
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    if (!title.trim()) return;
    setBusy(true);
    setError("");
    try {
      try {
        localStorage.setItem("key.review.ownerName", owner.trim());
      } catch {}
      const spec = await reviewCalls(workspaceId).create(title.trim(), { ownerName: owner.trim() || undefined, protocol: question.trim() ? { question: question.trim() } : undefined });
      await then?.(spec);
      changed();
      onClose();
      await openReview(workspaceId, spec.id, spec.title);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Sheet
      title="New systematic review"
      subtitle="Its records, extraction forms and risk-of-bias assessments are databases in your library."
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn primary disabled={busy || !title.trim()} onClick={() => void create()}>
            {busy ? "Creating…" : "Create review"}
          </Btn>
        </>
      }
    >
      <form className="kx-review-form" onSubmit={(e) => (e.preventDefault(), void create())}>
        <label className="kx-review-field">
          <span>Name</span>
          <input className="kx-review-input" autoFocus placeholder="Exercise therapy for chronic low back pain" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="kx-review-field">
          <span>Your name</span>
          <input className="kx-review-input" placeholder="Shown on your decisions" value={owner} onChange={(e) => setOwner(e.target.value)} />
        </label>
        <label className="kx-review-field">
          <span>Review question</span>
          <textarea className="kx-review-textarea" rows={2} placeholder="Optional. You can write the protocol later." value={question} onChange={(e) => setQuestion(e.target.value)} />
        </label>
        {error && <p className="kx-review-field-error">{error}</p>}
      </form>
    </Sheet>
  );
}

function SendSheet({ workspaceId, sourceIds, itemIds, onClose }: { workspaceId: string; sourceIds: string[]; itemIds?: string[]; onClose: () => void }) {
  const calls = reviewCalls(workspaceId);
  const reviews = useLoad(() => calls.list().then((l) => l.filter((r) => !r.archived)), [workspaceId]);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const count = sourceIds.length || itemIds?.length || 0;
  const send = async (spec: ReviewSpec) => {
    if (!sourceIds.length && itemIds?.length) throw Error("Add these Inbox works to your library first, then send them to the review.");
    const report = await calls.addFromLibrary(spec.id, sourceIds, "Library");
    toast(`${importText(report)} in ${spec.title}`);
  };
  if (creating || (reviews.value && !reviews.value.length)) return <NewReviewSheet workspaceId={workspaceId} then={send} onClose={onClose} />;
  return (
    <Sheet title={`Send ${plural(count, "source")} to a review`} subtitle="They are added as records for screening; duplicates are folded." onClose={onClose} busy={!!busy} leading={<Btn quiet icon="plus" onClick={() => setCreating(true)}>New review…</Btn>} footer={<Btn onClick={onClose}>Cancel</Btn>}>
      {reviews.error ? <p className="kx-review-field-error">{errorText(reviews.error)}</p> : null}
      <List className="kx-review-pick" separators role="listbox" aria-label="Reviews">
        {(reviews.value ?? []).map((r) => (
          <ListRow
            key={r.id}
            role="option"
            aria-selected={false}
            leading={<Icon name="checklist" size={16} />}
            detail={`${plural(r.team.length, "person", "people")} · ${plural(r.searches.length, "search", "searches")}`}
            onClick={() => {
              setBusy(r.id);
              send(r)
                .then(() => (changed(), onClose(), openReview(workspaceId, r.id, r.title)))
                .catch((e) => (setError(errorText(e)), setBusy(undefined)));
            }}
            trailing={busy === r.id ? <span className="kx-review-muted">Sending…</span> : undefined}
          >
            <span className="kx-truncate">{r.title}</span>
          </ListRow>
        ))}
      </List>
      {error && <p className="kx-review-field-error">{error}</p>}
    </Sheet>
  );
}

/** The sidebar's "Reviews" row: each review under it, "+" starts one. Hidden until there is one. */
export function ReviewsRow({ workspaceId, currentId }: { invoke?: Invoke; workspaceId: string; currentId?: string }) {
  const [reviews, setReviews] = useState<ReviewSpec[]>([]);
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem("key.sidebar.reviews") !== "closed";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    const load = () => void reviewCalls(workspaceId).list().then(setReviews, () => setReviews([]));
    load();
    window.addEventListener(CHANGED, load);
    const off = (window as unknown as { key?: { on?(e: string, f: () => void): () => void } }).key?.on?.("review-changed", load);
    return () => (window.removeEventListener(CHANGED, load), off?.());
  }, [workspaceId]);
  const shown = reviews.filter((r) => !r.archived || r.id === currentId);
  if (!shown.length) return null;
  const toggle = () =>
    setOpen((o) => {
      try {
        localStorage.setItem("key.sidebar.reviews", o ? "closed" : "open");
      } catch {}
      return !o;
    });
  return (
    <nav className="kx-tree kx-review-tree" aria-label="Systematic reviews">
      <div className="kx-tree-row">
        <button type="button" className="kx-tree-disclosure" aria-label={open ? "Collapse reviews" : "Expand reviews"} aria-expanded={open} onClick={toggle}>
          <Icon name={open ? "chevronDown" : "chevronRight"} size={12} />
        </button>
        <button type="button" className="kx-tree-label" title="Systematic reviews: screening, extraction and meta-analysis" onClick={toggle}>
          <Icon name="checklist" size={16} />
          <span className="kx-truncate">Reviews</span>
        </button>
        <button type="button" className="kx-review-tree-add" aria-label="New systematic review" title="New systematic review…" onClick={() => newReview(workspaceId)}>
          <Icon name="plus" size={12} />
        </button>
      </div>
      {open &&
        shown.map((r) => (
          <div key={r.id} className="kx-tree-row kx-review-tree-child" data-current={r.id === currentId || undefined}>
            <span className="kx-tree-disclosure" aria-hidden="true" />
            <button type="button" className="kx-tree-label" aria-current={r.id === currentId ? "page" : undefined} title={r.title} onClick={() => void openReview(workspaceId, r.id, r.title)}>
              <span className="kx-truncate">{r.title}</span>
            </button>
          </div>
        ))}
    </nav>
  );
}

/** Database search's "Send to review…" for a run's results (all, or the chosen works). */
export function SendRunToReview({ workspaceId, runId, keys, label }: { invoke?: Invoke; workspaceId: string; runId: string; keys?: string[]; label: string }) {
  const [anchor, setAnchor] = useState<Element>();
  const [reviews, setReviews] = useState<ReviewSpec[]>();
  const [busy, setBusy] = useState(false);
  const calls = reviewCalls(workspaceId);
  useEffect(() => {
    if (anchor) void calls.list().then((r) => setReviews(r.filter((x) => !x.archived)), () => setReviews([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, workspaceId]);
  const send = async (spec: ReviewSpec) => {
    const report = await calls.importRun(spec.id, runId, label);
    toast(`${importText(report)} in ${spec.title}`);
    changed();
    await openReview(workspaceId, spec.id, spec.title);
  };
  const pick = (spec: ReviewSpec) => {
    setAnchor(undefined);
    setBusy(true);
    send(spec)
      .catch((e) => toast(errorText(e)))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <button type="button" className="kx-page-action" aria-haspopup="menu" aria-expanded={!!anchor} disabled={busy} title={keys?.length ? "Add this run’s results to a systematic review for screening" : "Add every result of this search to a systematic review for screening"} onClick={(e) => setAnchor(anchor ? undefined : e.currentTarget)}>
        <Icon name="checklist" size={14} />
        {busy ? "Sending…" : "Send to review…"}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(undefined)} label="Send to review" width={280} className="kx-review-menu">
          <div role="menu" aria-label="Send to review">
            {reviews?.map((r) => (
              <button key={r.id} type="button" role="menuitem" onClick={() => pick(r)}>
                <span className="kx-review-menu-icon">
                  <Icon name="checklist" size={16} />
                </span>
                <span className="kx-truncate">{r.title}</span>
              </button>
            ))}
            {reviews?.length ? <hr /> : null}
            <button type="button" role="menuitem" onClick={() => (setAnchor(undefined), request({ kind: "new", workspaceId, then: (spec) => calls.importRun(spec.id, runId, label).then((r) => toast(importText(r))) }))}>
              <span className="kx-review-menu-icon">
                <Icon name="plus" size={16} />
              </span>
              <span>New review…</span>
            </button>
          </div>
        </Popover>
      )}
    </>
  );
}

/** On a source page: the reviews this source is a record of, each with its stage. */
export function ReviewLinks({ workspaceId, sourceId }: { invoke?: Invoke; workspaceId: string; sourceId: string }) {
  const links = useLoad(() => reviewCalls(workspaceId).linksForSource(sourceId).catch(() => [] as SourceLink[]), [workspaceId, sourceId]);
  if (!links.value?.length) return null;
  return (
    <p className="kx-review-links">
      <Icon name="checklist" size={12} />
      {links.value.map((l) => (
        <button key={`${l.reviewId}:${l.rowId}`} type="button" className="kx-review-link" title="Open the review at this record" onClick={() => void openReview(workspaceId, l.reviewId, l.title, { recordId: l.rowId, stage: l.stage === "fulltext" ? "ft" : "tiab" })}>
          {l.title} · {STAGE_LABEL[l.stage] ?? l.stage}
        </button>
      ))}
    </p>
  );
}

export { actorFor };
