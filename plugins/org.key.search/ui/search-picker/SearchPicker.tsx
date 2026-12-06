// The search picker: one window for finding things and for choosing what a citation cites.
// The search window (⌘P Open quickly, ⌘⇧F Search, ⌘K Commands) is its "search" mode, the
// citation finder (notes' `@` and ⌃⌘C, DOCX and PPTX "Insert citation") its "cite" mode.
//
//   Row 1  the search field with its filters · Library | Online
//   Row 2  filters read from what is typed (⇥ applies the first)
//   Row 3  pills: Sources, Notes … in the library; the engines that answered online, and
//          "Search literature databases" (the Database search tab; org.key.literature's, so it
//          stays while web search is off)
//   Then   the results; a wide picker shows the highlighted one in full beside them, a
//          one-column picker slides to it on a click (Back to search, Esc or ⌘[ returns).
//
// Keys: ↑↓ move · ↩ the row's primary action (open; add to the citation) · ⌘↩ its second
// (open beside, a web work's page; cite: insert) · ⇥ Library ⇄ Online (after a suggested
// filter) · ⌘1–9 a pill · ⌘I details (one column) · ⌘Y quick look · ⌘⇧C copy citation ·
// ⌘⇧A copy in-text citation ·
// cite mode: ␣ toggles (empty field), ⌫ in an empty field takes the last work out.
//
// Which side (Library or Online) was last used is remembered per mode and workspace on this
// Mac; nothing goes online until Online is chosen.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { SegmentedTabs } from "@key-reader/ui/SegmentedTabs";
import { Icon } from "../../../../apps/key-office/apps/key/src/renderer/icons";
import type { Invoke } from "../../../../apps/key-office/apps/key/src/renderer/library-api";
import { FIND_KINDS, KIND_LABEL, kindOf, useFind, type FindKind, type FindState } from "../global-search";
import SearchField, { type SearchFilter } from "../search-suggest";
import { filterTerms, queryPattern } from "../search-highlight";
import { byItem } from "../search-results";
import type { Found } from "../unified-search";
import type { Command } from "../../../../apps/key-office/apps/key/src/renderer/Palette";
import { commandScore } from "../../../../apps/key-office/apps/key/src/renderer/fuzzy";
import { copyCitation as copyItemCitation, copyInTextCitation, openItemAt, shellContext } from "../../../../apps/key-office/apps/key/src/renderer/item-actions";
import { followQuickLook, lookEntry, quickLookEntry, toggleQuickLookEntry, type LookAction, type LookEntry } from "../../../../apps/key-office/apps/key/src/renderer/item-ui";
import { webLookEntry } from "../deps";
import type { WebReaderSeam, WebSearchSeam, WebSearchState } from "../../../org.key.web/ui/api";
import { useSeam } from "../../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { LiteratureEntry } from "../../../org.key.literature/ui/api";
import { citationsFinder } from "../../../../apps/key-office/apps/key/src/renderer/contributions/citations";
import type { CitationsFinder, LocatorLabel } from "../../../org.key.citations/ui/api";
import { useCite, useDescribedWorks, type CiteOptions, type Locator } from "./use-cite";
import { CiteTray } from "./CiteTray";
import { RowView, hasDetail, webLink, type Group, type Row, type RowContext, type RowHandlers } from "./picker-rows";
import { PickerDetail } from "./PickerDetail";
import { KeyHints, pickerHints } from "./KeyHints";
import "../../../../apps/key-office/apps/key/src/renderer/palette.css";
import "../../../../apps/key-office/apps/key/src/renderer/search-popup.css";
import "../../../org.key.citations/ui/cite-finder/cite-finder.css";
import "./search-picker.css";
import { ScopeToggle, foreignWorkspace, leftOut, openElsewhere, useAnnounceResults, useSearchScope, useSeveralWorkspaces } from "../search-scope";

/** "p. 4": a locator as text (org.key.citations' cite query; nothing while it is off). */
const locatorText = (locator: Parameters<CitationsFinder["locatorText"]>[0]) => citationsFinder()?.locatorText(locator) ?? "";
/** The locator kinds (page, chapter …), org.key.citations'. */
const locatorLabels = (): readonly LocatorLabel[] => citationsFinder()?.LOCATOR_LABELS ?? [];


/** What Quick Look shows for a result: a library item or work (not a person, journal, topic
 *  or tag, which open as pages), a web result as the work it is; nothing for the rest. */
const ENTITY_KINDS = new Set(["person", "venue", "topic", "tag"]);
export function lookEntryOfRow(row: Row | undefined, inLibrary: Record<string, string> = {}): LookEntry | undefined {
  if (!row) return undefined;
  if (row.type === "item") return ENTITY_KINDS.has(row.group.item.kind) ? undefined : lookEntry(row.group.item, row.group.item.title);
  if (row.type === "work") {
    if (row.id.startsWith("doc:")) return undefined;
    const anchor = row.key.startsWith("hl:") ? row.key.slice(3) : undefined;
    return lookEntry({ kind: "source", id: row.id, ...(anchor ? { anchor } : {}), title: row.title || undefined });
  }
  if (row.type === "web") {
    const { hit } = row;
    const known = inLibrary[hit.key];
    if (known) return lookEntry({ kind: "source", id: known, title: hit.title });
    // The hit rides along: Quick Look's Add to library takes it whole (source-move-look.ts).
    return { ...webLookEntry(hit), key: row.key };
  }
  return undefined;
}
export type PickerMode = "search" | "cite";
export type PickerTab = "library" | "online";

export interface SearchPickerProps {
  invoke: Invoke;
  workspaceId: string;
  mode: PickerMode;
  /** The field's name and hint. */
  label?: string;
  placeholder?: string;
  /** Search mode: the kinds and filters it starts with. */
  start?: Omit<FindState, "text"> & { text?: string };
  commands?: Command[];
  /** Commands lead (⌘K); otherwise they show only when they match. */
  commandsFirst?: boolean;
  /** Closes the picker (search mode), cancels the citation (cite mode). */
  onClose(): void;
  /** Search mode: opens the search as a tab (⌘⇧↩). */
  onExpand?: (state: FindState) => void;
  /** Cite mode: the citation. */
  cite?: CiteOptions;
}

// ── Remembered per mode and workspace ────────────────────────────────────────

const TAB = (mode: PickerMode, workspaceId: string) => `key.picker.tab:${mode}:${workspaceId}`;
function readTab(mode: PickerMode, workspaceId: string): PickerTab {
  try {
    return localStorage.getItem(TAB(mode, workspaceId)) === "online" ? "online" : "library";
  } catch {
    return "library";
  }
}

interface Recents {
  searches: string[];
  opened: Found[];
}
const RECENTS = (workspaceId: string) => `key.popup.recents:${workspaceId}`;
function readRecents(workspaceId: string): Recents {
  try {
    const value = JSON.parse(localStorage.getItem(RECENTS(workspaceId)) ?? "{}");
    return { searches: Array.isArray(value.searches) ? value.searches.slice(0, 6) : [], opened: Array.isArray(value.opened) ? value.opened.slice(0, 8) : [] };
  } catch {
    return { searches: [], opened: [] };
  }
}
function remember(workspaceId: string, text: string, item?: Found) {
  const recents = readRecents(workspaceId);
  const q = text.trim();
  if (q) recents.searches = [q, ...recents.searches.filter((s) => s !== q)].slice(0, 6);
  if (item) {
    const plain: Found = { kind: item.kind, id: item.id, title: item.title, anchor: item.anchor, byline: item.byline, sourceKind: item.sourceKind } as Found;
    recents.opened = [plain, ...recents.opened.filter((o) => !(o.kind === item.kind && o.id === item.id && o.anchor === item.anchor))].slice(0, 8);
  }
  try {
    localStorage.setItem(RECENTS(workspaceId), JSON.stringify(recents));
  } catch {}
}

/** Wide enough for the results and the details side by side (the picker's own width). */
export const WIDE = 760;
function useWide(min = WIDE) {
  const [wide, setWide] = useState(() => Math.min(1100, window.innerWidth * 0.8) >= min);
  const [node, setNode] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => entry.contentRect.width > 0 && setWide(entry.contentRect.width >= min));
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, min]);
  return [wide, setNode] as const;
}

const GROUP_ICON: Record<FindKind, Group["icon"]> = { source: "books", note: "note", highlight: "highlight", record: "doc", canvas: "canvas" };
const KIND_ORDER: FindKind[] = ["source", "note", "highlight", "record", "canvas"];
const OTHER_LABEL: Record<string, string> = { person: "People", venue: "Journals", topic: "Topics", tag: "Tags", journal: "Journals" };
const CITE_KINDS: FindKind[] = ["source", "highlight"];
const NO_TOKENS: never[] = [];

/** "p. 4" in a highlight's place: the page it cites. */
function placeLocator(where?: string): Locator {
  const m = where?.match(/\b(p{1,2}|page|ch|chapter|sec|section)\.?\s*(\d+[a-z]?(?:\s*[-–]\s*\d+[a-z]?)?)/i);
  if (!m) return undefined;
  const short = m[1].toLowerCase();
  const label: LocatorLabel = short.startsWith("ch") ? "chapter" : short.startsWith("sec") ? "section" : "page";
  return locatorLabels().includes(label) ? { label, locator: m[2].replace(/\s+/g, "") } : undefined;
}

interface Pill {
  id: string;
  label: string;
  count?: number;
  pressed: boolean;
  disabled?: boolean;
  onClick(e: { metaKey: boolean; shiftKey: boolean }): void;
}

function Pills({ label, pills }: { label: string; pills: Pill[] }) {
  return (
    <div className="kx-kind-chips kx-picker-pill-group" role="group" aria-label={label}>
      {pills.map((pill, i) => (
        <button
          key={pill.id}
          type="button"
          data-kind={pill.id}
          aria-pressed={pill.pressed}
          disabled={pill.disabled}
          title={i < 9 ? `⌘${i + 1}` : undefined}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => pill.onClick(e)}
        >
          {pill.label} {pill.count !== undefined && <span className="kx-count">{pill.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** No Online tab while org.key.web is off. */
const NO_WEB_ADD = { adding: {}, add: async () => {}, openSource: () => {} } as unknown as RowContext["adder"];
const NO_WEB_SEARCH = { hits: [], providers: [], infos: [], inLibrary: {}, possible: {}, none: true, online: true, filtered: false } as unknown as WebSearchState;

/** Web search is org.key.web's (`org.key.web.search`): the picker is drawn again when it is turned
 *  on or off, so the hooks it lends are called the same way while the picker is open. */
export function SearchPicker(props: SearchPickerProps) {
  const webUi = useSeam<WebSearchSeam>("org.key.web.search");
  return <SearchPickerBody key={webUi ? "web" : "local"} {...props} webUi={webUi} />;
}

function SearchPickerBody(props: SearchPickerProps & { webUi: WebSearchSeam | undefined }) {
  const { invoke, workspaceId, mode, commands = [], commandsFirst, onClose, onExpand, webUi } = props;
  // A saved web page's reader, for its passages (org.key.web.reader); else its source page.
  const webReader = useSeam<WebReaderSeam>("org.key.web.reader");
  // Database search (org.key.literature), while it is on.
  const literature = useSeam<LiteratureEntry>("org.key.literature.entry");
  const citing = mode === "cite";
  const options = props.cite;
  const editing = options?.mode === "edit";
  const [text, setText] = useState(citing ? (options?.query ?? "") : (props.start?.text ?? ""));
  const [filters, setFilters] = useState<SearchFilter[]>(props.start?.filters ?? []);
  const [kinds, setKinds] = useState<FindKind[]>(citing ? ["source"] : (props.start?.kinds ?? []));
  const [chosenTab, setTabState] = useState<PickerTab>(() => readTab(mode, workspaceId));
  const tab: PickerTab = webUi ? chosenTab : "library";
  const setTab = (next: PickerTab) => {
    setTabState(next);
    try {
      localStorage.setItem(TAB(mode, workspaceId), next);
    } catch {}
  };
  const [engine, setEngine] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [focusList, setFocusList] = useState(false);
  /** One column: the row whose details are shown (slid in over the results). */
  const [detail, setDetail] = useState<{ row: Row; index: number } | null>(null);
  /** Cite mode: the work in the citation whose locator, prefix and suffix are open. */
  const [chip, setChip] = useState<string | null>(null);
  /** The list of every shortcut ("?" in the footer, ⌘/). */
  const [help, setHelp] = useState(false);
  const [recents] = useState(() => readRecents(workspaceId));
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const [wide, measure] = useWide();
  const narrow = !wide;

  // What is searched: the words (and in cite mode the year and page they name), kinds, filters.
  const parsed = useMemo(() => (citing ? (citationsFinder()?.parseCiteQuery(text) ?? { text, year: undefined, locator: undefined }) : { text, year: undefined, locator: undefined }), [citing, text]);
  const q = citing ? parsed.text.trim() : text.trim();
  const findState = useMemo<FindState>(
    () => ({ text: parsed.text, kinds: citing && !kinds.length ? ["source"] : kinds, filters: parsed.year ? [...filters, { field: "year", op: "is", value: parsed.year, label: parsed.year }] : filters }),
    [parsed.text, parsed.year, filters, kinds, citing],
  );
  const searching = !!(q || parsed.year || filters.length);
  // S8: the search window searches this workspace or all of them, as this window last chose
  // (citing stays in this workspace's library).
  const [scopeChosen, setScope] = useSearchScope();
  const several = useSeveralWorkspaces();
  const scope = several && !citing ? scopeChosen : "workspace";
  const result = useFind(!citing || searching ? invoke : undefined, workspaceId, findState, citing ? 16 : 12, scope === "all");
  const online = tab === "online";
  const webQuery = citing ? [parsed.text, parsed.year].filter(Boolean).join(" ") : text;
  const web = webUi ? webUi.useWebSearch(invoke, workspaceId, webQuery, online, citing ? NO_TOKENS : filters) : NO_WEB_SEARCH;
  const collectionId = filters.find((f) => f.field === "collection")?.value;
  const adder = webUi ? webUi.useWebAdd(web, invoke, workspaceId, collectionId) : NO_WEB_ADD;
  const cite = useCite(invoke, workspaceId, citing ? options : undefined);
  const terms = filterTerms(filters);
  const pattern = useMemo(() => queryPattern(citing ? parsed.text : text, terms), [citing, parsed.text, text, terms]);
  const empty = !q && !filters.length;

  const groups = useMemo<Group[]>(() => {
    const out: Group[] = [];
    if (online) {
      if (!webQuery.trim() && !web.filtered) return out;
      const loading = web.providers.some((p) => p.status === "loading");
      const hits = engine ? web.hits.filter((h) => h.foundBy.includes(engine)) : web.hits;
      out.push({
        id: "web",
        label: "Online",
        icon: "globe",
        rows: hits.slice(0, citing ? 12 : 30).map((hit) => ({ type: "web", key: `web:${hit.key}`, hit })),
        note: loading ? "Searching…" : web.none ? "No web catalogue is on (Settings › Web search)" : !web.online ? "Offline" : !hits.length ? "Nothing found online" : undefined,
      });
      return out;
    }
    if (citing) {
      const work = (id: string, prefix: string): Row => ({ type: "work", key: `${prefix}:${id}`, id, title: "" });
      if (!searching) {
        const citedIds = [...(options?.cited ?? [])].sort((a, b) => b.count - a.count).map((c) => c.id);
        const shown = new Set<string>();
        const take = (ids: string[], max: number) => ids.filter((id) => !shown.has(id) && (shown.add(id), true)).slice(0, max);
        const citedRows = take(citedIds, 12);
        if (citedRows.length) out.push({ id: "cited", label: "Cited in this document", icon: "cite", rows: citedRows.map((id) => work(id, "cited")) });
        const openRows = take(cite.openIds, 6);
        if (openRows.length) out.push({ id: "open", label: "Open now", icon: "tabs", rows: openRows.map((id) => work(id, "open")) });
        const recentRows = take(cite.recent.ids, 6);
        if (recentRows.length) out.push({ id: "recent", label: cite.recent.label, icon: "history", rows: recentRows.map((id) => work(id, "recent")) });
        return out;
      }
      const seen = new Set<string>();
      const rows: Row[] = [];
      for (const f of [...result.found.titles, ...result.found.text, ...result.found.meaning]) {
        if (f.kind !== "source" || rows.length >= 12) continue;
        if (f.anchor?.startsWith("highlight:")) {
          if (seen.has(f.anchor)) continue;
          seen.add(f.anchor);
          rows.push({ type: "work", key: `hl:${f.anchor}`, id: f.id, title: "", highlight: { text: f.title, where: f.where, locator: placeLocator(f.where) } });
          continue;
        }
        if (seen.has(f.id)) continue;
        seen.add(f.id);
        // A passage's title is its text; the work's own title comes with its details.
        rows.push({ type: "work", key: `lib:${f.id}`, id: f.id, title: f.anchor ? "" : f.title, byline: f.byline });
      }
      out.push({ id: "library", label: "In your library", icon: "books", rows, note: result.found.pending ? "Searching…" : !rows.length ? `Nothing in your library matches “${webQuery || text.trim()}”` : undefined });
      if (webUi && webQuery.trim()) out.push({ id: "go-online", label: "Online", icon: "globe", rows: [{ type: "go-online", key: "go-online" }] });
      return out;
    }
    const scored = q
      ? commands
          .map((c) => [c, commandScore(q, c)] as const)
          .filter(([, s]) => s > 0)
          .sort((a, b) => b[1] - a[1])
          .map(([c]) => c)
      : commandsFirst
        ? commands
        : [];
    const shownCommands = scored.slice(0, commandsFirst ? 14 : 4);
    if (shownCommands.length) out.push({ id: "commands", label: "Commands", icon: "command", rows: shownCommands.map((command) => ({ type: "command", key: `command:${command.id}`, command })) });
    if (empty && !commandsFirst) {
      if (recents.searches.length) out.push({ id: "recent-searches", label: "Recent searches", icon: "history", rows: recents.searches.map((t) => ({ type: "recent", key: `recent:${t}`, text: t })) });
      if (recents.opened.length) out.push({ id: "recent-opened", label: "Recently opened", icon: "history", rows: byItem(recents.opened).map((group) => ({ type: "item", key: `opened:${group.key}`, group })) });
      return out;
    }
    const all = [...result.found.titles, ...result.found.text, ...result.found.meaning];
    const order = [...KIND_ORDER, ...new Set(all.map((f) => kindOf(f)).filter((k) => !KIND_ORDER.includes(k)))];
    for (const kind of order) {
      const entries = all.filter((f) => kindOf(f) === kind);
      if (!entries.length) continue;
      out.push({
        id: kind,
        label: KIND_LABEL[kind] ?? OTHER_LABEL[kind] ?? kind,
        icon: GROUP_ICON[kind] ?? "doc",
        rows: byItem(entries)
          .slice(0, kind === "source" ? 12 : 8)
          .map((group) => ({ type: "item", key: group.key, group })),
      });
    }
    if (webUi && q) out.push({ id: "go-online", label: "Online", icon: "globe", rows: [{ type: "go-online", key: "go-online" }] });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, citing, searching, result, commands, q, empty, webQuery, web.hits, web.providers, web.none, web.online, web.filtered, engine, commandsFirst, options?.cited, cite.openIds, cite.recent]);

  const rows = groups.flatMap((g) => g.rows);
  const found = rows.flatMap((r) => (r.type === "item" ? [r.group.item] : []));
  useAnnounceResults(scope, searching && !online, result.found.pending, found.length, new Set(found.map((f) => f.workspaceId ?? workspaceId)).size);
  const missed = scope === "all" && searching ? leftOut(result.workspaces) : undefined;
  const groupStarts = groups.reduce<number[]>((starts, g, i) => [...starts, i ? starts[i - 1] + groups[i - 1].rows.length : 0], []);
  const current = rows[Math.min(active, rows.length - 1)];
  // Quick Look (⌘Y, or Space in search mode) steps through the results it can show with ↑↓,
  // the highlighted row following; Esc closes it before the picker.
  const lookOf = (row: Row | undefined) => lookEntryOfRow(row, web.inLibrary);
  const lookRows = rows.filter((r) => !!lookOf(r));
  const lookRow = (entry: LookEntry) => lookRows.find((r) => lookOf(r)?.key === entry.key);
  const lookOptions = () => ({
    entries: lookRows.map((r) => lookOf(r)!),
    onMove: (entry: LookEntry) => {
      const row = lookRow(entry);
      if (row) setActive(rows.indexOf(row));
    },
    onOpen: (entry: LookEntry, placement: "tab" | "split") => primary(lookRow(entry), { beside: placement === "split" }),
    // Cite mode: put it in the citation or take it out, as Space does in the list.
    actions: citing
      ? (entry: LookEntry): LookAction[] => {
          const row = lookRow(entry);
          if (!row) return [];
          const id = row.type === "work" ? row.id : row.type === "web" ? web.inLibrary[row.hit.key] : row.type === "item" ? row.group.item.id : undefined;
          const cited = !!id && cite.has(id);
          return [{ id: "cite", label: cited ? "Take out of the citation" : "Add to the citation", icon: "cite", primary: !cited, run: () => toggle(row) }];
        }
      : undefined,
  });
  const look = (row: Row | undefined) => {
    const entry = lookOf(row);
    if (!entry || !row) return;
    toggleQuickLookEntry(entry, { ...lookOptions(), from: list.current?.querySelector(`[data-row="${rows.indexOf(row)}"]`) ?? undefined, origin: list.current });
  };
  useEffect(() => {
    const entry = lookOf(current);
    if (entry && quickLookEntry()) followQuickLook(entry, lookOptions());
  }, [current?.key]);
  useDescribedWorks(
    cite,
    rows.flatMap((r) => (r.type === "work" ? [r.id] : [])),
  );
  useEffect(() => setActive(0), [text, JSON.stringify(filters), kinds.join(), tab, engine]);
  useEffect(() => {
    list.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  // Wide again: the details are beside the results, nothing to slide back from.
  useEffect(() => {
    if (wide) setDetail(null);
  }, [wide]);

  // Not while the details are slid over the results (the field is inert behind them).
  const focusField = () => window.requestAnimationFrame(() => !input.current?.closest("[inert]") && input.current?.focus());
  const expand = !citing && onExpand ? () => (onClose(), onExpand({ text, kinds, filters })) : undefined;

  // ── Actions ────────────────────────────────────────────────────────────────

  const openFound = (found: Found, beside: boolean) => {
    // A hit from another workspace opens in that workspace's window.
    if (foreignWorkspace(found, workspaceId)) {
      remember(workspaceId, text);
      onClose();
      openElsewhere(found, workspaceId);
      return;
    }
    remember(workspaceId, text, found);
    onClose();
    if (found.kind === "source" && found.sourceKind === "web" && (found.passageText || found.snippet)) return void webReader?.openWebSearchHit(workspaceId, found, beside ? { placement: "split", fromViewId: shellContext().viewId } : {});
    openItemAt(found, beside ? "split" : "tab", found.title, workspaceId, invoke);
  };
  /** Cite mode: a work joins the citation with the page the query (or its highlight) names. */
  const addWork = (id: string, locator?: Locator, clear = true) => {
    cite.add(id, locator);
    if (clear) setText("");
    focusField();
  };
  const primary = (row: Row | undefined, how: { beside?: boolean } = {}) => {
    if (!row) return;
    if (row.type === "go-online") return setTab("online");
    if (row.type === "command") {
      onClose();
      return row.command.run();
    }
    if (row.type === "recent") return setText(row.text);
    if (row.type === "item") return openFound(row.group.item, !!how.beside);
    if (row.type === "work") return addWork(row.id, row.highlight?.locator ?? parsed.locator);
    // A web work.
    if (citing) {
      const locator = parsed.locator;
      return void cite.addFromWeb(row.hit, web, webQuery).then((id) => id && addWork(id, locator));
    }
    if (web.inLibrary[row.hit.key]) {
      remember(workspaceId, text);
      onClose();
      return adder.openSource(row.hit, !how.beside);
    }
    void adder.add(row.hit);
  };
  const secondary = (row: Row | undefined) => {
    if (!row) return;
    if (citing) {
      if (row.type === "work") return cite.commit({ id: row.id, locator: row.highlight?.locator ?? parsed.locator });
      if (row.type === "web") return void cite.addFromWeb(row.hit, web, webQuery).then((id) => id && cite.commit({ id, locator: parsed.locator }));
      return primary(row);
    }
    if (row.type === "web") {
      const link = webLink(row.hit);
      return link ? webUi?.openWebLink(link) : primary(row);
    }
    primary(row, { beside: true });
  };
  /** Cite mode: in or out of the citation, the search stays as it is. */
  const toggle = (row: Row | undefined) => {
    if (!row) return;
    if (row.type === "work") return cite.has(row.id) ? cite.remove(row.id) : addWork(row.id, row.highlight?.locator ?? parsed.locator, false);
    if (row.type === "web") {
      const known = web.inLibrary[row.hit.key];
      if (known && cite.has(known)) return cite.remove(known);
      const locator = parsed.locator;
      return void cite.addFromWeb(row.hit, web, webQuery).then((id) => id && addWork(id, locator, false));
    }
    primary(row);
  };
  const copyRow = (row: Row | undefined) => {
    if (row?.type === "item") return void (foreignWorkspace(row.group.item, workspaceId) || copyItemCitation(invoke, workspaceId, [row.group.item]));
    if (row?.type === "web") return void webUi?.copyCitation(row.hit);
    if (row?.type === "work" && !row.id.startsWith("doc:")) return void copyItemCitation(invoke, workspaceId, [{ kind: "source", id: row.id }]);
  };
  // V7: ⇧⌘A, the in-text citation of a library row (it pastes in Key as a live citation).
  const copyRowInText = (row: Row | undefined) => {
    if (row?.type === "item") return void (foreignWorkspace(row.group.item, workspaceId) || copyInTextCitation(invoke, workspaceId, [row.group.item]));
    if (row?.type === "work" && !row.id.startsWith("doc:")) return void copyInTextCitation(invoke, workspaceId, [{ kind: "source", id: row.id }]);
  };
  const openDetail = (row: Row | undefined) => {
    if (!row || !hasDetail(row)) return;
    const index = rows.indexOf(row);
    if (index >= 0) setActive(index);
    setDetail({ row, index: index >= 0 ? index : active });
  };
  const closeDetail = () => {
    const index = detail?.index ?? active;
    setDetail(null);
    // The row it came from takes the focus again (the field once it is gone).
    window.requestAnimationFrame(() => (list.current?.querySelector<HTMLElement>(`[data-row="${index}"]`) ?? input.current)?.focus());
  };
  useLayoutEffect(() => {
    if (detail) window.requestAnimationFrame(() => back.current?.focus());
  }, [detail]);
  // Esc and ⌘[ go back wherever the focus is (the row it left went inert with the results),
  // before the window's Escape would close the picker; a citation chip's editor keeps its Esc.
  const closeRef = useRef(closeDetail);
  closeRef.current = closeDetail;
  const sliding = narrow && !!detail;
  useEffect(() => {
    if (!sliding) return;
    const key = (e: globalThis.KeyboardEvent) => {
      // Quick Look over the picker takes its Escape first (ui/dismiss).
      if (e.defaultPrevented || !(e.key === "Escape" || (e.key === "[" && e.metaKey)) || (e.target as Element | null)?.closest?.(".kx-cf-editor")) return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [sliding]);

  const handlers: RowHandlers = { onActive: setActive, onPrimary: primary, onSecondary: secondary, onDetail: openDetail, onCopyCitation: copyRow, onToggle: toggle };
  const ctx: RowContext = { mode, narrow, pattern, query: webQuery.trim() || text.trim(), web, adder, webUi, works: cite.works, counts: cite.counts, chosen: cite.has, adding: cite.adding, editing, locator: parsed.locator, workspaceId };

  // ── Pills ──────────────────────────────────────────────────────────────────

  const kindPill = (kind: FindKind): Pill => ({
    id: kind,
    label: KIND_LABEL[kind],
    count: searching || !citing ? result.counts[kind] : undefined,
    pressed: citing ? (kinds.length ? kinds : ["source"]).includes(kind) : kinds.includes(kind),
    disabled: !citing && !result.counts[kind] && !kinds.includes(kind),
    onClick: (e) =>
      setKinds((now) => {
        if (citing) return now.includes(kind) && now.length > 1 ? now.filter((k) => k !== kind) : e.metaKey || e.shiftKey ? [...new Set([...now, kind])] : [kind];
        return e.metaKey || e.shiftKey ? (now.includes(kind) ? now.filter((k) => k !== kind) : [...now, kind]) : now.length === 1 && now[0] === kind ? [] : [kind];
      }),
  });
  const libraryPills: Pill[] = citing
    ? CITE_KINDS.map(kindPill)
    : [{ id: "all", label: "All", count: result.all, pressed: !kinds.length, onClick: () => setKinds([]) }, ...FIND_KINDS.map(kindPill)];
  const providerLabel = (id: string) => {
    const p = web.providers.find((x) => x.info.id === id);
    if (p?.info.kind === "chain") return web.infos.find((i) => i.id === p.answeredBy)?.label ?? p.info.label ?? "Web";
    return p?.info.label ?? web.infos.find((i) => i.id === id)?.label ?? id;
  };
  const onlinePills: Pill[] = [
    { id: "all-online", label: "All results", count: webQuery.trim() ? web.hits.length : undefined, pressed: !engine, onClick: () => setEngine(null) },
    ...web.providers.map((p) => ({
      id: `engine:${p.info.id}`,
      label: providerLabel(p.info.id),
      count: p.status === "loading" ? undefined : web.hits.filter((h) => h.foundBy.includes(p.info.id)).length,
      pressed: engine === p.info.id,
      disabled: p.status === "error",
      onClick: () => setEngine(engine === p.info.id ? null : p.info.id),
    })),
  ];
  const pills = online ? onlinePills : libraryPills;

  // ── Keys ───────────────────────────────────────────────────────────────────

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const n = rows.length;
    if (e.key === "Escape") {
      if (help) {
        e.stopPropagation();
        setHelp(false);
        return true;
      }
      if (chip) {
        e.stopPropagation();
        setChip(null);
        return true;
      }
      if (!citing) onClose();
      // Cite mode: the window's Escape cancels.
      return "pass";
    }
    if (e.key === "ArrowDown" && n) return setActive((i) => (i + 1) % n), true;
    if (e.key === "ArrowUp" && n) return setActive((i) => (i - 1 + n) % n), true;
    if (e.key === "Tab" && webUi) return setTab(online ? "library" : "online"), true;
    if (e.metaKey && /^[1-9]$/.test(e.key)) {
      pills[Number(e.key) - 1]?.onClick({ metaKey: false, shiftKey: false });
      return true;
    }
    if (e.key === "/" && e.metaKey) return setHelp((open) => !open), true;
    if (e.key === "y" && e.metaKey && !e.shiftKey) return look(current), true;
    if (e.key === "i" && e.metaKey && narrow) return openDetail(current), true;
    // With Shift held the key is "C" on macOS.
    if (e.key.toLowerCase() === "c" && e.metaKey && e.shiftKey && !citing) return copyRow(current), true;
    if (e.key.toLowerCase() === "a" && e.metaKey && e.shiftKey && !citing) return copyRowInText(current), true;
    if (e.key === "Enter" && e.metaKey && e.shiftKey && expand) return expand(), true;
    if (citing) {
      if (e.key === "Enter" && e.metaKey) return cite.basket.length ? cite.commit() : secondary(current), true;
      if (e.key === "Enter") {
        if (current) primary(current);
        else if (!text.trim() && cite.basket.length) cite.commit();
        return true;
      }
      if (e.key === " " && !text) return toggle(current), true;
      return false;
    }
    if (e.key === "Enter" && (e.metaKey || e.altKey)) return current?.type === "web" && e.metaKey ? secondary(current) : primary(current, { beside: true }), true;
    if (e.key === "Enter") return primary(current), true;
    if (e.key === " " && (focusList || !text)) return look(current), true;
    return false;
  };

  // ── Layout ─────────────────────────────────────────────────────────────────

  const shownDetail = narrow && detail ? detail.row : null;
  const placeholder = props.placeholder ?? (citing ? (cite.basket.length ? "Add another work…" : "Search by title, author, year, DOI or journal") : "Search");
  const label = props.label ?? (citing ? "Search the library" : placeholder);
  const emptyText = online
    ? webQuery.trim()
      ? web.none
        ? "No web catalogue is on (Settings › Web search)"
        : "Searching…"
      : "Type to search OpenAlex, Semantic Scholar and the engines on in Settings › Web search. Only the words and filters are sent."
    : citing
      ? "Search your library by title, author, year, DOI, journal or tag. Add a page with “p. 12”."
      : empty
        ? "Type to search notes, sources, highlights, canvases and pages"
        : result.found.pending
          ? "Searching…"
          : `Nothing matches “${q}”`;

  // A hit's details are read in its own workspace.
  const rowWorkspace = (row: Row | undefined) => (row?.type === "item" && row.group.item.workspaceId) || workspaceId;
  const main = (
    <section className="kx-picker-pane kx-picker-main" aria-hidden={shownDetail ? true : undefined} inert={shownDetail ? true : undefined}>
      <div
        className="kx-spot-field kx-picker-field"
        onKeyDownCapture={(e) => {
          // Cite mode: ⌫ in an empty field takes the last work out (after the field's filters).
          const field = e.target as HTMLTextAreaElement;
          if (!citing || e.key !== "Backspace" || text || filters.length || !cite.basket.length || field !== input.current || field.selectionStart !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          cite.remove(cite.basket[cite.basket.length - 1].id);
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
          onKinds={citing ? undefined : (detected) => setKinds(detected.filter((k): k is FindKind => FIND_KINDS.includes(k as FindKind)))}
          busy={online ? web.providers.some((p) => p.status === "loading") : result.found.pending}
          inputRef={input}
          label={label}
          placeholder={placeholder}
          menu="inline"
          onSubmit={() => primary(current)}
          onArrowIntoResults={() => setActive(0)}
          onFieldKey={(e) => {
            setFocusList(false);
            const handled = onKey(e);
            if (handled === true) e.preventDefault();
            return !!handled;
          }}
          aside={
            <SegmentedTabs<PickerTab>
              label="Search in"
              className="kx-picker-tabs"
              size="small"
              minTabWidth={64}
              value={tab}
              onChange={(next) => (setTab(next), focusField())}
              panelId={() => "kx-picker-results"}
              tabs={[
                { id: "library", label: "Library", title: "Your library (⇥)" },
                ...(webUi ? [{ id: "online" as const, label: "Online", title: "Scholarly catalogues and web engines (⇥)" }] : []),
              ]}
            />
          }
        />
      </div>
      {citing && !online && (parsed.locator || parsed.year) && (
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
      <div className="kx-spot-chips kx-picker-pills">
        <Pills label={online ? "Engines" : "Show"} pills={pills} />
        {online && webUi && <webUi.EnginePicker web={web} />}
        <span className="kx-spacer" />
        {/* Literature's own button: on the Online side, and always while web search is off. */}
        {!online && !citing && several && <ScopeToggle scope={scope} onScope={(next) => (setScope(next), focusField())} />}
        {(online || !webUi) && literature && <literature.PickerDatabasesButton workspaceId={workspaceId} text={webQuery} onOpen={onClose} />}
      </div>
      <div className="kx-spot-body" id="kx-picker-results" role="tabpanel" aria-label={online ? "Online" : "Library"}>
        <div
          ref={list}
          className="kx-spot-list"
          role="listbox"
          aria-label={citing ? "Works" : "Results"}
          tabIndex={-1}
          onFocus={() => setFocusList(true)}
          onBlur={() => setFocusList(false)}
          onKeyDown={(e) => {
            if (e.key === " " && citing) return e.preventDefault(), toggle(current);
            const handled = onKey(e);
            if (handled === true) e.preventDefault();
            else if (!handled && e.key.length === 1 && !e.metaKey) input.current?.focus();
          }}
        >
          {groups.map((group, g) => (
            <section key={group.id} className="kx-spot-group" data-group={group.id} aria-label={group.label}>
              <header className="kx-spot-head">
                <Icon name={group.icon} size={11} />
                <span>{group.label}</span>
                {group.note && <span className="kx-spot-note">{group.note}</span>}
              </header>
              {group.rows.map((row, i) => {
                const index = groupStarts[g] + i;
                return <RowView key={row.key} row={row} index={index} selected={index === active} ctx={ctx} on={handlers} />;
              })}
            </section>
          ))}
          {online && web.canLoadMore && (
            <button type="button" className="kx-picker-more" onMouseDown={(e) => e.preventDefault()} onClick={web.loadMore} disabled={web.loadingMore}>
              {web.loadingMore ? "Loading…" : "More results"}
            </button>
          )}
          {!rows.length && <p className="kx-found-empty">{emptyText}</p>}
          {!online && missed && <p className="kx-found-left-out">{missed}</p>}
        </div>
        {wide && (
          <aside className="kx-spot-preview" aria-label="Details">
            <PickerDetail row={current} ctx={ctx} on={handlers} invoke={invoke} workspaceId={rowWorkspace(current)} />
          </aside>
        )}
      </div>
    </section>
  );

  const { hints, all } = pickerHints({ mode, online, narrow, editing, expand: !!expand });
  const keyHints = <KeyHints hints={hints} all={all} title={citing ? "Citing: keyboard shortcuts" : "Search: keyboard shortcuts"} open={help} onOpen={setHelp} />;
  const footer = citing ? null : (
    <footer className="kx-palette-foot kx-picker-foot">
      {keyHints}
      <span className="kx-spacer" />
      {expand && (
        <button type="button" className="kx-palette-expand" title="Open this search in its own tab (⌘⇧↩)" onMouseDown={(e) => e.preventDefault()} onClick={expand}>
          <Icon name="detach" size={12} /> Open in tab
        </button>
      )}
    </footer>
  );

  return (
    <div
      ref={measure}
      className={citing ? "kx-palette kx-picker kx-picker--cite kd-cite-finder" : "kx-palette kx-spot kx-picker"}
      data-mode={mode}
      data-wide={wide || undefined}
      data-tab={tab}
      data-modal-view={citing ? "cite-finder" : "search-popup"}
      data-no-preview
      onKeyDown={(e) => {
        if (citing && e.key === "Enter" && e.metaKey && !e.defaultPrevented) {
          e.preventDefault();
          cite.commit();
        }
      }}
    >
      <div className="kx-picker-stage" data-detail={shownDetail ? true : undefined}>
        <div className="kx-picker-track">
          {main}
          {narrow && (
            <section
              className="kx-picker-pane kx-picker-detail"
              aria-label="Details"
              aria-hidden={shownDetail ? undefined : true}
              inert={shownDetail ? undefined : true}
            >
              <div className="kx-picker-back">
                <button ref={back} type="button" className="kx-picker-back-button" title="Back to search (Esc or ⌘[)" onClick={closeDetail}>
                  <Icon name="chevronLeft" size={13} />
                  Back to search
                </button>
              </div>
              <div className="kx-picker-detail-body">{detail && <PickerDetail row={detail.row} ctx={ctx} on={handlers} invoke={invoke} workspaceId={rowWorkspace(detail.row)} />}</div>
            </section>
          )}
        </div>
      </div>
      {citing && options && <CiteTray cite={cite} options={options} input={input} open={chip} onOpen={setChip} onCancel={onClose} hints={keyHints} />}
      {footer}
    </div>
  );
}

