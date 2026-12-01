import { libraryAction } from "./actions-library";
// The inspector: a panel at the window's right edge that follows whatever is selected
// (a library row, a canvas card, the focused note) and shows it in place — its preview,
// details, a source's notes and highlights, and what links to it — without opening it.
import { AnnotationText } from "./annotation-text";
import { CreatorLink, TagLink, VenueLink } from "./entity-ui";
import { Fragment, lazy, Suspense, useEffect, useState } from "react";
import { FilterLink, FilterLinks, showInLibrary, sourceFilter } from "./filter-links";
import { Icon } from "./icons";
import { copyCitation, copyItemLink, highlightPage, openItemAt, type Highlight } from "./item-actions";
import { itemLinks, setItemDrag, type Link } from "./item-links";
import { ItemBody, ItemHeader, itemAttrs, sendTo, useItemInfo } from "./item-ui";
import LinkedFrom from "./LinkedFrom";
import { bridge, creatorName, type Invoke, type Note } from "./library-api";
import { markdownToPlainText } from "./markdown-plain-text";
import { useNotesOn } from "./note-editing";
import type { DraggedItem, ItemLink } from "./item-link";
import { currentTheme, highlightColor } from "./content-colors";
import "./inspector.css";
import { withShortcut } from "./contributions/shortcuts";
import { contributeInspectorSection, InspectorSections, inspectorWhenContext, type InspectorContext } from "./contributions/inspector";
import { ContributedToolbar, contributeToolbarButton, type ToolbarBinding } from "./contributions/toolbar";

// A document tab's Info (properties, statistics, protection), loaded with the first one shown.
const DocumentInfo = lazy(() => import("./office/DocumentInfo"));

function SourceExtras({ invoke, workspaceId, sourceId, sourceTitle }: { invoke: Invoke; workspaceId: string; sourceId: string; sourceTitle: string }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  // A source's notes are org.key.notes's: none shown while it is off.
  const notesOn = useNotesOn();
  useEffect(() => {
    let current = true;
    const load = () => {
      if (notesOn) void libraryAction("note.list", { sourceId, workspaceId }).then((n) => current && setNotes(n)).catch(() => {});
      else setNotes([]);
      void libraryAction("annotation.highlight.list", { workspaceId, hash: sourceId }).then((h) => current && setHighlights(h)).catch(() => {});
    };
    load();
    const stop = bridge().on("annotations-changed", load);
    window.addEventListener("key:note-saved", load);
    return () => {
      current = false;
      stop();
      window.removeEventListener("key:note-saved", load);
    };
  }, [invoke, workspaceId, sourceId, notesOn]);
  const theme = currentTheme();
  return (
    <>
      {notes.some((n) => n.body.trim()) && (
        <section className="kx-inspector-section">
          <h4>
            Notes <span className="kx-count">{notes.length}</span>
          </h4>
          {notes.map((note) => {
            const { heading, excerpt } = notePreview(note);
            const item: DraggedItem = { kind: "note", id: note.id, title: heading || "Note" };
            return (
              <button key={note.id} className="kx-inspector-row kx-inspector-note" {...itemAttrs(item)} draggable onDragStart={(e) => setItemDrag(e.dataTransfer, [item])} onClick={(e) => openItemAt(item, e.altKey ? "split" : "tab", item.title)}>
                <Icon name="note" size={13} />
                <span>
                  {heading && <strong>{heading}</strong>}
                  {excerpt ? <span>{excerpt}</span> : !heading && "Empty note"}
                </span>
              </button>
            );
          })}
        </section>
      )}
      {highlights.length > 0 && (
        <section className="kx-inspector-section">
          <h4>
            Highlights <span className="kx-count">{highlights.length}</span>
          </h4>
          {highlights.map((h) => {
            const page = highlightPage(h);
            const item: DraggedItem = { kind: "source", id: sourceId, anchor: `highlight:${h.id}`, title: h.text || "Highlight", detail: sourceTitle, color: h.color };
            return (
              <button
                key={h.id}
                className="kx-inspector-row kx-inspector-highlight"
                style={{ borderLeftColor: highlightColor(h.color, theme) }}
                {...itemAttrs(item)}
                draggable
                onDragStart={(e) => setItemDrag(e.dataTransfer, [item])}
                onClick={() => openItemAt(item, "tab")}
                title="Open at this highlight · drag onto a canvas or into a note"
              >
                <AnnotationText text={h.text} comment={h.comment} color={highlightColor(h.color, theme)} />
                {page !== undefined && <small>p. {page + 1}</small>}
              </button>
            );
          })}
        </section>
      )}
    </>
  );
}

function LinksTo({ invoke, workspaceId, item }: { invoke: Invoke; workspaceId: string; item: ItemLink }) {
  const [links, setLinks] = useState<Link[]>([]);
  useEffect(() => {
    let current = true;
    void itemLinks(invoke, workspaceId, { kind: item.kind, id: item.id })
      .then((found) => current && setLinks(found.outgoing))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [invoke, workspaceId, item.kind, item.id]);
  const unique = [...new Map(links.map((l) => [`${l.to.kind}:${l.to.id}:${l.to.anchor ?? ""}`, l])).values()];
  if (!unique.length) return null;
  return (
    <section className="kx-inspector-section">
      <h4>
        Links to <span className="kx-count">{unique.length}</span>
      </h4>
      {unique.map((link) => {
        const to: DraggedItem = { kind: link.to.kind, id: link.to.id, anchor: link.to.anchor, title: link.to.title };
        return (
          <button key={link.id} className="kx-inspector-row" data-broken={link.broken || undefined} {...itemAttrs(to)} draggable onDragStart={(e) => setItemDrag(e.dataTransfer, [to])} onClick={(e) => openItemAt(to, e.altKey ? "split" : "tab", to.title)}>
            <Icon name={link.to.kind === "note" ? "note" : link.to.kind === "canvas" ? "canvas" : link.to.anchor?.startsWith("highlight:") ? "quote" : "doc"} size={13} />
            <span>
              {link.to.title || "Untitled"}
              {link.to.anchorLabel && <small> · {link.to.anchorLabel}</small>}
            </span>
          </button>
        );
      })}
    </section>
  );
}

// The card's toolbar: Open, Beside, Copy link, Copy citation (sources) and Send to.
const button = (action: string, title: string, icon: string | null, order: number, binding: ToolbarBinding<InspectorContext>, when?: string) =>
  contributeToolbarButton<InspectorContext>(action.startsWith("copy-citation") ? "org.key.citations" : "org.key.shell", { action, title, icon, group: "inspector", order, ...(when ? { when } : {}) }, binding);
button("item.open", "Open", null, 0, { show: "label", run: ({ item, info }) => openItemAt(item, "tab", info.title) });
button("selection.open-beside", "Beside", "split", 1, { show: "both", run: ({ item, info }) => openItemAt(item, "split", info.title) });
button("copy-link", "Copy link", "link", 2, { show: "icon", hint: "Copy link", ariaLabel: "Copy link", run: ({ items }) => void copyItemLink(items.map((i) => ({ item: i, title: i.title }))) });
button("copy-citation", "Copy citation", "quote", 3, { show: "icon", hint: "Copy citation", ariaLabel: "Copy citation", run: ({ invoke, workspaceId, items }) => void copyCitation(invoke, workspaceId, items) }, "item.isSource");
button("send-to", "Send to", "arrowRight", 4, { show: "icon", hint: "Send to a canvas or note", ariaLabel: "Send to", run: ({ items }) => sendTo(items) });

// The sections under the card, contributed by the plugins that own them (contributions/inspector.tsx).
function SourceFacts({ info, workspaceId }: InspectorContext) {
  const source = info.source!;
  return (
    <FilterLinks.Provider value={(filter) => showInLibrary(workspaceId, filter)}>
      <section className="kx-inspector-section kx-inspector-facts">
        {source.creators.length > 0 && (
          <p>
            <span>Authors</span>
            {source.creators.map((c, i) => (
              <Fragment key={i}>
                {i > 0 && ", "}
                <CreatorLink creator={c} />
              </Fragment>
            ))}
          </p>
        )}
        {source.year && (
          <p>
            <span>Year</span>
            <FilterLink filter={sourceFilter.year(source.year)}>{source.year}</FilterLink>
          </p>
        )}
        {source.containerTitle && (
          <p>
            <span>In</span>
            <VenueLink venueId={source.venueId} title={source.containerTitle} />
          </p>
        )}
        {source.doi && (
          <p>
            <span>DOI</span>
            <a href={`https://doi.org/${source.doi}`} target="_blank" rel="noreferrer">
              {source.doi}
            </a>
          </p>
        )}
        {source.tags.length > 0 && (
          <p>
            <span>Tags</span>
            {source.tags.map((tag, i) => (
              <Fragment key={tag}>
                {i > 0 && ", "}
                <TagLink tag={tag} />
              </Fragment>
            ))}
          </p>
        )}
      </section>
    </FilterLinks.Provider>
  );
}
contributeInspectorSection("org.key.library", { id: "facts", title: "Details", kinds: [], ui: { kind: "native", component: "SourceFacts" }, order: 10, when: "item.isSource && !item.isHighlight" }, (cx) => <SourceFacts {...cx} />);
contributeInspectorSection("org.key.office", { id: "document-info", title: "Document", ui: { kind: "native", component: "DocumentInfo" }, order: 20, when: "document.view" }, ({ documentViewId }) => (
  <Suspense fallback={<div className="kx-skeleton-line" />}>
    <DocumentInfo viewId={documentViewId!} />
  </Suspense>
));
/** A note's preview: its title (or its first line, when that is a heading) on a line of its
 *  own, then the text after it. Block boundaries are kept, so a heading never runs into the body. */
function notePreview(note: Note): { heading: string; excerpt: string } {
  const lines = note.body.split("\n").filter((line) => line.trim());
  const first = lines[0] ?? "";
  const headed = /^#{1,6}\s/.test(first);
  const heading = note.title || (headed ? markdownToPlainText(first) : "");
  // Later headings are structure, not text: the excerpt is the note's prose, clamped by CSS.
  const rest = (headed ? lines.slice(1) : lines).filter((line) => !/^#{1,6}\s/.test(line));
  return { heading, excerpt: markdownToPlainText(rest.join("\n\n")).slice(0, 600) };
}

contributeInspectorSection("org.key.library", { id: "source-extras", title: "Notes and highlights", ui: { kind: "native", component: "SourceExtras" }, order: 30, when: "item.isSource && !item.anchor" }, ({ invoke, workspaceId, info }) => (
  <SourceExtras invoke={invoke} workspaceId={workspaceId} sourceId={info.source!.id} sourceTitle={info.source!.title || "Untitled"} />
));
contributeInspectorSection("org.key.library", { id: "links-to", title: "Links to", ui: { kind: "native", component: "LinksTo" }, order: 40 }, ({ invoke, workspaceId, item }) => <LinksTo invoke={invoke} workspaceId={workspaceId} item={item} />);
contributeInspectorSection("org.key.library", { id: "linked-from", title: "Linked from", ui: { kind: "native", component: "LinkedFrom" }, order: 50 }, ({ invoke, workspaceId, item }) => <LinkedFrom invoke={invoke} workspaceId={workspaceId} item={{ kind: item.kind, id: item.id }} />);

/** `documentViewId`: the inspector shows a document tab (what it is, or nothing else selected):
 *  its Info section comes with it, in place of the editor's File › Info page. */
export default function Inspector({ invoke, workspaceId, items, onClose, documentViewId }: { invoke: Invoke; workspaceId?: string; items: DraggedItem[]; onClose: () => void; documentViewId?: string }) {
  const item = items[0];
  const info = useItemInfo(invoke, workspaceId, item);
  const cx: InspectorContext | undefined = item && workspaceId && info ? { invoke, workspaceId, item, items, info, documentViewId } : undefined;
  return (
    <aside className="kx-inspector-panel key-ui-root" aria-label="Inspector" data-no-preview>
      <div className="kx-inspector-panel-bar">
        <span>{items.length > 1 ? `${items.length} selected` : "Inspector"}</span>
        <button className="kx-icon-button" aria-label="Close inspector" title={withShortcut("Close", "inspector")} onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      </div>
      {!item && documentViewId ? (
        <div className="kx-inspector-panel-scroll">
          <Suspense fallback={<div className="kx-skeleton-line" />}>
            <DocumentInfo viewId={documentViewId} />
          </Suspense>
        </div>
      ) : !item || !workspaceId ? (
        <p className="kx-inspector-placeholder">Select a source, note, highlight or card to see it here.</p>
      ) : !info ? (
        <div className="kx-skeleton-line" />
      ) : (
        <div className="kx-inspector-panel-scroll">
          <div
            className="kx-inspector-card"
            draggable={info.exists}
            onDragStart={(e) => setItemDrag(e.dataTransfer, items)}
            title="Drag onto a canvas, into a note or onto a collection"
          >
            <ItemHeader info={info} />
            <div className="kx-inspector-actions">
              <ContributedToolbar group="inspector" when={inspectorWhenContext(cx!)} cx={cx!} />
            </div>
            <div className="kx-inspector-preview">
              <ItemBody info={info} invoke={invoke} workspaceId={workspaceId} />
            </div>
          </div>
          <InspectorSections cx={cx!} />
        </div>
      )}
    </aside>
  );
}
