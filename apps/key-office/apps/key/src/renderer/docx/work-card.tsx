// The card over a document's cited works: the PDF reader's citation card (WorkCardView, in the
// shell's floating card), opened by the editor over a citation (`CitationProvider.showWork`) or
// by the Citations pane over a row. A work in the library shows In library (its page) and Open
// (the source at the cited page); the others the readers' Add to library (the collection
// chooser) and Add to Inbox. Details grows it in place: abstract, identifiers, where the
// document cites it.
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { CitationsApi, WorkCardHandle, WorkCardRequest, WorkInfo } from "@key/docx-ui";
import { WorkCardView, type WorkCardState } from "@key-reader/pdfjs/CitationCard";
import { AddToLibraryButton, LibraryWorks, workKey, type CitedWork, type LibraryMatch } from "@key-reader/pdfjs/library-works";
import { Icon } from "../icons";
import { bridge, type Invoke } from "../library-api";
import { FloatingWorkCard } from "../floating-work-card";
import { webResultOf } from "../reader-library-works";
import { useWorkMetadata } from "./work-details";

// ── which card shows ─────────────────────────────────────────────────────
/** A card the Citations pane opens beside a row: before the pane or after it. */
export type CardRequest = WorkCardRequest & { placement?: "before" | "after" };

export interface ShownCard {
  id: number;
  request: CardRequest;
  anchor: DOMRect;
}

/** The one card a document tab shows (the editor's hover card, or one pinned). */
export class WorkCards {
  private shown: ShownCard | null = null;
  private listeners = new Set<() => void>();
  private next = 0;
  /** Pinned by the user (Details): a hover elsewhere doesn't take its place. */
  private held = false;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  get = () => this.shown;
  private set(shown: ShownCard | null) {
    this.shown = shown;
    for (const l of this.listeners) l();
  }

  show = (request: CardRequest): WorkCardHandle | void => {
    if (request.mode === "hover" && this.held && this.shown) return;
    const id = ++this.next;
    this.held = request.mode === "pinned";
    this.set({ id, request, anchor: request.anchor });
    return {
      move: (anchor) => this.shown?.id === id && this.set({ ...this.shown, anchor }),
      close: () => {
        // The editor's hover ended; a card the user pinned stays.
        if (this.shown?.id !== id || (this.held && request.mode === "hover")) return;
        this.held = false;
        this.set(null);
      },
    };
  };
  /** The user pinned it (Details). */
  hold(id: number) {
    if (this.shown?.id === id) this.held = true;
  }
  /** Closed by the user, or the document went. */
  close(id?: number) {
    const shown = this.shown;
    if (!shown || (id !== undefined && shown.id !== id)) return;
    this.held = false;
    this.set(null);
    shown.request.onClose?.();
  }
}

// ── the document's works and the library, as the readers' Add to library knows them ──
/** The work as the readers' library actions take it. */
export function citedOf(work: WorkInfo): CitedWork | undefined {
  if (!work.title.trim()) return undefined;
  return { title: work.title, doi: work.doi, authors: work.authorList.length ? work.authorList : work.authors ? [work.authors] : [], year: work.year, venue: work.container, url: work.url };
}

const libraries = new WeakMap<CitationsApi, { works: LibraryWorks; keys: Map<string, string> }>();

/** Add to library / Add to Inbox for a document's works: through the editor's citations (so the
 *  pane, the card and the document agree), which asks Key to add the work's CSL-JSON (the
 *  collection chooser first) or keep it in the Inbox. */
export function documentLibraryWorks(api: CitationsApi, invoke: Invoke, workspaceId: string): { works: LibraryWorks; register(work: WorkInfo): CitedWork | undefined } {
  let entry = libraries.get(api);
  if (!entry) {
    const keys = new Map<string, string>();
    const infoOf = (cited: CitedWork) => {
      const key = keys.get(workKey(cited));
      return key ? api.work(key) : undefined;
    };
    /** Waits (a little) for the library's answer about works it is still asked about. */
    const settled = (keyList: string[]) =>
      new Promise<void>((resolve) => {
        const done = () => keyList.every((k) => api.work(k)?.status !== "unknown");
        if (done()) return resolve();
        const off = api.subscribe(() => done() && (off(), clearTimeout(timer), resolve()));
        const timer = setTimeout(() => (off(), resolve()), 4000);
      });
    const works = new LibraryWorks({
      match: async (list) => {
        const infos = list.map((w) => ({ key: w.key, info: infoOf(w) }));
        await settled(infos.flatMap((x) => (x.info ? [x.info.key] : [])));
        const out: Record<string, LibraryMatch> = {};
        for (const { key, info } of infos) {
          const now = info && api.work(info.key);
          if (now?.status === "certain" && now.libraryId) out[key] = { sourceId: now.libraryId, certain: true };
          else if (now?.status === "likely" && now.candidate) out[key] = { sourceId: now.candidate.id, certain: false };
        }
        return out;
      },
      add: async (cited) => {
        const info = infoOf(cited);
        if (!info) throw Error("This work isn’t in the document any more");
        const [id] = await api.addWorks([info.key], "library");
        if (id) return { sourceId: id };
        // Cancelled in the collection chooser, or nothing was added.
        return api.work(info.key)?.status === "certain" ? { sourceId: api.work(info.key)!.libraryId! } : null;
      },
      open: (sourceId) => void bridge().tabAction("open-source-page", { workspaceId, sourceId }),
      saveToInbox: async (cited) => {
        const info = infoOf(cited);
        if (!info) throw Error("This work isn’t in the document any more");
        const [id] = await api.addWorks([info.key], "inbox");
        return id ? "library" : "inbox";
      },
      inInbox: async (list) => {
        const states = await invoke<{ state: string }[]>("inbox_state", { works: list.map((w) => ({ ...webResultOf(w), landingUrl: w.url ?? null })) }, workspaceId).catch(() => []);
        return list.filter((_, i) => states[i]?.state === "inbox").map((w) => w.key);
      },
    });
    entry = { works, keys };
    libraries.set(api, entry);
  }
  const { works, keys } = entry;
  return {
    works,
    register: (work) => {
      const cited = citedOf(work);
      if (cited) keys.set(workKey(cited), work.key);
      return cited;
    },
  };
}

// ── the card ─────────────────────────────────────────────────────────────
/** "Doe 2020" for a work's chip. */
const chipOf = (w: WorkInfo | undefined, i: number) => {
  const surname = w ? (w.authorList[0]?.trim().split(/\s+/).at(-1) ?? w.authors.split(/\s+/)[0]) : "";
  return (w && ([surname, w.year].filter(Boolean).join(" ") || w.title.slice(0, 24))) || `Work ${i + 1}`;
};

export function useCards(cards: WorkCards) {
  return useSyncExternalStore(cards.subscribe, cards.get);
}

/** The card a document tab shows, if any. */
export function DocumentWorkCard({ cards, invoke, workspaceId }: { cards: WorkCards; invoke: Invoke; workspaceId: string }) {
  const shown = useCards(cards);
  if (!shown) return null;
  return <WorkCard key={shown.id} shown={shown} cards={cards} invoke={invoke} workspaceId={workspaceId} />;
}

function useSnapshot(api: CitationsApi) {
  return useSyncExternalStore(api.subscribe, api.snapshot);
}

function WorkCard({ shown, cards, invoke, workspaceId }: { shown: ShownCard; cards: WorkCards; invoke: Invoke; workspaceId: string }) {
  const { request, anchor } = shown;
  const api = request.citations;
  const snap = useSnapshot(api);
  const citation = request.citationId ? snap.citations.find((c) => c.id === request.citationId) : undefined;
  const keys = citation ? citation.works : request.workKey ? [request.workKey] : [];
  const works = keys.map((k) => (k ? snap.works.find((w) => w.key === k) : undefined));
  const [active, setActive] = useState(() => Math.min(Math.max(0, request.index ?? 0), Math.max(0, works.length - 1)));
  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(request.mode === "pinned");
  const work = works[active];
  const { metadata, lookup, retry } = useWorkMetadata(invoke, workspaceId, work);
  const library = useMemo(() => documentLibraryWorks(api, invoke, workspaceId), [api, invoke, workspaceId]);
  const cited = work ? library.register(work) : undefined;
  const inLibrary = work?.status === "certain" ? work.libraryId : undefined;
  const state: WorkCardState = !work ? "missing" : lookup.status === "loading" && !metadata?.abstractText && !work.title ? "loading" : lookup.status === "unavailable" && !work.title ? "unavailable" : "ready";
  const close = () => cards.close(shown.id);
  const pin = () => {
    cards.hold(shown.id);
    setPinned(true);
  };
  const foreign = citation?.foreign;
  const kicker = citation ? `${citation.originName === "Key" ? "" : `${citation.originName} · `}${citation.text}` : work ? `Reference ${work.number}` : "";
  const facts: Array<[string, ReactNode]> = [];
  if (work) {
    facts.push(["In this document", `Cited ${work.count === 1 ? "once" : `${work.count} times`}${work.originNames.some((n) => n !== "Key") ? ` · through ${work.originNames.join(" and ")}` : ""}`]);
    facts.push(["Library", work.reason]);
    if (work.flag) facts.push(["Check", work.flag]);
  }
  return (
    <FloatingWorkCard
      anchor={() => anchor}
      placement={request.placement}
      pinned={pinned}
      expanded={expanded}
      label={works.length > 1 ? `${works.length} cited works` : "Cited work"}
      className="kx-docx-work-card"
      onClose={close}
      onPointerEnter={() => request.onPointer?.(true)}
      onPointerLeave={() => !pinned && request.onPointer?.(false)}
    >
      <WorkCardView
        tabs={works.length > 1 ? works.map((w, i) => ({ id: String(i), label: chipOf(w, i) })) : undefined}
        active={String(active)}
        onSelect={(id) => setActive(Number(id))}
        kicker={kicker}
        uiId={`docx-${shown.id}`}
        state={state}
        metadata={work ? metadata : undefined}
        title={metadata?.title ?? "A work without details"}
        printed={work?.inText.join(" · ")}
        printedLabel="As cited here"
        facts={facts}
        expanded={expanded}
        onExpand={() => {
          setExpanded(true);
          pin();
        }}
        onCollapse={() => setExpanded(false)}
        onClose={pinned ? close : undefined}
        onRetry={retry}
        library={work && <AddToLibraryButton works={cited ? library.works : undefined} work={cited} knownSourceId={inLibrary} />}
        trailing={
          work && (
            <>
              {inLibrary && (
                <button type="button" className="pdfjs-cite-action" title="Open the source in a tab, at the cited page" onClick={() => (close(), api.openWork(work.key))}>
                  <Icon name="external" size={12} />
                  Open
                </button>
              )}
              {foreign && citation ? (
                <button type="button" className="pdfjs-cite-action" title="Make it a Key citation" onClick={() => (close(), void api.showCitation(citation.id))}>
                  Convert…
                </button>
              ) : (
                <button
                  type="button"
                  className="pdfjs-cite-action"
                  title={work.count > 1 ? "Show its citations in the document (again for the next)" : "Show its citation in the document"}
                  onClick={() => api.focusWork(work.key)}
                >
                  {work.count > 1 ? `×${work.count}` : "In text"}
                  <Icon name="chevronRight" size={11} />
                </button>
              )}
            </>
          )
        }
        missing={
          work ? undefined : (
            <div className="pdfjs-cite-copy">
              <h2>{foreign ? `${citation?.originName ?? "Another manager’s"} citation` : "A work without details"}</h2>
              <p className="pdfjs-cite-byline">{foreign ? "It carries no details of its works. It stays as it was written." : "The document doesn’t say which work this is."}</p>
            </div>
          )
        }
      />
    </FloatingWorkCard>
  );
}
