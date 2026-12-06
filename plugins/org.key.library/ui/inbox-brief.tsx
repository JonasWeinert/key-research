// Brief (InboxPage.tsx): what is new, grouped by what you follow. It opens with what fits your
// library (cards, with Review these), then one section per follow with "Done with these"; a
// follow whose batch has nothing that fits folds into one line saying how much of it you kept in
// 30 days, with "Check less often" when that is rarely anything.
import { useState } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { Subscription } from "../../org.key.feeds/ui/api";
import type { InboxItem } from "./inbox-events";
import { byline, fitLine, fits, fitOf, followOf, keptLine, rarelyKept, type FeedsInboxPlus } from "./inbox-model";
import { FromSignal, KindBadge } from "./inbox-pane";

/** A follow's batch this big with nothing that fits is folded. */
const FOLD_AT = 4;
const WEEK = 7 * 24 * 60;

export function BriefView({
  items,
  subs,
  feeds,
  cursor,
  onOpen,
  onAdd,
  onLater,
  onDone,
  onReview,
  onLessOften,
}: {
  items: InboxItem[];
  subs: Subscription[];
  feeds?: FeedsInboxPlus;
  cursor?: string;
  /** Shows the item in the list. */
  onOpen: (item: InboxItem) => void;
  onAdd: (item: InboxItem, anchor: Element | null) => void;
  onLater: (items: InboxItem[]) => void;
  onDone: (items: InboxItem[]) => void;
  onReview: (items: InboxItem[], label: string) => void;
  onLessOften?: (subscription: Subscription) => void;
}) {
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const fit = items.filter(fits).sort((a, b) => (fitOf(b)?.score ?? 0) - (fitOf(a)?.score ?? 0));
  const rest = items.filter((i) => !fits(i));
  const byFollow = new Map<string, { title: string; follow?: Subscription; items: InboxItem[] }>();
  for (const item of rest) {
    const follow = followOf(item, subs);
    const key = item.origin ? "saved" : (follow?.id ?? item.subscriptions[0] ?? "other");
    const title = item.origin ? "Saved by you" : (follow?.title ?? item.subscriptions[0] ?? "Elsewhere");
    const group = byFollow.get(key) ?? { title, follow, items: [] };
    group.items.push(item);
    byFollow.set(key, group);
  }
  const known = items.some((i) => fitOf(i));
  const card = (item: InboxItem) => {
    const line = fitLine(item);
    return (
      <div key={item.id} className="kx-ibx-bcard" data-selected={cursor === item.id || undefined} onClick={(e) => !(e.target as HTMLElement).closest("button") && onOpen(item)}>
        <KindBadge item={item} />
        <div className="kx-ibx-bcard-text">
          <div className="kx-ibx-bcard-title">{item.work.title}</div>
          <div className="kx-ibx-meta">{[byline(item.work.authors), item.work.venue].filter(Boolean).join(" · ")}</div>
          {item.work.abstract && <div className="kx-ibx-bcard-abs">{item.work.abstract}</div>}
          <div className="kx-ibx-sig">
            <FromSignal item={item} subs={subs} feeds={feeds} />
            {line && (
              <span className="kx-ibx-fit">
                <Icon name={line.icon} size={12} /> {line.text}
              </span>
            )}
          </div>
        </div>
        <div className="kx-ibx-bcard-acts">
          <button className="kx-ibx-btn" data-size="small" data-quiet onClick={(e) => onAdd(item, e.currentTarget)} title="Add to library (a)">
            <Icon name="plus" size={12} /> Add
          </button>
          <button className="kx-ibx-icon" onClick={() => onLater([item])} aria-label="Later" title="Later (s)">
            <Icon name="snooze" size={13} />
          </button>
          <button className="kx-ibx-icon" onClick={() => onDone([item])} aria-label="Done" title="Done (e)">
            <Icon name="check" size={13} />
          </button>
        </div>
      </div>
    );
  };
  if (!items.length)
    return (
      <div className="kx-ibx-brief">
        <div className="kx-ibx-caught">
          <div className="kx-ibx-caught-mark">
            <Icon name="check" size={18} />
          </div>
          <h3>All caught up</h3>
          <p>Nothing new since you last looked.</p>
        </div>
      </div>
    );
  return (
    <div className="kx-ibx-brief">
      <div className="kx-ibx-brief-col">
        <p className="kx-ibx-lede">
          <b>{items.length === 1 ? "One new item." : `${items.length} new items.`}</b>{" "}
          {known ? (fit.length ? `${fit.length === 1 ? "One fits" : `${fit.length} fit`} your library closely.` : "None of them touch your library closely.") : ""}
        </p>
        {fit.length > 0 && (
          <section className="kx-ibx-bsec">
            <header className="kx-ibx-bsec-head">
              <Icon name="star" size={13} />
              <b>Fits your library</b>
              <small>{fit.length}</small>
              <span className="kx-ibx-spring" />
              <button className="kx-ibx-link" onClick={() => onReview(fit, "Fits your library")}>
                Review these
              </button>
            </header>
            {fit.map(card)}
          </section>
        )}
        {[...byFollow].map(([key, group]) => {
          const folded = known && group.items.length >= FOLD_AT && !unfolded.has(key);
          const icon = group.follow && feeds ? feeds.kindIcon[group.follow.kind] : key === "saved" ? "bookmark" : "feed";
          const slow = group.follow && group.follow.intervalMinutes >= WEEK;
          return (
            <section key={key} className="kx-ibx-bsec">
              <header className="kx-ibx-bsec-head">
                <Icon name={icon} size={13} />
                <b>{group.title}</b>
                <small>{group.items.length} new</small>
                <span className="kx-ibx-spring" />
                {!folded && (
                  <>
                    <button className="kx-ibx-link" onClick={() => onReview(group.items, group.title)}>
                      Review
                    </button>
                    <button className="kx-ibx-link" onClick={() => onDone(group.items)} title="Mark these done (Undo takes it back)">
                      Done with these
                    </button>
                  </>
                )}
              </header>
              {folded ? (
                <div className="kx-ibx-fold">
                  <Icon name="minus" size={13} />
                  <span>
                    None of these {group.items.length} cite your sources, share an author with them or match your topics. {keptLine(group.follow)}
                  </span>
                  <span className="kx-ibx-spring" />
                  <button className="kx-ibx-link" onClick={() => setUnfolded((s) => new Set([...s, key]))}>
                    Show {group.items.length}
                  </button>
                  <button className="kx-ibx-link" onClick={() => onDone(group.items)}>
                    Done with these
                  </button>
                  {group.follow && onLessOften && (slow || rarelyKept(group.follow)) && (
                    <button className="kx-ibx-link" disabled={slow} onClick={() => onLessOften(group.follow!)} title="Check this follow once a week">
                      {slow ? "Checking weekly" : "Check less often"}
                    </button>
                  )}
                </div>
              ) : (
                group.items.map((item) => {
                  const line = fitLine(item);
                  return (
                    <div key={item.id} className="kx-ibx-brow" data-selected={cursor === item.id || undefined} onClick={() => onOpen(item)}>
                      <KindBadge item={item} small />
                      <div>
                        <div className="kx-ibx-brow-title">{item.work.title}</div>
                        <div className="kx-ibx-meta">{byline(item.work.authors)}</div>
                      </div>
                      <small>
                        {line && (
                          <>
                            <Icon name={line.icon} size={12} /> {line.text}
                          </>
                        )}
                      </small>
                    </div>
                  );
                })
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
