// Review (InboxPage.tsx, r): one card at a time with Add, Later and Done, a progress bar, what
// was decided (each with Undo), "up next", and Esc back to where you were. The page owns the
// queue and the decisions; this draws them.
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { Subscription } from "../../org.key.feeds/ui/api";
import type { InboxItem } from "./inbox-events";
import { byline, fitLine, markParts, termsOf, when, type Destination, type FeedsInboxPlus } from "./inbox-model";
import { AddSplit, FromSignal, KindBadge } from "./inbox-pane";

export type Decision = "added" | "later" | "done";
export interface ReviewState {
  ids: string[];
  /** What was decided, in order. */
  log: { id: string; title: string; what: Decision; undo?: () => void; key?: number }[];
  skipped: string[];
  back: "list" | "brief";
  label: string;
}
const DECIDED: Record<Decision, string> = { added: "Added", later: "Later", done: "Done" };

export function ReviewView({
  review,
  queue,
  subs,
  feeds,
  destination,
  why,
  onAdd,
  onChoose,
  onLater,
  onDone,
  onSkip,
  onUndo,
  onUndoAt,
  onOpen,
  onEnd,
}: {
  review: ReviewState;
  queue: InboxItem[];
  subs: Subscription[];
  feeds?: FeedsInboxPlus;
  destination: Destination | null;
  why: (item: InboxItem) => string;
  onAdd: (item: InboxItem, anchor: Element | null) => void;
  onChoose: (item: InboxItem, anchor: Element) => void;
  onLater: (item: InboxItem) => void;
  onDone: (item: InboxItem) => void;
  onSkip: (item: InboxItem) => void;
  onUndo: () => void;
  /** Takes one decision back (the list beside the card). */
  onUndoAt: (index: number) => void;
  onOpen: (item: InboxItem) => void;
  onEnd: () => void;
}) {
  const item = queue[0];
  const done = review.log.length;
  const total = done + queue.length;
  const tally = (["added", "later", "done"] as Decision[]).map((k) => [k, review.log.filter((l) => l.what === k).length] as const);
  const summary = tally.map(([k, n]) => `${n} ${k === "later" ? "for later" : k}`).join(" · ");
  const fit = item ? fitLine(item) : null;
  return (
    <div className="kx-ibx-review">
      <div className="kx-ibx-review-top">
        <Icon name="play" size={13} />
        <b>Reviewing {review.label}</b>
        <div className="kx-ibx-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <i style={{ width: `${total ? (done / total) * 100 : 100}%` }} />
        </div>
        <small>
          {Math.min(done + 1, total)} of {total}
        </small>
        <small>{summary}</small>
        <span className="kx-ibx-spring" />
        <button className="kx-ibx-btn" onClick={onEnd} title="Back to where you were (Esc)">
          Back to the list <kbd>esc</kbd>
        </button>
      </div>
      <div className="kx-ibx-review-body">
        <div className="kx-ibx-review-main">
          {item ? (
            <>
              <div className="kx-ibx-stack">
                <article className="kx-ibx-card" key={item.id}>
                  <div className="kx-ibx-card-why">
                    <KindBadge item={item} small />
                    <span>
                      {why(item) || "In your Inbox"} · {when(item)}
                    </span>
                  </div>
                  <h2>{item.work.title || "Untitled work"}</h2>
                  {!!item.work.authors?.length && <div className="kx-ibx-authors">{byline(item.work.authors)}</div>}
                  {(item.work.venue || item.work.year) && <div className="kx-ibx-venue">{[item.work.venue, item.work.year].filter(Boolean).join(" · ")}</div>}
                  <div className="kx-ibx-sig">
                    <FromSignal item={item} subs={subs} feeds={feeds} />
                    {fit && (
                      <span className="kx-ibx-fit">
                        <Icon name={fit.icon} size={12} /> {fit.text}
                      </span>
                    )}
                    {item.work.pdfUrl && (
                      <span>
                        <Icon name="filePdf" size={12} /> PDF available
                      </span>
                    )}
                  </div>
                  {item.work.abstract ? (
                    <p className="kx-ibx-abs">
                      {markParts(item.work.abstract, termsOf(item, subs)).map((p, i) => (p.mark ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
                    </p>
                  ) : (
                    <p className="kx-ibx-abs" data-none>
                      The feed sent no abstract. Open its page (o) to read more.
                    </p>
                  )}
                </article>
              </div>
              <div className="kx-ibx-decide">
                <AddSplit item={item} destination={destination} onAdd={(anchor) => onAdd(item, anchor)} onChoose={(anchor) => onChoose(item, anchor)} size="large" />
                <button className="kx-ibx-btn" data-size="large" onClick={() => onLater(item)}>
                  <Icon name="snooze" size={14} /> Later <kbd>s</kbd>
                </button>
                <button className="kx-ibx-btn" data-size="large" onClick={() => onDone(item)}>
                  <Icon name="check" size={14} /> Done <kbd>e</kbd>
                </button>
              </div>
              <div className="kx-ibx-decide-sub">
                <button onClick={onUndo} disabled={!done}>
                  <kbd>⌘Z</kbd> undo
                </button>
                <button onClick={() => onOpen(item)}>
                  <kbd>o</kbd> open page
                </button>
                <button onClick={() => onSkip(item)}>
                  <kbd>↓</kbd> skip for now
                </button>
              </div>
              {queue.length > 1 && (
                <div className="kx-ibx-upnext">
                  <h5>Up next · {queue.length - 1}</h5>
                  {queue.slice(1, 4).map((n) => (
                    <div key={n.id} className="kx-ibx-upnext-row">
                      <KindBadge item={n} small />
                      <span>{n.work.title}</span>
                      <small>{n.subscriptions[0] ?? (n.origin ? "Saved by you" : "")}</small>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="kx-ibx-caught">
              <div className="kx-ibx-caught-mark">
                <Icon name="check" size={18} />
              </div>
              <h3>Reviewed {done}</h3>
              <p>{summary}. ⌘Z still undoes the last one.</p>
              <button className="kx-ibx-btn" data-primary onClick={onEnd}>
                Back to the Inbox
              </button>
            </div>
          )}
        </div>
        <aside className="kx-ibx-review-side" aria-label="Decisions">
          {tally.map(([k, n]) => (
            <section key={k}>
              <h5>
                {DECIDED[k]} · {n}
              </h5>
              {k === "added" && n > 0 && destination && (
                <div className="kx-ibx-review-dest">
                  <Icon name="collection" size={12} /> {destination.names.join(", ") || "Library, no collection"}
                </div>
              )}
              {review.log.map((l, i) =>
                l.what === k ? (
                  <div key={`${l.id}:${i}`} className="kx-ibx-review-it" title={l.title}>
                    <span>{l.title}</span>
                    <button className="kx-ibx-link" onClick={() => onUndoAt(i)} title="Take this decision back">
                      Undo
                    </button>
                  </div>
                ) : null,
              )}
            </section>
          ))}
        </aside>
      </div>
    </div>
  );
}
