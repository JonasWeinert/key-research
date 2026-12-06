// One row for a source or work wherever pages list them (a source's references, cited-by and
// related works; a topic's, person's, journal's or tag's sources): the title and byline, and
// opened in place its abstract (read when first opened), its people, journal and tags as
// entity links, and what can be done with it: Open, Open to the side, or Add to library for
// works not in it yet (asking where, see add-from-source.tsx), and Add to Inbox to decide on
// later (inbox-save.tsx). ⌥-click opens it to the side,
// ⌘-click or a double-click in a tab.
import { useState, type MouseEvent, type ReactNode, type Ref } from "react";
import { sourceTypeIcon } from "./type-icons";
import { useRetryingLookup } from "@key-reader/pdfjs/use-retrying-lookup";
import { CreatorLink, TagLink, VenueLink } from "./entity-ui";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { SourceIcon } from "../../../apps/key-office/apps/key/src/renderer/source-icon";
import { RowPicture } from "./row-picture";
import { openItemAt } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { setItemDrag } from "./item-links";
import { itemAttrs } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { shortCreators, type Invoke, type Source, type WorkReference } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { addFromSource, type AddOrigin } from "./add-from-source";
import { useLibraryMatch } from "./library-match";
import { AddToInboxButton, type InboxOrigin } from "./inbox-save";
import "../../../apps/key-office/apps/key/src/renderer/entity.css";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { MetadataLookups } from "../../org.key.metadata/ui/api";

export type ListWork = Pick<WorkReference, "title" | "byline" | "year" | "container" | "doi" | "openalexId" | "matchedSourceId" | "text"> & {
  /** What the context already knows of its abstract (a feed's summary): shown when no lookup has one. */
  abstract?: string | null;
  url?: string | null;
  authors?: string[] | null;
  /** Its title is being fetched: the row shows a placeholder line instead of "Untitled work". */
  pending?: boolean;
};
type About = { abstract?: string | null; doi?: string | null; title?: string | null; oaUrl?: string | null; source?: Source | null };

/** `org.key.library.works`: what other plugins show and do with works found elsewhere (a
 *  database search's results): the library's row for a work, and the workspace's Inbox
 *  collection. */
export interface LibraryWorks {
  SourceListItem: typeof SourceListItem;
  inboxCollection: typeof import("./item-links").inboxCollection;
  /** Add to Inbox for a work found elsewhere (a web result, a browser page). */
  AddToInboxButton: typeof import("./inbox-save").AddToInboxButton;
  /** Which works found elsewhere the library has. */
  matchLibrary: typeof import("./library-match").matchLibrary;
  /** A reader's cited works with what the library has of them. */
  readerLibraryWorks: typeof import("./reader-library-works").readerLibraryWorks;
  /** Add a work cited in a source, as the library's chooser does. */
  addFromSource: typeof import("./add-from-source").addFromSource;
  /** What the library has of a reference a reader lists (the PDF reader's references). */
  ReferenceAside: typeof import("./ReferenceAside").ReferenceAside;
  /** The same for a cited work (a document's Citations pane). */
  WorkAside: typeof import("./ReferenceAside").WorkAside;
  /** A cited work as a web result (the Inbox's state for it). */
  webResultOf: typeof import("./reader-library-works").webResultOf;
  /** The library's collection chooser, for works added from elsewhere. */
  chooseCollections: typeof import("./add-from-source").chooseCollections;
}

export function SourceListItem({
  work,
  source,
  invoke,
  workspaceId,
  origin,
  onAdded,
  badge = !source,
  selected,
  onSelect,
  picked,
  aside,
  actions,
  inbox,
  lead,
  itemRef,
  index,
  setSize,
  multiSelect,
  onContextMenu,
}: {
  /** A work known by its metadata (a reference, a related work). */
  work?: ListWork;
  /** A source in the library: shown from its record, without a lookup for its details. */
  source?: Source;
  invoke: Invoke;
  workspaceId: string;
  /** The source whose context lists it: Add to library offers its collections. */
  origin?: AddOrigin;
  onAdded?: (source: Source) => void;
  /** Says "In library" on works the library has (off where every row is in it). */
  badge?: boolean;
  /** The row the keyboard is on, in lists that triage (the Inbox). */
  selected?: boolean;
  onSelect?: (e: MouseEvent<HTMLLIElement>) => void;
  /** Picked for an action on several rows (the Inbox's selection). */
  picked?: boolean;
  /** Marks beside the title (unread, saved, where it came from). */
  aside?: ReactNode;
  /** More actions after the row's own, when opened. */
  actions?: ReactNode;
  /** Where Add to Inbox says the work was found (default: the origin source); false hides it. */
  inbox?: InboxOrigin | false;
  /** Before the row's head (a selection checkbox in lists that select many). */
  lead?: ReactNode;
  /** For virtualised lists: the row's element and its index, to measure it. */
  itemRef?: Ref<HTMLLIElement>;
  index?: number;
  /** X1: in a listbox of virtual rows, how many there are: the row is an option that says
   *  where it is among them. */
  setSize?: number;
  /** The list selects many rows: ⌘-, ⇧-clicks on the head pick rows instead of opening. */
  multiSelect?: boolean;
  onContextMenu?: (e: MouseEvent<HTMLLIElement>) => void;
}) {
  // A work the host did not match already (related works, cited-by): asked by its identifiers,
  // with its title only ever "possibly" the library's.
  const unmatched = !source && work && !work.matchedSourceId;
  const match = useLibraryMatch(
    invoke,
    workspaceId,
    unmatched ? { doi: work.doi, openalex: work.openalexId, title: work.title, year: work.year, firstAuthor: work.byline?.split(/,|\band\b/)[0]?.trim() } : null,
  );
  const id = source?.id ?? work?.matchedSourceId ?? (match?.certain ? match.sourceId : undefined);
  const possible = !id && match && !match.certain ? match.sourceId : undefined;
  const inLibrary = !!id;
  const known = source ? source.title || "Untitled" : work?.title || work?.text;
  const container = source ? source.containerShort || source.containerTitle : work?.container;
  const detail = source
    ? [shortCreators(source.creators), source.year, container, source.retracted === 1 ? "Retracted" : ""].filter(Boolean).join(" · ")
    : [work?.byline, work?.year, work?.container].filter(Boolean).join(" · ");
  const [open, setOpen] = useState(false);
  // Read when first opened, kept when folded again.
  const [asked, setAsked] = useState(false);
  // What OpenAlex knows of a work not in the library is org.key.metadata's to ask.
  const lookups = useSeam<MetadataLookups>("org.key.metadata.lookups");
  const [lookup, retry] = useRetryingLookup<About>(asked && !source ? `${id ?? ""}|${work?.openalexId ?? ""}` : null, () =>
    inLibrary
      ? invoke<Source | null>("store_source", { id }, workspaceId).then((s) => ({ abstract: s?.abstract, doi: s?.doi, oaUrl: s?.oaUrl, source: s }))
      : work?.openalexId && lookups
        ? (lookups.action("metadata.work.get", { openalexId: work.openalexId, workspaceId }) as Promise<About>)
        : Promise.resolve({ abstract: null, doi: work?.doi }),
  );
  const looked: About | undefined = source ? { abstract: source.abstract, doi: source.doi, oaUrl: source.oaUrl, source } : lookup.status === "ready" ? lookup.value : undefined;
  const about: About | undefined = looked && !looked.abstract && work?.abstract ? { ...looked, abstract: work.abstract } : looked;
  const status = source ? "ready" : lookup.status;
  // A cited work OpenAlex has not described yet takes its title from the lookup made on opening.
  const title = known || about?.title || work?.doi || "Untitled work";
  const awaiting = !known && !about?.title && !!work?.pending;
  const record = about?.source ?? undefined;
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<Source>();
  const toggle = () => {
    setOpen(!open);
    setAsked(true);
  };
  const openAt = (placement: "tab" | "split") => {
    const target = id ?? added?.id;
    if (target) openItemAt({ kind: "source", id: target }, placement, title);
  };
  const doi = about?.doi ?? work?.doi;
  const link = doi ? `https://doi.org/${doi}` : (about?.oaUrl ?? undefined);
  const add = (e: MouseEvent<HTMLButtonElement>) => {
    if (!work) return;
    setAdding(true);
    void addFromSource(invoke, origin ?? { workspaceId }, { ...work, doi: work.doi ?? about?.doi, url: work.url ?? undefined, abstract: about?.abstract ?? work.abstract ?? null, pdfUrl: about?.oaUrl ?? null, from: { kind: "source", label: "a related work", sourceId: origin?.sourceId ?? null } }, e.currentTarget)
      .then((s) => {
        if (!s) return;
        setAdded(s);
        onAdded?.(s);
      })
      .catch(() => {})
      .finally(() => setAdding(false));
  };
  const creators = record?.creators ?? [];
  return (
    <li
      ref={itemRef}
      data-index={index}
      {...(setSize !== undefined && index !== undefined ? { role: "option", "aria-selected": !!selected, "aria-setsize": setSize, "aria-posinset": index + 1 } : {})}
      data-lead={lead ? true : undefined}
      className="kx-source-item"
      data-in-library={inLibrary || !!added}
      data-open={open}
      data-selected={selected || undefined}
      data-picked={picked || undefined}
      onMouseDown={onSelect}
      onContextMenu={onContextMenu}
      {...(id ? itemAttrs({ kind: "source", id, title }) : {})}
      draggable={!!id}
      onDragStart={id ? (e) => setItemDrag(e.dataTransfer, [{ kind: "source", id, title }]) : undefined}
    >
      {lead}
      <button
        className="kx-work-head"
        aria-expanded={open}
        onClick={(e) => {
          if (multiSelect && (e.metaKey || e.ctrlKey || e.shiftKey)) return;
          if (inLibrary && (e.altKey || e.metaKey)) return openAt(e.altKey ? "split" : "tab");
          toggle();
        }}
        onDoubleClick={() => inLibrary && openAt("tab")}
      >
        <Icon name="chevronRight" size={10} />
        {source && (
          <>
            <SourceIcon source={source} size={13} className="kx-source-item-kind" typeIconName={sourceTypeIcon(source)} />
            <RowPicture source={source} />
          </>
        )}
        <span className="kx-work-text">
          {awaiting ? (
            <span className="kx-work-title kx-skeleton" role="status" aria-label="Loading the title">
              <span className="kx-skeleton-line kx-work-title-skeleton" />
            </span>
          ) : (
            <span className="kx-work-title">{title}</span>
          )}
          {detail && <small>{detail}</small>}
        </span>
        {aside}
        {badge && (inLibrary || added) && <span className="kx-work-badge">In library</span>}
        {badge && possible && !added && (
          <span className="kx-work-badge" data-possible title="A source with this title is in your library">
            Possibly in library
          </span>
        )}
      </button>
      {open && (
        <div className="kx-work-body">
          {status === "loading" || status === "idle" ? (
            <div className="kx-work-abstract kx-skeleton" role="status" aria-label="Loading the abstract">
              <div className="kx-skeleton-line" />
              <div className="kx-skeleton-line" />
              <div className="kx-skeleton-line short" />
            </div>
          ) : status === "unavailable" ? (
            <p className="kx-work-abstract kx-work-muted">
              Couldn’t load the abstract.{" "}
              <button className="kx-work-retry" onClick={retry}>
                Retry
              </button>
            </p>
          ) : about?.abstract ? (
            <p className="kx-work-abstract">{about.abstract}</p>
          ) : (
            <p className="kx-work-abstract kx-work-muted">No abstract available.</p>
          )}
          {!inLibrary && work?.text && work.text !== title && <p className="kx-work-abstract kx-work-muted">{work.text}</p>}
          {record && (creators.length > 0 || record.containerTitle || record.tags.length > 0) && (
            <p className="kx-source-item-entities">
              {creators.slice(0, 6).map((c, i) => (
                <CreatorLink key={`${i}:${c.family ?? ""}${c.given ?? ""}${c.literal ?? ""}`} creator={c} />
              ))}
              {creators.length > 6 && <small>+{creators.length - 6}</small>}
              {record.containerTitle && (
                <VenueLink venueId={record.venueId} title={record.containerTitle}>
                  {record.containerShort || record.containerTitle}
                </VenueLink>
              )}
              {record.tags.slice(0, 6).map((t) => (
                <TagLink key={t} tag={t}>
                  #{t}
                </TagLink>
              ))}
            </p>
          )}
          <div className="kx-work-actions">
            {inLibrary || added ? (
              <>
                <button className="kx-page-action" onClick={(e) => openAt(e.altKey ? "split" : "tab")}>
                  <Icon name="openFile" size={12} /> Open
                </button>
                <button className="kx-page-action" onClick={() => openAt("split")} title="Open beside this page (⌥-click)">
                  <Icon name="split" size={12} /> Open to the side
                </button>
              </>
            ) : (
              work &&
              (work.openalexId || work.doi || work.title) && (
                <>
                  {possible && (
                    <button className="kx-page-action" onClick={() => openItemAt({ kind: "source", id: possible }, "split", title)} title="Open the source with this title">
                      <Icon name="openFile" size={12} /> Open the possible match
                    </button>
                  )}
                  <button className="kx-page-action" disabled={adding} onClick={add}>
                    <Icon name="addToLibrary" size={12} /> {adding ? "Adding…" : possible ? "Add anyway" : "Add to library"}
                  </button>
                  {inbox !== false && (
                    <AddToInboxButton
                      invoke={invoke}
                      workspaceId={workspaceId}
                      work={{
                        title: work.title || work.text || null,
                        authors: work.authors ?? (work.byline ? work.byline.split(/,\s*/).filter((a) => a && a !== "et al.") : null),
                        year: work.year ?? null,
                        venue: work.container ?? null,
                        abstract: about?.abstract ?? work.abstract ?? null,
                        doi: doi ?? null,
                        ids: work.openalexId ? { openalex: work.openalexId } : null,
                        landingUrl: work.url ?? null,
                      }}
                      origin={inbox || { kind: "source", sourceId: origin?.sourceId ?? null }}
                    />
                  )}
                </>
              )
            )}
            {actions}
            {link && (
              <a className="kx-page-action" href={link} target="_blank" rel="noreferrer">
                <Icon name="external" size={12} /> {link.includes("doi.org") ? "DOI" : "Open access copy"}
              </a>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
