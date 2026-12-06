// The DOCX editor's Citations pane, drawn by Key (HostIntegration.panes) with the readers' own
// sidebar: the SidePanel with its segmented switch, the ReferenceList of the PDF and web
// readers, the same row aside (Add to library / In library, Add to Inbox) and the same card
// over a work (work-card.tsx). Only what a document needs is added: where citations come from
// (Key, Zotero, EndNote…), converting other managers' citations, likely library matches to
// confirm, selection for bulk actions, and the document's style, bibliography and checks.
// Rows stay calm: what a work is and whether the library has it show at rest; what can be done
// with it (Add to library, Add to Inbox, the menu) on hover, on focus and on the current row.
// The keyboard walks the rows: ↑↓ (Home/End), ↩ jumps to it in the text, Space shows or hides
// its card (which then follows ↑↓), Escape closes the card.
// Everything goes through the editor's citations API (`citationsApi`, @key/docx-ui).
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { citationsApi, CITATIONS_PANE, type CitationInfo, type CitationsApi, type CitationsSnapshot, type EditorController, type WorkInfo } from "@key/docx-ui";
import { SidePanel } from "@key-reader/ui/SidePanel";
import { ReferenceList } from "@key-reader/pdfjs/ReferenceList";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { Waiting } from "../../../apps/key-office/apps/key/src/renderer/motion";
import { showMenu, type MenuEntry } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { bridge, type Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { WorkAside } from "./deps";
import { convertEntries as cardConvertEntries, documentLibraryWorks, type CardRequest, type WorkCards } from "./work-card";
import { prefetchAbstracts } from "./work-details";
import "../../../apps/key-office/apps/key/src/renderer/reader-panel.css";
import "../../../apps/key-office/apps/key/src/renderer/reference-aside.css";
import "./docx.css";

type Tab = "references" | "text" | "plain";
const TAB_KEY = "key.docx.citations.tab";
const readTab = (): Tab => {
  try {
    const tab = localStorage.getItem(TAB_KEY);
    return tab === "text" || tab === "plain" ? tab : "references";
  } catch {
    return "references";
  }
};

export interface CitationsPaneProps {
  editor: EditorController;
  invoke: Invoke;
  workspaceId: string;
  cards: WorkCards;
}

/** The pane (HostIntegration.panes["key-citations.pane"]). */
export function DocumentCitationsPane({ editor, invoke, workspaceId, cards }: CitationsPaneProps) {
  const api = citationsApi(editor);
  if (!api) return <p className="kx-docx-refs-empty">Citations need Key’s library.</p>;
  // ⌃⌘⇧C hides it from here too (in the text, the editor's citations take it), back to the text.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.code !== "KeyC" || !e.metaKey || !e.ctrlKey || !e.shiftKey || e.altKey) return;
    e.preventDefault();
    cards.close();
    editor.togglePane(CITATIONS_PANE, false);
    editor.focus();
  };
  return <CitationsPanel api={api} invoke={invoke} workspaceId={workspaceId} cards={cards} onKeyDown={onKeyDown} doc={editor.state.doc} />;
}

/** Where a citation is: its footnote and page in a document, its slide (or the slide's notes) in a deck. */
export const whereLabel = (c: Pick<CitationInfo, "noteIndex" | "page" | "slide" | "inNotes">) =>
  c.slide !== undefined ? `slide ${c.slide + 1}${c.inNotes ? " · notes" : ""}` : [c.noteIndex > 0 ? `note ${c.noteIndex}` : "", c.page !== undefined ? `p. ${c.page + 1}` : ""].filter(Boolean).join(" · ");
const byline = (w: WorkInfo) => [w.authors, w.year, w.container].filter(Boolean).join(" · ");
const notIn = (w: WorkInfo) => w.status === "none" || w.status === "likely";

/** The Citations pane over any writing surface's citations (a document, a deck, a note): only
 *  `CitationsApi` drives it. */
export function CitationsPanel({ api, invoke, workspaceId, cards, onKeyDown, doc }: { api: CitationsApi; invoke: Invoke; workspaceId: string; cards: WorkCards; onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void; doc?: number }) {
  const snap = useSyncExternalStore(api.subscribe, api.snapshot);
  const [tab, setTab] = useState<Tab>(() => {
    const t = readTab();
    return t === "plain" && doc === undefined ? "references" : t;
  });
  const [filter, setFilter] = useState("");
  const [origins, setOrigins] = useState<string[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // Leaving the pane clears what it lit up.
  useEffect(() => () => api.clearFocus(), [api]);
  useEffect(() => setPicked(new Set()), [tab]);
  // Abstracts for works with a DOI, quietly, so their cards open complete.
  useEffect(() => prefetchAbstracts(invoke, workspaceId, snap.works), [invoke, workspaceId, snap.works]);
  const choose = (next: Tab) => {
    if (next === "text") api.clearFocus();
    setTab(next);
    try {
      localStorage.setItem(TAB_KEY, next);
    } catch {
      /* remembered per viewer only */
    }
  };
  const ctx: Ctx = { api, snap, invoke, workspaceId, cards, filter, origins, picked, setPicked };
  const header = <Header ctx={ctx} setFilter={setFilter} toggleOrigin={(o) => setOrigins((l) => (l.includes(o) ? l.filter((x) => x !== o) : [...l, o]))} />;
  return (
    <div className="kx-docx-refs" data-picking={picked.size ? "" : undefined} onKeyDown={onKeyDown}>
      <SidePanel
        label="Citations"
        className="key-reader-panel kx-docx-refs-panel"
        active={tab}
        onActiveChange={(id) => choose(id as Tab)}
        sections={[
          { id: "references", title: "References", badge: snap.works.length || undefined, render: () => <References ctx={ctx} header={header} /> },
          { id: "text", title: "In text", badge: snap.citations.length || undefined, render: () => <InText ctx={ctx} header={header} /> },
          ...(doc !== undefined ? [{ id: "plain", title: "Plain text", render: () => <PlainText ctx={ctx} doc={doc} /> }] : []),
        ]}
      />
      <Footer api={api} snap={snap} onCheck={() => choose("references")} />
    </div>
  );
}

interface Ctx {
  api: CitationsApi;
  snap: CitationsSnapshot;
  invoke: Invoke;
  workspaceId: string;
  cards: WorkCards;
  filter: string;
  origins: string[];
  picked: Set<string>;
  setPicked(s: Set<string>): void;
}

// ── above the lists ──────────────────────────────────────────────────────
function Header({ ctx, setFilter, toggleOrigin }: { ctx: Ctx; setFilter(v: string): void; toggleOrigin(o: string): void }) {
  const { api, snap, filter, origins } = ctx;
  const mixed = snap.origins.length > 1;
  return (
    <div className="kx-docx-refs-head">
      {mixed && (
        <div className="kx-docx-refs-origins" role="group" aria-label="Show citations from">
          {snap.origins.map((o) => (
            <button key={o.origin} type="button" aria-pressed={origins.includes(o.origin)} onClick={() => toggleOrigin(o.origin)}>
              {o.label} <span>{o.count}</span>
            </button>
          ))}
        </div>
      )}
      {mixed && (
        <p className="kx-docx-refs-note">
          <Icon name="info" size={12} /> Citations from {listOf(snap.origins.map((o) => o.label))} are formatted separately until converted to Key citations.
        </p>
      )}
      {snap.roundTrip && snap.roundTrip.support !== "weak" && (
        <div className="kx-docx-refs-notice" data-kind="roundtrip">
          <span title={snap.roundTrip.notice}>
            {snap.roundTrip.manager} document — citations stay {snap.roundTrip.manager}-compatible.
          </span>
          <button type="button" onClick={() => void api.useKeyFormat()} title={`Save this document's citations as Key citations from now on (${snap.roundTrip.manager} won't update them)`}>
            Switch to Key format
          </button>
        </div>
      )}
      {snap.roundTrip?.support === "weak" && snap.roundTrip.notice && (
        <p className="kx-docx-refs-note">
          <Icon name="info" size={12} /> {snap.roundTrip.notice}
        </p>
      )}
      {snap.linkable.citations > 0 && (
        <div className="kx-docx-refs-notice">
          <span>
            {snap.linkable.works === 1 ? "1 work" : `${snap.linkable.works} works`} kept in this document {snap.linkable.works === 1 ? "is" : "are"} in your library now.
          </span>
          <button type="button" onClick={() => void api.linkToLibrary()} title="Cite the library works instead of the copies kept in the document">
            Link {snap.linkable.citations === 1 ? "citation" : `${snap.linkable.citations} citations`}
          </button>
        </div>
      )}
      {snap.failed && (
        <p className="kx-docx-refs-note" data-tone="error">
          <Icon name="warning" size={12} /> Citations couldn’t be formatted: {snap.failed}
        </p>
      )}
      {(snap.citations.length > 6 || filter) && (
        <label className="kx-docx-refs-filter">
          <Icon name="search" size={12} />
          <input type="search" value={filter} placeholder="Filter" aria-label="Filter citations" onChange={(e) => setFilter(e.target.value)} />
        </label>
      )}
    </div>
  );
}

const listOf = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** Select all / the ones not in the library / other managers', then act on the selection. */
function Bulk({ ctx, keys, quick, actions }: { ctx: Ctx; keys: string[]; quick: { label: string; title?: string; keys: string[] }[]; actions: ReactNode }) {
  const { picked, setPicked } = ctx;
  const count = keys.filter((k) => picked.has(k)).length;
  if (!keys.length) return null;
  if (!count) {
    // One quiet menu: the pane stays about the works until the person wants to act on several.
    const entries: MenuEntry[] = [
      { label: `Select all (${keys.length})`, icon: "check", run: () => setPicked(new Set(keys)) },
      ...quick.filter((q) => q.keys.length).map((q) => ({ label: `${q.title ?? q.label} (${q.keys.length})`, icon: "check" as const, run: () => setPicked(new Set(q.keys)) })),
    ];
    return (
      <div className="kx-docx-refs-bulk">
        <button type="button" aria-haspopup="menu" title="Select several to add, send to the Inbox or convert at once" onClick={(e) => menuAt(e.currentTarget, entries)}>
          Select <Icon name="chevronDown" size={9} />
        </button>
      </div>
    );
  }
  return (
    <div className="kx-docx-refs-bulk" role="toolbar" aria-label="Selected" data-active>
      <strong>{count} selected</strong>
      {actions}
      <span className="kx-docx-refs-spacer" />
      <button type="button" aria-label="Clear the selection" title="Clear the selection" onClick={() => setPicked(new Set())}>
        <Icon name="close" size={10} />
      </button>
    </div>
  );
}

function Check({ ctx, id, label }: { ctx: Ctx; id: string; label: string }) {
  const on = ctx.picked.has(id);
  return (
    <label className="kx-docx-refs-check" onClick={(e) => e.stopPropagation()}>
      <input
        type="checkbox"
        checked={on}
        aria-label={label}
        onChange={(e) => {
          const next = new Set(ctx.picked);
          if (e.target.checked) next.add(id);
          else next.delete(id);
          ctx.setPicked(next);
        }}
      />
    </label>
  );
}

const convertEntries = (api: CitationsApi, snap: CitationsSnapshot, ids: string[]): MenuEntry[] => cardConvertEntries(api, snap.canAdd, ids);
const menuAt = (el: Element, entries: (MenuEntry | "-")[]) => {
  const r = el.getBoundingClientRect();
  showMenu({ x: r.left, y: r.bottom + 4, entries, anchor: el });
};

/** Where a row's card goes: beside the pane, toward the document, level with the row. */
function besidePane(row: Element): { anchor: DOMRect; placement: "before" | "after" } {
  const r = row.getBoundingClientRect();
  const pane = row.closest(".kdxp-column")?.getBoundingClientRect() ?? r;
  return { anchor: new DOMRect(pane.left, r.top, pane.width, r.height), placement: pane.left > window.innerWidth / 2 ? "before" : "after" };
}

/** The hover card over a row's work, as over its citations in the text. */
function useRowCard(ctx: Ctx) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const card = useRef<{ close(): void } | null>(null);
  const over = useRef(false);
  const hide = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!over.current) card.current?.close();
    }, 220);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    enter: (target: { workKey?: string; citationId?: string }, row: HTMLElement) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        const place = besidePane(row);
        card.current?.close();
        over.current = false;
        card.current =
          ctx.cards.show({
            citations: ctx.api,
            ...place,
            ...target,
            mode: "hover",
            onPointer: (on) => {
              over.current = on;
              if (!on) hide();
              else clearTimeout(timer.current);
            },
          }) ?? null;
      }, 420);
    },
    leave: hide,
    /** A click on the row: its card goes (a pending one doesn't come). */
    dismiss: () => {
      clearTimeout(timer.current);
      over.current = false;
      card.current?.close();
      card.current = null;
      const open = ctx.cards.get();
      if (open) ctx.cards.close(open.id);
    },
  };
}

/** ↑↓ Home End between rows, ↩ (`onEnter`, else the row's own click), Space: the row's card
 *  (pinned beside the pane; it follows ↑↓ while open). */
function useRowKeys<T>(ctx: Ctx, shown: T[], target: (item: T) => Pick<CardRequest, "workKey" | "citationId">, onEnter?: (item: T) => void) {
  const same = (request: CardRequest | undefined, t: Pick<CardRequest, "workKey" | "citationId">) => !!request && request.workKey === t.workKey && request.citationId === t.citationId;
  const showCard = (item: T, row: Element) => ctx.cards.show({ citations: ctx.api, ...besidePane(row), ...target(item), mode: "pinned" });
  return (e: KeyboardEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey || !el.matches(".key-ref-row > button, .key-ref-list li > button")) return;
    const row = el.closest("li");
    const rows = row?.parentElement ? [...row.parentElement.children] : [];
    const at = row ? rows.indexOf(row) : -1;
    if (at < 0 || !shown[at]) return;
    const open = ctx.cards.get();
    const go = (to: number) => {
      const next = rows[Math.max(0, Math.min(rows.length - 1, to))];
      const button = next?.querySelector<HTMLElement>(":scope > .key-ref-row > button, :scope > button");
      if (!next || !button || next === row) return;
      button.focus();
      const item = shown[rows.indexOf(next)];
      // An open card follows the keyboard.
      if (open && open.request.mode === "pinned" && same(open.request, target(shown[at])) && item) showCard(item, next);
    };
    if (e.key === "ArrowDown" || e.key === "ArrowUp") go(at + (e.key === "ArrowDown" ? 1 : -1));
    else if (e.key === "Home" || e.key === "End") go(e.key === "Home" ? 0 : rows.length - 1);
    else if (e.key === " " && !e.shiftKey) {
      if (open && same(open.request, target(shown[at]))) ctx.cards.close(open.id);
      else showCard(shown[at], row!);
    } else if (e.key === "Enter" && onEnter && !e.shiftKey) onEnter(shown[at]);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
}

// ── References: every work once ──────────────────────────────────────────
function References({ ctx, header }: { ctx: Ctx; header: ReactNode }) {
  const { api, snap, filter, origins, picked } = ctx;
  const library = useMemo(() => documentLibraryWorks(api, ctx.invoke, ctx.workspaceId), [api, ctx.invoke, ctx.workspaceId]);
  const card = useRowCard(ctx);
  const q = filter.trim().toLowerCase();
  const shown = snap.works.filter((w) => (!origins.length || w.origins.some((o) => origins.includes(o))) && (!q || `${w.title} ${byline(w)} ${w.inText.join(" ")}`.toLowerCase().includes(q)));
  const sel = shown.filter((w) => picked.has(w.key));
  const addable = sel.filter((w) => !!w.csl && w.status !== "certain").map((w) => w.key);
  const foreign = [...new Set(sel.flatMap((w) => w.foreignCitations))];
  const focus = snap.focus;
  const keys = useRowKeys(ctx, snap.ready ? shown : [], (w) => ({ workKey: w.key }));
  return (
    <div className="kx-docx-refs-rows" onKeyDown={keys}>
      {header}
      <Bulk
        ctx={ctx}
        keys={shown.map((w) => w.key)}
        quick={[
          { label: "Not in library", title: "Works not in your library", keys: shown.filter(notIn).map((w) => w.key) },
          { label: "Others", title: "Works cited through other managers", keys: shown.filter((w) => w.origins.some((o) => o !== "key")).map((w) => w.key) },
        ]}
        actions={
          <>
            <button type="button" disabled={!addable.length || !snap.canAdd} onClick={() => void api.addWorks(addable, "library")}>
              Add to library
            </button>
            <button type="button" disabled={!addable.length || !snap.canAdd} onClick={() => void api.addWorks(addable, "inbox")}>
              Inbox
            </button>
            <button type="button" disabled={!foreign.length} onClick={(e) => menuAt(e.currentTarget, convertEntries(api, snap, foreign))}>
              Convert {foreign.length || ""} <Icon name="chevronDown" size={9} />
            </button>
          </>
        }
      />
      <ReferenceList
        label="Works cited"
        references={snap.ready ? shown.map((w) => ({ ...w, text: w.inText.join(" · "), title: w.title || "A work without details", byline: byline(w), trailing: <Count w={w} focus={focus} /> })) : undefined}
        keyOf={(w) => w.key}
        isCurrent={(w) => focus?.work === w.key}
        leading={(w) => <Check ctx={ctx} id={w.key} label={`Select ${w.title}`} />}
        empty={
          <div className="key-ref-empty">
            <Icon name="book" />
            <strong>{snap.works.length ? "No works match" : "No sources cited yet"}</strong>
            {!snap.works.length && <p>Type @ in the text or press ⌃⌘C to cite a source.</p>}
          </div>
        }
        onSelect={(w) => {
          card.dismiss();
          api.focusWork(w.key);
        }}
        onPointerEnter={(w, row) => card.enter({ workKey: w.key }, row)}
        onPointerLeave={card.leave}
        aside={(w) => {
          const cited = library.register(w);
          const inLibrary = w.status === "certain" ? w.libraryId : undefined;
          return (
            <WorkAside work={cited} works={cited ? library.works : undefined} knownSourceId={inLibrary} onOpen={(id) => library.works.open(id)}>
              {w.status === "none" && cited && (
                <span className="kx-docx-refs-rest" title={w.reason}>
                  Not in library
                </span>
              )}
              <Badges origins={snap.origins.length > 1 ? w.originNames : []} docOnly={!!w.docId && w.status !== "certain"} flag={w.flag} />
              <span className="kx-docx-refs-spacer" />
              {focus?.work === w.key && w.count > 1 && (
                <span className="kx-docx-refs-steps">
                  <button type="button" aria-label="Previous citation" title="Previous citation" onClick={() => api.focusWork(w.key, -1)}>
                    <Icon name="chevronUp" size={11} />
                  </button>
                  <button type="button" aria-label="Next citation" title="Next citation" onClick={() => api.focusWork(w.key, 1)}>
                    <Icon name="chevronDown" size={11} />
                  </button>
                </span>
              )}
              <button type="button" className="kx-docx-refs-more" aria-label="Actions" title="Actions" onClick={(e) => menuAt(e.currentTarget, workEntries(ctx, w, e.currentTarget))}>
                <Icon name="more" size={13} />
              </button>
              {w.status === "likely" && w.candidate && <Likely api={api} w={w} />}
            </WorkAside>
          );
        }}
      />
    </div>
  );
}

function Count({ w, focus }: { w: WorkInfo; focus: CitationsSnapshot["focus"] }) {
  const active = focus?.work === w.key;
  return (
    <span className="key-ref-page" title={`Cited ${w.count === 1 ? "once" : `${w.count} times`}`}>
      {active ? `${focus.index + 1}/${focus.total}` : `×${w.count}`}
    </span>
  );
}

function Badges({ origins, docOnly, flag }: { origins: string[]; docOnly?: boolean; flag?: string }) {
  const others = origins.filter((o) => o !== "Key");
  return (
    <>
      {others.length > 0 && (
        <span className="kx-docx-refs-badge" title={`Cited through ${origins.join(" and ")}`}>
          {origins.join(" + ")}
        </span>
      )}
      {docOnly && (
        <span className="kx-docx-refs-badge" title="Its details are kept in this document">
          in document
        </span>
      )}
      {flag && (
        <span className="kx-docx-refs-badge" data-tone="problem" title={flag}>
          <Icon name="warning" size={10} /> {flag.split("\n")[0]}
        </span>
      )}
    </>
  );
}

function Likely({ api, w }: { api: CitationsApi; w: WorkInfo }) {
  return (
    <div className="kx-docx-refs-likely">
      <span title={`${w.reason}\nIn your library: ${w.candidate!.label}`}>
        Same as <b>{w.candidate!.label}</b> in your library?
      </span>
      <span>
        <button type="button" onClick={() => void api.decide(w.key, true)} title="It is the same work: cite the library work when converting">
          Confirm
        </button>
        <button type="button" onClick={() => void api.decide(w.key, false)} title="A different work: it can be added on its own">
          Not the same
        </button>
      </span>
    </div>
  );
}

function workEntries(ctx: Ctx, w: WorkInfo, from: Element): (MenuEntry | "-")[] {
  const { api, snap, cards } = ctx;
  const entries: (MenuEntry | "-")[] = [
    {
      label: "Show card",
      icon: "info",
      run: () => {
        cards.show({ citations: api, ...besidePane(from.closest("li") ?? from), workKey: w.key, mode: "pinned" });
      },
    },
  ];
  if (w.status === "certain" && w.libraryId) entries.push({ label: "Open source", icon: "external", run: () => api.openWork(w.key) });
  if (w.foreignCitations.length) entries.push("-", ...convertEntries(api, snap, w.foreignCitations));
  if (w.decided) entries.push("-", { label: "Forget my answer about its library match", icon: "sync", run: () => void api.decide(w.key, null) });
  if (w.citeId) entries.push("-", { label: "Cite again at the caret", icon: "quote", run: () => void api.citeAgain(w.key) });
  if (w.keyCited && w.citeId)
    entries.push(
      { label: "Replace with…", icon: "sync", run: () => void api.replaceWork(w.key, from.getBoundingClientRect()) },
      { label: "Remove from Key citations", icon: "close", run: () => void api.removeWork(w.key) },
    );
  return entries;
}

// ── In text: every citation in document order ────────────────────────────
function InText({ ctx, header }: { ctx: Ctx; header: ReactNode }) {
  const { api, snap, filter, origins, picked } = ctx;
  const card = useRowCard(ctx);
  const q = filter.trim().toLowerCase();
  const works = new Map(snap.works.map((w) => [w.key, w]));
  const worksOf = (c: CitationInfo) => c.works.map((k) => (k ? works.get(k) : undefined));
  const shown = snap.citations.filter((c) => (!origins.length || origins.includes(c.origin)) && (!q || `${c.text} ${c.before ?? ""} ${c.after ?? ""} ${worksOf(c).map((w) => w?.title ?? "").join(" ")}`.toLowerCase().includes(q)));
  const sel = shown.filter((c) => picked.has(c.id));
  const addable = [...new Set(sel.flatMap((c) => worksOf(c).filter((w): w is WorkInfo => !!w && !!w.csl && w.status !== "certain").map((w) => w.key)))];
  const foreign = sel.filter((c) => c.foreign).map((c) => c.id);
  const notInLibrary = (c: CitationInfo) => c.status === "none" || c.status === "partly" || c.status === "likely";
  // ↩ jumps to the citation and keeps the keyboard here, to go on to the next.
  const keys = useRowKeys(ctx, snap.ready ? shown : [], (c) => ({ citationId: c.id }), (c) => void api.showCitation(c.id, { focus: false }));
  return (
    <div className="kx-docx-refs-rows" onKeyDown={keys}>
      {header}
      <Bulk
        ctx={ctx}
        keys={shown.map((c) => c.id)}
        quick={[
          { label: "Not in library", title: "Citations of works not in your library", keys: shown.filter(notInLibrary).map((c) => c.id) },
          { label: "Others", title: "Other managers’ citations", keys: shown.filter((c) => c.foreign).map((c) => c.id) },
        ]}
        actions={
          <>
            <button type="button" disabled={!addable.length || !snap.canAdd} onClick={() => void api.addWorks(addable, "library")}>
              Add to library
            </button>
            <button type="button" disabled={!addable.length || !snap.canAdd} onClick={() => void api.addWorks(addable, "inbox")}>
              Inbox
            </button>
            <button type="button" disabled={!foreign.length} onClick={(e) => menuAt(e.currentTarget, convertEntries(api, snap, foreign))}>
              Convert {foreign.length || ""} <Icon name="chevronDown" size={9} />
            </button>
          </>
        }
      />
      <ReferenceList
        label="Citations in document order"
        references={
          snap.ready
            ? shown.map((c) => {
                const list = worksOf(c);
                const first = list.find(Boolean);
                return {
                  ...c,
                  number: snap.citations.indexOf(c) + 1,
                  page: undefined,
                  title: list.length > 1 ? list.map((w) => w?.title || "A work without details").join("; ") : first?.title || (c.foreign ? `${c.originName} citation` : "A work without details"),
                  byline: list.length > 1 ? `${list.length} works · ${list.map((w) => w?.authors).filter(Boolean).join("; ")}` : first ? byline(first) : "",
                  // The snippet under it shows the citation in its sentence.
                  text: c.before || c.after ? "" : c.text || "(…)",
                  cited: c.text,
                  trailing: <span className="key-ref-page">{whereLabel(c)}</span>,
                };
              })
            : undefined
        }
        keyOf={(c) => c.id}
        isCurrent={(c) => snap.selected === c.id}
        leading={(c) => <Check ctx={ctx} id={c.id} label={`Select ${c.text}`} />}
        empty={
          <div className="key-ref-empty">
            <Icon name="quote" />
            <strong>{snap.citations.length ? "No citations match" : "No citations yet"}</strong>
            {!snap.citations.length && <p>Type @ in the text or press ⌃⌘C to cite a source.</p>}
          </div>
        }
        onSelect={(c) => {
          card.dismiss();
          void api.showCitation(c.id);
        }}
        onPointerEnter={(c, row) => card.enter({ citationId: c.id }, row)}
        onPointerLeave={card.leave}
        aside={(c) => (
          <div className="key-ref-aside kx-docx-refs-cite">
            {(c.before || c.after) && (
              <span className="kx-docx-refs-snippet">
                {trimStart(c.before)}
                <mark>{c.cited}</mark>
                {trimEnd(c.after)}
              </span>
            )}
            <span className="kx-docx-refs-badges">
              <span className="kx-docx-refs-badge" data-tone={c.status === "in" ? "in" : c.status === "none" ? "none" : "likely"} title={c.reason}>
                {STATUS[c.status]}
              </span>
              {snap.origins.length > 1 && <span className="kx-docx-refs-badge">{c.originName}</span>}
              {c.docOnly && (
                <span className="kx-docx-refs-badge" title="Some of its works are kept only in this document">
                  in document
                </span>
              )}
              {c.flag && (
                <span className="kx-docx-refs-badge" data-tone="problem" title={c.flag}>
                  <Icon name="warning" size={10} />
                </span>
              )}
              <span className="kx-docx-refs-spacer" />
              <button type="button" className="kx-docx-refs-more" aria-label="Actions" title="Actions" onClick={(e) => menuAt(e.currentTarget, citationEntries(ctx, c, worksOf(c)))}>
                <Icon name="more" size={13} />
              </button>
            </span>
          </div>
        )}
      />
    </div>
  );
}

const STATUS: Record<CitationInfo["status"], string> = { in: "In library", likely: "Likely in library", partly: "Partly in library", none: "Not in library", unknown: "Can’t tell" };
const trimStart = (s: string | undefined) => (s && s.length >= 58 ? `…${s.slice(-46).replace(/^\S*\s/, "")}` : (s ?? ""));
const trimEnd = (s: string | undefined) => (s && s.length >= 58 ? `${s.slice(0, 46).replace(/\s\S*$/, "")}…` : (s ?? ""));

function citationEntries(ctx: Ctx, c: CitationInfo, works: (WorkInfo | undefined)[]): (MenuEntry | "-")[] {
  const { api, snap } = ctx;
  const add = works.filter((w): w is WorkInfo => !!w && !!w.csl && w.status !== "certain").map((w) => w.key);
  const entries: (MenuEntry | "-")[] = c.foreign ? convertEntries(api, snap, [c.id]) : [{ label: "Edit citation…", icon: "quote", run: () => void api.showCitation(c.id, { edit: true }) }];
  if (add.length)
    entries.push(
      "-",
      { label: `Add ${add.length === 1 ? "its work" : `its ${add.length} works`} to library`, icon: "plus", disabled: !snap.canAdd, run: () => void api.addWorks(add, "library") },
      { label: `Add ${add.length === 1 ? "its work" : `its ${add.length} works`} to Inbox`, icon: "plus", disabled: !snap.canAdd, run: () => void api.addWorks(add, "inbox") },
    );
  return entries;
}

// ── citations typed as plain text (office.citation.scan), converted one at a time ──
type PlainCite = { authors: string[]; year?: string | null; number?: number | null; entry?: string | null; locator?: string | null; matches: string[] };
type Plain = { text: string; style: string; narrative: boolean; occurrence: number; context: string; status: "matched" | "ambiguous" | "unmatched"; cites: PlainCite[] };
type PlainWork = { title: string; authors: string[]; year: number | null };
type PlainScan = { found: Plain[]; works: Record<string, PlainWork> };

const workLine = (w: PlainWork | undefined) => (w ? `${w.authors.slice(0, 2).join(", ")}${w.authors.length > 2 ? " et al." : ""}${w.year ? ` (${w.year})` : ""} · ${w.title}` : "");

function PlainText({ ctx, doc }: { ctx: Ctx; doc: number }) {
  const { workspaceId } = ctx;
  const [scan, setScan] = useState<PlainScan | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const run = async () => {
    setBusy("scan");
    setError("");
    try {
      setScan(await bridge().officeAction<PlainScan>("citations.scan", { doc, workspaceId }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  // One at a time: the chosen works replace that occurrence, then the scan runs again (the
  // occurrences after it count from the text as it now is).
  const convert = async (f: Plain, ids: string[]) => {
    setBusy(`${f.text}#${f.occurrence}`);
    setError("");
    try {
      const items = ids.map((id, i) => ({ id, ...(f.cites[i]?.locator ? { locator: f.cites[i].locator!.replace(/^(p|pp)\.?\s*/i, "") } : {}), ...(f.narrative ? { narrative: true } : {}) }));
      await bridge().officeAction("citations.cite", { doc, workspaceId, items, replace: { text: f.text, occurrence: f.occurrence } });
      await run();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  };
  const choices = (f: Plain): MenuEntry[] =>
    f.cites.length === 1 ? f.cites[0].matches.map((id) => ({ label: workLine(scan?.works[id]) || id, icon: "quote", run: () => void convert(f, [id]) })) : [];
  return (
    <div className="kx-docx-refs-rows kx-docx-refs-plain">
      <div className="kx-docx-refs-notice">
        <span>Citations typed as text, such as (Doe, 2020) or [3], matched against your library.</span>
        <button type="button" disabled={!!busy} onClick={() => void run()}>
          {busy === "scan" ? <Waiting kind="search" size={12} aria-label="Scanning" /> : <Icon name="search" size={12} />} {scan ? "Scan again" : "Scan"}
        </button>
      </div>
      {error && <p className="kx-docx-refs-empty">{error}</p>}
      {scan && (
        <ReferenceList
          label="Plain-text citations in document order"
          references={scan.found.map((f, i) => {
            const works = f.cites.flatMap((c) => (c.matches.length === 1 ? [scan.works[c.matches[0]]] : []));
            return {
              ...f,
              key: `${f.text}#${f.occurrence}`,
              number: i + 1,
              page: undefined,
              title: f.status === "matched" ? works.map((w) => w?.title || "").join("; ") : f.status === "ambiguous" ? "Several library works match" : "Not found in your library",
              byline: f.status === "matched" ? works.map(workLine).join("; ") : f.cites.map((c) => c.entry || [c.authors.join(", "), c.year].filter(Boolean).join(" ")).join("; "),
              text: f.text,
            };
          })}
          keyOf={(f) => f.key}
          isCurrent={() => false}
          empty={
            <div className="key-ref-empty">
              <Icon name="quote" />
              <strong>No plain-text citations</strong>
              <p>Every citation Key can find here is already a live one.</p>
            </div>
          }
          onSelect={() => undefined}
          aside={(f) => (
            <div className="key-ref-aside kx-docx-refs-cite">
              {busy === f.key ? (
                <Waiting size={12} aria-label="Converting" />
              ) : f.status === "matched" ? (
                <button type="button" disabled={!!busy} title="Make it a live Key citation of this work" onClick={() => void convert(f, f.cites.map((c) => c.matches[0]))}>
                  Convert
                </button>
              ) : f.status === "ambiguous" && f.cites.length === 1 ? (
                <button type="button" disabled={!!busy} aria-haspopup="menu" title="Choose the work it cites" onClick={(e) => menuAt(e.currentTarget, choices(f))}>
                  Convert <Icon name="chevronDown" size={9} />
                </button>
              ) : null}
            </div>
          )}
        />
      )}
    </div>
  );
}

// ── the document's style and the actions over all citations ──────────────
function Footer({ api, snap, onCheck }: { api: CitationsApi; snap: CitationsSnapshot; onCheck(): void }) {
  return (
    <div className="kx-docx-refs-foot">
      <label title={snap.roundTrip && snap.roundTrip.support !== "weak" ? `Saved as ${snap.roundTrip.manager}’s style too` : undefined}>
        <span>Style</span>
        <select aria-label="Citation style" value={snap.style} onChange={(e) => void api.setStyle(e.target.value)}>
          <option value="">Default style</option>
          {snap.style && !snap.styles.some((s) => s.id === snap.style) && <option value={snap.style}>{snap.style}</option>}
          {snap.styles.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
      </label>
      <div>
        <button type="button" onClick={() => void api.insertBibliography()} title="Insert the bibliography at the caret, or update it">
          <Icon name="list" size={12} /> Bibliography
        </button>
        <button type="button" disabled={snap.rendering} onClick={() => void api.refresh()} title="Format every citation and the bibliography again">
          <Icon name="sync" size={12} /> {snap.rendering ? "Refreshing…" : "Refresh"}
        </button>
        <button
          type="button"
          disabled={!snap.canCheck || snap.checking}
          onClick={() => {
            onCheck();
            void api.check();
          }}
          title="Look for retracted works, missing details and preprints with a published version"
        >
          <Icon name="warning" size={12} /> {snap.checking ? "Checking…" : snap.problems ? `Check (${snap.problems})` : "Check"}
        </button>
      </div>
    </div>
  );
}

/** The pane component the editor mounts (HostIntegration.panes). */
export function citationsPaneFor(invoke: Invoke, workspaceId: string, cards: WorkCards) {
  return function CitationsPaneHost({ editor }: { editor: EditorController; close: () => void }) {
    return <DocumentCitationsPane editor={editor} invoke={invoke} workspaceId={workspaceId} cards={cards} />;
  };
}
