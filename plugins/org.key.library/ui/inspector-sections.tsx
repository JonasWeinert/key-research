// org.key.library's sections in the inspector (contributions/inspector.tsx): a source's
// details, its notes and highlights, what an item links to and what links to it. They were the
// shell's Inspector.tsx's own; they leave with the library while it is off.
import { Fragment, useEffect, useState } from "react";
import { FieldRow, ListRow } from "@key/design-system";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { AnnotationText } from "../../../apps/key-office/apps/key/src/renderer/annotation-text";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { highlightPage, openItemAt, type Highlight } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { itemAttrs } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import LinkedFrom from "../../../apps/key-office/apps/key/src/renderer/LinkedFrom";
import { bridge, type Invoke, type Note } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { markdownToPlainText } from "../../../apps/key-office/apps/key/src/renderer/markdown-plain-text";
import { useNotesOn } from "../../../apps/key-office/apps/key/src/renderer/note-editing";
import { setItemDrag, type DraggedItem, type ItemLink } from "../../../apps/key-office/apps/key/src/renderer/item-link";
import { currentTheme, highlightColor } from "../../../apps/key-office/apps/key/src/renderer/content-colors";
import { contributeInspectorSection, type InspectorContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/inspector";
import { CreatorLink, TagLink, VenueLink } from "./entity-ui";
import { FilterLink, FilterLinks, showInLibrary, sourceFilter } from "./filter-links";
import { itemLinks, type Link } from "./item-links";
import { PluginFieldsSection } from "./plugin-fields";
import { AgentLeaf, AgentProvenance, ProvenanceLines, useAgentProvenance, useFieldMark, useTagMark } from "./agent-provenance";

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
      void libraryAction("annotation.highlight.list", { workspaceId, hash: sourceId }).then((h) => current && setHighlights(h.filter((x) => !["bookmark", "ink", "region"].includes((x as { kind?: string }).kind ?? "")))).catch(() => {});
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
          <ListRow
            as="button"
            key={link.id}
            className="kx-inspector-row"
            data-broken={link.broken || undefined}
            {...itemAttrs(to)}
            draggable
            onDragStart={(e) => setItemDrag(e.dataTransfer, [to])}
            onClick={(e) => openItemAt(to, e.altKey ? "split" : "tab", to.title)}
            leading={<Icon name={link.to.kind === "note" ? "note" : link.to.kind === "canvas" ? "canvas" : link.to.anchor?.startsWith("highlight:") ? "highlight" : "doc"} size={13} />}
          >
            {link.to.title || "Untitled"}
            {link.to.anchorLabel && <small> · {link.to.anchorLabel}</small>}
          </ListRow>
        );
      })}
    </section>
  );
}

// The sections under the card (contributions/inspector.tsx). A value an agent thread set
// carries a leaf mark until the person touches it (agent-provenance.tsx).
function SourceFacts({ info, workspaceId }: InspectorContext) {
  const source = info.source!;
  const { provenance, titles, reload } = useAgentProvenance(workspaceId, source.id, `${source.updatedAt}:${source.tags.join("\u0000")}`);
  return (
    <AgentProvenance.Provider value={{ provenance, titles }}>
      <FilterLinks.Provider value={(filter) => showInLibrary(workspaceId, filter)}>
        <section className="kx-inspector-section kx-inspector-facts">
          <Facts source={source} />
          <ProvenanceLines workspaceId={workspaceId} onUndone={reload} />
        </section>
      </FilterLinks.Provider>
    </AgentProvenance.Provider>
  );
}

function Facts({ source }: { source: NonNullable<InspectorContext["info"]["source"]> }) {
  const authors = useFieldMark("creators");
  const year = useFieldMark("year", "date");
  const venue = useFieldMark("containerTitle");
  const doi = useFieldMark("doi");
  return (
    <>
      {source.creators.length > 0 && (
        <FieldRow label="Authors">
          <span>
            {source.creators.map((c, i) => (
              <Fragment key={i}>
                {i > 0 && ", "}
                <CreatorLink creator={c} />
              </Fragment>
            ))}
            <AgentLeaf mark={authors} />
          </span>
        </FieldRow>
      )}
      {source.year && (
        <FieldRow label="Year">
          <span>
            <FilterLink filter={sourceFilter.year(source.year)}>{source.year}</FilterLink>
            <AgentLeaf mark={year} />
          </span>
        </FieldRow>
      )}
      {source.containerTitle && (
        <FieldRow label="In">
          <span>
            <VenueLink venueId={source.venueId} title={source.containerTitle} />
            <AgentLeaf mark={venue} />
          </span>
        </FieldRow>
      )}
      {source.doi && (
        <FieldRow label="DOI">
          <span>
            <a href={`https://doi.org/${source.doi}`} target="_blank" rel="noreferrer">
              {source.doi}
            </a>
            <AgentLeaf mark={doi} />
          </span>
        </FieldRow>
      )}
      {source.tags.length > 0 && (
        <FieldRow label="Tags">
          <span>
            {source.tags.map((tag, i) => (
              <Fragment key={tag}>
                {i > 0 && ", "}
                <TagLink tag={tag} />
                <TagLeaf tag={tag} />
              </Fragment>
            ))}
          </span>
        </FieldRow>
      )}
    </>
  );
}

const TagLeaf = ({ tag }: { tag: string }) => <AgentLeaf mark={useTagMark(tag)} />;
contributeInspectorSection("org.key.library", { id: "facts", title: "Details", kinds: [], ui: { kind: "native", component: "SourceFacts" }, order: 10, when: "item.isSource && !item.isHighlight" }, (cx) => <SourceFacts {...cx} />);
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

// Plugins' queryable fields on the source, each plugin's under its name (plugin-fields.tsx).
contributeInspectorSection("org.key.library", { id: "plugin-fields", title: "Plugin fields", ui: { kind: "native", component: "PluginFieldsSection" }, order: 20, when: "item.isSource && !item.isHighlight" }, ({ workspaceId, info }) => (
  <PluginFieldsSection workspaceId={workspaceId} sourceId={info.source!.id} />
));
contributeInspectorSection("org.key.library", { id: "source-extras", title: "Notes and highlights", ui: { kind: "native", component: "SourceExtras" }, order: 30, when: "item.isSource && !item.anchor" }, ({ invoke, workspaceId, info }) => (
  <SourceExtras invoke={invoke} workspaceId={workspaceId} sourceId={info.source!.id} sourceTitle={info.source!.title || "Untitled"} />
));
contributeInspectorSection("org.key.library", { id: "links-to", title: "Links to", ui: { kind: "native", component: "LinksTo" }, order: 40 }, ({ invoke, workspaceId, item }) => <LinksTo invoke={invoke} workspaceId={workspaceId} item={item} />);
contributeInspectorSection("org.key.library", { id: "linked-from", title: "Linked from", ui: { kind: "native", component: "LinkedFrom" }, order: 50 }, ({ invoke, workspaceId, item }) => <LinkedFrom invoke={invoke} workspaceId={workspaceId} item={{ kind: item.kind, id: item.id }} />);

