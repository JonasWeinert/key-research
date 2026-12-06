// One document's citations: the refresh pipeline (list → one batched format → one rewrite), the
// document's style and language, the bibliography, the reference check and conversion of other
// managers' citations. Works against a CitationTarget, so nothing here is DOCX-specific.
// Like notes (note-editor/citations.ts): every citation and the reference list are rendered in
// one call, so numbering, ibid and disambiguation hold across the document, and again whenever
// the citations, their order or the style change; the reference checker runs after each render.
import type { BibliographyUpdate, CiteItemRef, DocCitation, RoundTripInfo } from "../engine/protocol";
import type { CitationFormatResult, CitationProvider } from "../host/integration";
import type { CitationData, CitationFormat, CitationTarget, CitationUpdate, NotePlacement } from "./model";
import { citedIds, cslId, isDocId, itemsOf, PLACEHOLDER, sameText } from "./model";

export interface CiteIssue {
  id: string;
  severity: "info" | "warning" | "error";
  message: string;
  /** Document citations that cite the work. */
  citations: string[];
}
export interface StyleInfo {
  id: string;
  title: string;
  class: "in-text" | "note";
}
export interface KeyCitation {
  id: string;
  items: CiteItemRef[];
  noteIndex: number;
  text: string;
  href?: string;
  where: DocCitation["where"];
  rects?: DocCitation["rects"];
  before?: string;
  after?: string;
  /** Decks: its slide, and whether it is in the slide's notes. */
  slide?: number;
  notes?: boolean;
  /** One link per work: the group its links carry, and whether they need rewriting. */
  group?: string;
  repair?: boolean;
}

export interface CitationState {
  /** Key citations in document order (as of the last listing). */
  citations: KeyCitation[];
  /** Other managers' citations, kept as they are until converted. */
  foreign: DocCitation[];
  /** Every citation's id (Key's and others'), in document order. */
  order: string[];
  style: string;
  locale?: string;
  styles: StyleInfo[];
  locales: { code: string; name: string }[];
  bibliography?: BibliographyUpdate;
  issues?: CiteIssue[];
  checking: boolean;
  rendering: boolean;
  /** The last render failed (Key's citation engine unavailable). */
  failed?: string;
  missing: string[];
  /** Data read from the document (style, CSL-JSON) — false until `open` finished. */
  ready: boolean;
  /** CSL-JSON the document carries (its document-only works among them). */
  docItems: unknown[];
  /** Confirm / Not the same answers for likely library matches, by work identity. */
  links: NonNullable<CitationData["links"]>;
  /** The document came with another manager's citations and saves them back in its format. */
  roundTrip?: RoundTripInfo;
}

/** Key's styles Word renders (a Word document's citations keep only these). */
export const WORD_STYLES = ["apa", "chicago-author-date", "harvard-anglia-ruskin-university", "ieee", "modern-language-association", "iso690-author-date-en", "iso690-numeric-en"];

/** The styles a document can take: a Word document's are the ones Word has. */
export function stylesFor(styles: StyleInfo[], roundTrip?: RoundTripInfo): StyleInfo[] {
  if (roundTrip?.format !== "word") return styles;
  const word = styles.filter((s) => WORD_STYLES.includes(s.id));
  return word.length ? word : styles;
}

export interface SessionOptions {
  /** Debounce timer (tests pass a synchronous one). */
  setTimer?: (run: () => void, ms: number) => () => void;
  notify?: (message: string, kind?: "info" | "warning" | "error") => void;
}

const defaultTimer = (run: () => void, ms: number) => {
  const t = setTimeout(run, ms);
  return () => clearTimeout(t);
};

/** A short stable fingerprint (FNV-1a) of what was last written. */
export function fingerprint(value: unknown): string {
  const text = JSON.stringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export class CitationSession {
  private current: CitationState;
  private listeners = new Set<() => void>();
  private data: CitationData = {};
  private lastRenderKey = "";
  private lastWritten?: string;
  private running: Promise<void> | null = null;
  private again: boolean | null = null;
  private cancelTimer: (() => void) | null = null;
  private disposed = false;
  private readonly setTimer: NonNullable<SessionOptions["setTimer"]>;

  constructor(
    readonly target: CitationTarget,
    readonly provider: CitationProvider,
    private readonly options: SessionOptions = {},
  ) {
    this.setTimer = options.setTimer ?? defaultTimer;
    this.current = { citations: [], foreign: [], order: [], style: provider.defaultStyle(), styles: [], locales: [], checking: false, rendering: false, missing: [], ready: false, docItems: [], links: {} };
  }

  // ── state ────────────────────────────────────────────────────────────
  get state(): CitationState {
    return this.current;
  }
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private publish(patch: Partial<CitationState>) {
    this.current = { ...this.current, ...patch };
    for (const l of this.listeners) l();
  }
  /** "" is the style chosen in Key's Settings. */
  styleClass(style = this.current.style): "in-text" | "note" {
    const id = style || this.provider.defaultStyle();
    return this.current.styles.find((s) => s.id === id)?.class ?? "in-text";
  }

  // ── lifecycle ────────────────────────────────────────────────────────
  /** Reads the document's style, language and works, then renders (rewriting only what differs). */
  async open(): Promise<void> {
    const [data, styles, locales] = await Promise.all([
      this.target.getData().catch(() => null),
      this.provider.styles().catch(() => [] as StyleInfo[]),
      this.provider.locales?.().catch(() => []) ?? Promise.resolve([]),
    ]);
    if (this.disposed) return;
    const { roundTrip, ...stored } = data ?? {};
    this.data = stored;
    this.lastWritten = this.data.rendered;
    // A round-trip document formats in its own style: the very one when Key has it installed.
    const own = roundTrip?.styleId && styles.some((s) => s.id === roundTrip.styleId) ? roundTrip.styleId : undefined;
    const style = own ?? (this.data.style || this.provider.defaultStyle());
    this.publish({ style, locale: this.data.locale, styles: stylesFor(styles, roundTrip), locales, ready: true, docItems: this.data.items ?? [], links: this.data.links ?? {}, roundTrip });
    await this.refresh(true);
  }
  dispose(): void {
    this.disposed = true;
    this.cancelTimer?.();
    this.listeners.clear();
  }

  /** Renders again after `delay` ms; `force` even when nothing seems to have changed. A render
   *  already due sooner stays (a typing pause doesn't put off the render an edit asked for). */
  schedule(force: boolean, delay: number): void {
    if (this.disposed) return;
    const due = Date.now() + delay;
    if (this.cancelTimer && this.pending && this.pending.due <= due) {
      this.pending.force ||= force;
      return;
    }
    force ||= !!this.pending?.force;
    this.cancelTimer?.();
    this.pending = { due, force };
    this.cancelTimer = this.setTimer(() => {
      const run = this.pending?.force ?? force;
      this.cancelTimer = null;
      this.pending = null;
      void this.refresh(run);
    }, delay);
  }
  private pending: { due: number; force: boolean } | null = null;
  /** The document changed (any patch): render after a typing pause. */
  documentChanged(): void {
    if (this.current.ready) this.schedule(false, 1200);
  }

  // ── the pipeline ─────────────────────────────────────────────────────
  /** One pass at a time; a call during a pass runs once more after it. */
  refresh(force = false): Promise<void> {
    if (this.running) {
      this.again = (this.again ?? false) || force;
      return this.running;
    }
    this.running = (async () => {
      try {
        await this.pass(force);
      } finally {
        this.running = null;
      }
      const next = this.again;
      this.again = null;
      if (next !== null && !this.disposed) await this.refresh(next);
    })();
    return this.running;
  }

  private async listAll(): Promise<{ key: KeyCitation[]; foreign: DocCitation[]; order: string[] }> {
    const list = await this.target.list();
    const key: KeyCitation[] = [];
    const foreign: DocCitation[] = [];
    const order: string[] = [];
    for (const c of list) {
      if (c.kind !== "key") {
        foreign.push(c);
        order.push(c.id);
        continue;
      }
      const items = itemsOf(c, (h) => this.provider.parse(h));
      if (!items.length) continue;
      key.push({ id: c.id, items, noteIndex: c.noteIndex, text: c.text, href: c.href, where: c.where, rects: c.rects, before: c.before, after: c.after, ...(c.slide !== undefined ? { slide: c.slide } : {}), ...(c.notes ? { notes: true } : {}), ...(c.group ? { group: c.group } : {}), ...(c.repair ? { repair: true } : {}) });
      order.push(c.id);
    }
    return { key, foreign, order };
  }

  /** Lists the citations again (where they are now) without formatting: after edits elsewhere
   *  moved them. */
  async relist(): Promise<void> {
    if (this.disposed || this.running) return;
    const { key, foreign, order } = await this.listAll().catch(() => ({ key: null, foreign: [], order: [] }));
    if (key && !this.disposed) this.publish({ citations: key, foreign, order });
  }

  private renderKey(key: KeyCitation[]) {
    return JSON.stringify([key.map((c) => [c.items, c.noteIndex]), this.current.style, this.current.locale ?? null]);
  }

  private async pass(force: boolean): Promise<void> {
    if (this.disposed) return;
    const rev = this.target.revision();
    let { key, foreign, order } = await this.listAll();
    this.publish({ citations: key, foreign, order });
    const renderKey = this.renderKey(key);
    if (!force && renderKey === this.lastRenderKey) return this.clearMerge();
    if (!key.length) {
      this.lastRenderKey = renderKey;
      const empty: BibliographyUpdate = { entries: [], hangingIndent: this.current.bibliography?.hangingIndent ?? true };
      // Citations all removed: the reference list empties too.
      if (this.current.bibliography?.entries.length) await this.target.apply([], empty);
      this.publish({ bibliography: empty, issues: [], failed: undefined, missing: [] });
      return;
    }
    this.publish({ rendering: true });
    let out: CitationFormatResult;
    try {
      out = await this.provider.format(
        key.map((c) => ({ items: c.items, noteIndex: c.noteIndex, ...(c.group ? { group: c.group } : {}) })),
        { style: this.current.style, locale: this.current.locale, bibliography: true, items: this.data.items },
      );
    } catch (error) {
      this.publish({ rendering: false, failed: String((error as Error)?.message ?? error) });
      return;
    }
    if (this.disposed) return;
    // The document changed while Key formatted: still valid if the citations are the same.
    if (this.target.revision() !== rev) {
      ({ key, foreign, order } = await this.listAll());
      if (this.renderKey(key) !== renderKey) {
        this.publish({ rendering: false });
        this.schedule(true, 30);
        return;
      }
    }
    const updates: CitationUpdate[] = [];
    key.forEach((c, i) => {
      const text = out.citations[i]?.text?.trim();
      // One link per work (Rust cuts the pieces); the first's address stands for the citation.
      const pieces = out.citations[i]?.pieces?.length ? out.citations[i].pieces : undefined;
      const href = pieces?.find((p) => p.href)?.href ?? out.citations[i]?.href;
      if (text && (!sameText(text, c.text) || c.repair || (href && href !== c.href))) updates.push({ id: c.id, text, ...(href ? { href } : {}), ...(pieces ? { pieces } : {}) });
    });
    const bibliography = out.bibliography ? { entries: out.bibliography.entries, hangingIndent: out.bibliography.hangingIndent } : undefined;
    const written = fingerprint([renderKey, out.citations.map((c) => c.text), bibliography ?? null]);
    // Nothing new since the last write (this session's, or the one stored in the document).
    const bibChanged = !!bibliography && written !== this.lastWritten;
    if (updates.length || bibChanged) await this.target.apply(updates, bibChanged ? bibliography : undefined);
    else this.clearMerge();
    this.lastWritten = written;
    this.lastRenderKey = renderKey;
    this.publish({
      rendering: false,
      failed: undefined,
      bibliography,
      missing: out.missing ?? [],
      citations: key.map((c) => {
        const u = updates.find((u) => u.id === c.id);
        return u ? { ...c, text: u.text, ...(u.href ? { href: u.href } : {}), repair: false } : c;
      }),
      foreign,
      order,
    });
    await this.storeData(citedIds(key), written);
    if (this.provider.check) void this.check();
  }

  /** Keeps the style, language and CSL-JSON of the cited works in the document. */
  private async storeData(ids: string[], rendered: string) {
    const knownNow = () => {
      const known = new Map<string, unknown>();
      for (const item of this.data.items ?? []) {
        const id = cslId(item);
        if (id) known.set(id, item);
      }
      return known;
    };
    let known = knownNow();
    const missingIds = ids.filter((id) => !known.has(id));
    const sameIds = ids.length === known.size && !missingIds.length;
    let fresh: unknown[] | null = null;
    if (!sameIds || !this.data.items) {
      // Library works win; works the library doesn't have keep what the document carried.
      fresh = await this.provider.cslJson(ids.filter((id) => !isDocId(id))).catch(() => [] as unknown[]);
    }
    // What the document holds now (the await may have let document-only works in).
    known = knownNow();
    const next: CitationData = { ...this.data, style: this.current.style, locale: this.current.locale, rendered };
    if (fresh) {
      for (const item of fresh) {
        const id = cslId(item);
        if (id) known.set(id, item);
      }
      const items: unknown[] = ids.map((id) => known.get(id)).filter((x) => x !== undefined);
      // Document-only works stay even when no citation cites them now (an undo may bring one back).
      for (const [id, item] of known) if (isDocId(id) && !ids.includes(id)) items.push(item);
      next.items = items;
    }
    if (JSON.stringify(next) === JSON.stringify(this.data)) return;
    await this.writeData(next);
  }
  private async writeData(next: CitationData): Promise<void> {
    this.data = next;
    this.publish({ docItems: next.items ?? [], links: next.links ?? {} });
    await this.target.setData(next).catch(() => undefined);
  }

  // ── works the document carries ───────────────────────────────────────
  /** CSL-JSON the document carries for a work (a document-only work's only record). */
  docItem(id: string): unknown | undefined {
    return (this.data.items ?? []).find((i) => cslId(i) === id);
  }
  /** Keeps these works' CSL-JSON in the document (document-only works), by their ids. */
  async addDocItems(items: unknown[]): Promise<void> {
    const list = [...(this.data.items ?? [])];
    let changed = false;
    for (const item of items) {
      const id = cslId(item);
      if (!id) continue;
      const at = list.findIndex((x) => cslId(x) === id);
      if (at >= 0) continue;
      list.push(item);
      changed = true;
    }
    if (changed) await this.writeData({ ...this.data, items: list });
  }
  /** Remembers the user's answer to a likely match (null forgets it). */
  async setLink(identity: string, link: { id: string; same: boolean } | null): Promise<void> {
    const links = { ...(this.data.links ?? {}) };
    if (link) links[identity] = link;
    else delete links[identity];
    await this.writeData({ ...this.data, links });
  }

  // ── editing ──────────────────────────────────────────────────────────
  /** A new citation at the selection (in a new footnote for note styles). */
  async insert(items: CiteItemRef[]): Promise<string | null> {
    if (!items.length) return null;
    const note: NotePlacement = this.styleClass() === "note" ? 1 : 0;
    const rev = this.target.revision();
    const href = await this.provider.href(items, this.data.items);
    if (this.disposed || this.target.revision() !== rev) return null;
    const id = await this.target.insert(href, PLACEHOLDER, note);
    this.mergeNext();
    this.schedule(true, 30);
    return id;
  }
  /** Changes the works, locators, prefixes… of a citation (`merge`: the same undo step as the
   *  previous change, e.g. typing a page number in the citation bubble). */
  async edit(id: string, items: CiteItemRef[], options: { merge?: boolean } = {}): Promise<void> {
    if (!items.length) return this.remove(id, options);
    await this.editMany([{ id, items }], options);
  }
  /** Changes several citations in one undo step; ones left without works are removed. */
  async editMany(changes: { id: string; items: CiteItemRef[] }[], options: { merge?: boolean } = {}): Promise<void> {
    const keep = changes.filter((c) => c.items.length);
    const drop = changes.filter((c) => !c.items.length);
    let merge = !!options.merge;
    if (keep.length) {
      const rev = this.target.revision();
      const updates = await Promise.all(keep.map(async ({ id, items }) => ({ id, text: this.current.citations.find((c) => c.id === id)?.text || PLACEHOLDER, href: await this.provider.href(items, this.data.items) })));
      if (this.disposed || this.target.revision() !== rev) { this.schedule(true, 30); return; }
      await this.target.apply(updates, undefined, { merge });
      merge = true;
      // What the bubble and the pane show until the next listing.
      this.publish({ citations: this.current.citations.map((c) => (keep.find((k) => k.id === c.id) ? { ...c, items: keep.find((k) => k.id === c.id)!.items, href: updates.find((u) => u.id === c.id)!.href } : c)) });
    }
    for (const { id } of drop) {
      await this.target.remove(id, { merge });
      merge = true;
    }
    this.mergeNext();
    this.schedule(true, 30);
  }
  async remove(id: string, options: { merge?: boolean } = {}): Promise<void> {
    await this.target.remove(id, options);
    this.publish({ citations: this.current.citations.filter((c) => c.id !== id), order: this.current.order.filter((o) => o !== id) });
    this.mergeNext();
    this.schedule(true, 30);
  }
  private mergeNext() {
    const t = this.target as { mergeNextApply?: boolean };
    if ("mergeNextApply" in t) t.mergeNextApply = true;
  }
  /** A render that wrote nothing: the next write is a step of its own again. */
  private clearMerge() {
    const t = this.target as { mergeNextApply?: boolean };
    if ("mergeNextApply" in t) t.mergeNextApply = false;
  }

  /** The bibliography block at the selection (Key keeps one per document). */
  async insertBibliography(): Promise<void> {
    await this.refresh(true);
    await this.target.insertBibliography(this.current.bibliography ?? { entries: [], hangingIndent: true });
    this.lastWritten = undefined;
    this.schedule(true, 30);
  }

  /** Changes the document's style; switching between in-text and note styles moves the citations
   *  into footnotes or back into the text, as Zotero does. */
  async setStyle(style: string): Promise<void> {
    if (style === this.current.style) return;
    const from = this.styleClass();
    const to = this.styleClass(style);
    this.publish({ style });
    if (from !== to) {
      const { key } = await this.listAll();
      if (to === "note") await this.target.place(key.filter((c) => c.noteIndex === 0).map((c) => c.id), 1);
      else await this.target.place(key.filter((c) => c.noteIndex > 0).map((c) => c.id), 0);
    }
    await this.refresh(true);
  }
  /** Round-trip mode off: the citations are saved as Key's from now on (every style is open). */
  async useKeyFormat(): Promise<void> {
    if (!this.current.roundTrip || !this.target.useKeyFormat) return;
    await this.target.useKeyFormat();
    const styles = await this.provider.styles().catch(() => this.current.styles);
    this.publish({ roundTrip: undefined, styles });
  }
  /** The document's citation format: Key's links, or Zotero's or EndNote's fields. The citations
   *  already there go to it when the document is saved; Zotero's and EndNote's keep their own
   *  styles, as a document that came with them does. */
  async setFormat(format: CitationFormat): Promise<void> {
    if (!this.target.setFormat) return;
    const r = await this.target.setFormat(format);
    if (!r.changed) return;
    const styles = await this.provider.styles().catch(() => this.current.styles);
    this.publish({ roundTrip: r.roundTrip, styles: stylesFor(styles, r.roundTrip) });
  }
  /** The format the document's citations are saved in. */
  format(): CitationFormat | RoundTripInfo["format"] {
    const rt = this.current.roundTrip;
    return rt && rt.support !== "weak" ? rt.format : "key";
  }
  canSetFormat(): boolean {
    return !!this.target.setFormat;
  }
  async setLocale(locale: string | undefined): Promise<void> {
    if (locale === this.current.locale) return;
    this.publish({ locale: locale || undefined });
    await this.refresh(true);
  }

  // ── checking ─────────────────────────────────────────────────────────
  async check(): Promise<CiteIssue[]> {
    if (!this.provider.check) return [];
    // Document-only works aren't in the library to check.
    const ids = citedIds(this.current.citations).filter((id) => !isDocId(id));
    if (!ids.length) {
      this.publish({ issues: [] });
      return [];
    }
    this.publish({ checking: true });
    try {
      const found = await this.provider.check(ids);
      const issues = found.map((i) => ({ ...i, citations: this.current.citations.filter((c) => c.items.some((it) => it.id === i.id)).map((c) => c.id) }));
      this.publish({ issues, checking: false });
      return issues;
    } catch {
      this.publish({ checking: false });
      return this.current.issues ?? [];
    }
  }

  // ── other managers' citations ────────────────────────────────────────
  /** Turns other managers' citations into Key citations citing these works (library ids or
   *  document-only `doc:` ids, whose CSL-JSON `docItems` the document then carries). */
  async convertResolved(conversions: { id: string; items: CiteItemRef[] }[], docItems: unknown[] = []): Promise<{ converted: number; kept: number }> {
    if (docItems.length) await this.addDocItems(docItems);
    const writes = await Promise.all(conversions.filter((c) => c.items.length).map(async (c) => {
      const text = this.current.foreign.find((f) => f.id === c.id)?.text;
      return { id: c.id, href: await this.provider.href(c.items, this.data.items), text: text || PLACEHOLDER };
    }));
    let skipped: string[] = [];
    if (writes.length) {
      skipped = (await this.target.convert(writes)) ?? [];
      await this.refresh(true);
    }
    return { converted: writes.length - skipped.length, kept: conversions.length - writes.length + skipped.length };
  }

  /** Turns Zotero/Mendeley/EndNote/Citavi/Word citations into Key citations, importing the works
   *  they embed. Citations whose works can't be imported stay as they are. */
  async convert(ids?: string[]): Promise<{ converted: number; kept: number }> {
    const { foreign } = await this.listAll();
    const chosen = foreign.filter((c) => !ids || ids.includes(c.id));
    if (!chosen.length) return { converted: 0, kept: 0 };
    const flat: unknown[] = [];
    const offsets = chosen.map((c) => {
      const at = flat.length;
      flat.push(...(c.embedded ?? []));
      return at;
    });
    const keyIds: (string | null)[] = flat.length && this.provider.importEmbedded ? await this.provider.importEmbedded(flat) : flat.map(() => null);
    const conversions: { id: string; href: string; text: string }[] = [];
    for (const [n,c] of chosen.entries()) {
      const embedded = c.embedded ?? [];
      if (!embedded.length) continue;
      const items: CiteItemRef[] = [];
      for (let j = 0; j < embedded.length; j++) {
        const id = keyIds[offsets[n] + j];
        if (!id) { items.length = 0; break; }
        // Locators, prefixes and suffixes the other manager kept, on the imported work.
        const { id: _foreign, ...rest } = c.items?.[j] ?? ({} as CiteItemRef);
        items.push({ ...rest, id });
      }
      if (items.length) conversions.push({ id: c.id, href: await this.provider.href(items, this.data.items), text: c.text || PLACEHOLDER });
    }
    if (conversions.length) {
      await this.target.convert(conversions);
      await this.refresh(true);
    }
    const result = { converted: conversions.length, kept: chosen.length - conversions.length };
    if (result.kept) this.options.notify?.(`${result.kept} citation${result.kept === 1 ? "" : "s"} couldn’t be converted and stay as they were.`, "warning");
    return result;
  }
}
