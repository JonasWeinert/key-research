import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { entityPage, libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
// A person, journal or topic as a page of its own, in the style of a note: a quiet header,
// the name, one list of properties (what OpenAlex says, and what the library connects to
// it), then its sources in the library, the notes that mention it, and a button to write
// one. Counts OpenAlex keeps changing are cached and fetched again when the page opens.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { EntityLink, ENTITY_ICON, entityFilter, type EntityKind } from "./entity-ui";
import { FilterLink, showInLibrary, sourceFilter } from "./filter-links";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { copyItemLink, openItemAt } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { ItemPage } from "./ItemPage";
import LinkedFrom from "../../../apps/key-office/apps/key/src/renderer/LinkedFrom";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { SourceListItem } from "./source-list";
import {
  bridge,
  fetchedAgo,
  type Invoke,
  type NamedCount,
  type Note,
  type OpenAlexExtra,
  type PersonPageData,
  type Source,
  type SourcePage,
  type TagPageData,
  type TopicPageData,
  type VenuePageData,
} from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { itemHref } from "../../../apps/key-office/apps/key/src/renderer/item-link";
import { useNotesOn } from "../../../apps/key-office/apps/key/src/renderer/note-editing";
import { YearBars } from "./work-references";
import MergeReview from "./MergeReview";
import { openTagManager } from "./tag-manager-open";
import RelationMap from "./RelationMap";
import "../../../apps/key-office/apps/key/src/renderer/entity.css";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { FeedKind, FeedsFollow } from "../../org.key.feeds/ui/api";
import type { MetadataLookups } from "../../org.key.metadata/ui/api";

type Data = PersonPageData | VenuePageData | TopicPageData | TagPageData;

/** What "Follow" on an author's, journal's or topic's page subscribes to (none for tags, or
 *  without an OpenAlex id, ORCID or ISSN to ask by). */
function followTarget(kind: EntityKind, data: Data, name: string): { kind: FeedKind; title: string; config: Record<string, unknown> | null; hint: string } {
  if (kind === "person") {
    const p = (data as PersonPageData).person;
    const config = p.openalexId ? { openalexId: p.openalexId } : p.orcid ? { orcid: p.orcid } : null;
    return { kind: "author", title: name, config, hint: "New works by them in your Inbox" };
  }
  if (kind === "venue") {
    const v = (data as VenuePageData).venue;
    const config = v.openalexId ? { openalexId: v.openalexId } : v.issnL ? { issn: v.issnL } : null;
    return { kind: "venue", title: name, config, hint: "New articles in your Inbox" };
  }
  if (kind === "topic") return { kind: "topic", title: name, config: { openalexId: (data as TopicPageData).topic.id }, hint: "New works on this topic in your Inbox" };
  return { kind: "topic", title: name, config: null, hint: "" };
}
const KIND_LABEL: Record<EntityKind, string> = { person: "Person", venue: "Journal", topic: "Topic", tag: "Tag" };

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kx-field-row kx-page-chips kx-research-row" data-research={label}>
      <span>{label}</span>
      <div className="kx-research-values">{children}</div>
    </div>
  );
}

function Linked({ kind, items }: { kind: EntityKind; items: NamedCount[] }) {
  return (
    <>
      {items.map((item) => (
        <span key={item.id}>
          <EntityLink entity={{ kind, id: item.id, name: item.name }}>{item.name}</EntityLink>
          <small> {item.count}</small>
        </span>
      ))}
    </>
  );
}

export default function EntityPage({ invoke, workspaceId, kind, id, viewId }: { invoke: Invoke; workspaceId: string; kind: EntityKind; id: string; viewId?: string }) {
  const feeds = useSeam<FeedsFollow>("org.key.feeds.follow");
  // Fresh counts and citations by year are org.key.metadata's; stored counts show either way.
  const lookups = useSeam<MetadataLookups>("org.key.metadata.lookups");
  // New notes about it are org.key.notes's; not offered while it is off.
  const notesOn = useNotesOn();
  const [data, setData] = useState<Data | null>();
  const [sources, setSources] = useState<Source[]>([]);
  const [total, setTotal] = useState(0);
  const [extra, setExtra] = useState<OpenAlexExtra | "loading" | string>();
  const [error, setError] = useState("");
  const [narrow, setNarrow] = useState(false);
  const pageRef = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 640));
    observer.observe(el);
  }, []);

  const load = useCallback(async () => {
    try {
      const page = (await entityPage(workspaceId, kind, id)) as Data | null;
      setData(page);
      if (!page) return;
      const list = await libraryAction("library.source.list", { workspaceId, filters: [{ field: kind, op: "is", value: id }], sort: "year", descending: true, limit: 200 });
      setSources(list.items);
      setTotal(list.total);
    } catch (e) {
      setError(String(e));
    }
  }, [invoke, workspaceId, kind, id]);
  useEffect(() => {
    void load().then(() => {
      // Cached counts that are old are fetched again (the host decides, and respects Settings).
      if (lookups && (kind === "person" || kind === "venue"))
        void (lookups.action(kind === "person" ? "metadata.person.refresh" : "metadata.venue.refresh", { workspaceId, id }) as Promise<(Data & { refreshing?: boolean }) | null>)
          .then((page) => {
            if (!page) return;
            setData(page);
            // Fetched in the background: read the new counts once they are in.
            if (page.refreshing) setTimeout(() => void load(), 2500);
          })
          .catch(() => {});
    });
    return bridge().on("library-changed", () => void load());
  }, [load, invoke, workspaceId, kind, id, lookups]);
  const name = !data
    ? ""
    : kind === "person"
      ? (data as PersonPageData).person.name
      : kind === "venue"
        ? (data as VenuePageData).venue.name
        : kind === "tag"
          ? (data as TagPageData).name
          : (data as TopicPageData).topic.name;
  useEffect(() => {
    if (name && viewId) void shellUi.title(viewId, name);
  }, [name, viewId]);

  if (error && !data) return <p className="kx-note-page-error">{error}</p>;
  if (data === null) return <p className="kx-note-page-error">This {KIND_LABEL[kind].toLowerCase()} is no longer in the library.</p>;
  if (!data) return <div className="kx-entity-page" aria-busy="true" />;

  const refresh = () =>
    void (lookups?.action(kind === "person" ? "metadata.person.refresh" : "metadata.venue.refresh", { workspaceId, id, force: true }) as Promise<Data & { refreshing?: boolean }> | undefined)
      ?.then((page) => {
        setData(page);
        if (page.refreshing) setTimeout(() => void load(), 2500);
      })
      .catch((e) => setError(String(e).replace(/^Error: /, "")));
  const showSources = () => showInLibrary(workspaceId, entityFilter({ kind, id, name }));
  const newNote = async () => {
    const note = await libraryAction("note.save", { workspaceId, id: null, sourceId: null, title: `On ${name}`, body: `[${name}](${itemHref({ kind, id })})\n\n` });
    window.dispatchEvent(new CustomEvent("key:notes-changed"));
    openItemAt({ kind: "note", id: note.id }, "tab", note.title);
  };
  const askOpenAlex = () => {
    if (!lookups) return;
    setExtra("loading");
    void lookups.action("metadata.citationsByYear.get", { workspaceId, kind: kind as "person" | "venue", id })
      .then(setExtra)
      .catch((e) => setExtra(String(e).replace(/^Error: /, "")));
  };
  const years = (a?: number | null, b?: number | null) => (a && b ? (a === b ? `${a}` : `${a}–${b}`) : undefined);
  const inOpenAlex = kind === "person" ? !!((data as PersonPageData).person.openalexId || (data as PersonPageData).person.orcid) : kind === "venue" ? !!(data as VenuePageData).venue.openalexId : false;

  return (
    <ItemPage
      kind={kind}
      className="kx-entity-page"
      innerClassName="kx-entity-page-inner"
      pageRef={pageRef}
      data-narrow={narrow}
      appearance={{}}
      defaultIcon={ENTITY_ICON[kind]}
      bar={
        <header className="kx-note-page-head">
          <span className="kx-note-source">
            <Icon name={ENTITY_ICON[kind]} size={12} />
            {KIND_LABEL[kind]}
          </span>
          <span className="kx-spacer" />
          {feeds && <feeds.FollowButton workspaceId={workspaceId} {...followTarget(kind, data, name)} />}
          <button className="kx-page-action" onClick={showSources}>
            <Icon name="search" size={12} /> Search library
          </button>
          <details className="kx-menu kx-source-more">
            <summary className="kx-icon-button" title="More" aria-label="More">
              <Icon name="more" size={14} />
            </summary>
            <div className="kx-menu-popover" onClick={(e) => (e.currentTarget.parentElement as HTMLDetailsElement).removeAttribute("open")}>
              {notesOn && <button onClick={() => void newNote()}>New note about {kind === "person" ? "them" : "it"}</button>}
              <button onClick={() => void copyItemLink([{ item: { kind, id }, title: name }])}>Copy link</button>
              {inOpenAlex && lookups && <button onClick={refresh}>Refresh from OpenAlex</button>}
              {kind === "tag" && <button onClick={() => openTagManager(workspaceId, name)}>Organise tags…</button>}
            </div>
          </details>
        </header>
      }
      titleText={name}
      details={{
        summary: entitySummary(kind, data, total),
        content: (
          <>
            {kind === "person" && <PersonDetails page={data as PersonPageData} />}
            {kind === "venue" && <VenueDetails page={data as VenuePageData} />}
            {kind === "topic" && <TopicDetails page={data as TopicPageData} />}
            {kind !== "topic" && (
              <section className="kx-page-properties" aria-label="In your library">
                <Row label="In your library">
                  <span>
                    {total} {total === 1 ? "source" : "sources"}
                    {kind === "person" ? years((data as PersonPageData).firstYear, (data as PersonPageData).lastYear) && ` · ${years((data as PersonPageData).firstYear, (data as PersonPageData).lastYear)}` : ""}
                    {kind === "venue" ? years((data as VenuePageData).firstYear, (data as VenuePageData).lastYear) && ` · ${years((data as VenuePageData).firstYear, (data as VenuePageData).lastYear)}` : ""}
                    {kind === "tag" ? years((data as TagPageData).firstYear, (data as TagPageData).lastYear) && ` · ${years((data as TagPageData).firstYear, (data as TagPageData).lastYear)}` : ""}
                  </span>
                </Row>
              </section>
            )}
          </>
        ),
      }}
      notice={kind === "person" && <MergeSuggestions invoke={invoke} workspaceId={workspaceId} page={data as PersonPageData} onChanged={(next) => (next ? void load() : setData(null))} />}
      title={<h1 className="kx-note-title kx-entity-title">{name}</h1>}
    >
      {error && <p className="kx-inline-error">{error}</p>}

      <section className="kx-page-section kx-map-section" aria-label="Relations">
        <h3>Relations</h3>
        <RelationMap invoke={invoke} workspaceId={workspaceId} center={{ kind, id, name }} />
      </section>

      <section className="kx-page-section" aria-label="Sources">
        <h3>
          Sources <span className="kx-count">{total}</span>
        </h3>
        <ul className="kx-work-list">
          {sources.map((s) => (
            <SourceListItem key={s.id} source={s} invoke={invoke} workspaceId={workspaceId} />
          ))}
        </ul>
      </section>

      {notesOn && (
        <section className="kx-page-section" aria-label="Notes">
          <h3>Notes</h3>
          <button className="kx-page-action" onClick={() => void newNote()}>
            <Icon name="plus" size={12} /> New note about {kind === "person" ? "them" : "it"}
          </button>
        </section>
      )}
      <LinkedFrom invoke={invoke} workspaceId={workspaceId} item={{ kind, id }} />

      {inOpenAlex && lookups && (
        <section className="kx-page-section" aria-label="Citations by year">
          {extra === undefined || typeof extra === "string" ? (
            <button className="kx-page-action" onClick={askOpenAlex}>
              <Icon name="citedBy" size={12} /> {extra === "loading" ? "Asking OpenAlex…" : "Citations by year"}
            </button>
          ) : (
            <>
              <h3>Citations by year</h3>
              <YearBars counts={extra.countsByYear.map((c) => ({ year: c.year, n: c.cited_by_count ?? 0 }))} />
            </>
          )}
          {typeof extra === "string" && extra !== "loading" && <p className="kx-inline-error">{extra}</p>}
        </section>
      )}
    </ItemPage>
  );
}

function Metrics({ works, hIndex, cited, at }: { works?: number | null; hIndex?: number | null; cited?: number | null; at?: number | null }) {
  if (works == null && hIndex == null && cited == null) return null;
  return (
    <Row label="OpenAlex">
      <span>{[works != null && `${works.toLocaleString()} works`, hIndex != null && `h-index ${hIndex}`, cited != null && `${cited.toLocaleString()} citations`].filter(Boolean).join(" · ")}</span>
      <small title="These counts are cached and refreshed when the page is opened">updated {fetchedAgo(at)}</small>
    </Row>
  );
}

/** Possible duplicates of this person, to merge or dismiss: shown even while the details are folded. */
function MergeSuggestions({ invoke, workspaceId, page, onChanged }: { invoke: Invoke; workspaceId: string; page: PersonPageData; onChanged: (exists: boolean) => void }) {
  const { person } = page;
  const [reviewing, setReviewing] = useState(false);
  if (!page.suggestions.length) return null;
  const others = page.suggestions.map((s) => (s.person.id === person.id ? s.other : s.person));
  return (
    <div className="kx-entity-merge" role="group" aria-label="Possible duplicates">
      <Icon name="user" size={14} />
      <span>
        {others.length === 1 ? (
          <>
            Might be the same person as <strong>{others[0].name}</strong> ({others[0].sourceCount} {others[0].sourceCount === 1 ? "source" : "sources"}).
          </>
        ) : (
          <>Might be the same person as {others.length} others: {others.map((o) => o.name).join(", ")}.</>
        )}
      </span>
      <button className="kx-page-action kx-page-action-primary" onClick={() => setReviewing(true)}>
        Compare…
      </button>
      {reviewing && (
        <MergeReview
          invoke={invoke}
          workspaceId={workspaceId}
          first={person.id}
          onClose={() => {
            setReviewing(false);
            // Merged into someone else: this page's person is gone.
            void invoke<PersonPageData | null>("store_person", { id: person.id }, workspaceId).then((still) => onChanged(!!still));
          }}
        />
      )}
    </div>
  );
}

function PersonDetails({ page }: { page: PersonPageData }) {
  const { person } = page;
  return (
    <>
      <section className="kx-page-properties" aria-label="Properties">
        {person.institution && (
          <Row label="Institution">
            <FilterLink filter={sourceFilter.institution(person.institution.id, person.institution.name)}>{person.institution.name}</FilterLink>
            {person.institution.country && <small>{person.institution.country}</small>}
          </Row>
        )}
        {person.orcid && (
          <Row label="ORCID">
            <a href={`https://orcid.org/${person.orcid}`} target="_blank" rel="noreferrer">
              {person.orcid}
            </a>
          </Row>
        )}
        <Metrics works={person.worksCount} hIndex={person.hIndex} cited={person.citedByCount} at={person.metricsAt} />
        {person.names.length > 0 && <Row label="Also written">{person.names.slice(0, 8).join(", ")}</Row>}
        {page.coauthors.length > 0 && (
          <Row label="Co-authors">
            <Linked kind="person" items={page.coauthors} />
          </Row>
        )}
        {page.venues.length > 0 && (
          <Row label="Journals">
            <Linked kind="venue" items={page.venues} />
          </Row>
        )}
        {page.topics.length > 0 && (
          <Row label="Topics">
            <Linked kind="topic" items={page.topics} />
          </Row>
        )}
      </section>
    </>
  );
}

function VenueDetails({ page }: { page: VenuePageData }) {
  const { venue } = page;
  return (
    <section className="kx-page-properties" aria-label="Properties">
      {venue.publisher && <Row label="Publisher">{venue.publisher.name}</Row>}
      {venue.issnL && <Row label="ISSN">{[venue.issnL, ...venue.issns.filter((i) => i !== venue.issnL)].join(", ")}</Row>}
      {venue.type && <Row label="Type">{venue.type}</Row>}
      {venue.isOa != null && <Row label="Access">{venue.isOa ? `Open access${venue.inDoaj ? " · in DOAJ" : ""}` : "Subscription"}</Row>}
      {venue.homepage && (
        <Row label="Home page">
          <a href={venue.homepage} target="_blank" rel="noreferrer">
            {venue.homepage.replace(/^https?:\/\//, "")}
          </a>
        </Row>
      )}
      <Metrics works={venue.worksCount} hIndex={venue.hIndex} cited={venue.citedByCount} at={venue.metricsAt} />
      {page.people.length > 0 && (
        <Row label="Authors">
          <Linked kind="person" items={page.people} />
        </Row>
      )}
      {page.topics.length > 0 && (
        <Row label="Topics">
          <Linked kind="topic" items={page.topics} />
        </Row>
      )}
    </section>
  );
}

function TopicDetails({ page }: { page: TopicPageData }) {
  const { topic } = page;
  return (
    <section className="kx-page-properties" aria-label="Properties">
      {topic.path.length > 0 && (
        <Row label="Within">
          {topic.path.map((t, i) => (
            <span key={t.id}>
              {i > 0 && <><Icon name="chevronRight" size={10} aria-hidden />{" "}</>}
              <EntityLink entity={{ kind: "topic", id: t.id, name: t.name }}>{t.name}</EntityLink>
            </span>
          ))}
        </Row>
      )}
      <Row label="In your library">
        <span>
          {topic.sourceCount} {topic.sourceCount === 1 ? "source" : "sources"}
        </span>
      </Row>
      {page.children.length > 0 && (
        <Row label="Narrower">
          <Linked kind="topic" items={page.children} />
        </Row>
      )}
      {page.people.length > 0 && (
        <Row label="People">
          <Linked kind="person" items={page.people} />
        </Row>
      )}
      {page.venues.length > 0 && (
        <Row label="Journals">
          <Linked kind="venue" items={page.venues} />
        </Row>
      )}
    </section>
  );
}

/** The folded details' one line. */
function entitySummary(kind: EntityKind, data: Data, total: number) {
  const sources = `${total} ${total === 1 ? "source" : "sources"}`;
  if (kind === "person") {
    const { person } = data as PersonPageData;
    return [person.institution?.name, sources, person.hIndex != null && `h-index ${person.hIndex}`].filter(Boolean).join(" · ");
  }
  if (kind === "venue") {
    const { venue } = data as VenuePageData;
    return [venue.publisher?.name, sources].filter(Boolean).join(" · ");
  }
  if (kind === "tag") return sources;
  const { topic } = data as TopicPageData;
  return [topic.path.map((t) => t.name).join(" › "), `${topic.sourceCount} ${topic.sourceCount === 1 ? "source" : "sources"}`].filter(Boolean).join(" · ");
}
