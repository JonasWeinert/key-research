// Citations in one open document: the session (refresh pipeline) plus the UI state the layer,
// the ribbon group and the Check References pane share — the `@` menu, the edit form, hover
// cards — and the editor wiring (patches, typed text, keys, pointer).
import type { CiteItemRef, Hover, PageRect } from "../engine/protocol";
import type { CitationProvider } from "../host/integration";
import type { DocumentPointerEvent, EditorController } from "../state/editor";
import { DocxCitationTarget } from "./docx-target";
import { splitLocator } from "./model";
import { CitationSession, type KeyCitation } from "./session";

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
  index: number;
}
export interface EditState {
  /** The citation edited; null for a new one (the dev picker). */
  citationId: string | null;
  items: CiteItemRef[];
  rect: DOMRect | null;
  resolve?: (items: CiteItemRef[] | null) => void;
}
export type Preview = Awaited<ReturnType<NonNullable<CitationProvider["preview"]>>>;
export interface HoverState {
  citationId: string;
  items: CiteItemRef[];
  rect: DOMRect;
  previews: Preview[] | null;
}
export interface UiState {
  suggest: SuggestState | null;
  editing: EditState | null;
  hover: HoverState | null;
  bannerDismissed: boolean;
}

export const CHECK_PANE = "key-citations.check";
const MAX_QUERY = 60;

const controllers = new WeakMap<EditorController, CitationController>();

/** The document's citation controller; null when the host app supplies no citation provider. */
export function controllerFor(editor: EditorController): CitationController | null {
  const provider = editor.host.citations;
  if (!provider) return null;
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

export class CitationController {
  readonly session: CitationSession;
  readonly target: DocxCitationTarget;
  private uiState: UiState = { suggest: null, editing: null, hover: null, bannerDismissed: false };
  private listeners = new Set<() => void>();
  private stops: (() => void)[] = [];
  private lastRev: number;
  /** The character typed before the latest one (the `@` opens the menu after a space or bracket). */
  private before = " ";
  private suggestSeq = 0;
  private hoverTimer: ReturnType<typeof setTimeout> | null = null;
  private hoverHideTimer: ReturnType<typeof setTimeout> | null = null;
  /** The pointer is over the hover card (keeps it open). */
  overCard = false;

  constructor(
    readonly editor: EditorController,
    readonly provider: CitationProvider,
  ) {
    this.target = new DocxCitationTarget(editor);
    this.session = new CitationSession(this.target, provider, { notify: (m, k) => editor.host.notify?.(m, k) });
    this.lastRev = editor.state.rev;
    this.stops.push(
      editor.onPatch((patch) => {
        if (patch.rev === this.lastRev) return;
        this.lastRev = patch.rev;
        this.session.documentChanged();
      }),
      editor.onText((text) => this.typed(text)),
      editor.onKey((event) => this.key(event)),
      editor.onPointer((event) => this.pointer(event)),
    );
    const changed = provider.subscribe?.(() => this.session.schedule(true, 50));
    if (changed) this.stops.push(changed);
    void this.session.open().catch(() => undefined);
  }

  dispose(): void {
    for (const stop of this.stops) stop();
    this.stops = [];
    this.session.dispose();
    this.uiState.editing?.resolve?.(null);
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
    this.uiState = { ...this.uiState, ...patch };
    for (const l of this.listeners) l();
  }

  // ── commands ─────────────────────────────────────────────────────────
  /** Insert Citation (⌃⌘C, ribbon): edits the citation at the caret, else opens Key's picker. */
  async insertCitation(): Promise<void> {
    this.closeSuggest();
    const at = await this.target.at().catch(() => null);
    if (at?.kind === "key") {
      const known = this.session.state.citations.find((c) => c.id === at.id);
      this.editCitation(at.id, known?.items ?? at.items ?? [], this.editor.toClient(at.where) ?? this.editor.caretRect());
      return;
    }
    // A selection stays: the citation goes after it (as in notes).
    if (!this.editor.state.selection.collapsed) await this.editor.run("caret.right", {});
    const anchor = this.editor.caretRect() ?? new DOMRect(window.innerWidth / 2 - 190, 120, 0, 0);
    // Key's picker answers [] for "Remove citation" (only offered when editing): nothing to insert.
    const items = await this.provider.pick({ anchor }).catch(() => null);
    if (items?.length) await this.session.insert(items);
  }

  editCitation(citationId: string, items: CiteItemRef[], rect: DOMRect | null): void {
    this.hideHover(true);
    this.setUi({ editing: { citationId, items, rect } });
  }
  /** The form for a new citation (the dev provider's picker). */
  pickWithForm(rect: DOMRect | null, initial: CiteItemRef[] = []): Promise<CiteItemRef[] | null> {
    return new Promise((resolve) => this.setUi({ editing: { citationId: null, items: initial, rect, resolve } }));
  }
  closeEditor(items: CiteItemRef[] | null): void {
    const e = this.uiState.editing;
    if (!e) return;
    this.setUi({ editing: null });
    if (e.resolve) e.resolve(items);
    else if (items && e.citationId) void this.session.edit(e.citationId, items);
  }
  async removeEditing(): Promise<void> {
    const e = this.uiState.editing;
    this.setUi({ editing: null });
    if (e?.citationId) await this.session.remove(e.citationId);
  }

  async showCitation(citationId: string): Promise<void> {
    await this.target.select(citationId).catch(() => undefined);
  }

  openSource(item: CiteItemRef): void {
    this.provider.open(item);
  }

  // ── `@` suggestions ──────────────────────────────────────────────────
  private typed(text: string): void {
    const s = this.uiState.suggest;
    if (s) {
      const query = s.query + text;
      if (query.length > MAX_QUERY || /\n/.test(text)) return this.closeSuggest();
      this.updateSuggest(query);
      return;
    }
    const chars = [...text];
    const prev = chars.length > 1 ? chars[chars.length - 2] : this.before;
    this.before = chars[chars.length - 1] ?? this.before;
    if (text.endsWith("@") && /[\s([{"“‘'—–-]/.test(prev)) {
      this.setUi({ suggest: { query: "", rect: this.editor.caretRect(), items: [], loading: true, index: 0 } });
      this.updateSuggest("");
    }
  }

  private updateSuggest(query: string): void {
    const seq = ++this.suggestSeq;
    const s = this.uiState.suggest;
    if (!s) return;
    this.setUi({ suggest: { ...s, query, loading: true, rect: this.editor.caretRect() ?? s.rect } });
    void this.provider
      .suggest(splitLocator(query).query)
      .catch(() => [] as Suggestion[])
      .then((items) => {
        if (seq !== this.suggestSeq || !this.uiState.suggest) return;
        this.setUi({ suggest: { ...this.uiState.suggest, items: items.slice(0, 8), loading: false, index: 0 } });
      });
  }

  closeSuggest(): void {
    if (this.uiState.suggest) this.setUi({ suggest: null });
    this.suggestSeq++;
  }

  moveSuggest(delta: number): void {
    const s = this.uiState.suggest;
    if (!s || !s.items.length) return;
    this.setUi({ suggest: { ...s, index: (s.index + delta + s.items.length) % s.items.length } });
  }

  /** Replaces `@query` with a citation of the chosen work (and the locator typed after it). */
  async chooseSuggestion(index = this.uiState.suggest?.index ?? 0): Promise<void> {
    const s = this.uiState.suggest;
    const item = s?.items[index];
    this.closeSuggest();
    if (!s || !item) return;
    const { locator, label } = splitLocator(s.query);
    const typed = `@${s.query}`;
    // Select what was typed since the `@`, one caret step at a time.
    for (let i = 0; i < [...typed].length; i++) await this.editor.run("caret.left", { extend: true });
    const sel = this.editor.state.selection;
    if (sel.text !== undefined && sel.text !== typed) {
      // Not what we typed (the caret moved): keep the text, cite after it.
      await this.editor.run("caret.right", {});
    }
    await this.session.insert([{ id: item.id, ...(locator ? { locator } : {}), ...(label ? { label } : {}) }]);
  }

  // ── keys ─────────────────────────────────────────────────────────────
  private key(e: KeyboardEvent): boolean {
    // ⌃⌘C: cite here, or change the citation the caret is in (as in notes; ⌘⇧C is Copy Formatting).
    if (e.code === "KeyC" && e.metaKey && e.ctrlKey && !e.altKey) {
      void this.insertCitation();
      return true;
    }
    const s = this.uiState.suggest;
    if (!s) {
      if (e.key.length > 1 && e.key !== "Shift" && e.key !== "Dead") this.before = " ";
      return false;
    }
    if (e.key === "ArrowDown" || (e.key === "n" && e.ctrlKey)) return this.moveSuggest(1), true;
    if (e.key === "ArrowUp" || (e.key === "p" && e.ctrlKey)) return this.moveSuggest(-1), true;
    if (e.key === "Enter" || e.key === "Tab") {
      if (s.items.length) {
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

  // ── pointer: hover cards, click to edit, ⌘-click to open ─────────────
  private citationOf(hover: Hover | null): KeyCitation | null {
    if (!hover) return null;
    const list = this.session.state.citations;
    if (hover.citationId) return list.find((c) => c.id === hover.citationId) ?? null;
    if (hover.kind === "link" && hover.href) return list.find((c) => c.href === hover.href) ?? null;
    return null;
  }

  private pointer(e: DocumentPointerEvent): boolean {
    const citation = this.citationOf(e.hover);
    if (e.type === "hover") {
      if (citation && e.hover) this.hoverCitation(citation, e.hover.rect);
      else this.hideHover(false);
      return false;
    }
    this.closeSuggest();
    this.before = " ";
    if (!citation || e.clicks !== 1) return false;
    if (e.mods.meta || e.mods.ctrl) {
      if (citation.items[0]) this.openSource(citation.items[0]);
      return true;
    }
    this.editCitation(citation.id, citation.items, this.editor.toClient(e.hover?.rect ?? citation.where));
    return false;
  }

  private hoverCitation(citation: KeyCitation, rect: PageRect): void {
    if (this.hoverHideTimer) clearTimeout(this.hoverHideTimer);
    this.hoverHideTimer = null;
    if (this.uiState.hover?.citationId === citation.id || this.uiState.editing) return;
    if (this.hoverTimer) clearTimeout(this.hoverTimer);
    this.hoverTimer = setTimeout(() => {
      const client = this.editor.toClient(rect);
      if (!client) return;
      this.setUi({ hover: { citationId: citation.id, items: citation.items, rect: client, previews: null } });
      const preview = this.provider.preview;
      if (!preview) return;
      void Promise.all(citation.items.slice(0, 4).map((i) => preview.call(this.provider, i).catch(() => null))).then((previews) => {
        if (this.uiState.hover?.citationId === citation.id) this.setUi({ hover: { ...this.uiState.hover, previews } });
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
