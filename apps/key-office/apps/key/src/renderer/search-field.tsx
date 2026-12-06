// The search field of the shell's component kit: free text plus filter tokens, with
// suggestions as you type in the manner of Apple Mail. Tokens all apply; free text then
// searches within them. What it suggests, and its filter builder, come from a source: the
// search plugin provides one (search-suggest.tsx), so any view can show the field without
// depending on search.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Icon, type IconName } from "./icons";
import type { Invoke } from "./library-api";
import { useDismiss } from "@key-reader/ui/dismiss";
import type { DetectedKind, Detection } from "../../../../../../plugins/org.key.library/ui/smart-query";
import "./search-filters.css";
import { Waiting } from "./motion";

export interface SearchFilter {
  /** creator | container | title | notes | fulltext | tag | collection | year | property */
  field: string;
  /** For a tag, `is` includes the tags under it in the tag tree; `exact` is that tag only. */
  op?: "is" | "exact" | "contains" | "gt" | "gte" | "lt" | "lte" | "between" | "empty" | "notEmpty";
  value: string;
  /** The property name, for `field = "property"`; a creator's role for `creator`. */
  key?: string;
  /** What the token shows, e.g. a collection's name rather than its id. */
  label: string;
  /** What the token says before its label ("Rating", "Added"); empty when the label says it all. */
  scope?: string;
  /** Turned around: what does not match. */
  negate?: boolean;
  /** `field = "any"`: at least one of these. */
  any?: SearchFilter[];
  /** A property's type as read (number | date | boolean). */
  valueType?: string;
}
export interface SearchFieldItem {
  key: string;
  filters: SearchFilter[];
  icon: IconName;
  content: ReactNode;
  count?: number;
  /** A reading of the query (smart-query.ts): the text left to search, and kinds to show. */
  /** A reading of the query: what remains as text, kinds to show, and the text it read
   *  (the parser answers asynchronously, so the field may hold more by the time it is picked). */
  detected?: { rest: string; kinds?: DetectedKind[]; read: string };
  /** Picked, it does this instead of adding tokens ("Add … to library"). */
  action?: () => void;
}

/** What a source gets to make its suggestions: the field's own props and state. */
export interface SearchFieldSuggestArgs {
  invoke: Invoke;
  workspaceId: string;
  view: Record<string, unknown>;
  text: string;
  onText: (text: string) => void;
  filters: SearchFilter[];
  inputRef: RefObject<HTMLTextAreaElement | null>;
  menu: "dropdown" | "inline";
  onKinds?: (kinds: DetectedKind[]) => void;
  onAddIdentifier?: (identifier: NonNullable<Detection["add"]>) => void;
}
export interface SearchFieldBuilderArgs {
  invoke: Invoke;
  workspaceId: string;
  open: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
  onClose: () => void;
  onAdd: (filters: SearchFilter[]) => void;
  onInsert: (example: string) => void;
}
export interface SearchFieldSource {
  /** A hook: the menu's items, and why a read filter was offered (by item key). */
  useSuggestions(args: SearchFieldSuggestArgs): { items: SearchFieldItem[]; explain(key: string): string | undefined };
  /** The filter builder's button and, while open, its popover. */
  renderBuilder(args: SearchFieldBuilderArgs): ReactNode;
}
const none: SearchFieldSource = { useSuggestions: () => ({ items: [], explain: () => undefined }), renderBuilder: () => null };
let provided: SearchFieldSource | undefined;
/** The search plugin's suggestions and filter builder for every search field. */
export function provideSearchField(source: SearchFieldSource) {
  provided = source;
}

export const FIELD: Record<string, { label: string; icon: IconName }> = {
  creator: { label: "Author", icon: "person" },
  container: { label: "Journal", icon: "journal" },
  title: { label: "Title", icon: "text" },
  notes: { label: "Notes", icon: "note" },
  fulltext: { label: "Full text", icon: "fullText" },
  tag: { label: "Tag", icon: "tag" },
  collection: { label: "Collection", icon: "collection" },
  year: { label: "Year", icon: "calendar" },
  property: { label: "Property", icon: "list" },
  itemType: { label: "Item type", icon: "itemType" },
  kind: { label: "Kind", icon: "itemType" },
  abstract: { label: "Abstract", icon: "abstract" },
  person: { label: "Author", icon: "person" },
  venue: { label: "Journal", icon: "journal" },
  publisher: { label: "Publisher", icon: "publisher" },
  institution: { label: "Institution", icon: "institution" },
  topic: { label: "Topic", icon: "topic" },
  keyword: { label: "Keyword", icon: "tag" },
  funder: { label: "Funder", icon: "institution" },
  citations: { label: "Citations", icon: "citedBy" },
  retracted: { label: "Retracted", icon: "retracted" },
  oaStatus: { label: "Open access", icon: "openAccess" },
  workType: { label: "Work type", icon: "itemType" },
  language: { label: "Language", icon: "language" },
  // "Only in" one note, canvas, page or source (the search tab's sidebar picks).
  item: { label: "Only in", icon: "pin" },
  // Identifiers, read from a pasted DOI, link or number (smart-query.ts).
  doi: { label: "DOI", icon: "doi" },
  arxiv: { label: "arXiv", icon: "doi" },
  pmid: { label: "PubMed", icon: "doi" },
  pmcid: { label: "PMC", icon: "doi" },
  isbn: { label: "ISBN", icon: "isbn" },
  url: { label: "Link", icon: "link" },
  // Typed-out filters (field_query.rs).
  any: { label: "Any of", icon: "filter" },
  volume: { label: "Volume", icon: "issue" },
  issue: { label: "Issue", icon: "issue" },
  pages: { label: "Pages", icon: "doc" },
  pageCount: { label: "Pages", icon: "doc" },
  added: { label: "Added", icon: "calendar" },
  modified: { label: "Modified", icon: "calendar" },
  read: { label: "Last read", icon: "readHalf" },
  status: { label: "Reading", icon: "readHalf" },
  citationKey: { label: "Citation key", icon: "citeKey" },
  starred: { label: "Starred", icon: "star" },
  hasPdf: { label: "PDF", icon: "filePdf" },
  hasFile: { label: "File", icon: "file" },
  hasFullText: { label: "Full text", icon: "fullText" },
  hasWebPage: { label: "Saved web page", icon: "fileHtml" },
  zotero: { label: "Zotero", icon: "zotero" },
  duplicate: { label: "Duplicate", icon: "duplicate" },
  openAccess: { label: "Open access", icon: "openAccess" },
  notesCount: { label: "Notes", icon: "note" },
  highlightsCount: { label: "Highlights", icon: "highlight" },
  commentsCount: { label: "Comments", icon: "comment" },
  cites: { label: "Cites", icon: "cites" },
  citedBy: { label: "Cited by", icon: "citedBy" },
  related: { label: "Related to", icon: "related" },
  publisherName: { label: "Publisher", icon: "publisher" },
};

export const filterKey = (f: Pick<SearchFilter, "field" | "op" | "value" | "key" | "negate" | "any">): string =>
  `${f.negate ? "-" : ""}${f.field}:${f.op ?? "contains"}:${f.key ?? ""}:${f.value.toLowerCase()}${f.any?.length ? `(${f.any.map(filterKey).join("|")})` : ""}`;
type StoreFilter = Pick<SearchFilter, "field" | "op" | "value" | "key" | "negate" | "valueType"> & { any?: StoreFilter[] };
const storeFilter = ({ field, op, value, key, negate, any, valueType }: SearchFilter): StoreFilter => ({ field, op, value, key, negate, valueType, any: any?.map(storeFilter) });
/** Filters as the store takes them (no display label, no search-tab item picks). */
export const storeFilters = (filters: SearchFilter[]) => filters.filter((f) => f.field !== "item").map(storeFilter);

export default function SearchField({
  source: given,
  invoke,
  workspaceId,
  view,
  text,
  onText,
  filters,
  onFilters,
  busy,
  inputRef,
  onSubmit,
  onArrowIntoResults,
  label = "Search the library",
  placeholder = "Search titles, authors, notes and full text",
  onKinds,
  tokenNote,
  onAddIdentifier,
  menu = "dropdown",
  onFieldKey,
  aside,
}: {
  invoke: Invoke;
  workspaceId: string;
  /** The current scope, collection, kind and tag, so counts match what the user sees. */
  view: Record<string, unknown>;
  text: string;
  onText: (text: string) => void;
  filters: SearchFilter[];
  onFilters: (filters: SearchFilter[]) => void;
  busy?: boolean;
  /** The query field: a one-line text area that wraps onto more lines as the query grows. */
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onSubmit: () => void;
  onArrowIntoResults: () => void;
  label?: string;
  placeholder?: string;
  /** Where kinds of items can be shown (the search tab): "notes" etc. are read as kinds. */
  onKinds?: (kinds: DetectedKind[]) => void;
  /** Why a token is not applied right now (the search tab while only the web is searched);
   *  it stays in the query, shown greyed. */
  tokenNote?: (filter: SearchFilter) => string | undefined;
  /** A pasted identifier alone: offer "Add <identifier> to library" (the library). */
  onAddIdentifier?: (identifier: NonNullable<Detection["add"]>) => void;
  /** "inline": suggestions as a row of chips under the field (the search window), ⇥ applies
   *  the first; the arrow keys stay with the results. */
  menu?: "dropdown" | "inline";
  /** Keys the field does not use itself; return true when handled. */
  onFieldKey?: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** Beside the field on its row (the search picker's Library | Online toggle); the inline
   *  suggestions stay on the row under both. */
  aside?: ReactNode;
  /** Where suggestions and the filter builder come from; the provided one when omitted. */
  source?: SearchFieldSource;
}) {
  const source = given ?? provided ?? none;
  const [building, setBuilding] = useState(false);
  const buildButton = useRef<HTMLButtonElement>(null);
  const [index, setIndex] = useState(-1);
  const [open, setOpen] = useState(false);
  const typed = text.trim();
  const suggested = source.useSuggestions({ invoke, workspaceId, view, text, onText, filters, inputRef, menu, onKinds, onAddIdentifier });
  const items = suggested.items;
  useEffect(() => setIndex(-1), [typed]);
  const inline = menu === "inline";
  const showMenu = !inline && open && items.length > 0;
  const strip = inline ? items.slice(0, 6) : [];
  // The list closes on blur already; scrolling away or a press in another view closes it
  // too. The field handles Escape itself.
  const formRef = useRef<HTMLFormElement>(null);
  useDismiss(showMenu, { refs: [formRef], kind: "passive", escape: false, anchor: formRef, onDismiss: () => setOpen(false) });

  const pick = (item: SearchFieldItem) => {
    if (item.action) {
      setOpen(false);
      setIndex(-1);
      return item.action();
    }
    if (item.filters.length) onFilters([...filters, ...item.filters]);
    if (item.detected?.kinds?.length) onKinds?.(item.detected.kinds);
    onText(item.detected ? restAfterPick(item.detected.rest ?? "", item.detected.read, text) : "");
    setIndex(-1);
    inputRef.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // The search window: ⇥ applies the first suggestion; everything else goes to the results.
    if (inline && e.key === "Tab" && !e.shiftKey && strip.length && strip[0].detected) {
      e.preventDefault();
      return pick(strip[0]);
    }
    // Escape closes the search window at once, as Spotlight does.
    if (inline && e.key === "Escape") return void onFieldKey?.(e);
    if (inline && e.key !== "Escape" && e.key !== "Backspace" && onFieldKey?.(e)) return;
    if (!inline && !showMenu && onFieldKey?.(e)) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (showMenu) setIndex((i) => Math.min(items.length - 1, i + 1));
      else onArrowIntoResults();
    } else if (e.key === "ArrowUp" && showMenu) {
      e.preventDefault();
      setIndex((i) => Math.max(-1, i - 1));
    } else if (e.key === "Enter" && showMenu && index >= 0) {
      e.preventDefault();
      pick(items[index]);
    } else if (e.key === "Enter") {
      // One line of query, however it wraps: Enter submits as it did in a text field.
      e.preventDefault();
      if (!e.nativeEvent.isComposing) formRef.current?.requestSubmit();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      if (showMenu) setOpen(false);
      else if (text) onText("");
      else if (filters.length) onFilters([]);
    } else if (e.key === "Backspace" && !text && filters.length && e.currentTarget.selectionStart === 0) {
      e.preventDefault();
      onFilters(filters.slice(0, -1));
    } else setOpen(true);
  };

  const stripRow = inline && strip.length > 0 && (
    <div className="kx-suggest-strip" role="listbox" aria-label="Filters read from the search">
      {strip.map((item, i) => (
        <button
          key={item.key}
          type="button"
          role="option"
          aria-selected={i === 0 && !!item.detected}
          className="kx-suggest-chip"
          data-detected={item.detected ? true : undefined}
          title={item.detected ? `${suggested.explain(item.key) ?? "Apply these filters"}${i === 0 ? " (⇥)" : ""}` : undefined}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => pick(item)}
        >
          <Icon name={item.icon} size={12} />
          <span className="kx-suggest-text">{item.content}</span>
          {i === 0 && item.detected && <kbd>⇥</kbd>}
        </button>
      ))}
    </div>
  );
  const form = (
    <form
      ref={formRef}
      className="kx-search"
      role="search"
      data-builder
      data-inline={inline || undefined}
      data-tokens={filters.length > 0}
      onSubmit={(e) => {
        e.preventDefault();
        setOpen(false);
        onSubmit();
      }}
    >
      <Icon name="search" size={14} />
      <div className="kx-search-field" onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), inputRef.current?.focus())}>
        {filters.map((f) => {
          const note = tokenNote?.(f);
          return (
          <span key={filterKey(f)} className="kx-token" data-field={f.field} data-value={f.value} data-negate={f.negate || undefined} data-inactive={note ? true : undefined} title={note ? `${tokenScope(f)} ${f.label}: ${note}` : `${tokenScope(f)} ${f.label}`}>
            <Icon name={(FIELD[f.field] ?? FIELD.property).icon} size={11} />
            {f.field === "tag" ? (
              <button
                type="button"
                className="kx-token-scope kx-token-scope-toggle"
                title={f.op === "exact" ? "Only this tag. Click to include the tags under it" : "This tag and the tags under it. Click for this tag only"}
                onClick={() => onFilters(filters.map((other) => (other === f ? { ...f, op: f.op === "exact" ? "is" : "exact" } : other)))}
              >
                {tokenScope(f)}
              </button>
            ) : (
              <span className="kx-token-scope">{tokenScope(f)}</span>
            )}
            <span className="kx-token-value">{f.label}</span>
            <button
              type="button"
              aria-label={`Remove filter ${tokenScope(f)} ${f.label}`}
              onClick={() => onFilters(filters.filter((other) => other !== f))}
            >
              <Icon name="close" size={8} />
            </button>
          </span>
          );
        })}
        <textarea
          ref={inputRef}
          rows={1}
          spellCheck={false}
          className="kx-search-input"
          data-empty={!text || undefined}
          data-autofocus
          aria-label={label}
          aria-expanded={showMenu}
          aria-controls="kx-suggest"
          aria-activedescendant={index >= 0 ? `kx-suggest-${index}` : undefined}
          role="combobox"
          placeholder={filters.length ? "Search within these filters" : placeholder}
          value={text}
          onChange={(e) => {
            onText(e.target.value.replace(/[\r\n]+/g, " "));
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
      </div>
      {busy ? <Waiting kind="search" size={12} className="kx-search-spinner" aria-label="Searching" /> : !text && !filters.length && !inline && <kbd aria-hidden="true">⌘F</kbd>}
      {source?.renderBuilder({
        invoke,
        workspaceId,
        open: building,
        buttonRef: buildButton,
        onToggle: () => setBuilding((b) => !b),
        onClose: () => setBuilding(false),
        onAdd: (added) => onFilters([...filters, ...added.filter((a) => !filters.some((f) => filterKey(f) === filterKey(a)))]),
        onInsert: (example) => {
          onText(`${text.trim() ? `${text.trim()} ` : ""}${example}`);
          setTimeout(() => inputRef.current?.focus());
        },
      })}
      {(text || filters.length > 0) && (
        <button
          type="button"
          className="kx-search-clear"
          aria-label="Clear search"
          onClick={() => {
            onText("");
            onFilters([]);
          }}
        >
          <Icon name="close" size={10} />
        </button>
      )}
      {showMenu && (
        <div id="kx-suggest" className="kx-suggest" role="listbox" aria-label="Search suggestions">
          {items.map((item, i) => (
            <div
              key={item.key}
              id={`kx-suggest-${i}`}
              role="option"
              aria-selected={i === index}
              className="kx-suggest-item"
              data-detected={item.detected ? true : undefined}
              // Keep the field focused while choosing.
              onMouseDown={(e) => {
                e.preventDefault();
                pick(item);
              }}
              onMouseMove={() => i !== index && setIndex(i)}
            >
              <Icon name={item.icon} size={14} />
              <span className="kx-suggest-text">{item.content}</span>
              {item.count !== undefined && <span className="kx-suggest-count">{item.count.toLocaleString()}</span>}
            </div>
          ))}
        </div>
      )}
    </form>
  );
  return (
    <>
      {aside ? (
        <div className="kx-search-row">
          {form}
          {aside}
        </div>
      ) : (
        form
      )}
      {stripRow}
    </>
  );
}

/** The text left after picking a reading of `read`: its rest plus whatever was typed since. */
export function restAfterPick(rest: string, read: string, current: string) {
  const now = current.trim();
  if (!read || now === read || !now.startsWith(read)) return rest;
  return (rest + now.slice(read.length)).trimStart();
}

/** "Author", "Status" or "Title contains" in front of the token's value. */
export function tokenScope(f: SearchFilter) {
  if (f.field === "item") return FIELD.item.label;
  // Typed-out filters say it themselves: scope "Rating", label "more than 3".
  if (f.scope !== undefined) return f.scope;
  // The label says it all: "Cited more than 100 times", "Retracted".
  if (f.field === "citations" || f.field === "retracted") return "";
  const field = f.field === "property" ? (f.key ?? "Property") : (FIELD[f.field]?.label ?? f.field);
  if (f.field === "tag" && f.op === "exact") return `${field} only`;
  return !f.op || f.op === "contains" ? `${field} contains` : field;
}

