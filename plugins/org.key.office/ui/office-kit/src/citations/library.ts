// The works a document cites, across managers, and whether each is in the user's library: Key
// citations of library works are; document-only works (`doc:` ids), Zotero/Mendeley/EndNote/
// Citavi/Word works are asked about (`provider.match`) by the CSL-JSON the document carries. The
// same work cited through several managers is one work (same library match, DOI, or title,
// first author and year). The user's answers to “likely” matches are kept in the document.
import type { CiteItemRef, DocCitation } from "../engine/protocol";
import type { CitationProvider, LibraryMatch } from "../host/integration";
import { cslAuthors, cslTitle, cslYear, docIdFor, isDocId, originName, workIdentity, type Origin } from "./model";
import type { CitationSession, KeyCitation } from "./session";

/** In the library for sure, likely (not confirmed), not, or no details to tell. */
export type LibStatus = "certain" | "likely" | "none" | "unknown";
/** A citation's works together. */
export type CiteStatus = "in" | "likely" | "partly" | "none" | "unknown";

export interface WorkRef {
  citationId: string;
  /** The work's place in the citation. */
  index: number;
}

export interface DocWork {
  /** Stable while the document is open: `lib:<id>`, the CSL identity, or the foreign item's id. */
  key: string;
  /** Work identity of its CSL-JSON (where Confirm / Not the same are kept). */
  identity: string | null;
  title: string;
  authors: string;
  year?: string;
  /** CSL-JSON the document carries for it, if any. */
  csl?: unknown;
  /** Its library work: cited from the library, matched for sure, confirmed or just added. */
  libraryId?: string;
  /** The document-only id Key citations cite it by. */
  docId?: string;
  origins: Origin[];
  /** "Zotero", "RefWorks"… per origin, for the badges. */
  originNames: string[];
  refs: WorkRef[];
  /** Citations that cite it. */
  count: number;
  status: LibStatus;
  /** Why (“Same DOI”, “Cited from your library”…). */
  reason: string;
  /** A likely match's candidate, for the user to compare. */
  candidate?: { id: string; label: string };
}

interface CitationEntry {
  c: KeyCitation | DocCitation;
  foreign: boolean;
}

const keyOf = (id: string) => `lib:${id}`;

export class DocLibrary {
  private matches = new Map<string, LibraryMatch>();
  /** Bumped when the library changed: answers from before are kept until fresh ones arrive. */
  private generation = 0;
  private askedAt = new Map<string, number>();
  private asking = new Set<string>();
  /** Works added from this pane during the session (the library may take a moment to say so). */
  private added = new Map<string, { id: string; inbox: boolean }>();
  /** Works sent to the Inbox: not library works until the user accepts them there. */
  private inboxed = new Set<string>();
  private listeners = new Set<() => void>();
  private computed: { works: DocWork[]; byCitation: Map<string, (DocWork | null)[]> } | null = null;
  private computedFor: unknown[] = [];

  constructor(
    private readonly session: CitationSession,
    private readonly provider: CitationProvider,
  ) {}

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  private changed() {
    this.computed = null;
    for (const l of this.listeners) l();
  }
  /** The library changed: ask again. */
  invalidate(): void {
    this.generation++;
    this.computed = null;
    void this.get();
  }

  // ── reading the document ─────────────────────────────────────────────
  /** Every work, in order of first citation, and each citation's works. */
  get(): { works: DocWork[]; byCitation: Map<string, (DocWork | null)[]> } {
    const s = this.session.state;
    const deps = [s.citations, s.foreign, s.order, s.docItems, s.links, s.missing];
    if (this.computed && deps.every((d, i) => d === this.computedFor[i])) return this.computed;
    this.computedFor = deps;
    this.computed = this.compute();
    void this.ask();
    return this.computed;
  }
  works(): DocWork[] {
    return this.get().works;
  }
  /** The works of a citation, in order (null: a work without details). */
  worksOf(citationId: string): (DocWork | null)[] {
    return this.get().byCitation.get(citationId) ?? [];
  }
  work(key: string): DocWork | undefined {
    return this.get().works.find((w) => w.key === key);
  }

  /** A citation's works together: in the library, likely, partly, not, or can't tell. */
  citationStatus(citationId: string): { status: CiteStatus; reason: string } {
    const works = this.worksOf(citationId);
    if (!works.length || works.every((w) => !w || w.status === "unknown")) return { status: "unknown", reason: "This citation carries no details to compare with your library" };
    const known = works.filter((w): w is DocWork => !!w && w.status !== "unknown");
    const n = (st: LibStatus) => known.filter((w) => w.status === st).length;
    const reasons = [...new Set(known.map((w) => w.reason))].join(" · ");
    if (n("certain") === works.length) return { status: "in", reason: reasons };
    if (n("none") + (works.length - known.length) === works.length) return { status: "none", reason: reasons || "Not in your library" };
    if (n("likely") > 0 && n("none") === 0 && known.length === works.length) return { status: "likely", reason: reasons };
    return { status: "partly", reason: `${n("certain")} of ${works.length} in your library${n("likely") ? `, ${n("likely")} likely` : ""}` };
  }

  private compute(): { works: DocWork[]; byCitation: Map<string, (DocWork | null)[]> } {
    const s = this.session.state;
    const keyCites = new Map(s.citations.map((c) => [c.id, c]));
    const foreign = new Map(s.foreign.map((c) => [c.id, c]));
    const entries: CitationEntry[] = [];
    for (const id of s.order) {
      const k = keyCites.get(id);
      if (k) entries.push({ c: k, foreign: false });
      const f = foreign.get(id);
      if (f) entries.push({ c: f, foreign: true });
    }
    const works = new Map<string, DocWork>();
    const byCitation = new Map<string, (DocWork | null)[]>();
    const missing = new Set(s.missing);
    const add = (key: string, init: () => Omit<DocWork, "key" | "origins" | "originNames" | "refs" | "count">, origin: Origin, name: string, ref: WorkRef) => {
      let w = works.get(key);
      if (!w) {
        w = { key, origins: [], originNames: [], refs: [], count: 0, ...init() };
        works.set(key, w);
      } else if (!w.csl) {
        const more = init();
        if (more.csl) Object.assign(w, { csl: more.csl, title: w.title || more.title, authors: w.authors || more.authors, year: w.year ?? more.year });
      }
      if (!w.origins.includes(origin)) {
        w.origins.push(origin);
        w.originNames.push(name);
      }
      if (!w.refs.some((r) => r.citationId === ref.citationId)) w.count++;
      w.refs.push(ref);
      return w;
    };
    for (const { c, foreign: isForeign } of entries) {
      const list: (DocWork | null)[] = [];
      const origin = isForeign ? (c as DocCitation).kind : "key";
      const label = isForeign ? originName(c as DocCitation) : "Key";
      const items: CiteItemRef[] = c.items ?? [];
      const embedded = isForeign ? ((c as DocCitation).embedded ?? []) : [];
      items.forEach((item, index) => {
        const ref = { citationId: c.id, index };
        if (!isForeign && !isDocId(item.id)) {
          const gone = missing.has(item.id);
          list.push(
            add(keyOf(item.id), () => ({ identity: null, title: "", authors: "", libraryId: item.id, status: gone ? "none" : "certain", reason: gone ? "No longer in your library" : "Cited from your library" }), origin, label, ref),
          );
          return;
        }
        const csl = isForeign ? withSource(embedded[index], item.id) : this.session.docItem(item.id);
        if (!csl) {
          list.push(isForeign ? add(`item:${origin}:${item.id}`, () => ({ identity: null, title: "", authors: "", status: "unknown", reason: "No details to compare with your library" }), origin, label, ref) : null);
          return;
        }
        const identity = workIdentity(csl);
        const resolved = this.resolve(identity);
        const key = resolved.libraryId && resolved.status === "certain" ? keyOf(resolved.libraryId) : (identity ?? `item:${origin}:${item.id}`);
        const w = add(
          key,
          () => ({
            identity,
            title: cslTitle(csl),
            authors: cslAuthors(csl),
            year: cslYear(csl),
            csl,
            ...resolved,
          }),
          origin,
          label,
          ref,
        );
        if (isDocId(item.id)) w.docId = item.id;
        if (!w.identity && identity) w.identity = identity;
        list.push(w);
      });
      byCitation.set(c.id, list);
    }
    // Library works cited by Key citations get their labels from `describe` (the controller's).
    return { works: [...works.values()], byCitation };
  }

  /** What is known about a work the document carries. */
  private resolve(identity: string | null): Pick<DocWork, "status" | "reason" | "libraryId" | "candidate"> {
    const links = this.session.state.links;
    const added = identity ? this.added.get(identity) : undefined;
    if (added) return { status: "certain", reason: added.inbox ? "Added to your Inbox" : "Added to your library", libraryId: added.id };
    const link = identity ? links[identity] : undefined;
    const m = identity ? this.matches.get(identity) : undefined;
    if (link?.same) return { status: "certain", reason: "You confirmed it’s in your library", libraryId: link.id };
    if (identity && this.inboxed.has(identity) && m?.status !== "certain") return { status: "none", reason: "In your Inbox, waiting for review (its citations can use it once you accept it)" };
    if (!m) return { status: "unknown", reason: this.provider.match ? "Checking your library…" : "Your library can’t be searched here" };
    if (m.status === "certain") return { status: "certain", reason: m.reason ?? "In your library", libraryId: m.id };
    if (m.status === "likely" && m.id) {
      if (link && !link.same && link.id === m.id) return { status: "none", reason: "You said the likely match is a different work" };
      return { status: "likely", reason: m.reason ?? "Title, author and year agree", candidate: { id: m.id, label: m.label ?? m.id } };
    }
    return { status: "none", reason: m.reason ?? "Not in your library" };
  }

  /** Asks the library about works not asked about yet (one call). */
  private async ask(): Promise<void> {
    if (!this.provider.match) return;
    const want = new Map<string, unknown>();
    for (const w of this.computed?.works ?? []) {
      if (!w.identity || !w.csl || this.asking.has(w.identity)) continue;
      if (this.matches.has(w.identity) && (this.askedAt.get(w.identity) ?? 0) >= this.generation) continue;
      want.set(w.identity, w.csl);
    }
    if (!want.size) return;
    const keys = [...want.keys()];
    const gen = this.generation;
    for (const k of keys) this.asking.add(k);
    let found: LibraryMatch[] = [];
    try {
      found = await this.provider.match([...want.values()]);
    } catch (error) {
      console.warn("[key-docx] citation library match failed:", error);
      found = [];
    }
    keys.forEach((k, i) => {
      this.asking.delete(k);
      this.matches.set(k, found[i] ?? { status: "none" });
      this.askedAt.set(k, gen);
    });
    this.changed();
  }

  // ── acting ───────────────────────────────────────────────────────────
  /** Adds works (their CSL-JSON) to the library or the Inbox; no citation changes. Works sent to
   *  the Inbox stay document-only until accepted (the library then matches them for sure and the
   *  pane offers to link their citations). */
  async addToLibrary(works: DocWork[], to: "library" | "inbox"): Promise<number> {
    const todo = works.filter((w) => w.csl && w.status !== "certain");
    if (!todo.length || !this.provider.addWorks) return 0;
    const ids = await this.provider.addWorks(
      todo.map((w) => w.csl),
      { to },
    );
    let n = 0;
    todo.forEach((w, i) => {
      const id = ids[i];
      if (!w.identity) return;
      if (!id) {
        // The Inbox answers null: the work isn't in the library until it is accepted there.
        if (to === "inbox") {
          this.inboxed.add(w.identity);
          n++;
        }
        return;
      }
      this.added.set(w.identity, { id, inbox: to === "inbox" });
      this.matches.set(w.identity, { status: "certain", id, reason: to === "inbox" ? "Added to your Inbox" : "Added to your library" });
      this.askedAt.set(w.identity, this.generation);
      n++;
    });
    this.changed();
    return n;
  }

  /** Confirm (same) or reject a likely match; kept in the document. */
  async decide(work: DocWork, same: boolean): Promise<void> {
    if (!work.identity || !work.candidate) return;
    await this.session.setLink(work.identity, { id: work.candidate.id, same });
    this.changed();
  }
  async undecide(work: DocWork): Promise<void> {
    if (!work.identity) return;
    await this.session.setLink(work.identity, null);
    this.changed();
  }

  /** Turns other managers' citations into Key citations. `keep`: works not in the library become
   *  document-only works; otherwise they are added (to the library or Inbox) first. Works in the
   *  library for sure (or confirmed) are cited from it either way. Citations with a work that has
   *  no details stay as they are. */
  async convert(citationIds: string[], mode: "keep" | "library" | "inbox"): Promise<{ converted: number; kept: number; added: number }> {
    const { byCitation } = this.get();
    const foreign = this.session.state.foreign.filter((c) => citationIds.includes(c.id));
    let added = 0;
    if (mode !== "keep") {
      const toAdd = new Map<string, DocWork>();
      for (const c of foreign) for (const w of byCitation.get(c.id) ?? []) if (w && w.csl && w.status !== "certain") toAdd.set(w.key, w);
      added = await this.addToLibrary([...toAdd.values()], mode);
    }
    const fresh = this.compute().byCitation;
    const docItems = new Map<string, unknown>();
    const conversions: { id: string; items: CiteItemRef[] }[] = [];
    for (const c of foreign) {
      const resolved = this.resolveWith(c, fresh.get(c.id) ?? []);
      for (const d of resolved.docItems) docItems.set((d as { id: string }).id, d);
      conversions.push({ id: c.id, items: resolved.complete ? resolved.items : [] });
    }
    const r = await this.session.convertResolved(conversions, [...docItems.values()]);
    return { ...r, added };
  }

  /** Another manager's citation as Key would cite it, without changing it: each work from the
   *  library when it is there for sure (or confirmed), else as a document-only work from the
   *  citation's own details. `complete`: every work could be resolved. */
  resolveForeign(citationId: string): { items: CiteItemRef[]; docItems: unknown[]; complete: boolean } | null {
    const c = this.session.state.foreign.find((f) => f.id === citationId);
    return c ? this.resolveWith(c, this.get().byCitation.get(c.id) ?? []) : null;
  }
  private resolveWith(c: DocCitation, works: (DocWork | null | undefined)[]): { items: CiteItemRef[]; docItems: unknown[]; complete: boolean } {
    const items: CiteItemRef[] = [];
    const docItems: unknown[] = [];
    let complete = works.length > 0;
    (c.items ?? []).forEach((item, j) => {
      const w = works[j];
      const { id: _foreign, ...rest } = item;
      if (w?.libraryId && w.status === "certain") items.push({ ...rest, id: w.libraryId });
      else if (w?.csl) {
        const id = docIdFor(w.csl);
        docItems.push({ ...(w.csl as object), id });
        items.push({ ...rest, id });
      } else complete = false;
    });
    return { items, docItems, complete };
  }

  /** Key citations of document-only works that are in the library now: cite the library work. */
  linkable(): { citations: number; works: number } {
    const works = this.works().filter((w) => w.docId && w.libraryId && w.status === "certain");
    const citations = new Set(works.flatMap((w) => w.refs.map((r) => r.citationId)).filter((id) => this.session.state.citations.some((c) => c.id === id)));
    return { citations: citations.size, works: works.length };
  }
  async linkToLibrary(): Promise<number> {
    const swap = new Map<string, string>();
    for (const w of this.works()) if (w.docId && w.libraryId && w.status === "certain") swap.set(w.docId, w.libraryId);
    if (!swap.size) return 0;
    const changes = this.session.state.citations
      .filter((c) => c.items.some((i) => swap.has(i.id)))
      .map((c) => ({ id: c.id, items: c.items.map((i) => (swap.has(i.id) ? { ...i, id: swap.get(i.id)! } : i)) }));
    await this.session.editMany(changes);
    return changes.length;
  }
}


/** A foreign work's CSL-JSON with where its manager keeps it (a Zotero item's URI), so the
 *  library can match a work it synced from there for sure. */
function withSource(csl: unknown, itemId: string): unknown {
  if (!csl || typeof csl !== "object") return csl;
  if (!/^https?:\/\//.test(itemId)) return csl;
  const c = csl as { uris?: unknown; uri?: unknown };
  if (Array.isArray(c.uris) || c.uri) return csl;
  return { ...c, uris: [itemId] };
}
