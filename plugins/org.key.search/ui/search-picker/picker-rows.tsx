// The search picker's result rows: library items (with the places they matched), works to
// cite (with how often the document cites them and their reference-check flags), works found
// online (with their link, a few lines of the abstract, type, year and who found them),
// commands and recent searches. Each row shows its actions on the highlighted row and on
// hover; in the one-column layout a click opens the row's details instead of acting.
import type { MouseEvent, ReactNode } from "react";
import { Icon, type IconName } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import { SiteIcon } from "../../../../apps/key-office/apps/key/src/renderer/source-icon";
import { Highlight } from "../search-highlight";
import { FoundHit, type ItemGroup } from "../search-results";
import { foreignWorkspace } from "../search-scope";
import type { Command } from "../../../../apps/key-office/apps/key/src/renderer/Palette";
import type { WebAdd, WebHit, WebSearchSeam, WebSearchState } from "../../../org.key.web/ui/api";
import type { CitedWork } from "../../../org.key.citations/ui/api";
import { citationsFinder } from "../../../../apps/key-office/apps/key/src/renderer/contributions/citations";
import type { CitationsFinder } from "../../../org.key.citations/ui/api";
import type { Locator } from "./use-cite";
import { Waiting } from "../../../../apps/key-office/apps/key/src/renderer/motion";

/** "p. 4": a locator as text (org.key.citations' cite query; nothing while it is off). */
const locatorText = (locator: Parameters<CitationsFinder["locatorText"]>[0]) => citationsFinder()?.locatorText(locator) ?? "";

export type Row =
  | { type: "command"; key: string; command: Command }
  | { type: "item"; key: string; group: ItemGroup }
  | { type: "work"; key: string; id: string; title: string; byline?: string; highlight?: { text: string; where?: string; locator?: Locator } }
  | { type: "web"; key: string; hit: WebHit }
  | { type: "go-online"; key: string }
  | { type: "recent"; key: string; text: string };

export interface Group {
  id: string;
  label: string;
  icon: IconName;
  rows: Row[];
  note?: ReactNode;
}

/** Rows whose details are worth a pane of their own (one column: a click opens them). */
export const hasDetail = (row: Row | undefined) => !!row && (row.type === "item" || row.type === "work" || row.type === "web");

/** An icon for a work's type (CSL's, OpenAlex's and Crossref's words): what the work is. */
export function typeIcon(type?: string): IconName {
  const t = (type ?? "").toLowerCase();
  if (!t) return "doc";
  if (/manuscript/.test(t)) return "manuscript";
  if (/chapter|section|book-part/.test(t)) return "bookChapter";
  if (/preprint|posted|working/.test(t)) return "preprint";
  if (/conference|proceeding/.test(t)) return "conference";
  if (/thesis|dissertation/.test(t)) return "thesis";
  if (/report/.test(t)) return "report";
  if (/dataset/.test(t)) return "dataset";
  if (/software|code/.test(t)) return "software";
  if (/news|magazine/.test(t)) return "news";
  if (/blog|post/.test(t)) return "blog";
  if (/encyclop|dictionary|reference-entry/.test(t)) return "encyclopedia";
  if (/podcast/.test(t)) return "podcast";
  if (/transcript|interview/.test(t)) return "transcript";
  if (/web/.test(t)) return "globe";
  if (/video|motion|broadcast|film/.test(t)) return "video";
  if (/song|audio/.test(t)) return "audio";
  if (/book|monograph/.test(t)) return "book";
  if (/article|review|journal|paper/.test(t)) return "article";
  return "doc";
}

const TYPE_LABEL: Record<string, string> = {
  "journal-article": "Journal article",
  article: "Article",
  preprint: "Preprint",
  book: "Book",
  "book-chapter": "Book chapter",
  "proceedings-article": "Conference paper",
  dissertation: "Thesis",
  report: "Report",
  dataset: "Dataset",
  review: "Review",
  "posted-content": "Preprint",
  webpage: "Web page",
};
/** "Journal article", "Book chapter" … as a person would say it. */
export const webTypeLabel = (type?: string) => (type ? (TYPE_LABEL[type] ?? type.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase())) : undefined);

/** The work's page: the provider's landing page, else its DOI. */
export const webLink = (hit: WebHit) => hit.landingUrl ?? (hit.doi ? `https://doi.org/${hit.doi}` : undefined);

/** A link as it reads in a row: host and path, without the scheme and "www.". */
export function displayUrl(url: string | undefined) {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname).replace(/\/$/, "");
    return `${u.hostname.replace(/^www\./, "")}${path}`;
  } catch {
    return url.replace(/^\w+:\/\//, "");
  }
}

export const FLAG_LABEL: Record<NonNullable<CitedWork["flag"]>, string> = { retracted: "Retracted", incomplete: "Incomplete", preprint: "Published version exists" };
export const FLAG_HINT: Record<NonNullable<CitedWork["flag"]>, string> = {
  retracted: "This work was retracted or withdrawn",
  incomplete: "Details the citation style needs are missing",
  preprint: "A preprint: a published version of it is known",
};

/** Who found a work online, by name. */
export function foundByLabel(hit: WebHit, web: WebSearchState) {
  const names = hit.foundBy.map((id) => web.infos.find((p) => p.id === id)?.label ?? id);
  return names.length ? `via ${names.join(", ")}` : undefined;
}

export interface RowContext {
  mode: "search" | "cite";
  /** One column: a click opens the row's details. */
  narrow: boolean;
  pattern?: RegExp;
  query: string;
  web: WebSearchState;
  adder: WebAdd;
  /** org.key.web's parts for web rows (there are none while it is off). */
  webUi?: WebSearchSeam;
  /** Cite mode: the works' descriptions, how often each is cited, what is in the citation. */
  works?: Record<string, CitedWork>;
  counts?: Map<string, number>;
  chosen?: (id: string) => boolean;
  adding?: Record<string, boolean>;
  /** Cite mode: whether a citation is being edited (its button says Update). */
  editing?: boolean;
  /** Cite mode: the place the query names ("p. 4"), for the work picked next. */
  locator?: Locator;
  /** S8: the picker's own workspace; hits from others show theirs. */
  workspaceId?: string;
}

export interface RowHandlers {
  onActive(index: number): void;
  /** The row's primary action (open, add to the citation, add to the library). */
  onPrimary(row: Row, how?: { beside?: boolean }): void;
  /** The row's secondary action (cite at once; a web work's page). */
  onSecondary(row: Row): void;
  onDetail(row: Row): void;
  onCopyCitation(row: Row): void;
  onToggle(row: Row): void;
}

/** A row button: keeps the field's focus, never clicks the row under it. */
function RowButton({ icon, label, title, onClick, strong, pressed }: { icon?: IconName; label?: string; title: string; onClick(e: MouseEvent): void; strong?: boolean; pressed?: boolean }) {
  return (
    <button
      type="button"
      className="kx-picker-row-button"
      data-strong={strong || undefined}
      aria-pressed={pressed}
      aria-label={label ? undefined : title}
      title={title}
      tabIndex={-1}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
    >
      {icon && <Icon name={icon} size={12} />}
      {label}
    </button>
  );
}

export function RowView({ row, index, selected, ctx, on }: { row: Row; index: number; selected: boolean; ctx: RowContext; on: RowHandlers }) {
  const common = {
    "data-row": index,
    role: "option",
    "aria-selected": selected,
    tabIndex: -1,
    onMouseMove: () => !selected && on.onActive(index),
    // The field keeps focus (and the caret) while the mouse picks.
    onMouseDown: (e: { preventDefault(): void }) => e.preventDefault(),
  } as const;
  const pick = (e: MouseEvent) => (ctx.narrow && hasDetail(row) ? on.onDetail(row) : on.onPrimary(row, { beside: e.altKey || e.metaKey }));

  if (row.type === "item") {
    const kind = row.group.item.anchor?.startsWith("highlight:") ? "highlight" : row.group.item.kind;
    const elsewhere = ctx.workspaceId ? foreignWorkspace(row.group.item, ctx.workspaceId) : undefined;
    // A citation copies from this workspace's library, so another workspace's hit has none here.
    const citable = (kind === "source" || kind === "highlight") && !elsewhere;
    return (
      <div data-row={index} tabIndex={-1} className="kx-spot-row kx-spot-row--item" data-narrow={ctx.narrow || undefined}>
        <FoundHit
          group={row.group}
          index={index}
          selected={selected}
          onActive={on.onActive}
          compact
          pattern={ctx.pattern}
          workspace={elsewhere}
          onPick={(_, e) => pick(e)}
          actions={
            <span className="kx-picker-row-actions">
              <RowButton icon="split" title="Open beside (⌘↩)" onClick={() => on.onPrimary(row, { beside: true })} />
              {citable && <RowButton icon="cite" title="Copy citation (⌘⇧C)" onClick={() => on.onCopyCitation(row)} />}
              {ctx.narrow && <RowButton icon="info" title="Details (⌘I)" onClick={() => on.onDetail(row)} />}
            </span>
          }
        />
      </div>
    );
  }
  if (row.type === "command")
    return (
      <button type="button" {...common} className="kx-spot-row" onClick={() => on.onPrimary(row)}>
        <Icon name={row.command.icon} size={15} />
        <span className="kx-spot-title">{row.command.label}</span>
        {row.command.shortcut && <kbd className="kx-palette-kbd">{row.command.shortcut}</kbd>}
      </button>
    );
  if (row.type === "recent")
    return (
      <button type="button" {...common} className="kx-spot-row" onClick={() => on.onPrimary(row)}>
        <Icon name="history" size={14} />
        <span className="kx-spot-title">{row.text}</span>
      </button>
    );
  if (row.type === "go-online")
    return (
      <button type="button" {...common} className="kx-spot-row kx-picker-go-online" onClick={() => on.onPrimary(row)}>
        <Icon name="globe" size={14} />
        <span className="kx-spot-title">
          <span className="kx-spot-name">Search online for “{ctx.query}”</span>
          <span className="kx-spot-sub">
            {ctx.mode === "cite" ? "OpenAlex and the catalogues on in Settings › Web search; a work you pick joins your library and the citation" : "In scholarly catalogues such as OpenAlex. Only the words and filters are sent."}
          </span>
        </span>
        <kbd className="kx-palette-kbd">⇥</kbd>
      </button>
    );
  if (row.type === "web") return <WebRow row={row} index={index} selected={selected} ctx={ctx} on={on} common={common} pick={pick} />;

  // A work to cite.
  const work = ctx.works?.[row.id];
  const count = ctx.counts?.get(row.id);
  const chosen = !!ctx.chosen?.(row.id);
  const title = row.highlight ? row.highlight.text : (work?.title ?? row.title);
  const sub = row.highlight
    ? [work?.title, row.highlight.locator ? locatorText(row.highlight.locator) : row.highlight.where].filter(Boolean).join(" · ")
    : work
      ? [work.authors, work.year, work.container].filter(Boolean).join(" · ")
      : row.byline;
  return (
    <div {...common} className="kx-spot-row kx-cf-row" aria-checked={chosen} data-chosen={chosen || undefined} data-narrow={ctx.narrow || undefined} onClick={pick}>
      {row.highlight ? <Icon name="highlight" size={15} /> : <SiteIcon icon={work?.icon} size={15} fallback={<Icon name={typeIcon(work?.type)} size={15} />} />}
      <span className="kx-spot-title">
        <span className="kx-spot-name">{title ? <Highlight text={title} pattern={ctx.pattern} /> : "…"}</span>
        {sub && (
          <span className="kx-spot-sub">
            <Highlight text={sub} pattern={ctx.pattern} />
          </span>
        )}
      </span>
      {work?.flag && (
        <span className="kx-spot-badge kx-cf-flag" data-flag={work.flag} title={FLAG_HINT[work.flag]}>
          {FLAG_LABEL[work.flag]}
        </span>
      )}
      {!!count && <span className="kx-spot-badge kx-cf-count">Cited {count}× in this document</span>}
      <span className="kx-picker-row-actions">
        <RowButton icon={chosen ? "check" : "plus"} title={chosen ? "In the citation: take it out (␣)" : "Add to the citation (↩)"} pressed={chosen} onClick={() => on.onToggle(row)} />
        <RowButton label="Cite here" title={`${ctx.editing ? "Update the citation" : "Cite it here"}${chosen ? "" : " with this work"} (⌘↩)`} strong onClick={() => on.onSecondary(row)} />
        {ctx.narrow && <RowButton icon="info" title="Details (⌘I)" onClick={() => on.onDetail(row)} />}
      </span>
      {chosen ? <Icon name="check" size={13} className="kx-cf-row-check" aria-label="In the citation" /> : selected && !ctx.narrow && <kbd className="kx-palette-kbd">↩</kbd>}
    </div>
  );
}

function WebRow({ row, index, selected, ctx, on, common, pick }: { row: Extract<Row, { type: "web" }>; index: number; selected: boolean; ctx: RowContext; on: RowHandlers; common: Record<string, unknown>; pick(e: MouseEvent): void }) {
  const { hit } = row;
  const { web, webUi } = ctx;
  if (!webUi) return null;
  const { WebAddButton, snippetOf, shortAuthors } = webUi;
  const sourceId = web.inLibrary[hit.key];
  const possible = !sourceId && !!web.possible[hit.key];
  const link = webLink(hit);
  const snippet = snippetOf(hit.abstract, 220);
  const chosen = ctx.mode === "cite" && !!sourceId && !!ctx.chosen?.(sourceId);
  const busy = ctx.mode === "cite" && !!ctx.adding?.[hit.key];
  const meta = [webTypeLabel(hit.type), hit.openAccess ? "Open access" : undefined, hit.citedBy ? `Cited by ${hit.citedBy.toLocaleString()}` : undefined, foundByLabel(hit, web)].filter(Boolean);
  return (
    <div
      {...common}
      className="kx-spot-row kx-spot-row--web kx-picker-web"
      data-web-key={hit.key}
      data-chosen={chosen || undefined}
      data-narrow={ctx.narrow || undefined}
      onClick={(e) => (e.target as HTMLElement).closest("button") || pick(e)}
    >
      <Icon name={typeIcon(hit.type)} size={15} />
      <span className="kx-spot-title">
        <span className="kx-spot-name">
          <Highlight text={hit.title} pattern={ctx.pattern} />
        </span>
        <span className="kx-spot-sub">{[shortAuthors(hit.authors), hit.venue, hit.year].filter(Boolean).join(" · ")}</span>
        {snippet && (
          <span className="kx-picker-snippet">
            <Highlight text={snippet} pattern={ctx.pattern} />
          </span>
        )}
        <span className="kx-picker-web-meta">
          {link && (
            <span className="kx-picker-url" title={link}>
              {displayUrl(link)}
            </span>
          )}
          {meta.map((m) => (
            <span key={m as string}>{m}</span>
          ))}
        </span>
      </span>
      {sourceId ? (
        <span className="kx-spot-badge" data-state="in">
          In library
        </span>
      ) : possible ? (
        <span className="kx-spot-badge" data-state="possible">
          Possibly in library
        </span>
      ) : null}
      {ctx.mode === "cite" ? (
        busy ? (
          <span className="kx-web-progress" role="status">
            <Waiting kind="details" size={12} className="kx-search-spinner" />
            Adding…
          </span>
        ) : (
          <span className="kx-picker-row-actions">
            <RowButton icon={chosen ? "check" : "plus"} title={sourceId ? (chosen ? "In the citation: take it out" : "Add to the citation (↩)") : "Add to your library and the citation (↩)"} pressed={chosen} onClick={() => on.onToggle(row)} />
            <RowButton label="Cite here" title="Add it and cite it here (⌘↩)" strong onClick={() => on.onSecondary(row)} />
            {ctx.narrow && <RowButton icon="info" title="Details (⌘I)" onClick={() => on.onDetail(row)} />}
          </span>
        )
      ) : (
        <span className="kx-picker-row-actions" data-keep={!!ctx.adder.adding[hit.key] || undefined}>
          {(selected || ctx.adder.adding[hit.key]) && !sourceId && <WebAddButton hit={hit} web={web} adder={ctx.adder} />}
          {link && <RowButton icon="external" title={`Open ${displayUrl(link)} (⌘↩)`} onClick={() => on.onSecondary(row)} />}
          <RowButton icon="cite" title="Copy citation (⌘⇧C)" onClick={() => on.onCopyCitation(row)} />
          {ctx.narrow && <RowButton icon="info" title="Details (⌘I)" onClick={() => on.onDetail(row)} />}
        </span>
      )}
      {chosen && <Icon name="check" size={13} className="kx-cf-row-check" />}
    </div>
  );
}
