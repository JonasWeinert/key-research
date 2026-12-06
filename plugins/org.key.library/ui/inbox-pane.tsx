// The Inbox's row and reading pane (InboxPage.tsx). A row: the kind badge, the title on up to two
// lines, the byline and venue, and a signal line (where it came from, how it fits the library).
// The pane: Add to library (the one primary action, with a chevron to choose where), Later and
// Done; why it came; "Fits your library" (the sources it cites as chips, shared authors and
// topics); the abstract with the follow's terms marked; whether a PDF can be had. Below about
// 960px the same pane opens inside the row instead (`inline`).
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { openItemAt } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { MetadataLookups } from "../../org.key.metadata/ui/api";
import type { Subscription } from "../../org.key.feeds/ui/api";
import { useLibraryMatch } from "./library-match";
import type { InboxItem } from "./inbox-events";
import { byline, destinationLabel, fitLine, fitOf, followOf, kindOf, markParts, published, sourceOf, termsOf, when, type Destination, type FeedsInboxPlus } from "./inbox-model";

export function KindBadge({ item, small }: { item: InboxItem; small?: boolean }) {
  const kind = kindOf(item.work);
  return (
    <span className="kx-row-kind kx-ibx-badge" data-kind={kind.kind} data-small={small || undefined} title={kind.label}>
      <Icon name={kind.icon} size={small ? 12 : 14} />
    </span>
  );
}

/** Where it came from, as a short signal: the follow (with its kind's icon) or "Saved from …". */
export function FromSignal({ item, subs, feeds }: { item: InboxItem; subs: Subscription[]; feeds?: FeedsInboxPlus }) {
  if (item.origin)
    return (
      <span>
        <Icon name="bookmark" size={12} /> Saved from {item.origin.label || "Key"}
      </span>
    );
  const follow = followOf(item, subs);
  const title = follow?.title ?? item.subscriptions[0];
  if (!title) return null;
  return (
    <span>
      <Icon name={follow && feeds ? feeds.kindIcon[follow.kind] : "feed"} size={12} /> {title}
    </span>
  );
}

export function Signals({ item, subs, feeds, showFrom }: { item: InboxItem; subs: Subscription[]; feeds?: FeedsInboxPlus; showFrom: boolean }) {
  const fit = fitLine(item);
  return (
    <div className="kx-ibx-sig">
      {showFrom && <FromSignal item={item} subs={subs} feeds={feeds} />}
      {fit && (
        <span className="kx-ibx-fit">
          <Icon name={fit.icon} size={12} /> {fit.text}
        </span>
      )}
      {item.inLibrary && (
        <span className="kx-ibx-lib">
          <Icon name="check" size={12} /> In your library
        </span>
      )}
      {item.saved && !item.dismissed && (
        <span>
          <Icon name="snooze" size={12} /> Later
        </span>
      )}
      {item.dismissed && !item.inLibrary && (
        <span>
          <Icon name="check" size={12} /> Done
        </span>
      )}
    </div>
  );
}

export function InboxRow({
  item,
  subs,
  feeds,
  selected,
  picked,
  showFrom,
  onMouseDown,
  onContextMenu,
  onDoubleClick,
  children,
}: {
  item: InboxItem;
  subs: Subscription[];
  feeds?: FeedsInboxPlus;
  selected: boolean;
  picked: boolean;
  showFrom: boolean;
  onMouseDown: (e: MouseEvent<HTMLElement>) => void;
  onContextMenu: (e: MouseEvent<HTMLElement>) => void;
  onDoubleClick?: () => void;
  /** Opened in place (narrow): the pane inside the row. */
  children?: ReactNode;
}) {
  const meta = [byline(item.work.authors), item.work.venue, item.work.year].filter(Boolean).join(" · ");
  return (
    <li
      className="kx-ibx-row"
      data-id={item.id}
      data-selected={selected || undefined}
      data-picked={picked || undefined}
      data-read={item.read || undefined}
      aria-selected={selected || picked}
      role="option"
      onContextMenu={onContextMenu}
    >
      <div className="kx-ibx-row-head" onMouseDown={onMouseDown} onDoubleClick={onDoubleClick}>
        {picked ? (
          <span className="kx-ibx-pick" aria-label="Selected">
            <Icon name="check" size={10} />
          </span>
        ) : (
          <span className="kx-ibx-dot" aria-label={item.read ? undefined : "Unread"} title={item.read ? undefined : "Unread"} />
        )}
        <KindBadge item={item} small />
        <div className="kx-ibx-row-text">
          <div className="kx-ibx-title">{item.work.title || "Untitled work"}</div>
          {meta && <div className="kx-ibx-meta">{meta}</div>}
          <Signals item={item} subs={subs} feeds={feeds} showFrom={showFrom} />
        </div>
        <time className="kx-ibx-time">{when(item)}</time>
      </div>
      {children}
    </li>
  );
}

/** The one primary action and its chevron: Add to the remembered place, or choose where. */
export function AddSplit({ item, destination, onAdd, onChoose, size }: { item?: InboxItem; destination: Destination | null; onAdd: (anchor: Element | null) => void; onChoose: (anchor: Element) => void; size?: "large" }) {
  const inLibrary = !!item?.inLibrary;
  const label = inLibrary ? "In your library" : destination ? `Add to ${destinationLabel(destination)}` : "Add to library…";
  return (
    <span className="kx-ibx-split" data-size={size}>
      <button className="kx-ibx-btn" data-primary disabled={inLibrary} onClick={(e) => onAdd(e.currentTarget.parentElement)} title={inLibrary ? "It is in your library" : destination ? `Add to library: ${destination.names.join(", ") || "no collection"} (a)` : "Add to library, asking where (a)"}>
        <Icon name={inLibrary ? "check" : "addToLibrary"} size={13} />
        <span className="kx-ibx-split-label">{label}</span>
        {size === "large" && <kbd>a</kbd>}
      </button>
      <button className="kx-ibx-btn" data-primary data-chevron disabled={inLibrary} aria-haspopup="menu" aria-label="Choose where it goes" title="Choose where it goes (⌥A)" onClick={(e) => onChoose(e.currentTarget.parentElement!)}>
        <Icon name="chevronDown" size={11} />
      </button>
    </span>
  );
}

export interface PaneActions {
  add: (item: InboxItem, anchor: Element | null) => void;
  choose: (item: InboxItem, anchor: Element) => void;
  later: (item: InboxItem) => void;
  done: (item: InboxItem) => void;
  undone: (item: InboxItem) => void;
  open: (item: InboxItem) => void;
  look: (item: InboxItem) => void;
  menu: (item: InboxItem, anchor: Element) => void;
  showFollow: (subscriptionId: string) => void;
}

/** What the library knows of a work not in it: a lookup of its abstract when the feed sent none. */
function useAbstract(item: InboxItem, workspaceId: string) {
  const lookups = useSeam<MetadataLookups>("org.key.metadata.lookups");
  const [found, setFound] = useState<{ id: string; text: string | null; state: "loading" | "done" }>();
  const openalexId = item.work.ids?.openalex;
  const need = !item.work.abstract && !!openalexId && !!lookups;
  useEffect(() => {
    if (!need) return;
    let live = true;
    setFound({ id: item.id, text: null, state: "loading" });
    (lookups!.action("metadata.work.get", { openalexId: openalexId!, workspaceId }) as Promise<{ abstract?: string | null } | null>)
      .then((about) => live && setFound({ id: item.id, text: about?.abstract ?? null, state: "done" }))
      .catch(() => live && setFound({ id: item.id, text: null, state: "done" }));
    return () => {
      live = false;
    };
  }, [item.id, need, openalexId, workspaceId, lookups]);
  if (item.work.abstract) return { text: item.work.abstract, loading: false };
  if (found?.id !== item.id) return { text: null, loading: need };
  return { text: found.text, loading: found.state === "loading" };
}

export function ItemPane({
  item,
  subs,
  feeds,
  invoke,
  workspaceId,
  destination,
  actions,
  why,
  offer,
  inline,
}: {
  item: InboxItem;
  subs: Subscription[];
  feeds?: FeedsInboxPlus;
  invoke: Invoke;
  workspaceId: string;
  destination: Destination | null;
  actions: PaneActions;
  why: string;
  offer?: ReactNode;
  inline?: boolean;
}) {
  const kind = kindOf(item.work);
  const fit = fitOf(item);
  const follow = followOf(item, subs);
  const terms = termsOf(item, subs);
  const abstract = useAbstract(item, workspaceId);
  const source = sourceOf(item);
  const match = useLibraryMatch(
    invoke,
    workspaceId,
    source ? null : { doi: item.work.doi, openalex: item.work.ids?.openalex, title: item.work.title, year: item.work.year, firstAuthor: item.work.authors?.[0] },
  );
  const known = source ?? (match?.certain ? match.sourceId : null);
  const possible = !known && match && !match.certain ? match.sourceId : null;
  const link = item.work.doi ? `https://doi.org/${item.work.doi}` : item.work.landingUrl;
  const date = published(item);
  const bar = (
    <div className="kx-ibx-pane-bar">
      <AddSplit item={item} destination={destination} onAdd={(anchor) => actions.add(item, anchor)} onChoose={(anchor) => actions.choose(item, anchor)} />
      <button className="kx-ibx-btn" onClick={() => actions.later(item)} title={item.saved ? "Back to New (s)" : "Keep it for later (s)"}>
        <Icon name="snooze" size={13} /> {item.saved ? "Back to New" : "Later"}
      </button>
      {item.dismissed ? (
        <button className="kx-ibx-btn" onClick={() => actions.undone(item)} title="Back to New">
          <Icon name="undo" size={13} /> Not done
        </button>
      ) : (
        <button className="kx-ibx-btn" onClick={() => actions.done(item)} title="Done with it (e)">
          <Icon name="check" size={13} /> Done
        </button>
      )}
      <span className="kx-ibx-spring" />
      <button className="kx-ibx-icon" disabled={!link} onClick={() => actions.open(item)} aria-label="Open its page" title="Open its page beside the Inbox (o)">
        <Icon name="globe" size={14} />
      </button>
      <button className="kx-ibx-icon" onClick={() => actions.look(item)} aria-label="Quick Look" title="Quick Look (Space)">
        <Icon name="quickLook" size={14} />
      </button>
      <button className="kx-ibx-icon" aria-haspopup="menu" onClick={(e) => actions.menu(item, e.currentTarget)} aria-label="More" title="More">
        <Icon name="more" size={14} />
      </button>
    </div>
  );
  return (
    <div className="kx-ibx-pane" data-inline={inline || undefined}>
      {bar}
      {offer}
      <div className="kx-ibx-pane-body">
        {!inline && (
          <>
            <div className="kx-ibx-kind">
              <KindBadge item={item} small />
              {kind.label}
              {date && ` · ${date}`}
              {!item.read && <span className="kx-ibx-unread"> · unread</span>}
            </div>
            <h2 className="kx-ibx-pane-title">{item.work.title || "Untitled work"}</h2>
            {!!item.work.authors?.length && <div className="kx-ibx-authors">{byline(item.work.authors)}</div>}
            {(item.work.venue || item.work.year) && <div className="kx-ibx-venue">{[item.work.venue, item.work.year].filter(Boolean).join(" · ")}</div>}
          </>
        )}
        {why && (
          <div className="kx-ibx-why">
            <Icon name={item.origin ? "bookmark" : follow && feeds ? feeds.kindIcon[follow.kind] : "info"} size={14} />
            <div>{why}</div>
            {follow && (
              <button className="kx-ibx-link" onClick={() => actions.showFollow(follow.id)} title={`Show what ${follow.title} brought`}>
                Show
              </button>
            )}
          </div>
        )}
        {fit !== null && <FitSection fit={fit} />}
        {(known || possible) && (
          <div className="kx-ibx-library">
            {known ? (
              <>
                <span>
                  <Icon name="check" size={13} /> In your library
                </span>
                <button className="kx-ibx-link" onClick={() => openItemAt({ kind: "source", id: known }, "tab", item.work.title)}>
                  Open
                </button>
                <button className="kx-ibx-link" onClick={() => openItemAt({ kind: "source", id: known }, "split", item.work.title)}>
                  Open to the side
                </button>
              </>
            ) : (
              <>
                <span>
                  <Icon name="info" size={13} /> A source with this title is in your library
                </span>
                <button className="kx-ibx-link" onClick={() => openItemAt({ kind: "source", id: possible! }, "split", item.work.title)}>
                  Open the possible match
                </button>
              </>
            )}
          </div>
        )}
        <section className="kx-ibx-abstract">
          <h5>Abstract</h5>
          {abstract.text ? (
            <p className="kx-ibx-abs">
              {markParts(abstract.text, terms).map((p, i) => (p.mark ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
            </p>
          ) : abstract.loading ? (
            <div className="kx-ibx-abs kx-skeleton" role="status" aria-label="Loading the abstract">
              <div className="kx-skeleton-line" />
              <div className="kx-skeleton-line" />
              <div className="kx-skeleton-line short" />
            </div>
          ) : (
            <p className="kx-ibx-abs" data-none>
              {item.origin ? "No abstract is known." : "The feed sent no abstract."} {link ? "Open its page (o) to read more." : ""}
            </p>
          )}
        </section>
        <div className="kx-ibx-avail">
          {item.work.pdfUrl ? (
            <>
              <span>
                <Icon name="filePdf" size={13} /> PDF available
              </span>
              <span>
                <Icon name="check" size={13} /> Find PDF fetches it when added
              </span>
            </>
          ) : (
            <span>
              <Icon name="filePdf" size={13} /> No PDF link yet. Find PDF looks when it is added.
            </span>
          )}
          {link && (
            <a className="kx-ibx-link" href={link} target="_blank" rel="noreferrer">
              <Icon name="external" size={12} /> {item.work.doi ? "DOI" : "Its page"}
            </a>
          )}
        </div>
      </div>
      {!inline && (
        <div className="kx-ibx-keyline" aria-hidden="true">
          <span>
            <kbd>j</kbd> <kbd>k</kbd> next
          </span>
          <span>
            <kbd>a</kbd> add
          </span>
          <span>
            <kbd>s</kbd> later
          </span>
          <span>
            <kbd>e</kbd> done
          </span>
          <span>
            <kbd>u</kbd> unread
          </span>
          <span>
            <kbd>o</kbd> open
          </span>
          <span>
            <kbd>x</kbd> select
          </span>
          <span>
            <kbd>r</kbd> review
          </span>
          <span>
            <kbd>⌘Z</kbd> undo
          </span>
        </div>
      )}
    </div>
  );
}

function FitSection({ fit }: { fit: NonNullable<ReturnType<typeof fitOf>> }) {
  const any = fit.cites.length || fit.authors.length || fit.topics.length;
  return (
    <section className="kx-ibx-fits">
      <h5>Fits your library</h5>
      {!any && <p className="kx-ibx-none">Nothing in your library cites, shares an author with or matches this.</p>}
      {fit.cites.length > 0 && (
        <div className="kx-ibx-fitrow">
          <Icon name="cites" size={14} />
          <div>
            {fit.cites.length === 1 ? "Cites a source in your library" : `Cites ${fit.cites.length} sources in your library`}
            <div className="kx-ibx-cites">
              {fit.cites.map((c) => (
                <button key={c.id} className="kx-ibx-cite" title={`Open ${c.title} (⌥-click: to the side)`} onClick={(e) => openItemAt({ kind: "source", id: c.id }, e.altKey ? "split" : "tab", c.title)}>
                  {c.title}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {fit.authors.length > 0 && (
        <div className="kx-ibx-fitrow">
          <Icon name="person" size={14} />
          <div>
            {fit.authors.join(", ")} {fit.authors.length === 1 ? "is" : "are"} in your library
          </div>
        </div>
      )}
      {fit.topics.length > 0 && (
        <div className="kx-ibx-fitrow">
          <Icon name="topic" size={14} />
          <div>Matches {fit.topics.join(", ")}</div>
        </div>
      )}
    </section>
  );
}
