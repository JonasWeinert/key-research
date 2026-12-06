// Search as a tab: everything in the workspace, in the three sections or by kind, with
// kind chips and the library's filter tokens. While the tab is focused, a click in the
// sidebar narrows the search (a collection, the library, a note …) instead of leaving;
// clicking the same thing again opens it.
import { ChipRow, OverflowItem, OverflowToolbar } from "@key/design-system/overflow";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { EMPTY_FIND, FIND_KINDS, KIND_LABEL, kindOf, onPendingFind, sidebarFilter, takePendingFind, useFind, type FindKind, type FindResult, type FindState } from "./global-search";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { openItemAt } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { selectItems } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { itemHref } from "../../../apps/key-office/apps/key/src/renderer/item-link";
import { bridge, type Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import SearchField from "./search-suggest";
import { FoundHit, byItem, type ItemGroup } from "./search-results";
import { SectionHeader, useCollapsedGroups } from "./search-sections";
import { claimSidebar } from "../../../apps/key-office/apps/key/src/renderer/sidebar-intent";
import { GROUPS, GROUP_LABEL, type Found } from "./unified-search";
import { filterTerms, queryPattern } from "./search-highlight";
import type { WebReaderSeam, WebSearchSeam, WebSearchState } from "../../org.key.web/ui/api";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { LiteratureEntry } from "../../org.key.literature/ui/api";
import "../../../apps/key-office/apps/key/src/renderer/reference-library.css";
import "../../../apps/key-office/apps/key/src/renderer/search-page.css";
import { Explain } from "../../../apps/key-office/apps/key/src/renderer/explain";
import { ScopeToggle, SCOPE_LABEL, foreignWorkspace, leftOut, openElsewhere, useAnnounceResults, useSearchScope, useSeveralWorkspaces } from "./search-scope";

/** All · Sources · Notes …, each with its count; a click shows only that kind (⌘-click adds it).
 *  `only` limits the chips to some kinds (the note's library panel). */
export function KindChips({ result, kinds, onKinds, none, only = FIND_KINDS }: { result: FindResult; kinds: FindKind[]; onKinds: (kinds: FindKind[]) => void; none?: boolean; only?: FindKind[] }) {
  // One line: kinds that do not fit go into "+N", a narrow row into one "Show" pop-up.
  return (
    <ChipRow
      className="kx-kind-chips"
      label="Show"
      buttonLabel="Show"
      keepFocus
      chips={[
        { id: "all", label: "All", count: result.all, pressed: !kinds.length && !none, onToggle: () => onKinds([]) },
        ...only.map((kind) => ({
          id: kind,
          label: KIND_LABEL[kind],
          count: result.counts[kind],
          pressed: kinds.includes(kind) && !none,
          disabled: !result.counts[kind] && !kinds.includes(kind),
          onToggle: (e?: { metaKey: boolean; shiftKey: boolean }) =>
            onKinds(
              e && (e.metaKey || e.shiftKey)
                ? kinds.includes(kind)
                  ? kinds.filter((k) => k !== kind)
                  : [...kinds, kind]
                : kinds.length === 1 && kinds[0] === kind
                  ? []
                  : [kind],
            ),
        })),
      ]}
    />
  );
}

type GroupBy = "section" | "kind";
const GROUP_BY = "key.search.groupBy";
type WebMode = "off" | "only" | "with";
// The Web pill is remembered per workspace.
const WEB_MODE = (workspaceId: string) => `key.search.web:${workspaceId}`;
const readWebMode = (workspaceId: string): WebMode => {
  try {
    const value = localStorage.getItem(WEB_MODE(workspaceId));
    return value === "only" || value === "with" ? value : "off";
  } catch {
    return "off";
  }
};

/** No web results while org.key.web is off: the Web pill and its results are not drawn. */
const NO_WEB_SEARCH = { hits: [], ready: false } as unknown as WebSearchState;

type SearchPageProps = { invoke: Invoke; workspaceId: string; active: boolean; viewId?: string };
/** Web search is org.key.web's (`org.key.web.search`): the page is drawn again when it is turned
 *  on or off, so the hooks it lends are called the same way while the page is shown. */
export default function SearchPage(props: SearchPageProps) {
  const webUi = useSeam<WebSearchSeam>("org.key.web.search");
  return <SearchPageBody key={webUi ? "web" : "local"} {...props} webUi={webUi} />;
}

function SearchPageBody({ invoke, workspaceId, active, viewId, webUi }: SearchPageProps & { webUi: WebSearchSeam | undefined }) {
  const [state, setState] = useState<FindState>(() => takePendingFind(workspaceId) ?? EMPTY_FIND);
  useEffect(() => onPendingFind(workspaceId, setState), [workspaceId]);
  // Database search (org.key.literature), while it is on.
  const literature = useSeam<LiteratureEntry>("org.key.literature.entry");
  // S8: this workspace (as always) or all of them, as this window last chose.
  const [scopeChosen, setScope] = useSearchScope();
  const several = useSeveralWorkspaces();
  const scope = several ? scopeChosen : "workspace";
  const result = useFind(invoke, workspaceId, state, 40, scope === "all");
  // The Web pill: web results alone, or (⌘-click) beside the workspace's. Off: no network.
  const [chosen, setWebState] = useState<WebMode>(() => readWebMode(workspaceId));
  useEffect(() => setWebState(readWebMode(workspaceId)), [workspaceId]);
  const web: WebMode = webUi ? chosen : "off";
  // A saved web page's reader (org.key.web.reader), for its passages; else its source page.
  const webReader = useSeam<WebReaderSeam>("org.key.web.reader");
  const setWeb = (next: WebMode) => {
    setWebState(next);
    try {
      localStorage.setItem(WEB_MODE(workspaceId), next);
    } catch {}
  };
  const webSearch = webUi ? webUi.useWebSearch(invoke, workspaceId, state.text, web !== "off", state.filters) : NO_WEB_SEARCH;
  const collectionId = state.filters.find((f) => f.field === "collection")?.value;
  const adder = webUi?.useWebAdd(webSearch, invoke, workspaceId, collectionId);
  const [previewKey, setPreviewKey] = useState<string>();
  const previewed = previewKey ? webSearch.hits.find((h) => h.key === previewKey) : undefined;
  const terms = filterTerms(state.filters);
  const pattern = useMemo(() => queryPattern(state.text, terms), [state.text, terms]);
  const [groupBy, setGroupByState] = useState<GroupBy>(() => {
    try {
      return localStorage.getItem(GROUP_BY) === "kind" ? "kind" : "section";
    } catch {
      return "section";
    }
  });
  const setGroupBy = (next: GroupBy) => {
    setGroupByState(next);
    try {
      localStorage.setItem(GROUP_BY, next);
    } catch {}
  };
  const { collapsed, toggle } = useCollapsedGroups();
  const [shutKinds, setShutKinds] = useState<FindKind[]>([]);
  const [current, setCurrent] = useState(-1);
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // While focused, the sidebar's clicks become filters.
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    if (!active) return;
    return claimSidebar((target) => {
      const next = sidebarFilter(latest.current, target);
      if (!next) return false;
      setState(next);
      return true;
    });
  }, [active]);
  useEffect(() => {
    if (active) input.current?.focus();
  }, [active]);

  const all = [...result.found.titles, ...result.found.text, ...result.found.meaning];
  const sections: { id: string; header: ReactNode; entries: Found[] }[] =
    groupBy === "section"
      ? GROUPS.filter((g) => result.found[g].length || (result.found.pending && g !== "titles")).map((g) => ({
          id: g,
          header: <SectionHeader group={g} count={result.found[g].length} collapsed={collapsed.includes(g)} pending={result.found.pending && g !== "titles" && !result.found[g].length} onToggle={() => toggle(g)} />,
          entries: collapsed.includes(g) ? [] : result.found[g],
        }))
      : FIND_KINDS.map((kind) => ({ kind, entries: all.filter((f) => kindOf(f) === kind) }))
          .filter((s) => s.entries.length)
          .map(({ kind, entries }) => ({
            id: kind,
            header: (
              <button type="button" className="kx-search-head" data-kind={kind} aria-expanded={!shutKinds.includes(kind)} onClick={() => setShutKinds((s) => (s.includes(kind) ? s.filter((k) => k !== kind) : [...s, kind]))}>
                <Icon name="chevronRight" size={11} className="kx-section-chevron" />
                <span>{KIND_LABEL[kind]}</span>
                <span className="kx-count">{entries.length}</span>
              </button>
            ),
            entries: shutKinds.includes(kind) ? [] : entries,
          }));
  const grouped = sections.map((section) => ({ ...section, items: byItem(section.entries) }));
  const visible = web === "only" ? [] : grouped.flatMap((s) => s.items);
  // Arrow keys go through the workspace's results, then the web's.
  const total = visible.length + (web !== "off" ? webSearch.hits.length : 0);
  const webAt = (index: number) => (index >= visible.length ? webSearch.hits[index - visible.length] : undefined);
  useEffect(() => setCurrent(-1), [state.text, state.kinds.join(), JSON.stringify(state.filters), groupBy, web]);
  useEffect(() => {
    if (web === "off") setPreviewKey(undefined);
  }, [web]);
  // The preview follows the arrow keys through the web results.
  useEffect(() => {
    const hit = webAt(current);
    if (previewKey && hit && hit.key !== previewKey) setPreviewKey(hit.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);
  const openWeb = (index: number) => {
    const hit = webAt(index);
    if (!hit) return;
    setCurrent(index);
    setPreviewKey(hit.key);
  };
  useEffect(() => {
    list.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);
  // V7: the highlighted result is the selection, so ⇧⌘C, ⇧⌘A and the inspector act on it.
  // A hit from another workspace is not selected here: what acts on a selection acts in this one.
  const currentItem = active && current >= 0 && current < visible.length && !foreignWorkspace(visible[current].item, workspaceId) ? visible[current].item : undefined;
  const currentHref = currentItem ? itemHref(currentItem) : "";
  useEffect(() => {
    if (currentItem) selectItems([currentItem]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentHref]);
  // Results open beside the search, which stays where it is. A passage of a PDF opens the
  // reader there with the result bar to step through every passage found.
  const passages = all.filter((f) => f.passageId && f.documentHash && f.sourceKind === "pdf" && !foreignWorkspace(f, workspaceId));
  const searching = !!(state.text.trim() || state.filters.length || state.kinds.length);
  useAnnounceResults(scope, searching, result.found.pending, visible.length, new Set(visible.map((g) => g.item.workspaceId ?? workspaceId)).size);
  const missed = scope === "all" ? leftOut(result.workspaces) : undefined;
  const openMatch = (entry: Found | undefined, newTab = false) => {
    if (!entry) return;
    // A hit from another workspace opens in that workspace's window.
    if (openElsewhere(entry, workspaceId)) return;
    if (!newTab && entry.passageId && entry.documentHash && entry.sourceKind === "pdf") {
      const page = entry.anchor?.startsWith("page:") ? Number(entry.anchor.slice(5)) : 0;
      void shellUi.searchPreview({
        sourceViewId: viewId ?? "",
        source: { documentHash: entry.documentHash, documentId: entry.documentHash, title: entry.title, workspaceId },
        hit: { id: entry.passageId, documentHash: entry.documentHash, documentTitle: entry.title, page, workspaceId },
        results: passages.map((p) => ({
          id: p.passageId,
          documentHash: p.documentHash,
          documentTitle: p.title,
          page: p.anchor?.startsWith("page:") ? Number(p.anchor.slice(5)) : 0,
          workspaceId,
        })),
        query: state.text,
        beside: true,
      });
      return;
    }
    // A passage of a saved web page opens its reader there, lit up.
    if (webReader && entry.kind === "source" && entry.sourceKind === "web" && (entry.passageText || entry.snippet)) {
      void webReader.openWebSearchHit(workspaceId, entry, newTab ? {} : { placement: "split", fromViewId: viewId });
      return;
    }
    openItemAt(entry, newTab ? "tab" : "split", entry.title, workspaceId, invoke);
  };
  const open = (group: ItemGroup | undefined, newTab = false) => group && openMatch(group.matches.find((m) => m.passageId) ?? group.item, newTab);

  return (
    <section className="kx-search-page" aria-label="Search" data-preview={!!previewed || undefined}>
      <div className="kx-search-page-main">
      <header className="kx-search-page-head">
        <h1>Search</h1>
        <SearchField
          invoke={invoke}
          workspaceId={workspaceId}
          view={{}}
          text={state.text}
          onText={(text) => setState((s) => ({ ...s, text }))}
          filters={state.filters}
          onFilters={(filters) => setState((s) => ({ ...s, filters }))}
          busy={result.found.pending}
          inputRef={input}
          onKinds={(kinds) => setState((s) => ({ ...s, kinds }))}
          label="Search everything"
          placeholder="Search sources, notes, pages, canvases and highlights"
          onSubmit={() => {
            const at = Math.max(0, current);
            if (at >= visible.length) openWeb(at);
            else open(visible[at]);
          }}
          onArrowIntoResults={() => {
            if (!total) return;
            setCurrent(0);
            list.current?.focus();
          }}
          tokenNote={webUi && web === "only" && webSearch.ready ? (f) => webUi.webTokenNote(f, webSearch) : undefined}
        />
        <OverflowToolbar label="Search options" className="kx-search-page-bar">
          <OverflowItem id="kinds" priority={0} grow minWidth={110} label="Show">
            <KindChips
              result={result}
              kinds={state.kinds}
              none={web === "only"}
              onKinds={(kinds) => {
                setState((s) => ({ ...s, kinds }));
                if (web === "only") setWeb("off");
              }}
            />
          </OverflowItem>
          {webUi && (
            <OverflowItem id="web" priority={2} label="Search the web">
              <webUi.WebPill pressed={web !== "off"} onClick={(e) => setWeb(e.metaKey || e.shiftKey ? (web === "off" ? "with" : "off") : web === "only" ? "off" : "only")} />
            </OverflowItem>
          )}
          {several && (
            <OverflowItem
              id="scope"
              priority={1}
              label="Search in"
              menu={(["workspace", "all"] as const).map((id) => ({ id: `scope-${id}`, label: SCOPE_LABEL[id], checked: scope === id, onSelect: () => setScope(id), section: "Search in" }))}
            >
              <ScopeToggle scope={scope} onScope={setScope} />
            </OverflowItem>
          )}
          {literature && (
            <OverflowItem id="databases" priority={3} label="Search literature databases">
              <literature.DatabasesPill onClick={() => literature.openDatabaseSearch(workspaceId, state.text)} />
            </OverflowItem>
          )}
          <OverflowItem id="explain" priority={4} label="Search syntax">
            <Explain help="search.syntax" />
          </OverflowItem>
          <OverflowItem
            id="group"
            priority={1}
            label="Group by"
            menu={[
              { id: "group-section", label: "Sections", checked: groupBy === "section", onSelect: () => setGroupBy("section"), section: "Group by" },
              { id: "group-kind", label: "Kinds", checked: groupBy === "kind", onSelect: () => setGroupBy("kind"), section: "Group by" },
            ]}
          >
            <div className="kx-segmented" role="group" aria-label="Group by">
              <button type="button" aria-pressed={groupBy === "section"} onClick={() => setGroupBy("section")}>
                Sections
              </button>
              <button type="button" aria-pressed={groupBy === "kind"} onClick={() => setGroupBy("kind")}>
                Kinds
              </button>
            </div>
          </OverflowItem>
        </OverflowToolbar>
        <p className="kx-search-page-hint">Click the sidebar to filter: a collection, Sources, Highlights or a note. Click again to open it.</p>
      </header>
      <div
        ref={list}
        className="kx-search-page-results"
        role="listbox"
        aria-label="Results"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setCurrent((i) => Math.min(total - 1, i + 1));
          else if (e.key === "ArrowUp") {
            if (current <= 0) {
              setCurrent(-1);
              input.current?.focus();
            } else setCurrent((i) => i - 1);
          } else if (e.key === "Enter") {
            if (current >= visible.length) openWeb(current);
            else open(visible[current], e.altKey);
          } else if (e.key === "Escape" && previewKey) setPreviewKey(undefined);
          else return;
          e.preventDefault();
        }}
      >
        {web === "only" ? null : !sections.length && !result.found.pending ? (
          <p className="kx-found-empty">{searching ? (scope === "all" ? "Nothing matches in any workspace" : "Nothing matches") : scope === "all" ? "Nothing in any workspace yet" : "Nothing in this workspace yet"}</p>
        ) : (
          grouped.map((section) => (
            <section key={section.id} className="kx-found-group" data-group={section.id}>
              {section.header}
              {section.items.map((group) => {
                const index = visible.indexOf(group);
                return (
                  <FoundHit
                    key={group.key}
                    group={group}
                    index={index}
                    selected={index === current}
                    onActive={setCurrent}
                    titleHint="Open beside the search (⌘-click: in a new tab)"
                    pattern={pattern}
                    workspace={foreignWorkspace(group.item, workspaceId)}
                    onPick={(entry, e) => openMatch(entry, e.metaKey)}
                  />
                );
              })}
            </section>
          ))
        )}
        {missed && web !== "only" && <p className="kx-found-left-out">{missed}</p>}
        {webUi && adder && web !== "off" && (
          <webUi.WebResults
            web={webSearch}
            adder={adder}
            query={state.text}
            pattern={pattern}
            offset={visible.length}
            current={current}
            previewKey={previewed?.key}
            onActive={setCurrent}
            onOpen={(hit) => openWeb(visible.length + webSearch.hits.indexOf(hit))}
          />
        )}
      </div>
      </div>
      {webUi && adder && previewed && <webUi.WebPreview hit={previewed} web={webSearch} adder={adder} pattern={pattern} onClose={() => setPreviewKey(undefined)} />}
    </section>
  );
}
