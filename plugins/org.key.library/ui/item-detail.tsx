// One item's details, wherever a view shows them at length: Quick Look (`size="look"`), the
// search and citation picker's details column and its narrow slide-in (`size="pane"`), and
// cards (`size="card"`), and under a row in a narrow library (`size="inline"`, inline-detail.tsx). A source shows its title, full byline, where it was published, its
// identifiers, tags and abstract next to its first page; a linked file its first page or
// slide (key-office-host draws documents and decks) and where it is; a note, page, highlight,
// canvas or entity what the hover card shows of it, larger. It draws no frame of its own:
// the host owns padding, scrolling and actions (the `actions` slot sits under the header,
// `children` after the body, e.g. a picker's search matches).
//
// `WorkDetail` is the same for a work Key does not hold yet (an Inbox item, a web hit).
import type { ReactNode } from "react";
import { itemTypeIcon } from "./type-icons";
import { ItemBody, ItemHeader, useItemInfo } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { shellContext, type ItemInfo } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { creatorName, itemTypeLabel, type Invoke, type Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { ItemLink } from "../../../apps/key-office/apps/key/src/renderer/item-link";
import { durationLabel, sourceDuration, useSourceThumbnail, useThumbnail } from "../../../apps/key-office/apps/key/src/renderer/thumbnails";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import "./item-detail.css";

export type DetailItem = ItemLink & { title?: string };
export type DetailSize = "look" | "pane" | "card" | "inline";

interface DetailProps {
  item: DetailItem;
  /** Already read (the host shows it elsewhere too); otherwise read here. */
  info?: ItemInfo;
  size?: DetailSize;
  /** Under the header: the host's buttons (Quick Look's, the picker's per mode). */
  actions?: ReactNode;
  /** After the body: search matches, a work's references … */
  children?: ReactNode;
  invoke?: Invoke;
  workspaceId?: string;
}

/** The file whose first page stands for an item, when there is one worth showing. */
export function previewPath(info: ItemInfo | undefined): string | undefined {
  if (!info?.exists) return undefined;
  if (info.file) return info.file.missing || info.file.kind === "markdown" ? undefined : info.file.path;
  if (info.highlight || info.item.anchor?.startsWith("highlight:")) return undefined;
  const source = info.source;
  return source?.filePath && source.kind !== "web" ? source.filePath : undefined;
}

export function ItemDetail({ item, info: given, size = "pane", actions, children, invoke: invokeProp, workspaceId: workspaceProp }: DetailProps) {
  const shell = shellContext();
  const invoke = invokeProp ?? shell.invoke;
  const workspaceId = workspaceProp ?? shell.workspaceId;
  const read = useItemInfo(given ? undefined : invoke, workspaceId, given ? undefined : item);
  const info = given ?? read;
  const path = previewPath(info);
  const fileThumb = useThumbnail(path, size === "look" ? 720 : 360);
  // A hosted video: its saved picture.
  const video = info?.exists && !info.highlight && info.item.kind === "source" && info.source?.kind === "video" ? info.source : undefined;
  const picture = useSourceThumbnail(video && !path ? video : undefined, size === "look" ? 720 : 360);
  const thumb = fileThumb ?? picture;
  if (!info || !invoke || !workspaceId)
    return (
      <div className="kx-detail" data-size={size} aria-busy="true">
        <header className="kx-item-head">
          <span className="kx-detail-skeleton" style={{ width: 70 }} />
          <strong className="kx-item-title">{item.title || " "}</strong>
          <span className="kx-detail-skeleton" style={{ width: "45%" }} />
        </header>
        {actions && <div className="kx-detail-actions">{actions}</div>}
        <div className="kx-detail-skeleton kx-detail-skeleton-block" />
      </div>
    );
  const source = !info.highlight && info.item.kind === "source" ? info.source : undefined;
  // A source or file: its first page beside what is known of it.
  const duration = source && sourceDuration(source);
  const media = path || picture ? (
    <figure className="kx-detail-page" data-loaded={!!thumb || undefined} data-video={source?.kind === "video" || undefined}>
      {thumb ? <img src={thumb} alt="" draggable={false} /> : <span className="kx-detail-page-blank" aria-hidden />}
      {!!source?.pageCount && <figcaption>{source.pageCount} pages</figcaption>}
      {duration !== undefined && <figcaption>{durationLabel(duration)}</figcaption>}
    </figure>
  ) : null;
  return (
    <div className="kx-detail" data-size={size} data-kind={info.item.kind} data-media={!!media || undefined}>
      <ItemHeader info={info} />
      {actions && <div className="kx-detail-actions">{actions}</div>}
      <div className="kx-detail-body">
        {media}
        <div className="kx-detail-text">
          {source ? (
            <SourceFacts source={source} size={size} />
          ) : info.file ? (
            <FileFacts info={info} />
          ) : null}
          {source ? (
            source.abstract ? (
              <section className="kx-detail-abstract">
                <h3>Abstract</h3>
                <p>{source.abstract}</p>
              </section>
            ) : (
              !media && <p className="kx-item-empty">No abstract yet.</p>
            )
          ) : info.file && !info.body ? null : (
            <ItemBody info={info} invoke={invoke} workspaceId={workspaceId} size={size === "card" ? "card" : "large"} />
          )}
        </div>
      </div>
      {children}
    </div>
  );
}
/** The picker's name for it: the same component. */
export const SourceDetail = ItemDetail;

const AUTHORS_SHOWN = 12;

function SourceFacts({ source, size }: { source: Source; size: DetailSize }) {
  const authors = source.creators.filter((c) => !c.role || c.role === "author");
  const editors = source.creators.filter((c) => c.role === "editor");
  const names = (authors.length ? authors : source.creators).map(creatorName).filter(Boolean);
  const shown = size === "card" ? 3 : AUTHORS_SHOWN;
  const where = [source.containerTitle, [source.volume && `vol. ${source.volume}`, source.issue && `no. ${source.issue}`].filter(Boolean).join(", "), source.pages && `pp. ${source.pages}`]
    .filter(Boolean)
    .join(" · ");
  const rows: [string, ReactNode][] = [];
  if (names.length) rows.push([names.length === 1 ? "Author" : "Authors", names.slice(0, shown).join(", ") + (names.length > shown ? ` and ${names.length - shown} more` : "")]);
  if (editors.length) rows.push([editors.length === 1 ? "Editor" : "Editors", editors.map(creatorName).join(", ")]);
  if (source.date || source.year) rows.push(["Published", source.date || String(source.year)]);
  if (where) rows.push(["In", where]);
  else if (source.publisher) rows.push(["Publisher", [source.publisher, source.place].filter(Boolean).join(", ")]);
  if (source.kind === "reference" || source.itemType) rows.push(["Type", itemTypeLabel(source.itemType)]);
  if (source.doi) rows.push(["DOI", <span className="kx-detail-id">{source.doi}</span>]);
  else if (source.isbn) rows.push(["ISBN", <span className="kx-detail-id">{source.isbn}</span>]);
  if (source.url && (source.kind === "web" || !source.doi)) rows.push(["Address", <span className="kx-detail-url">{source.url}</span>]);
  if (size !== "card" && source.tags.length) rows.push(["Tags", <span className="kx-detail-tags">{source.tags.map((t) => <span key={t}>{t}</span>)}</span>]);
  if (size !== "card" && source.citedByCount) rows.push(["Cited by", source.citedByCount.toLocaleString()]);
  if (size !== "card" && (source.noteCount || source.annotationCount))
    rows.push(["In Key", [source.annotationCount && `${source.annotationCount} ${source.annotationCount === 1 ? "highlight" : "highlights"}`, source.noteCount && `${source.noteCount} ${source.noteCount === 1 ? "note" : "notes"}`].filter(Boolean).join(" · ")]);
  return (
    <>
      {!!source.retracted && (
        <p className="kx-detail-warning" role="note">
          <Icon name="retracted" size={13} /> {source.retractionKind === "expression_of_concern" ? "Expression of concern" : "Retracted"}
        </p>
      )}
      <Facts rows={rows} />
    </>
  );
}

function FileFacts({ info }: { info: ItemInfo }) {
  const file = info.file!;
  const rows: [string, ReactNode][] = [];
  if (file.missing) rows.push(["", <span className="kx-item-empty">The file is not in its folder, or the folder is offline.</span>]);
  rows.push(["Where", <span className="kx-detail-url">{info.subtitle?.split(" · ")[0] || file.folder}</span>]);
  const size = info.subtitle?.split(" · ")[1];
  if (size) rows.push(["Size", size]);
  return <Facts rows={rows} />;
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  if (!rows.length) return null;
  return (
    <dl className="kx-detail-facts">
      {rows.map(([label, value], i) => (
        <div key={i}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// ── A work Key does not hold yet ─────────────────────────────────────────────

export interface DetailWork {
  title?: string | null;
  authors?: string[] | null;
  year?: number | null;
  venue?: string | null;
  abstract?: string | null;
  doi?: string | null;
  landingUrl?: string | null;
  pdfUrl?: string | null;
  /** "Inbox item", "Web result" … */
  kindLabel?: string;
  /** Its work type ("article", "preprint" …), for the badge's icon. */
  type?: string | null;
  /** Why it is here: "From Nature", "Saved from a search". */
  note?: string;
}

export function WorkDetail({ work, size = "pane", actions, children }: { work: DetailWork; size?: DetailSize; actions?: ReactNode; children?: ReactNode }) {
  const authors = (work.authors ?? []).filter(Boolean);
  const rows: [string, ReactNode][] = [];
  if (authors.length) rows.push([authors.length === 1 ? "Author" : "Authors", authors.slice(0, AUTHORS_SHOWN).join(", ") + (authors.length > AUTHORS_SHOWN ? ` and ${authors.length - AUTHORS_SHOWN} more` : "")]);
  if (work.year) rows.push(["Published", String(work.year)]);
  if (work.venue) rows.push(["In", work.venue]);
  if (work.doi) rows.push(["DOI", <span className="kx-detail-id">{work.doi}</span>]);
  else if (work.landingUrl) rows.push(["Address", <span className="kx-detail-url">{work.landingUrl}</span>]);
  if (work.note) rows.push(["Found", work.note]);
  return (
    <div className="kx-detail" data-size={size} data-kind="work">
      <header className="kx-item-head">
        <span className="kx-item-kind" data-kind="work">
          <Icon name={itemTypeIcon(work.type) ?? (work.pdfUrl ? "filePdf" : "globe")} size={13} />
          {work.kindLabel ?? "Work"}
        </span>
        <strong className="kx-item-title">{work.title || "Untitled"}</strong>
        {(authors.length || work.year) && <span className="kx-item-subtitle">{[authors.length > 2 ? `${authors[0]} et al.` : authors.join(" & "), work.year].filter(Boolean).join(" · ")}</span>}
      </header>
      {actions && <div className="kx-detail-actions">{actions}</div>}
      <div className="kx-detail-body">
        <div className="kx-detail-text">
          <Facts rows={rows} />
          {work.abstract ? (
            <section className="kx-detail-abstract">
              <h3>Abstract</h3>
              <p>{work.abstract}</p>
            </section>
          ) : (
            <p className="kx-item-empty">No abstract.</p>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

