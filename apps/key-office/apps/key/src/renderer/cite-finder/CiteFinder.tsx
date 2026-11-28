// The citation finder: a centred window like the search window (⌘P) for choosing what a
// citation cites. Search the library (titles, authors, years, DOIs, journals, tags and the
// library's filter tokens; "smith 2020 p. 12" cites page 12), gather several works in a
// basket, set each one's locator, prefix, suffix and whether its author is left out, put
// them in order, and see the citation as the document will show it. A work the library
// doesn't have yet is found online, added, and cited in one go.
//
// Keys: ↑↓ move · ↩ adds the highlighted work (the search clears, the field keeps focus) ·
// Space toggles it (empty field) · ⌫ in an empty field takes the last work out · ⌘↩ inserts
// (or updates) · on a work in the basket: ←→ move between them, ⌥←→ reorder, ⌫ remove,
// ↩ edit its details · Esc cancels.
//
// It is generic: give it the library (invoke, workspace) and `onCommit`; the DOCX editor's
// citation provider and notes can both show it.
import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { GlobalDialog } from "../GlobalDrawer";
import { Icon, type IconName } from "../icons";
import type { Invoke, Source } from "../library-api";
import { useFind, type FindState } from "../global-search";
import SearchField, { type SearchFilter } from "../search-suggest";
import { Highlight, queryPattern } from "../search-highlight";
import { useWebSearch, errorText, type WebHit } from "../web-search";
import { shortAuthors } from "../../shared/web-search";
import { findPdfAfterAdd } from "../find-pdf";
import { libraryChanged } from "../library-nav";
import { toast } from "../item-actions";
import type { CiteItem } from "../cite";
import { cslWork, describeWorks, openWorkIds, previewCitation, recentWorkIds, recentlyAdded, rememberCited, workOf, type CitedWork } from "./library";
import { LOCATOR_LABELS, cleanItem, locatorText, parseCiteQuery, type CiteQuery } from "./query";
import "../palette.css";
import "../search-popup.css";
import "./cite-finder.css";

export interface CiteFinderProps {
  invoke: Invoke;
  workspaceId: string;
  /** "insert" a new citation (default) or "edit" one (Update, and Remove citation). */
  mode?: "insert" | "edit";
  /** The citation's works, in order (edit), or works to start with. */
  initial?: CiteItem[];
  /** Search text to start with (what followed `@`). */
  query?: string;
  /** Works the document cites already, with how often. */
  cited?: { id: string; count: number }[];
  /** The text around the caret, shown in the header. */
  context?: { before: string; after: string };
  /** Footnote styles say so in the header and preview the note. */
  styleClass?: "in-text" | "note";
  /** The document's style and language for the preview (else Settings'). */
  style?: string;
  locale?: string;
  /** CSL-JSON of the document-only works ("doc:" ids) among `cited` and `initial`: shown, kept
   *  and previewed like library works. */
  documentItems?: unknown[];
  /** The works in order; `[]` removes the citation (edit mode). Called once. */
  onCommit(items: CiteItem[]): void;
  onCancel(): void;
}

/** The finder in its window over the app (focus stays inside, Esc cancels). */
export function CiteFinder(props: CiteFinderProps) {
  return (
    <GlobalDialog label={props.mode === "edit" ? "Edit citation" : "Insert citation"} onClose={props.onCancel}>
      <CiteFinderPanel {...props} />
    </GlobalDialog>
  );
}

type Row = { type: "work"; key: string; id: string; title: string; byline?: string } | { type: "ask-web"; key: string } | { type: "web"; key: string; hit: WebHit };
interface Group {
  id: string;
  label: string;
  icon: IconName;
  rows: Row[];
  note?: string;
}

const NO_TOKENS: never[] = [];
const FLAG_LABEL: Record<NonNullable<CitedWork["flag"]>, string> = { retracted: "Retracted", incomplete: "Incomplete", preprint: "Published version exists" };
const FLAG_HINT: Record<NonNullable<CitedWork["flag"]>, string> = {
  retracted: "This work was retracted or withdrawn",
  incomplete: "Details the citation style needs are missing",
  preprint: "A preprint: a published version of it is known",
};

/** An icon for a CSL item type. */
export function typeIcon(type?: string): IconName {
  if (!type) return "doc";
  if (/book|chapter/.test(type)) return "book";
  if (/article|journal|paper|preprint/.test(type)) return "journal";
  if (/web|post|blog/.test(type)) return "globe";
  if (/dataset/.test(type)) return "database";
  if (/video|motion|broadcast/.test(type)) return "video";
  if (/song|audio|podcast/.test(type)) return "audio";
  if (/thesis|report/.test(type)) return "institution";
  return "doc";
}

const chipName = (work: CitedWork | undefined, id: string) => (work ? [work.authors || work.title, work.year].filter(Boolean).join(" ") : id.startsWith("doc:") ? "Work in this document only" : "Loading…");
const ellipsis = (text: string, max: number, end: boolean) => (text.length <= max ? text : end ? `…${text.slice(-max).replace(/^\S*\s/, "")}` : `${text.slice(0, max).replace(/\s\S*$/, "")}…`);

export function CiteFinderPanel({ invoke, workspaceId, mode = "insert", initial, query, cited, context, styleClass, style, locale, documentItems, onCommit, onCancel }: CiteFinderProps) {
  const editing = mode === "edit";
  const [text, setText] = useState(query ?? "");
  const [filters, setFilters] = useState<SearchFilter[]>([]);
  const [basket, setBasket] = useState<CiteItem[]>(() => dedupe(initial ?? []));
  /** The basket work whose details are open. */
  const [open, setOpen] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  // The document's own works are described by the document; the library describes the rest.
  const [works, setWorks] = useState<Record<string, CitedWork>>(() => Object.fromEntries((documentItems ?? []).flatMap((item) => cslWork(item) ?? []).map((w) => [w.id, w])));
  const [webOnce, setWebOnce] = useState<string>();
  const [adding, setAdding] = useState<Record<string, boolean>>({});
  const [preview, setPreview] = useState<{ text: string; failed?: boolean }>({ text: "" });
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [recent, setRecent] = useState<{ label: string; ids: string[] }>({ label: "Recently cited", ids: [] });
  const [said, say] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const basketRef = useRef<HTMLDivElement>(null);
  const editorId = useId();

  const parsed = useMemo(() => parseCiteQuery(text), [text]);
  const searching = !!(parsed.text || parsed.year || filters.length);
  const findState = useMemo<FindState>(
    () => ({ text: parsed.text, kinds: ["source"], filters: parsed.year ? [...filters, { field: "year", op: "is", value: parsed.year, label: parsed.year }] : filters }),
    [parsed.text, parsed.year, filters],
  );
  const result = useFind(searching ? invoke : undefined, workspaceId, findState, 16);
  const webQuery = [parsed.text, parsed.year].filter(Boolean).join(" ");
  const webActive = !!webQuery && webOnce === webQuery;
  const web = useWebSearch(invoke, workspaceId, webQuery, webActive, NO_TOKENS);
  const pattern = useMemo(() => queryPattern(parsed.text), [parsed.text]);
  const counts = useMemo(() => new Map((cited ?? []).map((c) => [c.id, c.count])), [cited]);
  const inBasket = (id: string) => basket.some((b) => b.id === id);

  // What the empty field offers: the document's works, what is open, what was cited lately.
  useEffect(() => {
    let live = true;
    void openWorkIds(workspaceId).then((ids) => live && setOpenIds(ids));
    const ids = recentWorkIds(workspaceId);
    if (ids.length) setRecent({ label: "Recently cited", ids });
    else
      void recentlyAdded(invoke, workspaceId)
        .then((found) => {
          if (!live) return;
          setWorks((w) => ({ ...Object.fromEntries(found.map((f) => [f.id, f])), ...w }));
          setRecent({ label: "Recently added", ids: found.map((f) => f.id) });
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [invoke, workspaceId]);

  const groups = useMemo<Group[]>(() => {
    const out: Group[] = [];
    const work = (id: string, prefix: string): Row => ({ type: "work", key: `${prefix}:${id}`, id, title: "" });
    if (!searching) {
      const citedIds = [...(cited ?? [])].sort((a, b) => b.count - a.count).map((c) => c.id);
      const shown = new Set<string>();
      const take = (ids: string[], max: number) => ids.filter((id) => !shown.has(id) && (shown.add(id), true)).slice(0, max);
      const citedRows = take(citedIds, 12);
      if (citedRows.length) out.push({ id: "cited", label: "Cited in this document", icon: "quote", rows: citedRows.map((id) => work(id, "cited")) });
      const openRows = take(openIds, 6);
      if (openRows.length) out.push({ id: "open", label: "Open now", icon: "tabs", rows: openRows.map((id) => work(id, "open")) });
      const recentRows = take(recent.ids, 6);
      if (recentRows.length) out.push({ id: "recent", label: recent.label, icon: "clock", rows: recentRows.map((id) => work(id, "recent")) });
      return out;
    }
    const seen = new Set<string>();
    const rows: Row[] = [];
    for (const f of [...result.found.titles, ...result.found.text, ...result.found.meaning]) {
      if (f.kind !== "source" || seen.has(f.id) || rows.length >= 12) continue;
      seen.add(f.id);
      // A highlight's or passage's title is its text; the work's own title comes with its details.
      rows.push({ type: "work", key: `lib:${f.id}`, id: f.id, title: f.anchor ? "" : f.title, byline: f.byline });
    }
    out.push({ id: "library", label: "In your library", icon: "books", rows, note: result.found.pending ? "Searching…" : !rows.length ? `Nothing in your library matches “${webQuery || text.trim()}”` : undefined });
    if (webQuery) {
      if (webActive) {
        const loading = web.providers.some((p) => p.status === "loading");
        out.push({
          id: "web",
          label: "Online",
          icon: "globe",
          rows: web.hits.slice(0, 8).map((hit) => ({ type: "web", key: `web:${hit.key}`, hit })),
          note: loading ? "Searching…" : web.none ? "No web catalogue is on (Settings › Search)" : !web.hits.length ? "Nothing found online" : undefined,
        });
      } else out.push({ id: "web", label: "Online", icon: "globe", rows: [{ type: "ask-web", key: "ask-web" }] });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, cited, openIds, recent, result, webQuery, webActive, web.hits, web.providers, web.none]);

  const rows = groups.flatMap((g) => g.rows);
  const current = rows[Math.min(active, rows.length - 1)];
  useEffect(() => setActive(0), [text, JSON.stringify(filters)]);
  useEffect(() => {
    list.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // Details for the rows and the basket, in one batch for those not known yet.
  const needed = [...new Set([...rows.flatMap((r) => (r.type === "work" ? [r.id] : [])), ...basket.map((b) => b.id)])].filter((id) => !works[id]);
  const neededKey = needed.join("\u0000");
  useEffect(() => {
    if (!needed.length) return;
    let live = true;
    void describeWorks(invoke, workspaceId, needed)
      .then((found) => live && setWorks((w) => ({ ...w, ...Object.fromEntries(found.map((f) => [f.id, f])) })))
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neededKey]);

  // The citation as the document will show it, a moment after the basket changes.
  const items = basket.map(cleanItem);
  const itemsKey = JSON.stringify(items);
  useEffect(() => {
    if (!items.length) return setPreview({ text: "" });
    let live = true;
    const timer = window.setTimeout(
      () =>
        void previewCitation(invoke, workspaceId, items, { style, locale, note: styleClass === "note", documentItems })
          .then((formatted) => live && setPreview({ text: formatted }))
          .catch(() => live && setPreview({ text: "", failed: true })),
      160,
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsKey, style, locale, styleClass]);

  const focusField = () => window.requestAnimationFrame(() => input.current?.focus());
  const nameOf = (id: string) => works[id]?.title ?? "the work";

  /** Puts a work in the basket (with the locator the query names), or updates its locator. */
  const add = (id: string, locator: CiteQuery["locator"] = parsed.locator, clear = true) => {
    setBasket((list) => {
      const at = list.findIndex((b) => b.id === id);
      const patch = locator ? { label: locator.label, locator: locator.locator } : {};
      if (at >= 0) return locator ? list.map((b, i) => (i === at ? { ...b, ...patch } : b)) : list;
      return [...list, { id, ...patch }];
    });
    say(`Added ${nameOf(id)}${locator ? `, ${locatorText(locator)}` : ""}`);
    if (clear) {
      setText("");
      setWebOnce(undefined);
    }
    focusField();
  };
  const remove = (id: string) => {
    setBasket((list) => list.filter((b) => b.id !== id));
    if (open === id) setOpen(null);
    say(`Removed ${nameOf(id)}`);
  };
  const update = (id: string, patch: Partial<CiteItem>) => setBasket((list) => list.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const move = (id: string, to: number) =>
    setBasket((list) => {
      const from = list.findIndex((b) => b.id === id);
      if (from < 0 || to < 0 || to >= list.length || to === from) return list;
      const next = [...list];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });

  /** A work found online joins the library (its PDF follows on its own), then the basket. */
  const addFromWeb = async (hit: WebHit) => {
    const locator = parsed.locator;
    const known = web.inLibrary[hit.key];
    if (known) return add(known, locator);
    if (adding[hit.key]) return;
    setAdding((a) => ({ ...a, [hit.key]: true }));
    try {
      const { source, existed } = await invoke<{ source: Source; existed: boolean }>("web_add_to_library", { work: hit, collectionId: null }, workspaceId);
      web.noted(hit.key, source.id);
      setWorks((w) => ({ ...w, [source.id]: workOf(source) }));
      add(source.id, locator);
      if (!existed) {
        libraryChanged();
        if (hit.pdfUrl) void invoke("library_download_pdf", { url: hit.pdfUrl, sourceId: source.id }, workspaceId).catch(() => {});
        else void findPdfAfterAdd(invoke, workspaceId, source.id).catch(() => {});
      }
    } catch (e) {
      toast(`Couldn't add it: ${errorText(e)}`);
    } finally {
      setAdding(({ [hit.key]: _, ...rest }) => rest);
    }
  };

  const activate = (row: Row | undefined) => {
    if (!row) return;
    if (row.type === "work") return add(row.id);
    if (row.type === "ask-web") return setWebOnce(webQuery);
    void addFromWeb(row.hit);
  };
  /** Space: in or out of the basket, the search stays as it is. */
  const toggle = (row: Row | undefined) => {
    if (row?.type !== "work") return activate(row);
    if (inBasket(row.id)) remove(row.id);
    else add(row.id, parsed.locator, false);
  };
  const commit = () => {
    if (!basket.length) return;
    rememberCited(
      workspaceId,
      basket.map((b) => b.id),
    );
    onCommit(items);
  };

  const onFieldKey = (e: KeyboardEvent<HTMLElement>) => {
    const n = rows.length;
    if (e.key === "Escape") {
      // The open details close first; otherwise the window's Escape cancels.
      if (open) {
        e.stopPropagation();
        setOpen(null);
      }
      return true;
    }
    if (e.key === "Enter" && e.metaKey) return commit(), true;
    if (e.key === "ArrowDown" && n) return setActive((i) => (i + 1) % n), true;
    if (e.key === "ArrowUp" && n) return setActive((i) => (i - 1 + n) % n), true;
    if (e.key === "Enter") {
      if (current) activate(current);
      else if (!text.trim() && basket.length) commit();
      return true;
    }
    if (e.key === " " && !text) return toggle(current), true;
    return false;
  };

  const chipKey = (e: KeyboardEvent<HTMLButtonElement>, id: string, index: number) => {
    const chips = () => Array.from(basketRef.current?.querySelectorAll<HTMLButtonElement>("[data-chip]") ?? []);
    const focusChip = (i: number) => window.requestAnimationFrame(() => (chips()[i] ?? input.current)?.focus());
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && e.altKey) {
      e.preventDefault();
      const to = index + (e.key === "ArrowLeft" ? -1 : 1);
      move(id, to);
      if (to >= 0 && to < basket.length) focusChip(to);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      focusChip(Math.max(0, index - 1));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      focusChip(index + 1 < basket.length ? index + 1 : -1);
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      remove(id);
      focusChip(basket.length > 1 ? Math.min(index, basket.length - 2) : -1);
    } else if (e.key === "Enter" && e.metaKey) {
      e.preventDefault();
      commit();
    }
  };
  const onDrop = (e: DragEvent, to: number) => {
    e.preventDefault();
    const id = e.dataTransfer.getData("application/x-key-cite") || dragging;
    if (id) move(id, to);
    setDragging(null);
  };

  const openItem = basket.find((b) => b.id === open);
  const openWork = open ? works[open] : undefined;
  const label = editing ? "Update" : "Insert";
  const placeholder = basket.length ? "Add another work…" : "Search by title, author, year, DOI or journal";

  return (
    <div
      className="kx-palette kx-cf kd-cite-finder"
      data-modal-view="cite-finder"
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.metaKey && !e.defaultPrevented) {
          e.preventDefault();
          commit();
        }
      }}
    >
      <header className="kx-cf-head">
        <span className="kx-cf-mode">
          <Icon name="quote" size={13} />
          {editing ? "Edit citation" : "Insert citation"}
          {styleClass === "note" && <span className="kx-cf-mode-note">Footnote</span>}
        </span>
        {context && (context.before.trim() || context.after.trim()) && (
          <p className="kx-cf-context" title="Where the citation goes">
            <span>{ellipsis(context.before, 80, true)}</span>
            <span className="kx-cf-caret" aria-label="the citation" role="img" />
            <span>{ellipsis(context.after, 50, false)}</span>
          </p>
        )}
      </header>
      <div
        className="kx-cf-field"
        onKeyDownCapture={(e) => {
          // ⌫ in an empty field: the last work leaves the basket (after the field's filters).
          const field = e.target as HTMLTextAreaElement;
          if (e.key !== "Backspace" || text || filters.length || !basket.length || field !== input.current || field.selectionStart !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          remove(basket[basket.length - 1].id);
        }}
      >
        <SearchField
          invoke={invoke}
          workspaceId={workspaceId}
          view={{}}
          text={text}
          onText={setText}
          filters={filters}
          onFilters={setFilters}
          busy={result.found.pending}
          inputRef={input}
          label="Search the library"
          placeholder={placeholder}
          menu="inline"
          onSubmit={() => activate(current)}
          onArrowIntoResults={() => setActive(0)}
          onFieldKey={(e) => {
            const handled = onFieldKey(e);
            if (handled && e.key !== "Escape") e.preventDefault();
            return handled;
          }}
        />
      </div>
      {(parsed.locator || parsed.year) && (
        <p className="kx-cf-read" aria-live="polite">
          {parsed.year && (
            <span className="kx-cf-token">
              <span>Year</span> {parsed.year}
            </span>
          )}
          {parsed.locator && (
            <span className="kx-cf-token" data-locator>
              <span>Cites</span> {locatorText(parsed.locator)}
            </span>
          )}
          <span className="kx-cf-read-hint">{parsed.locator ? "of the work you pick" : "works from that year"}</span>
        </p>
      )}
      <div className="kx-cf-basket-wrap">
        <div ref={basketRef} className="kx-cf-basket" role="list" aria-label="Works in this citation">
          {basket.map((item, index) => {
            const work = works[item.id];
            const name = chipName(work, item.id);
            const where = locatorText(item);
            return (
              <div
                key={item.id}
                role="listitem"
                className="kx-cf-chip"
                data-open={open === item.id || undefined}
                data-dragging={dragging === item.id || undefined}
                data-flag={work?.flag || undefined}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-key-cite", item.id);
                  e.dataTransfer.effectAllowed = "move";
                  setDragging(item.id);
                }}
                onDragEnd={() => setDragging(null)}
                onDragOver={(e) => {
                  if (!dragging) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                }}
                onDrop={(e) => onDrop(e, index)}
              >
                <button
                  type="button"
                  data-chip
                  className="kx-cf-chip-main"
                  aria-expanded={open === item.id}
                  aria-controls={open === item.id ? editorId : undefined}
                  aria-label={`${work?.title ?? name}${where ? `, ${where}` : ""}${item.prefix ? `, prefix ${item.prefix}` : ""}${item.suffix ? `, suffix ${item.suffix}` : ""}${item.suppressAuthor ? ", author omitted" : ""}`}
                  title={`${work?.title ?? ""}\nClick to set the page, prefix and suffix · ⌥← ⌥→ to reorder`}
                  onClick={() => setOpen(open === item.id ? null : item.id)}
                  onKeyDown={(e) => chipKey(e, item.id, index)}
                >
                  {work?.flag && <Icon name="warning" size={11} className="kx-cf-chip-flag" />}
                  {item.prefix && <span className="kx-cf-chip-extra">{item.prefix}</span>}
                  <span className="kx-cf-chip-name" data-omitted={item.suppressAuthor || undefined}>
                    {name}
                  </span>
                  {where && <span className="kx-cf-chip-extra">{where}</span>}
                  {item.suffix && <span className="kx-cf-chip-extra">{item.suffix}</span>}
                </button>
                <button type="button" className="kx-cf-chip-remove" tabIndex={-1} aria-label={`Remove ${work?.title ?? name}`} onClick={() => (remove(item.id), focusField())}>
                  <Icon name="close" size={10} />
                </button>
              </div>
            );
          })}
          {!basket.length && <span className="kx-cf-basket-empty">{editing ? "No works left: Update is off, Remove citation takes it out" : "Pick one or more works: ↩ adds, ⌘↩ inserts"}</span>}
        </div>
        {openItem && (
          <div
            id={editorId}
            className="kx-cf-editor"
            role="group"
            aria-label={`Details for ${openWork?.title ?? "the work"}`}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setOpen(null);
                focusField();
              } else if (e.key === "Enter" && !e.metaKey && (e.target as HTMLElement).tagName === "INPUT") {
                e.preventDefault();
                setOpen(null);
                focusField();
              }
            }}
          >
            <div className="kx-cf-editor-title">
              <Icon name={typeIcon(openWork?.type)} size={14} />
              <span className="kx-spot-name">{openWork?.title ?? "Loading…"}</span>
              <span className="kx-cf-editor-by">{[openWork?.authors, openWork?.year].filter(Boolean).join(" · ")}</span>
            </div>
            <div className="kx-cf-editor-fields">
              <select aria-label="Locator type" value={openItem.label || "page"} onChange={(e) => update(openItem.id, { label: e.target.value })}>
                {LOCATOR_LABELS.map((l) => (
                  <option key={l} value={l}>
                    {l[0].toUpperCase() + l.slice(1)}
                  </option>
                ))}
              </select>
              <input aria-label="Locator" placeholder="12–14" autoFocus value={openItem.locator ?? ""} onChange={(e) => update(openItem.id, { locator: e.target.value })} />
              <input aria-label="Prefix" placeholder="Prefix, e.g. see" value={openItem.prefix ?? ""} onChange={(e) => update(openItem.id, { prefix: e.target.value })} />
              <input aria-label="Suffix" placeholder="Suffix, e.g. emphasis added" value={openItem.suffix ?? ""} onChange={(e) => update(openItem.id, { suffix: e.target.value })} />
            </div>
            <div className="kx-cf-editor-foot">
              <label className="kx-cf-check">
                <input type="checkbox" checked={!!openItem.suppressAuthor} onChange={(e) => update(openItem.id, { suppressAuthor: e.target.checked })} />
                <span>
                  Omit author <span className="kx-cf-hint">(named in the sentence)</span>
                </span>
              </label>
              <span className="kx-spacer" />
              <button type="button" className="kx-cf-plain" onClick={() => (remove(openItem.id), focusField())}>
                Remove from citation
              </button>
              <button type="button" className="kx-cf-plain" data-strong onClick={() => (setOpen(null), focusField())}>
                Done
              </button>
            </div>
          </div>
        )}
      </div>
      <div
        ref={list}
        className="kx-cf-list"
        role="listbox"
        aria-label="Works"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === " ") return e.preventDefault(), toggle(current);
          if (onFieldKey(e)) e.preventDefault();
          else if (e.key.length === 1 && !e.metaKey) input.current?.focus();
        }}
      >
        {groups.map((group, g) => (
          <section key={group.id} className="kx-spot-group" aria-label={group.label}>
            <header className="kx-spot-head">
              <Icon name={group.icon} size={11} />
              <span>{group.label}</span>
              {group.note && <span className="kx-spot-note">{group.note}</span>}
            </header>
            {group.rows.map((row, i) => {
              const index = groups.slice(0, g).reduce((n, x) => n + x.rows.length, 0) + i;
              return (
                <RowView
                  key={row.key}
                  row={row}
                  index={index}
                  selected={index === active}
                  work={row.type === "work" ? works[row.id] : undefined}
                  count={row.type === "work" ? counts.get(row.id) : undefined}
                  chosen={row.type === "work" ? inBasket(row.id) : row.type === "web" && !!web.inLibrary[row.hit.key] && inBasket(web.inLibrary[row.hit.key])}
                  inLibrary={row.type === "web" ? !!web.inLibrary[row.hit.key] : false}
                  busy={row.type === "web" ? !!adding[row.hit.key] : false}
                  query={webQuery}
                  pattern={pattern}
                  onActive={setActive}
                  onPick={() => activate(row)}
                />
              );
            })}
          </section>
        ))}
        {!groups.length && <p className="kx-found-empty">Search your library by title, author, year, DOI, journal or tag. Add a page with “p. 12”.</p>}
      </div>
      {basket.length > 0 && (
        <div className="kx-cf-preview" data-failed={preview.failed || undefined}>
          <span className="kx-cf-preview-label">{styleClass === "note" ? "Footnote" : "Preview"}</span>
          <output aria-live="polite" aria-label="Formatted citation">
            {preview.failed ? "The citation could not be formatted" : preview.text || "…"}
          </output>
        </div>
      )}
      <footer className="kx-palette-foot kx-cf-foot">
        <span className="kx-cf-keys">
          <kbd>↩</kbd> add · <kbd>␣</kbd> toggle · <kbd>⌘↩</kbd> {label.toLowerCase()} · <kbd>⌥←→</kbd> reorder
        </span>
        <span className="kx-spacer" />
        {editing && (
          <button type="button" className="kx-cf-plain" data-danger onClick={() => onCommit([])}>
            Remove citation
          </button>
        )}
        <button type="button" className="kx-cf-plain" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="kx-button-primary" disabled={!basket.length} onClick={commit}>
          {label}
        </button>
      </footer>
      <span className="kx-visually-hidden" role="status">
        {said}
      </span>
    </div>
  );
}

function dedupe(items: CiteItem[]) {
  const seen = new Set<string>();
  return items.filter((i) => i.id && !seen.has(i.id) && (seen.add(i.id), true)).map((i) => ({ ...i }));
}

function RowView({
  row,
  index,
  selected,
  work,
  count,
  chosen,
  inLibrary,
  busy,
  query,
  pattern,
  onActive,
  onPick,
}: {
  row: Row;
  index: number;
  selected: boolean;
  work?: CitedWork;
  count?: number;
  chosen: boolean;
  inLibrary: boolean;
  busy: boolean;
  query: string;
  pattern?: RegExp;
  onActive(index: number): void;
  onPick(): void;
}) {
  const common = {
    "data-row": index,
    role: "option",
    "aria-selected": selected,
    "aria-checked": chosen,
    onMouseMove: () => !selected && onActive(index),
    // The field keeps focus (and the caret) while the mouse picks.
    onMouseDown: (e: { preventDefault(): void }) => e.preventDefault(),
    onClick: onPick,
  } as const;
  if (row.type === "ask-web")
    return (
      <div {...common} className="kx-spot-row kx-cf-row">
        <Icon name="globe" size={15} />
        <span className="kx-spot-title">
          <span className="kx-spot-name">Search online for “{query}”</span>
          <span className="kx-spot-sub">OpenAlex and the catalogues on in Settings › Search; a work you pick joins your library and the citation</span>
        </span>
        {selected && <kbd className="kx-palette-kbd">↩</kbd>}
      </div>
    );
  if (row.type === "web") {
    const hit = row.hit;
    return (
      <div {...common} className="kx-spot-row kx-cf-row" data-chosen={chosen || undefined}>
        <Icon name="globe" size={15} />
        <span className="kx-spot-title">
          <span className="kx-spot-name">
            <Highlight text={hit.title} pattern={pattern} />
          </span>
          <span className="kx-spot-sub">{[shortAuthors(hit.authors), hit.year, hit.venue].filter(Boolean).join(" · ")}</span>
        </span>
        {busy ? (
          <span className="kx-web-progress" role="status">
            <span className="kx-search-spinner" aria-hidden="true" />
            Adding…
          </span>
        ) : inLibrary ? (
          <span className="kx-spot-badge" data-state="in">
            In library
          </span>
        ) : (
          selected && <span className="kx-spot-badge">↩ Add and cite</span>
        )}
        {chosen && <Icon name="check" size={13} className="kx-cf-row-check" />}
      </div>
    );
  }
  const title = work?.title ?? row.title;
  const sub = work ? [work.authors, work.year, work.container].filter(Boolean).join(" · ") : row.byline;
  return (
    <div {...common} className="kx-spot-row kx-cf-row" data-chosen={chosen || undefined}>
      <Icon name={typeIcon(work?.type)} size={15} />
      <span className="kx-spot-title">
        <span className="kx-spot-name">{title ? <Highlight text={title} pattern={pattern} /> : "…"}</span>
        {sub && (
          <span className="kx-spot-sub">
            <Highlight text={sub} pattern={pattern} />
          </span>
        )}
      </span>
      {work?.flag && (
        <span className="kx-spot-badge kx-cf-flag" data-flag={work.flag} title={FLAG_HINT[work.flag]}>
          {FLAG_LABEL[work.flag]}
        </span>
      )}
      {!!count && <span className="kx-spot-badge kx-cf-count">Cited {count}× in this document</span>}
      {chosen ? <Icon name="check" size={13} className="kx-cf-row-check" aria-label="In the citation" /> : selected && <kbd className="kx-palette-kbd">↩</kbd>}
    </div>
  );
}
