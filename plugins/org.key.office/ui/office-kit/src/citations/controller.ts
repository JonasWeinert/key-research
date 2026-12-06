// Citations in one open document: the session (refresh pipeline) plus the UI state the layer,
// the ribbon group and the panes share — the citation bubble, the `@` menu, hover cards, the
// marks drawn over citations — and the editor wiring (patches, typed text, keys, pointer).
import type { CiteItemRef, DocCitation, Hover, PageRect, Patch } from "../engine/protocol";
import type { CitationPickOptions, CitationProvider, CitedWork, WorkCardHandle, WorkCardRequest } from "../host/integration";
import { apiFor } from "./api";
import type { Decoration, DocumentPointerEvent, EditorController } from "../state/editor";
import { DocLibrary, type DocWork } from "./library";
import { type CitationTarget, citedCounts, cslAuthors, cslTitle, cslYear, isDocId, originName, locatorLabel, sameItems, sameText, splitLocator } from "./model";
import { CitationSession, type KeyCitation } from "./session";
import { isCitationsPaneKey } from "./surface";

export interface Suggestion {
  id: string;
  title: string;
  detail: string;
}
export interface SuggestState {
  query: string;
  rect: DOMRect | null;
  items: Suggestion[];
  loading: boolean;
  /** The active row; `items.length` is the “Open finder…” row. */
  index: number;
  /** What opened it: `@`, or `;`/`@` right after a citation (adds to that citation). */
  trigger: string;
  /** The citation the chosen work joins (`;` after a citation); null for a new citation. */
  addTo: string | null;
}
export type Preview = Awaited<ReturnType<NonNullable<CitationProvider["preview"]>>>;
export interface HoverState {
  citationId: string;
  foreign: boolean;
  items: CiteItemRef[];
  rect: DOMRect;
  previews: Preview[] | null;
}
export interface BubbleState {
  citationId: string;
  foreign: boolean;
  rect: DOMRect | null;
  /** The work whose locator, prefix… the inline editor shows. */
  editing: number | null;
  /** Keyboard focus goes into the bubble (opened with Enter or ⌃⌘C). */
  focus: boolean;
  /** The finder is open over it. */
  hidden?: boolean;
}
export interface UiState {
  suggest: SuggestState | null;
  hover: HoverState | null;
  bubble: BubbleState | null;
  /** The citation under the pointer (its mark lights up). */
  hoverId: string | null;
  /** The citation selected as one unit without its bubble (clicked: the host's card shows over
   *  it; or jumped to from a pane). Enter or ⌃⌘C edits it. */
  selected: string | null;
  bannerDismissed: boolean;
  /** The Citations pane's tab. */
  paneTab: "text" | "sources";
  /** The work whose citations the pane highlights, and which of them is current. */
  source: { id: string; index: number } | null;
  /** Bumped when `works` learned more. */
  worksRev: number;
}

/** A citation of either kind, as the pane and the bubble show it. */
export type AnyCitation = { foreign: false; c: KeyCitation } | { foreign: true; c: DocCitation };

export const CHECK_PANE = "key-citations.check";
export const CITATIONS_PANE = "key-citations.pane";
export const CONVERT_DIALOG = "key-citations.convert";
const MAX_QUERY = 60;
const DECORATIONS = "key-citations";

const controllers = new WeakMap<EditorController, CitationController>();


/** The document's citation controller; null when the host app supplies no citation provider. */
export function controllerFor(editor: EditorController): CitationController | null {
  const provider = editor.host.citations;
  // An editor whose document can't hold citations (its kind gives no target) has none.
  if (!provider || !editor.registry.citationTarget) return null;
  let c = controllers.get(editor);
  if (!c) {
    c = new CitationController(editor, provider);
    controllers.set(editor, c);
  }
  return c;
}
export function releaseController(editor: EditorController): void {
  controllers.get(editor)?.dispose();
  controllers.delete(editor);
}

/** The shell's menu commands for the focused editor's citation (V8): `{ action, handled }`. */
export const CITATION_COMMAND = "key:citation-command";

const rectsOf = (c: { rects?: PageRect[]; where: PageRect | null }): PageRect[] => (c.rects?.length ? c.rects : c.where ? [c.where] : []);

export class CitationController {
  readonly session: CitationSession;
  readonly target: CitationTarget;
  /** The document's works and whether each is in the library. */
  readonly library: DocLibrary;
  private uiState: UiState = { suggest: null, hover: null, bubble: null, hoverId: null, selected: null, bannerDismissed: false, paneTab: "text", source: null, worksRev: 0 };
  private listeners = new Set<() => void>();
  private stops: (() => void)[] = [];
  private lastRev: number;
  /** The character typed before the latest one (the `@` opens the menu after a space or bracket). */
  private before = " ";
  /** The citation just made with `@`: a `;` or `@` typed right after it adds to it. */
  private lastCited: string | null = null;
  private suggestSeq = 0;
  private hoverTimer: ReturnType<typeof setTimeout> | null = null;
  private hoverHideTimer: ReturnType<typeof setTimeout> | null = null;
  private relistTimer: ReturnType<typeof setTimeout> | null = null;
  /** Citations whose marks are hidden until they are listed again (the text around them changed). */
  private stale = new Set<string>();
  private lastCitations: unknown = null;
  /** The finder is open (the bubble stays). */
  private finderOpen = false;
  /** Bubble edits since it opened that share one undo step (key: citation and work). */
  private editStep: string | null = null;
  /** Works described so far (chips, pane, hover cards). */
  readonly works = new Map<string, CitedWork>();
  private describing = new Set<string>();
  /** The pointer is over the hover card (keeps it open). */
  overCard = false;
  /** The host's card (`provider.showWork`) shown for the hover, or pinned. */
  private hostCard: { handle: WorkCardHandle; citationId?: string; pinned: boolean } | null = null;

  constructor(
    readonly editor: EditorController,
    readonly provider: CitationProvider,
  ) {
    this.target = editor.registry.citationTarget!(editor);
    this.session = new CitationSession(this.target, provider, { notify: (m, k) => editor.host.notify?.(m, k) });
    this.library = new DocLibrary(this.session, provider);
    this.lastRev = editor.state.rev;
    const onScroll = () => this.reposition(true);
    const dom = typeof document !== "undefined";
    // V8: the menu bar's Edit Citation and Open Cited Work, for the editor that has the keyboard.
    const onCommand = (e: Event) => {
      const detail = (e as CustomEvent<{ action: "edit" | "open"; handled?: boolean }>).detail;
      if (!detail || detail.handled || !editor.hasFocus()) return;
      detail.handled = true;
      void this.citationCommand(detail.action);
    };
    if (dom) {
      document.addEventListener("scroll", onScroll, true);
      window.addEventListener("resize", onScroll);
      window.addEventListener(CITATION_COMMAND, onCommand);
    }
    this.stops.push(
      editor.onPatch((patch) => this.patched(patch)),
      editor.onText((text) => this.typed(text)),
      editor.onKey((event) => this.key(event)),
      editor.onPointer((event) => this.pointer(event)),
      this.session.subscribe(() => this.sessionChanged()),
      this.library.subscribe(() => this.setUi({ worksRev: this.uiState.worksRev + 1 })),
      () => dom && document.removeEventListener("scroll", onScroll, true),
      () => dom && window.removeEventListener("resize", onScroll),
      () => dom && window.removeEventListener(CITATION_COMMAND, onCommand),
    );
    const changed = provider.subscribe?.(() => {
      this.works.clear();
      // Library edits: ask again whether the document's works are in it.
      this.library.invalidate();
      this.session.schedule(true, 50);
    });
    if (changed) this.stops.push(changed);
    void this.session.open().catch(() => undefined);
  }

  dispose(): void {
    for (const stop of this.stops) stop();
    this.stops = [];
    if (this.relistTimer) clearTimeout(this.relistTimer);
    this.closeHostCard();
    this.session.dispose();
    this.editor.setDecorations(DECORATIONS, null);
    this.listeners.clear();
  }

  // ── UI state ─────────────────────────────────────────────────────────
  get ui(): UiState {
    return this.uiState;
  }
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  setUi(patch: Partial<UiState>): void {
    const prev = this.uiState;
    this.uiState = { ...prev, ...patch };
    for (const l of this.listeners) l();
    if (prev.hoverId !== this.uiState.hoverId || prev.bubble?.citationId !== this.uiState.bubble?.citationId || prev.selected !== this.uiState.selected) this.decorate();
    if (prev.hover !== this.uiState.hover) this.syncHostCard(prev.hover);
  }

  // ── the host's card over cited works ─────────────────────────────────
  /** The host draws the card over a cited work (Key: its reader's citation card). */
  get hostCards(): boolean {
    return !!this.provider.showWork;
  }
  /** The hover went or moved to another citation: the host's hover card follows. */
  private syncHostCard(prev: HoverState | null): void {
    const h = this.uiState.hover;
    if (!this.provider.showWork || this.hostCard?.pinned) return;
    if (h && prev?.citationId === h.citationId && this.hostCard) return this.hostCard.handle.move(h.rect);
    this.closeHostCard();
    if (h) this.openHostCard({ anchor: h.rect, citationId: h.citationId, mode: "hover" });
  }
  private openHostCard(request: Omit<WorkCardRequest, "citations" | "onPointer" | "onClose">): void {
    const show = this.provider.showWork;
    if (!show) return;
    let card: { handle: WorkCardHandle; citationId?: string; pinned: boolean } | null = null;
    const handle = show.call(this.provider, {
      ...request,
      citations: apiFor(this),
      onPointer: (over) => {
        if (this.hostCard !== card || card?.pinned) return;
        this.overCard = over;
        if (!over) this.hideHover(false);
      },
      onClose: () => {
        if (this.hostCard !== card) return;
        this.hostCard = null;
        this.overCard = false;
        if (!card?.pinned && this.uiState.hover) this.setUi({ hover: null });
      },
    });
    if (!handle) return;
    card = { handle, citationId: request.citationId, pinned: request.mode === "pinned" };
    this.hostCard = card;
  }
  private closeHostCard(): void {
    const card = this.hostCard;
    this.hostCard = null;
    this.overCard = false;
    card?.handle.close();
  }
  /** The host's card for a citation's works, or one work, pinned at `anchor` (the bubble's Open
   *  source, a pane). False when the host has no card. */
  showWorkCard(target: { citationId?: string; workKey?: string; index?: number }, anchor: DOMRect | null): boolean {
    if (!this.provider.showWork) return false;
    this.hideHover(true);
    this.closeHostCard();
    const rect = anchor ?? (target.citationId ? this.clientRect(target.citationId) : null) ?? this.fallbackAnchor();
    this.openHostCard({ ...target, anchor: rect, mode: "pinned" });
    return true;
  }

  /** A click on a citation: it is selected as one unit and the host's card shows over it (as a
   *  click on a citation in Key's PDF reader); Enter or ⌃⌘C then edits it in the bubble. */
  async openCard(citationId: string): Promise<void> {
    const a = this.find(citationId);
    if (!a) return;
    this.closeSuggest();
    this.closeBubble();
    this.setUi({ selected: citationId });
    this.showWorkCard({ citationId }, this.clientRect(citationId));
    await this.target.select(citationId).catch(() => undefined);
  }
  /** The selection left the citation (a key, a click elsewhere): its card goes with it. */
  deselect(): void {
    const id = this.uiState.selected;
    if (!id) return;
    if (this.hostCard?.pinned && this.hostCard.citationId === id) this.closeHostCard();
    this.setUi({ selected: null });
  }

  // ── the document's citations ─────────────────────────────────────────
  /** Every citation, Key's and others', in document order. */
  all(): AnyCitation[] {
    const s = this.session.state;
    const key = new Map(s.citations.map((c) => [c.id, c]));
    const foreign = new Map(s.foreign.map((c) => [c.id, c]));
    const out: AnyCitation[] = [];
    for (const id of s.order) {
      const k = key.get(id);
      if (k) out.push({ foreign: false, c: k });
      const f = foreign.get(id);
      if (f) out.push({ foreign: true, c: f });
    }
    return out;
  }
  find(id: string): AnyCitation | null {
    const s = this.session.state;
    const k = s.citations.find((c) => c.id === id);
    if (k) return { foreign: false, c: k };
    const f = s.foreign.find((c) => c.id === id);
    return f ? { foreign: true, c: f } : null;
  }
  /** Ids and counts of the works cited (the finder's “Cited in this document”). */
  cited(): { id: string; count: number }[] {
    return citedCounts(this.session.state.citations);
  }

  private sessionChanged(): void {
    const s = this.session.state;
    if (s.citations !== this.lastCitations) {
      this.lastCitations = s.citations;
      this.stale.clear();
      void this.describe(s.citations.flatMap((c) => c.items.map((i) => i.id)));
    }
    const b = this.uiState.bubble;
    if (b && !this.find(b.citationId) && !this.finderOpen) this.setUi({ bubble: null });
    else this.reposition();
    this.decorate();
  }

  private patched(patch: Patch): void {
    if (patch.rev === this.lastRev) return;
    this.lastRev = patch.rev;
    this.session.documentChanged();
    // Marks next to changed text may have moved: hidden until listed again.
    const pages = patch.changedPages;
    const changed = patch.changedRects;
    if (pages) {
      for (const a of this.all()) {
        const rects = rectsOf(a.c);
        const moved = rects.some((r) =>
          changed?.length ? changed.some((x) => x.page === r.page && x.y < r.y + r.h && x.y + x.h > r.y) : pages === "all" || pages.includes(r.page),
        );
        if (moved) this.stale.add(a.c.id);
      }
      if (this.stale.size) this.decorate();
    }
    if (this.relistTimer) clearTimeout(this.relistTimer);
    this.relistTimer = setTimeout(() => {
      this.relistTimer = null;
      void this.session.relist().then(() => {
        if (this.stale.size) {
          this.stale.clear();
          this.decorate();
        }
      });
    }, 220);
  }

  /** The marks the canvas draws over citations: a soft object treatment on hover and when one is
   *  selected (the bubble), a dotted underline for other managers' citations. */
  private decorate(): void {
    const list: Decoration[] = [];
    const hover = this.uiState.hoverId;
    const focus = this.uiState.bubble?.citationId ?? this.uiState.selected;
    for (const a of this.all()) {
      const id = a.c.id;
      if (this.stale.has(id)) continue;
      const state = id === focus ? " is-focus" : id === hover ? " is-hover" : "";
      if (!a.foreign && !state) continue;
      const cls = `kd-cite-mark${a.foreign ? " is-foreign" : ""}${state}`;
      for (const rect of rectsOf(a.c)) list.push({ rect, className: cls });
    }
    this.editor.setDecorations(DECORATIONS, list);
  }

  /** The citation under a point on screen. */
  hitTest(clientX: number, clientY: number): AnyCitation | null {
    for (const a of this.all()) {
      for (const r of rectsOf(a.c)) {
        const box = this.editor.toClient(r);
        if (box && clientX >= box.left - 1 && clientX <= box.right + 1 && clientY >= box.top - 1 && clientY <= box.bottom + 1) return a;
      }
    }
    return null;
  }
  private clientRect(id: string): DOMRect | null {
    const a = this.find(id);
    return a ? this.editor.toClient(a.c.where) : null;
  }
  /** Keeps the bubble and hover card on their citations while the document scrolls or reflows. */
  private reposition(scrolled = false): void {
    const b = this.uiState.bubble;
    const h = scrolled && this.uiState.hover;
    const patch: Partial<UiState> = {};
    if (b) {
      const rect = this.clientRect(b.citationId);
      if (rect && (!b.rect || rect.top !== b.rect.top || rect.left !== b.rect.left)) patch.bubble = { ...b, rect };
    }
    if (h) patch.hover = null;
    if (Object.keys(patch).length) this.setUi(patch);
    const pinned = this.hostCard?.pinned && this.hostCard.citationId ? this.clientRect(this.hostCard.citationId) : null;
    if (pinned) this.hostCard!.handle.move(pinned);
  }

  // ── works ────────────────────────────────────────────────────────────
  /** Learns labels for these works (one call for all that are new). */
  async describe(ids: string[]): Promise<void> {
    let want = [...new Set(ids)].filter((id) => !this.works.has(id) && !this.describing.has(id));
    // Document-only works: from the CSL-JSON the document carries.
    let local = 0;
    for (const id of want.filter(isDocId)) {
      const csl = this.session.docItem(id);
      if (!csl) continue;
      this.works.set(id, { id, title: cslTitle(csl) || id, authors: cslAuthors(csl), year: cslYear(csl), container: (csl as { "container-title"?: string })["container-title"], type: (csl as { type?: string }).type });
      local++;
    }
    want = want.filter((id) => !isDocId(id));
    if (local) this.setUi({ worksRev: this.uiState.worksRev + 1 });
    if (!want.length) return;
    for (const id of want) this.describing.add(id);
    let found: CitedWork[] = [];
    try {
      if (this.provider.describe) found = await this.provider.describe(want);
      else if (this.provider.preview) {
        const previews = await Promise.all(want.map((id) => this.provider.preview!({ id }).catch(() => null)));
        found = previews.flatMap((p, i) => (p ? [{ id: want[i], title: p.title, authors: shortAuthors(p.authors), year: p.year, container: p.journal }] : []));
      }
    } catch {
      found = [];
    }
    for (const id of want) this.describing.delete(id);
    for (const w of found) this.works.set(w.id, w);
    if (found.length) this.setUi({ worksRev: this.uiState.worksRev + 1 });
  }
  /** "Doe 2020 · p. 12" for a work in a citation. */
  chipLabel(item: CiteItemRef): string {
    const w = this.works.get(item.id);
    const name = w ? [w.authors || w.title, w.year].filter(Boolean).join(" ") : item.id;
    const loc = locatorLabel(item);
    return loc ? `${name} · ${loc}` : name;
  }

  // ── the citation bubble ──────────────────────────────────────────────
  /** Selects the citation as one unit and shows its bubble. */
  async openBubble(citationId: string, options: { focus?: boolean; select?: boolean } = {}): Promise<void> {
    const a = this.find(citationId);
    if (!a) return;
    this.hideHover(true);
    this.closeSuggest();
    this.editStep = null;
    // The card over it gives way to the bubble (Edit citation, Enter, ⌃⌘C).
    if (this.hostCard?.pinned && this.hostCard.citationId === citationId) this.closeHostCard();
    if (this.uiState.selected) this.setUi({ selected: null });
    if (options.select !== false) await this.target.select(citationId).catch(() => undefined);
    if (!a.foreign) void this.describe(a.c.items.map((i) => i.id));
    this.setUi({ bubble: { citationId, foreign: a.foreign, rect: this.clientRect(citationId), editing: null, focus: !!options.focus } });
  }
  closeBubble(refocus = false): void {
    if (!this.uiState.bubble) return;
    this.editStep = null;
    this.setUi({ bubble: null });
    if (refocus) this.editor.focus();
  }
  setBubble(patch: Partial<BubbleState>): void {
    const b = this.uiState.bubble;
    if (!b) return;
    if ("editing" in patch && patch.editing !== b.editing) this.editStep = null;
    this.setUi({ bubble: { ...b, ...patch } });
  }
  private bubbleCitation(): KeyCitation | null {
    const b = this.uiState.bubble;
    const a = b ? this.find(b.citationId) : null;
    return a && !a.foreign ? a.c : null;
  }
  /** Changes one work's locator, prefix… (live from the bubble's editor: one undo step per
   *  editor session). */
  async updateItem(index: number, patch: Partial<CiteItemRef>): Promise<void> {
    const c = this.bubbleCitation();
    if (!c?.items[index]) return;
    const items = c.items.map((it, i) => (i === index ? { ...it, ...patch } : it));
    if (sameItems(items, c.items)) return;
    const step = `${c.id}:${index}`;
    const merge = this.editStep === step;
    this.editStep = step;
    await this.session.edit(c.id, items, { merge });
  }
  /** Takes a work out of the bubble's citation (the citation goes when it was the last). */
  async removeItem(index: number): Promise<void> {
    const c = this.bubbleCitation();
    if (!c) return;
    const items = c.items.filter((_, i) => i !== index);
    this.editStep = null;
    if (!items.length) {
      this.closeBubble(true);
      await this.session.remove(c.id);
      return;
    }
    const b = this.uiState.bubble!;
    this.setBubble({ editing: b.editing === null || b.editing === index ? null : b.editing > index ? b.editing - 1 : b.editing });
    await this.session.edit(c.id, items);
  }
  /** The finder for the bubble's citation: add works (`add`) or change it (`edit`). */
  async editInFinder(intent: "add" | "edit"): Promise<void> {
    const c = this.bubbleCitation();
    const b = this.uiState.bubble;
    if (!c || !b) return;
    this.setBubble({ hidden: true });
    const items = await this.pick({ anchor: b.rect ?? this.fallbackAnchor(), mode: "edit", intent, initial: c.items }, c);
    if (!this.uiState.bubble) return;
    if (items === null) {
      this.setBubble({ hidden: false });
      return;
    }
    if (!items.length) {
      this.closeBubble(true);
      await this.session.remove(c.id);
      return;
    }
    this.setBubble({ hidden: false, editing: null });
    if (!sameItems(items, c.items)) await this.session.edit(c.id, items);
    await this.target.select(c.id).catch(() => undefined);
  }
  async removeBubbleCitation(): Promise<void> {
    const b = this.uiState.bubble;
    if (!b) return;
    this.closeBubble(true);
    await this.session.remove(b.citationId);
  }
  /** Changes the document's style (every path: ribbon, panes, `ui.cite.style`). Other managers'
   *  citations keep their manager's formatting until converted, so while there are any the
   *  convert sheet explains and asks first (Convert, then the style; Cancel keeps the style as it
   *  was). A document edited in its manager's format (round trip) lists its citations as Key's:
   *  no question there, except for citations of managers it can't write back (they stay
   *  foreign). True when the style changed now. */
  async chooseStyle(style: string): Promise<boolean> {
    if (style === this.session.state.style) return false;
    if (this.session.state.foreign.length) {
      this.editor.openDialog(CONVERT_DIALOG, { style });
      return false;
    }
    await this.session.setStyle(style);
    return true;
  }
  async convert(ids?: string[], mode: "keep" | "library" | "inbox" = "library"): Promise<void> {
    await this.convertCitations(ids ?? this.session.state.foreign.map((f) => f.id), mode);
    this.editor.focus();
  }

  // ── commands ─────────────────────────────────────────────────────────
  /** Insert Citation (⌃⌘C, ribbon): Key's finder. At a citation (the caret in it, or its bubble)
   *  the finder edits that citation: its works to add to, remove or change; another manager's
   *  citation (Zotero, EndNote…) comes in with its works too, and is written as Key's citation
   *  in the document's format once the finder answers. */
  async insertCitation(): Promise<void> {
    this.closeSuggest();
    if (this.uiState.bubble && !this.uiState.bubble.foreign) return this.editInFinder("edit");
    const bubbled = this.uiState.bubble?.foreign ? this.find(this.uiState.bubble.citationId) : null;
    const at = bubbled ? null : await this.target.at().catch(() => null);
    const hit = bubbled ?? (at ? this.find(at.id) : null);
    if (hit) return this.editAt(hit);
    // A selection stays: the citation goes after it (as in notes).
    if (!this.editor.state.selection.collapsed) await this.editor.run("caret.right", {});
    const items = await this.pick({ anchor: this.editor.caretRect() ?? this.fallbackAnchor(), mode: "insert" });
    // Key's finder answers [] for "Remove citation" (only offered when editing): nothing to insert.
    if (items?.length) this.lastCited = await this.session.insert(items);
  }
  /** Key's finder for the citation at the caret (Insert Citation there). */
  async editAt(hit: AnyCitation): Promise<void> {
    const anchor = this.clientRect(hit.c.id) ?? this.editor.caretRect() ?? this.fallbackAnchor();
    this.closeBubble();
    if (!hit.foreign) {
      const items = await this.pick({ anchor, mode: "edit", intent: "edit", initial: hit.c.items }, hit.c);
      if (items === null) return;
      if (!items.length) return this.session.remove(hit.c.id);
      if (!sameItems(items, hit.c.items)) await this.session.edit(hit.c.id, items);
      await this.target.select(hit.c.id).catch(() => undefined);
      return;
    }
    const resolved = this.library.resolveForeign(hit.c.id);
    if (!resolved?.items.length) return void this.editor.host.notify?.(`Key could not tell which works this ${managerOf(hit.c)} citation cites. Cite them again, or convert it in the Citations pane.`, "info");
    const items = await this.pick({ anchor, mode: "edit", intent: "edit", initial: resolved.items, documentItems: resolved.docItems }, hit.c);
    if (items === null) return;
    if (!items.length) {
      await this.session.remove(hit.c.id).catch(() => this.editor.host.notify?.("Key could not remove this citation. Delete it in the text.", "warning"));
      return;
    }
    const used = resolved.docItems.filter((d) => items.some((i) => i.id === (d as { id: string }).id));
    const r = await this.session.convertResolved([{ id: hit.c.id, items }], used);
    if (!r.converted) this.editor.host.notify?.("Key could not write this citation. It was left as it was.", "warning");
  }
  /** A citation copied in the host app, pasted: its works cited at the caret (after a selection). */
  async pasteCitation(items: CiteItemRef[]): Promise<void> {
    this.closeSuggest();
    this.closeBubble();
    if (!this.editor.state.selection.collapsed) await this.editor.run("caret.right", {});
    this.lastCited = await this.session.insert(items);
    this.editor.focus();
  }
  /** V8: Edit Citation (the bubble) or Open Cited Work (at the cited place; a citation of
   *  several works pins the card, which lists each) for the citation at the caret. */
  async citationCommand(action: "edit" | "open"): Promise<void> {
    const id = this.uiState.selected ?? (await this.target.at().catch(() => null))?.id;
    const hit = id ? this.find(id) : null;
    if (!hit || hit.foreign) return void this.editor.host.notify?.(hit ? "Convert this citation to edit or open it in Key." : "Put the cursor in a citation first.", "info");
    if (action === "edit") return this.openBubble(hit.c.id, { focus: true });
    if (hit.c.items.length > 1) return this.openCard(hit.c.id);
    if (hit.c.items[0]) this.openSource(hit.c.items[0], { citationId: hit.c.id });
  }
  /** Cites a work at the caret again (the Citations pane). */
  async citeAgain(id: string): Promise<void> {
    this.closeBubble();
    if (!this.editor.state.selection.collapsed) await this.editor.run("caret.right", {});
    await this.session.insert([{ id }]);
    this.editor.focus();
  }

  /** Opens Key's finder with what it needs to know about this document. */
  async pick(options: Omit<CitationPickOptions, "cited" | "context" | "styleClass" | "style" | "locale">, around?: { before?: string; after?: string }): Promise<CiteItemRef[] | null> {
    // Editing: the words around the citation; inserting: around the caret.
    const context = around && (around.before !== undefined || around.after !== undefined) ? { before: around.before ?? "", after: around.after ?? "" } : await (this.target.context?.() ?? Promise.reject()).catch(() => undefined);
    const s = this.session.state;
    this.finderOpen = true;
    try {
      const docIds = new Set([...this.cited().map((w) => w.id), ...(options.initial ?? []).map((i) => i.id)].filter(isDocId));
      // A citation's own works not in the document's data yet (another manager's citation).
      const given = (options.documentItems ?? []) as { id?: string }[];
      const documentItems = [...[...docIds].filter((id) => !given.some((g) => g.id === id)).map((id) => this.session.docItem(id)).filter((x) => x !== undefined), ...given];
      return await this.provider
        .pick({ ...options, cited: this.cited(), context, styleClass: this.session.styleClass(), style: s.style, locale: s.locale, ...(documentItems.length ? { documentItems } : {}) })
        .catch(() => null);
    } finally {
      this.finderOpen = false;
      this.editor.focus();
    }
  }
  private fallbackAnchor(): DOMRect {
    if (typeof DOMRect === "undefined") return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 } as DOMRect;
    return new DOMRect(window.innerWidth / 2 - 190, 120, 0, 0);
  }

  /** Jumps to a citation and selects it (the pane, Check References): with the host's card, as
   *  one unit, marked (Enter or ⌃⌘C edits it); without, in its bubble. `focus: false` leaves
   *  the keyboard where it is (a pane's keyboard navigation). */
  async showCitation(citationId: string, options: { focus?: boolean } = {}): Promise<void> {
    if (!this.find(citationId)) return;
    if (this.hostCards) {
      this.closeBubble();
      this.hideHover(true);
      this.setUi({ selected: citationId });
      await this.target.select(citationId).catch(() => undefined);
      const r = this.find(citationId);
      const where = r ? rectsOf(r.c)[0] : undefined;
      if (where) this.editor.reveal(where);
    } else await this.openBubble(citationId, { focus: false });
    if (options.focus !== false) this.editor.focus();
  }
  /** Opens a cited work in Key; a document-only work isn't there, so it is offered for adding. */
  openSource(item: CiteItemRef, from?: { citationId?: string; anchor?: DOMRect | null; placement?: "tab" | "split" }): void {
    if (isDocId(item.id)) {
      // Not in the library: the host's card offers to add it.
      const work = this.library.works().find((w) => w.docId === item.id);
      if (work && this.showWorkCard({ workKey: work.key }, from?.anchor ?? (from?.citationId ? this.clientRect(from.citationId) : null))) return;
      this.editor.host.notify?.("This work is only in this document. Add it to your library from its citation or the Citations pane.", "info");
      return;
    }
    this.provider.open(item, from?.placement);
  }

  // ── the library ──────────────────────────────────────────────────────
  /** The work a citation's item is, across the document. */
  workOf(citationId: string, index: number): DocWork | null {
    return this.library.worksOf(citationId)[index] ?? null;
  }
  /** Adds works to the library or Inbox (citations stay as they are). */
  async addWorks(works: DocWork[], to: "library" | "inbox"): Promise<void> {
    const n = await this.library.addToLibrary(works, to);
    const where = to === "inbox" ? "your Inbox" : "your library";
    if (n) this.editor.host.notify?.(`${n === 1 ? "1 work" : `${n} works`} added to ${where}.`, "info");
    else if (works.length) this.editor.host.notify?.(`Nothing was added to ${where}.`, "warning");
  }
  /** A document-only work in a citation: add it and cite the library work from now on. */
  async addDocWork(id: string, to: "library" | "inbox"): Promise<void> {
    const work = this.library.works().find((w) => w.docId === id);
    if (!work) return;
    await this.addWorks([work], to);
    if (to === "library") await this.library.linkToLibrary();
  }
  /** Converts other managers' citations (see `DocLibrary.convert`). */
  async convertCitations(ids: string[], mode: "keep" | "library" | "inbox"): Promise<void> {
    this.closeBubble();
    const r = await this.library.convert(ids, mode);
    const parts = [`${r.converted === 1 ? "1 citation is" : `${r.converted} citations are`} now Key citations`];
    if (r.added) parts.push(`${r.added === 1 ? "1 work" : `${r.added} works`} ${mode === "inbox" ? "sent to your Inbox" : "added to your library"}`);
    if (r.kept) parts.push(`${r.kept} stayed as they were (no details to convert from)`);
    this.editor.host.notify?.(`${parts.join("; ")}.`, r.kept ? "warning" : "info");
  }

  // ── works across the document (the Citations pane's Sources) ─────────
  /** Highlights every citation of a work; again: the next one (scrolled to). */
  focusSource(id: string, step = 1): void {
    const hits = this.session.state.citations.filter((c) => c.items.some((i) => i.id === id));
    if (!hits.length) return;
    const prev = this.uiState.source;
    const index = prev?.id === id ? (prev.index + step + hits.length) % hits.length : 0;
    const rects: PageRect[] = [];
    let current = 0;
    hits.forEach((c, i) => {
      if (i === index) current = rects.length;
      rects.push(...rectsOf(c));
    });
    this.editor.setHighlights({ rects, current });
    const r = rectsOf(hits[index])[0];
    if (r) this.editor.reveal(r);
    this.setUi({ source: { id, index } });
  }
  /** Highlights every citation of a work (Key's and other managers'); again: the next one. */
  focusWork(work: DocWork, step = 1): void {
    const ids = [...new Set(work.refs.map((r) => r.citationId))];
    const hits = this.all().filter((a) => ids.includes(a.c.id));
    if (!hits.length) return;
    const prev = this.uiState.source;
    const index = prev?.id === work.key ? (prev.index + step + hits.length) % hits.length : 0;
    const rects: PageRect[] = [];
    let current = 0;
    hits.forEach((a, i) => {
      if (i === index) current = rects.length;
      rects.push(...rectsOf(a.c));
    });
    this.editor.setHighlights({ rects, current });
    const r = rectsOf(hits[index].c)[0];
    if (r) this.editor.reveal(r);
    this.setUi({ source: { id: work.key, index } });
  }
  clearSource(): void {
    if (!this.uiState.source) return;
    this.editor.setHighlights(null);
    this.setUi({ source: null });
  }
  /** Swaps a work for another one in every citation (locators and prefixes stay). */
  async replaceWork(id: string, anchor: DOMRect | null): Promise<void> {
    const picked = await this.pick({ anchor: anchor ?? this.fallbackAnchor(), mode: "insert", intent: "replace" });
    const next = picked?.[0]?.id;
    if (!next || next === id) return;
    const changes = this.session.state.citations
      .filter((c) => c.items.some((i) => i.id === id))
      .map((c) => {
        const items: CiteItemRef[] = [];
        for (const it of c.items) {
          const swapped = it.id === id ? { ...it, id: next } : it;
          if (!items.some((x) => x.id === swapped.id)) items.push(swapped);
        }
        return { id: c.id, items };
      });
    this.clearSource();
    await this.session.editMany(changes);
  }
  /** Takes a work out of every citation (citations left without works go). */
  async removeWork(id: string): Promise<void> {
    const changes = this.session.state.citations.filter((c) => c.items.some((i) => i.id === id)).map((c) => ({ id: c.id, items: c.items.filter((i) => i.id !== id) }));
    this.clearSource();
    this.closeBubble();
    await this.session.editMany(changes);
  }

  // ── `@` suggestions ──────────────────────────────────────────────────
  private typed(text: string): void {
    const s = this.uiState.suggest;
    if (s) {
      // `; ` after a citation is punctuation, not another work.
      if (s.addTo && !s.query && /^\s/.test(text)) return this.closeSuggest();
      const query = s.query + text;
      if (query.length > MAX_QUERY || /\n/.test(text)) return this.closeSuggest();
      this.updateSuggest(query);
      return;
    }
    const chars = [...text];
    const prev = chars.length > 1 ? chars[chars.length - 2] : this.before;
    this.before = chars[chars.length - 1] ?? this.before;
    const after = this.lastCited;
    this.lastCited = null;
    if (after && (text === ";" || text === "@") && this.find(after)) {
      this.openSuggest(text, after);
      return;
    }
    if (text.endsWith("@") && /[\s([{"“‘'—–-]/.test(prev)) this.openSuggest("@", null);
  }

  private openSuggest(trigger: string, addTo: string | null): void {
    this.closeBubble();
    this.hideHover(true);
    this.setUi({ suggest: { query: "", rect: this.editor.caretRect(), items: [], loading: true, index: 0, trigger, addTo } });
    this.updateSuggest("");
  }

  private updateSuggest(query: string): void {
    const seq = ++this.suggestSeq;
    const s = this.uiState.suggest;
    if (!s) return;
    this.setUi({ suggest: { ...s, query, loading: true, rect: this.editor.caretRect() ?? s.rect } });
    const already = new Set(s.addTo ? (this.find(s.addTo)?.c.items ?? []).map((i) => i.id) : []);
    void this.provider
      .suggest(splitLocator(query).query)
      .catch(() => [] as Suggestion[])
      .then((items) => {
        if (seq !== this.suggestSeq || !this.uiState.suggest) return;
        this.setUi({ suggest: { ...this.uiState.suggest, items: items.filter((i) => !already.has(i.id)).slice(0, 8), loading: false, index: 0 } });
      });
  }

  closeSuggest(): void {
    if (this.uiState.suggest) this.setUi({ suggest: null });
    this.suggestSeq++;
  }

  moveSuggest(delta: number): void {
    const s = this.uiState.suggest;
    if (!s) return;
    const rows = s.items.length + 1;
    this.setUi({ suggest: { ...s, index: (s.index + delta + rows) % rows } });
  }
  setSuggestIndex(index: number): void {
    const s = this.uiState.suggest;
    if (s && s.index !== index) this.setUi({ suggest: { ...s, index } });
  }

  /** Selects what was typed since the trigger; false when the text there isn't what was typed. */
  private async selectTyped(s: SuggestState): Promise<boolean> {
    const typed = `${s.trigger}${s.query}`;
    for (let i = 0; i < [...typed].length; i++) await this.editor.run("caret.left", { extend: true });
    const sel = this.editor.state.selection;
    if (sel.text !== undefined && sel.text !== typed) {
      // Not what we typed (the caret moved): keep the text, cite after it.
      await this.editor.run("caret.right", {});
      return false;
    }
    return true;
  }

  /** Replaces `@query` with a citation of the chosen work (and the locator typed after it), or
   *  adds the work to the citation before (`;`). */
  async chooseSuggestion(index = this.uiState.suggest?.index ?? 0): Promise<void> {
    const s = this.uiState.suggest;
    if (s && index >= s.items.length) return this.finderFromSuggest();
    const item = s?.items[index];
    this.closeSuggest();
    if (!s || !item) return;
    const { locator, label } = splitLocator(s.query);
    const ref: CiteItemRef = { id: item.id, ...(locator ? { locator } : {}), ...(label ? { label } : {}) };
    const selected = await this.selectTyped(s);
    const into = s.addTo ? this.find(s.addTo) : null;
    if (into && !into.foreign) {
      if (selected) await this.editor.run("text.delete", {});
      await this.session.edit(into.c.id, [...into.c.items, ref], { merge: selected });
      this.lastCited = into.c.id;
      return;
    }
    this.lastCited = await this.session.insert([ref]);
  }

  /** “Open finder…” (⌘Enter): the finder with what was typed, then the same as choosing. */
  async finderFromSuggest(): Promise<void> {
    const s = this.uiState.suggest;
    this.closeSuggest();
    if (!s) return;
    const selected = await this.selectTyped(s);
    const into = s.addTo ? this.find(s.addTo) : null;
    const query = splitLocator(s.query).query;
    const anchor = this.editor.caretRect() ?? this.fallbackAnchor();
    if (into && !into.foreign) {
      const items = await this.pick({ anchor, mode: "edit", intent: "add", initial: into.c.items, query }, into.c);
      if (items === null) {
        if (selected) await this.editor.run("caret.right", {});
        return;
      }
      if (selected) await this.editor.run("text.delete", {});
      if (!items.length) await this.session.remove(into.c.id, { merge: selected });
      else await this.session.edit(into.c.id, items, { merge: selected });
      this.lastCited = items.length ? into.c.id : null;
      return;
    }
    const items = await this.pick({ anchor, mode: "insert", query });
    if (items?.length) this.lastCited = await this.session.insert(items);
    else if (selected) await this.editor.run("caret.right", {});
  }

  // ── keys ─────────────────────────────────────────────────────────────
  /** The citation the selection is exactly (selected as a unit). */
  selectedCitation(): AnyCitation | null {
    const sel = this.editor.state.selection;
    if (sel.collapsed || !sel.text) return null;
    const first = sel.rects[0];
    for (const a of this.all()) {
      if (!sameText(a.c.text, sel.text)) continue;
      const r = rectsOf(a.c)[0];
      if (!first || !r || (r.page === first.page && Math.abs(r.y - first.y) < 2 && Math.abs(r.x - first.x) < 2)) return a;
    }
    return null;
  }

  private key(e: KeyboardEvent): boolean {
    // ⌃⌘⇧C: the Citations pane, shown or hidden.
    if (isCitationsPaneKey(e)) {
      this.editor.togglePane(CITATIONS_PANE);
      return true;
    }
    // ⌃⌘C: cite here, or the bubble of the citation the caret is in (as in notes; ⌘⇧C is Copy Formatting).
    if (e.code === "KeyC" && e.metaKey && e.ctrlKey && !e.altKey) {
      void this.insertCitation();
      return true;
    }
    const s = this.uiState.suggest;
    if (s) return this.suggestKey(e, s);
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    if (e.key.length > 1 && e.key !== "Shift" && e.key !== "Dead") {
      this.before = " ";
      this.lastCited = null;
    }
    const modifier = e.key === "Shift" || e.key === "Alt" || e.key === "Control" || e.key === "Meta";
    const selected = this.uiState.selected;
    if (selected && !this.uiState.bubble && !modifier) {
      // The clicked citation: Enter edits it, Escape lets go of its card, other keys act on the
      // document (arrows leave it, Backspace removes it) and the card goes.
      if (e.key === "Enter" && plain && !e.shiftKey && this.find(selected)) {
        void this.openBubble(selected, { focus: true, select: false });
        return true;
      }
      if (e.key === "Escape" && this.hostCard?.pinned) {
        this.deselect();
        return true;
      }
      this.deselect();
    }
    const b = this.uiState.bubble;
    if (b) {
      if (e.key === "Escape") return this.closeBubble(), true;
      if (e.key === "Enter" && plain) return this.setBubble({ focus: true }), true;
      if (e.key !== "Shift" && e.key !== "Alt" && e.key !== "Control" && e.key !== "Meta") this.closeBubble();
      return false;
    }
    if (e.key === "Enter" && plain && !e.shiftKey) {
      const a = this.selectedCitation();
      if (a) {
        void this.openBubble(a.c.id, { focus: true, select: false });
        return true;
      }
    }
    return false;
  }

  private suggestKey(e: KeyboardEvent, s: SuggestState): boolean {
    if (e.key === "ArrowDown" || (e.key === "n" && e.ctrlKey)) return this.moveSuggest(1), true;
    if (e.key === "ArrowUp" || (e.key === "p" && e.ctrlKey)) return this.moveSuggest(-1), true;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) return void this.finderFromSuggest(), true;
    if (e.key === "Enter" || e.key === "Tab") {
      if (s.items.length || s.index >= s.items.length) {
        void this.chooseSuggestion();
        return true;
      }
      this.closeSuggest();
      return e.key === "Enter" && s.loading;
    }
    if (e.key === "Escape") return this.closeSuggest(), true;
    if (e.key === "Backspace") {
      if (!s.query) this.closeSuggest();
      else this.updateSuggest([...s.query].slice(0, -1).join(""));
      return false;
    }
    if (e.metaKey || e.ctrlKey || (e.key.length > 1 && e.key !== "Shift" && e.key !== "Alt" && e.key !== "Dead" && e.key !== "Process")) this.closeSuggest();
    return false;
  }

  // ── pointer: marks, hover cards, click for the bubble, ⌘-click to open ─
  private citationOf(hover: Hover | null): AnyCitation | null {
    if (!hover) return null;
    if (hover.citationId) return this.find(hover.citationId);
    if (hover.kind === "link" || hover.kind === "citation") {
      const c = hover.href ? this.session.state.citations.find((x) => x.href === hover.href) : undefined;
      return c ? { foreign: false, c } : null;
    }
    return null;
  }

  /** The citation the pointer was last over (the context menu's Edit Citation…). */
  hovered(): AnyCitation | null {
    const id = this.uiState.hoverId;
    return id ? this.find(id) : null;
  }

  private pointer(e: DocumentPointerEvent): boolean {
    const hit = this.hitTest(e.clientX, e.clientY) ?? this.citationOf(e.hover);
    if (e.type === "hover") {
      const id = hit?.c.id ?? null;
      if (id !== this.uiState.hoverId) this.setUi({ hoverId: id });
      if (hit) this.hoverCitation(hit);
      else this.hideHover(false);
      return false;
    }
    this.closeSuggest();
    this.before = " ";
    this.lastCited = null;
    // A double click edits it (the bubble, focused), as Enter does.
    if (hit && e.clicks === 2 && !e.mods.meta && !e.mods.ctrl && !e.mods.shift) {
      void this.openBubble(hit.c.id, { focus: true });
      return true;
    }
    if (!hit || e.clicks !== 1) {
      this.closeBubble();
      this.deselect();
      return false;
    }
    if (e.mods.meta || e.mods.ctrl) {
      // V8: ⌘-click opens the cited work at the cited place; a citation of several lists them.
      if (!hit.foreign && hit.c.items.length > 1) {
        void this.openCard(hit.c.id);
        return true;
      }
      if (!hit.foreign && hit.c.items[0]) {
        this.openSource(hit.c.items[0]);
        return true;
      }
      return false;
    }
    // A drag that started on a citation selects text, as anywhere.
    if (!this.editor.state.selection.collapsed && !this.selectedCitation()) {
      this.closeBubble();
      this.deselect();
      return false;
    }
    // Shift-click extends the selection over it, as over any text.
    if (e.mods.shift) return false;
    // The host's card (Key: the reader's citation card), else the bubble.
    if (this.hostCards) void this.openCard(hit.c.id);
    else void this.openBubble(hit.c.id, { focus: false });
    return false;
  }

  private hoverCitation(a: AnyCitation): void {
    if (this.hoverHideTimer) clearTimeout(this.hoverHideTimer);
    this.hoverHideTimer = null;
    if (this.uiState.hover?.citationId === a.c.id || this.uiState.bubble || this.uiState.suggest) return;
    if (this.hoverTimer) clearTimeout(this.hoverTimer);
    this.hoverTimer = setTimeout(() => {
      const client = this.editor.toClient(a.c.where);
      if (!client) return;
      const items = a.foreign ? [] : a.c.items;
      this.setUi({ hover: { citationId: a.c.id, foreign: a.foreign, items, rect: client, previews: null } });
      const preview = this.provider.preview;
      // The host's card looks its works up itself.
      if (a.foreign || this.provider.showWork) return;
      const local = (i: CiteItemRef): Preview => {
        const csl = this.session.docItem(i.id);
        return csl ? { title: cslTitle(csl), authors: cslAuthors(csl), year: cslYear(csl), journal: (csl as { "container-title"?: string })["container-title"] } : null;
      };
      void Promise.all(items.slice(0, 4).map((i) => (isDocId(i.id) ? Promise.resolve(local(i)) : preview ? preview.call(this.provider, i).catch(() => null) : Promise.resolve(null)))).then((previews) => {
        if (this.uiState.hover?.citationId === a.c.id) this.setUi({ hover: { ...this.uiState.hover, previews } });
      });
    }, 350);
  }

  hideHover(now: boolean): void {
    if (this.hoverTimer) clearTimeout(this.hoverTimer);
    this.hoverTimer = null;
    if (!this.uiState.hover) return;
    if (now) {
      this.setUi({ hover: null });
      return;
    }
    if (this.hoverHideTimer) return;
    this.hoverHideTimer = setTimeout(() => {
      this.hoverHideTimer = null;
      if (!this.overCard) this.setUi({ hover: null });
    }, 200);
  }
}

/** "Doe, Jane; Lee, Ray" → "Doe & Lee" (hosts without `describe`). */
function shortAuthors(authors: string): string {
  const names = authors.split(/\s*[;,]\s*|\s+and\s+/).filter(Boolean);
  const family = (n: string) => n.trim().split(/\s+/).pop() ?? n;
  if (names.length > 2) return `${family(names[0])} et al.`;
  return names.map(family).join(" & ");
}

/** "Zotero" for a foreign citation. */
export const managerOf = (c: DocCitation) => originName(c);
