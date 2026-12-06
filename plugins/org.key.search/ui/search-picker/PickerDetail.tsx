// The highlighted result in full: on the right of the results in a wide picker, and the page
// a click slides to in the one-column picker. Library items show what Quick Look shows (their
// header, the places they matched, a note's text, a PDF's first page); works found online
// show their link, type, year, abstract, identifiers and who found them. The actions follow
// the mode: Open · Beside · Copy citation when searching, Add to citation · Cite here when
// citing.
import type { ReactNode } from "react";
import { Icon } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import type { Invoke } from "../../../../apps/key-office/apps/key/src/renderer/library-api";
import { Highlight, Snippet } from "../search-highlight";
import { kindOf } from "../global-search";
import { quickLook } from "../../../../apps/key-office/apps/key/src/renderer/item-ui";
import { ItemDetail, type DetailItem } from "../deps";
import type { WebSearchState } from "../../../org.key.web/ui/api";
import type { Found } from "../unified-search";
import { citationsFinder } from "../../../../apps/key-office/apps/key/src/renderer/contributions/citations";
import type { CitationsFinder } from "../../../org.key.citations/ui/api";
import { displayUrl, FLAG_HINT, FLAG_LABEL, foundByLabel, webLink, webTypeLabel, type Row, type RowContext, type RowHandlers } from "./picker-rows";

/** "p. 4": a locator as text (org.key.citations' cite query; nothing while it is off). */
const locatorText = (locator: Parameters<CitationsFinder["locatorText"]>[0]) => citationsFinder()?.locatorText(locator) ?? "";

/** One library item as Quick Look shows it (item-detail.tsx, shared with Quick Look), with
 *  the picker's actions under its header. */
export function LibraryDetail({ item, invoke, workspaceId, actions, children }: { item: DetailItem; invoke: Invoke; workspaceId: string; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="kx-spot-item" data-preview-kind={kindOf(item as Found)}>
      <ItemDetail item={item} size="pane" invoke={invoke} workspaceId={workspaceId} actions={actions}>
        {children}
      </ItemDetail>
    </div>
  );
}

const Button = ({ icon, children, title, onClick, primary }: { icon?: Parameters<typeof Icon>[0]["name"]; children: ReactNode; title?: string; onClick(): void; primary?: boolean }) => (
  <button type="button" className={primary ? "kx-web-preview-button kx-picker-primary" : "kx-web-preview-button"} title={title} onClick={onClick}>
    {icon && <Icon name={icon} size={12} />} {children}
  </button>
);

export function PickerDetail({ row, ctx, on, invoke, workspaceId }: { row: Row | undefined; ctx: RowContext; on: RowHandlers; invoke: Invoke; workspaceId: string }) {
  if (!row) return <p className="kx-spot-preview-empty">Nothing selected</p>;
  if (row.type === "item") {
    const { item, matches } = row.group;
    const kind = kindOf(item);
    return (
      <LibraryDetail
        item={item}
        invoke={invoke}
        workspaceId={workspaceId}
        actions={
          <>
            <Button icon="external" primary title="Open (↩)" onClick={() => on.onPrimary(row)}>
              Open
            </Button>
            <Button icon="split" title="Open beside (⌘↩)" onClick={() => on.onPrimary(row, { beside: true })}>
              Beside
            </Button>
            {(kind === "source" || kind === "highlight") && (
              <Button icon="cite" title="Copy citation (⌘⇧C)" onClick={() => on.onCopyCitation(row)}>
                Copy citation
              </Button>
            )}
            <Button icon="quickLook" title="Quick look (⌘Y)" onClick={() => quickLook(item)}>
              Quick look
            </Button>
          </>
        }
      >
        {matches.length > 0 && (
          <ul className="kx-spot-matches">
            {matches.slice(0, 6).map((m, i) => (
              <li key={`${m.anchor ?? ""}:${m.passageId ?? i}`}>
                {m.where && <span className="kx-match-where">{m.where}</span>}
                {m.snippet && <Snippet snippet={m.snippet} pattern={ctx.pattern} />}
              </li>
            ))}
          </ul>
        )}
      </LibraryDetail>
    );
  }
  if (row.type === "work") {
    const work = ctx.works?.[row.id];
    const count = ctx.counts?.get(row.id);
    const chosen = !!ctx.chosen?.(row.id);
    const actions = (
      <>
        <Button icon={chosen ? "check" : "plus"} title={chosen ? "Take it out of the citation (␣)" : "Add to the citation (↩)"} onClick={() => on.onToggle(row)}>
          {chosen ? "In the citation" : "Add to citation"}
        </Button>
        <Button icon="cite" primary title="Cite it here (⌘↩)" onClick={() => on.onSecondary(row)}>
          {ctx.editing ? "Update citation" : "Cite here"}
        </Button>
      </>
    );
    const facts = (
      <p className="kx-picker-facts">
        {!!count && <span className="kx-spot-badge kx-cf-count">Cited {count}× in this document</span>}
        {work?.flag && (
          <span className="kx-spot-badge kx-cf-flag" data-flag={work.flag} title={FLAG_HINT[work.flag]}>
            {FLAG_LABEL[work.flag]}
          </span>
        )}
        {(row.highlight?.locator ?? ctx.locator) && <span className="kx-spot-badge">With {locatorText((row.highlight?.locator ?? ctx.locator)!)}</span>}
      </p>
    );
    // A work only the document has: what the document says about it.
    if (row.id.startsWith("doc:"))
      return (
        <div className="kx-spot-item">
          <span className="kx-item-kind">
            <Icon name="doc" size={13} /> In this document only
          </span>
          <h2 className="kx-web-preview-title">{work?.title ?? "A work in this document"}</h2>
          <p className="kx-spot-meta">{[work?.authors, work?.year, work?.container].filter(Boolean).join(" · ")}</p>
          {facts}
          <div className="kx-spot-actions">{actions}</div>
        </div>
      );
    return (
      <LibraryDetail item={{ kind: "source", id: row.id }} invoke={invoke} workspaceId={workspaceId} actions={actions}>
        {facts}
        {row.highlight && <blockquote className="kx-picker-quote">{row.highlight.text}</blockquote>}
      </LibraryDetail>
    );
  }
  if (row.type === "web") return <WebDetail row={row} ctx={ctx} on={on} />;
  if (row.type === "command")
    return (
      <div className="kx-spot-preview-plain">
        <Icon name={row.command.icon} size={22} />
        <h2>{row.command.label}</h2>
        {row.command.shortcut && <p>Shortcut: {row.command.shortcut}</p>}
      </div>
    );
  if (row.type === "go-online")
    return (
      <div className="kx-spot-preview-plain">
        <Icon name="globe" size={22} />
        <h2>Search online</h2>
        <p>Looks for works you do not have yet in OpenAlex, Semantic Scholar and the other catalogues and engines on in Settings › Web search. Press ⇥ or choose Online above.</p>
      </div>
    );
  return (
    <div className="kx-spot-preview-plain">
      <Icon name="history" size={22} />
      <h2>{row.text}</h2>
      <p>Press ↩ to search for it again.</p>
    </div>
  );
}

function WebDetail({ row, ctx, on }: { row: Extract<Row, { type: "web" }>; ctx: RowContext; on: RowHandlers }) {
  const { hit } = row;
  const web: WebSearchState = ctx.web;
  if (!ctx.webUi) return null;
  const { WebAddButton, snippetOf, openWebLink } = ctx.webUi;
  const link = webLink(hit);
  const abstract = snippetOf(hit.abstract, 1600);
  const sourceId = web.inLibrary[hit.key];
  const chosen = ctx.mode === "cite" && !!sourceId && !!ctx.chosen?.(sourceId);
  const facts = ([
    ["Type", webTypeLabel(hit.type)],
    ["Year", hit.year],
    ["Published in", hit.venue],
    ["DOI", hit.doi],
    ["Free to read", hit.openAccess ? (hit.oaStatus ? `Yes (${hit.oaStatus})` : "Yes") : undefined],
    ["Cited by", hit.citedBy?.toLocaleString()],
    ["Found", foundByLabel(hit, web)?.replace(/^via /, "by ")],
  ] as [string, ReactNode][]).filter((f) => f[1] !== undefined && f[1] !== null && f[1] !== "");
  return (
    <div className="kx-spot-item kx-spot-web" data-web-key={hit.key}>
      <span className="kx-item-kind">
        <Icon name="globe" size={13} /> Online
        {sourceId ? (
          <span className="kx-spot-badge" data-state="in">
            In library
          </span>
        ) : web.possible[hit.key] ? (
          <span className="kx-spot-badge" data-state="possible">
            Possibly in library
          </span>
        ) : null}
      </span>
      <h2 className="kx-web-preview-title">
        <Highlight text={hit.title} pattern={ctx.pattern} />
      </h2>
      {hit.authors.length > 0 && <p className="kx-spot-authors">{hit.authors.slice(0, 12).join(", ") + (hit.authors.length > 12 ? ` and ${hit.authors.length - 12} more` : "")}</p>}
      {link && (
        <a
          className="kx-picker-link"
          href={link}
          title={link}
          onClick={(e) => {
            e.preventDefault();
            openWebLink(link);
          }}
        >
          <Icon name="link" size={11} />
          <span>{displayUrl(link)}</span>
        </a>
      )}
      <div className="kx-spot-actions">
        {ctx.mode === "cite" ? (
          <>
            <Button icon={chosen ? "check" : "plus"} title={sourceId ? "Add to the citation (↩)" : "Add to your library and the citation (↩)"} onClick={() => on.onToggle(row)}>
              {chosen ? "In the citation" : sourceId ? "Add to citation" : "Add to library and citation"}
            </Button>
            <Button icon="cite" primary title="Add it and cite it here (⌘↩)" onClick={() => on.onSecondary(row)}>
              Cite here
            </Button>
          </>
        ) : (
          <>
            <WebAddButton hit={hit} web={web} adder={ctx.adder} large />
            <Button icon="cite" title="Copy citation (⌘⇧C)" onClick={() => on.onCopyCitation(row)}>
              Copy citation
            </Button>
          </>
        )}
        {link && (
          <Button icon="external" title={`Open ${link} in the browser${ctx.mode === "search" ? " (⌘↩)" : ""}`} onClick={() => openWebLink(link)}>
            Open page
          </Button>
        )}
        {hit.pdfUrl && (
          <Button icon="filePdf" title={hit.pdfUrl} onClick={() => openWebLink(hit.pdfUrl!)}>
            PDF
          </Button>
        )}
      </div>
      {abstract ? <p className="kx-spot-abstract">{abstract}</p> : <p className="kx-spot-preview-empty">No abstract from the catalogue.</p>}
      {facts.length > 0 && (
        <dl className="kx-picker-facts-list">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
