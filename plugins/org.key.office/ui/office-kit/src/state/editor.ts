// The editor's shared state and verbs. Every UI part (canvas, ribbon, dialogs, panes, citations)
// reads state from an EditorController and acts through it; none talks to the host directly
// except the canvas's tile and pointer paths. Keep this file small and stable: it is the seam
// between the teams building the UI.
import type { ComponentType } from "react";
import { createContext, useContext, useSyncExternalStore } from "react";
import type { EngineClient } from "../engine/client";
import type { CommandInfo, CommandState, DocId, FormatState, Hover, Modifiers, PageRect, PageSize, Patch, SelectionGeometry, UiRequest, ViewState } from "../engine/protocol";
import type { HostIntegration, ProofingHost } from "../host/integration";
import type { Op } from "../canvas/input-queue";

/** Dialogs a host with its own proofing setup (`HostIntegration.proofing`) replaces with its settings. */
export const HOST_PROOFING_DIALOGS: Record<string, Parameters<ProofingHost["openSettings"]>[0]> = {
  dictionary: "dictionary",
  autoCorrect: "autocorrect",
};
import type { CitationTarget } from "../citations/model";
import type { RibbonSpec } from "../ribbon/model";

export interface EditorSnapshot {
  doc: DocId;
  rev: number;
  dirty: boolean;
  title: string;
  pages: PageSize[];
  selection: SelectionGeometry;
  format: FormatState;
  view: ViewState;
  commands: Record<string, CommandState>;
  /** Panes shown on the right (or left for navigation), by id. */
  panes: string[];
  /** The topmost open modal dialog, if any. */
  dialog: { id: string; props?: Record<string, unknown> } | null;
  /** Every open dialog, bottom first: one opened while another is open (TOC › Modify, Styles ›
   *  Modify › Format) shows over it, and closing it shows its parent again. */
  dialogs: OpenDialog[];
  /** Bumped when pages must be redrawn: page index → revision to draw at least. */
  pageRevs: number[];
  /** The document's context menu (the canvas opens it on a right click; RibbonOverlays draws it). */
  contextMenu: ContextMenuRequest | null;
  /** Find/Replace highlights the canvas draws (the find UI sets them); `current` is the selected match. */
  highlights: { rects: PageRect[]; current: number | null; match?: number[]; count?: number } | null;
  /** Marks other parts draw over the document (citations as objects), by owner; the canvas draws
   *  them under the selection, each rectangle with its class (styled by the owner's CSS). */
  decorations: Record<string, Decoration[]>;
}

/** A rectangle the canvas draws over the document for another part (`setDecorations`). */
export interface Decoration {
  rect: PageRect;
  className: string;
  /** A line instead of a box (squiggles under turned text): drawn from the first point to the
   *  second, page points, as a strip `rect.h` points thick centred on it; `rect` is its bounds. */
  line?: [[number, number], [number, number]];
  /** The line's thickness in CSS pixels whatever the zoom (squiggles), instead of `rect.h` points. */
  thickness?: number;
}

/** A text story beside the document's pages (a deck's speaker notes): while it is `active` (being
 *  edited), `EditorController.focus()` gives it the keyboard and caret popovers open at its caret. */
export interface TextStory {
  active(): boolean;
  focus(): void;
  /** Its caret in client px, null when it has none. */
  caretRect(): DOMRect | null;
}

/** Where and over what the user right-clicked the document. */
export interface ContextMenuRequest {
  clientX: number;
  clientY: number;
  /** What the pointer was over (link, citation, comment…), if anything. */
  hover: Hover | null;
  /** The click's place in page points. */
  at: { page: number; x: number; y: number } | null;
}

/** An open dialog: `key` tells two of the same dialog apart. */
export interface OpenDialog {
  key: number;
  id: string;
  props?: Record<string, unknown>;
}

/** A dialog: rendered as a Key sheet; resolves by calling `close`. */
export type DialogComponent = ComponentType<{ editor: EditorController; props?: Record<string, unknown>; close: () => void }>;
/** A side pane (Navigation, Styles, Comments, Reviewing, Selection, Proofing, Citations…). */
export interface PaneDefinition {
  id: string;
  title: string;
  side: "left" | "right";
  component: ComponentType<{ editor: EditorController; close: () => void }>;
}

/** A ribbon group contributed by another part (e.g. Citations on References). */
export interface RibbonGroupDefinition {
  /** Ribbon tab label as in command locations ("References"). */
  tab: string;
  id: string;
  title: string;
  /** Place after this built-in group title; default: first. */
  after?: string;
  /** The group has a compact size (small stacked buttons, icons) the ribbon may use before
   *  folding it into one button when the window is narrow; it gets `compact` then. */
  compact?: boolean;
  component: ComponentType<{ editor: EditorController; compact?: boolean }>;
}

/** Maps a user-run command lacking its input to the dialog that asks for it (egui's `input_dialog`):
 * `editor.run("para.tabs")` opens Tabs, `editor.run("insert.symbol")` opens Symbol. */
export type InputDialog = (id: string, params: unknown) => string | null | undefined;
export type UiCommand = (editor: EditorController, params?: unknown) => void | Promise<void>;

/** What an editor kind (DOCX, PPTX) contributes: its dialogs, panes, `ui.*` commands, ribbon
 *  groups and input dialogs, its ribbon, and the slots the kit's parts leave to it. Lookups fall
 *  back to the parent: the kit's own registrations (`kitRegistry`) are every editor's. */
export class EditorRegistry {
  private dialogs = new Map<string, DialogComponent>();
  private panes = new Map<string, PaneDefinition>();
  /** `ui.*` commands the egui front end implemented itself, implemented here (open a dialog, toggle a pane…). */
  private uiCommands = new Map<string, UiCommand>();
  private ribbonGroups: RibbonGroupDefinition[] = [];
  private inputDialogs: InputDialog[] = [];
  /** The editor's ribbon: tabs, contextual tabs, Quick Access Toolbar defaults, strip buttons. */
  ribbon?: RibbonSpec;
  /** The document as a citation target (`citations/`): without one, the editor has no citations. */
  citationTarget?: (editor: EditorController) => CitationTarget;
  /** Drawn at the top of the right pane column (DOCX: the Read Aloud player). */
  columnAccessory?: ComponentType<{ editor: EditorController }>;

  constructor(readonly parent?: EditorRegistry) {}

  registerDialog(id: string, component: DialogComponent): void {
    this.dialogs.set(id, component);
  }
  registerPane(def: PaneDefinition): void {
    this.panes.set(def.id, def);
  }
  registerUiCommand(id: string, run: UiCommand): void {
    this.uiCommands.set(id, run);
  }
  registerRibbonGroup(def: RibbonGroupDefinition): void {
    this.ribbonGroups.push(def);
  }
  registerInputDialog(map: InputDialog): void {
    this.inputDialogs.push(map);
  }
  dialogFor(id: string): DialogComponent | undefined {
    return this.dialogs.get(id) ?? this.parent?.dialogFor(id);
  }
  paneFor(id: string): PaneDefinition | undefined {
    return this.panes.get(id) ?? this.parent?.paneFor(id);
  }
  uiCommand(id: string): UiCommand | undefined {
    return this.uiCommands.get(id) ?? this.parent?.uiCommand(id);
  }
  ribbonGroupsFor(tab: string): RibbonGroupDefinition[] {
    return [...(this.parent?.ribbonGroupsFor(tab) ?? []), ...this.ribbonGroups.filter((g) => g.tab === tab)];
  }
  inputDialogList(): InputDialog[] {
    return [...(this.parent?.inputDialogList() ?? []), ...this.inputDialogs];
  }
  registeredUiCommands(): string[] {
    return [...new Set([...(this.parent?.registeredUiCommands() ?? []), ...this.uiCommands.keys()])];
  }
  /** Every registered dialog id (the dev sweep walks them). */
  registeredDialogs(): string[] {
    return [...new Set([...(this.parent?.registeredDialogs() ?? []), ...this.dialogs.keys()])];
  }
  /** Every registered pane. */
  registeredPanes(): PaneDefinition[] {
    const out = new Map((this.parent?.registeredPanes() ?? []).map((p) => [p.id, p]));
    for (const p of this.panes.values()) out.set(p.id, p);
    return [...out.values()];
  }
}

/** The kit's own registrations (the ribbon's and canvas's `ui.*` commands): every editor's. */
export const kitRegistry = new EditorRegistry();
export function registerRibbonGroup(def: RibbonGroupDefinition): void {
  kitRegistry.registerRibbonGroup(def);
}
export function registerInputDialog(map: InputDialog): void {
  kitRegistry.registerInputDialog(map);
}
export function registerDialog(id: string, component: DialogComponent): void {
  kitRegistry.registerDialog(id, component);
}
export function registerPane(def: PaneDefinition): void {
  kitRegistry.registerPane(def);
}
export function registerUiCommand(id: string, run: UiCommand): void {
  kitRegistry.registerUiCommand(id, run);
}

type Listener = () => void;

/** Page geometry on screen; the canvas registers it (`setViewport`). */
export interface DocumentViewport {
  /** Viewport-relative CSS px rect of a page rectangle, or null when that page isn't laid out. */
  toClient(rect: PageRect): DOMRect | null;
  /** Scrolls so the page rectangle is visible. */
  reveal?(rect: PageRect): void;
  /** The zoom shown (fit modes resolved), 1 = 100 %. */
  shownZoom?(): number;
}
/** Pointer activity over the document the canvas reports (`notifyPointer`) for overlays (citations, links). */
export type DocumentPointerEvent =
  | { type: "hover"; hover: Hover | null; clientX: number; clientY: number }
  | { type: "click"; hover: Hover | null; mods: Modifiers; clientX: number; clientY: number; clicks: number };

export class EditorController {
  private snapshot: EditorSnapshot;
  private listeners = new Set<Listener>();
  private patchListeners = new Set<(patch: Patch) => void>();
  private uiRequestHandlers = new Set<(request: UiRequest) => boolean>();
  commandList: CommandInfo[] = [];
  private viewportRef: DocumentViewport | null = null;
  private keyHandlers = new Set<(event: KeyboardEvent) => boolean>();
  private textListeners = new Set<(text: string) => void>();
  private pointerHandlers = new Set<(event: DocumentPointerEvent) => boolean | void>();
  private inputs = new Map<Element, (op: Op<unknown>) => void>();

  constructor(
    readonly client: EngineClient,
    readonly host: HostIntegration,
    initial: { doc: DocId; title: string; pages: PageSize[]; patch: Patch },
    /** The editor kind's dialogs, panes, `ui.*` commands and ribbon (the kit's own without). */
    readonly registry: EditorRegistry = kitRegistry,
  ) {
    const p = initial.patch;
    this.snapshot = {
      doc: initial.doc,
      rev: p.rev,
      dirty: p.dirty,
      title: initial.title,
      pages: p.pages ?? initial.pages,
      selection: p.selection,
      format: p.format,
      view: p.view ?? { mode: "print", zoom: 1, showMarks: false, rulers: false, gridlines: false, navigationPane: false },
      commands: p.commands ?? {},
      panes: [],
      dialog: null,
      dialogs: [],
      pageRevs: (p.pages ?? initial.pages).map(() => p.rev),
      contextMenu: null,
      highlights: null,
      decorations: {},
    };
  }

  // ── reading ──────────────────────────────────────────────────────────
  get state(): EditorSnapshot {
    return this.snapshot;
  }
  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  /** Every patch as it arrives (canvas: tiles to refresh, caret; citations: re-scan). */
  onPatch(listener: (patch: Patch) => void): () => void {
    this.patchListeners.add(listener);
    return () => this.patchListeners.delete(listener);
  }
  /** Handle an engine UI request; return true when handled. */
  onUiRequest(handler: (request: UiRequest) => boolean): () => void {
    this.uiRequestHandlers.add(handler);
    return () => this.uiRequestHandlers.delete(handler);
  }
  command(id: string): CommandState {
    return this.snapshot.commands[id] ?? { enabled: true };
  }
  info(id: string): CommandInfo | undefined {
    return this.commandList.find((c) => c.id === id);
  }

  // ── overlays (canvas reports, others listen) ───────────────────────────
  /** The canvas registers how page points map to the screen (null on unmount). */
  setViewport(viewport: DocumentViewport | null): void {
    this.viewportRef = viewport;
  }
  get viewport(): DocumentViewport | null {
    return this.viewportRef;
  }
  /** Client rect of a page rectangle (null without a canvas). */
  toClient(rect: PageRect | null | undefined): DOMRect | null {
    return rect ? (this.viewportRef?.toClient(rect) ?? null) : null;
  }
  /** Client rect of the caret (popovers anchored at the caret): the story's while one is being
   *  edited ([`setStory`]), else the page's. */
  caretRect(): DOMRect | null {
    if (this.story?.active()) {
      const r = this.story.caretRect();
      if (r) return r;
    }
    const c = this.snapshot.selection.caret;
    return c ? this.toClient({ page: c.page, x: c.x, y: c.y, w: 1, h: c.h }) : null;
  }
  /** Keys before the canvas handles them (menus open over the document); return true to consume. */
  onKey(handler: (event: KeyboardEvent) => boolean): () => void {
    this.keyHandlers.add(handler);
    return () => this.keyHandlers.delete(handler);
  }
  /** A view registers the element it takes keyboard input in and its ordered input queue. */
  registerInput(el: Element, send: (op: Op<unknown>) => void): () => void {
    this.inputs.set(el, send);
    return () => {
      if (this.inputs.get(el) === send) this.inputs.delete(el);
    };
  }
  /** Whether one of its views has the keyboard (the menu bar's commands act on that editor). */
  hasFocus(): boolean {
    const active = typeof document !== "undefined" ? document.activeElement : null;
    return !!active && [...this.inputs.keys()].some((el) => el === active || el.contains(active));
  }
  /** Sends `op` through the queue of the view whose input element is `el` (Key's Vim layer, in
   *  order with the keys typed there); false when no view takes input there. */
  sendInput<R>(el: Element, op: Op<R>): boolean {
    const send = this.inputs.get(el);
    if (!send) return false;
    send(op as Op<unknown>);
    return true;
  }
  /** The canvas calls this on keydown first; true = consumed (preventDefault, don't send to the host). */
  handleKey(event: KeyboardEvent): boolean {
    for (const h of [...this.keyHandlers].reverse()) if (h(event)) return true;
    return false;
  }
  /** Text the user typed or committed (after its patch was applied). */
  onText(listener: (text: string) => void): () => void {
    this.textListeners.add(listener);
    return () => this.textListeners.delete(listener);
  }
  /** The canvas calls this after `input.text` / `input.commitComposition` answered. */
  notifyText(text: string): void {
    for (const l of this.textListeners) l(text);
  }
  /** Hover and clicks over the document; a click handler returning true consumes it. */
  onPointer(handler: (event: DocumentPointerEvent) => boolean | void): () => void {
    this.pointerHandlers.add(handler);
    return () => this.pointerHandlers.delete(handler);
  }
  /** The canvas calls this with `pointer.move`'s hover and after `pointer.up` of a click; true = consumed. */
  notifyPointer(event: DocumentPointerEvent): boolean {
    let consumed = false;
    for (const h of this.pointerHandlers) if (h(event) === true) consumed = true;
    return consumed;
  }

  // ── canvas services (the canvas registers them; anyone may call) ───────
  private focusHandler: (() => void) | null = null;
  private story: TextStory | null = null;
  /** The canvas registers how to take keyboard focus back (null on unmount). */
  setFocusHandler(handler: (() => void) | null): void {
    this.focusHandler = handler;
  }
  /** A second text story beside the pages (a deck's speaker notes) registers itself; the returned
   *  function takes it away. One at a time: a newer one replaces it. */
  setStory(story: TextStory): () => void {
    this.story = story;
    return () => {
      if (this.story === story) this.story = null;
    };
  }
  /** Returns keyboard focus to the document (after a ribbon click, a dialog closed…): to the story
   *  while it is being edited, else to the pages. */
  focus(): void {
    if (this.story?.active()) this.story.focus();
    else this.focusHandler?.();
  }
  /** Scrolls the document so the page rectangle is visible. */
  reveal(rect: PageRect): void {
    this.viewportRef?.reveal?.(rect);
  }
  openContextMenu(request: ContextMenuRequest): void {
    this.set({ contextMenu: request });
  }
  closeContextMenu(): void {
    if (this.snapshot.contextMenu) this.set({ contextMenu: null });
  }
  /** Find highlights to draw (null clears them). */
  setHighlights(highlights: { rects: PageRect[]; current: number | null; match?: number[]; count?: number } | null): void {
    this.set({ highlights });
  }
  /** Replaces what `owner` draws over the document (null or [] clears it). */
  setDecorations(owner: string, list: Decoration[] | null): void {
    const next = { ...this.snapshot.decorations };
    if (list?.length) next[owner] = list;
    else if (owner in next) delete next[owner];
    else return;
    this.set({ decorations: next });
  }

  // ── acting ───────────────────────────────────────────────────────────
  /** Runs a command: `ui.*` ones the UI implements, everything else in the engine. */
  async run(id: string, params?: unknown): Promise<unknown> {
    const ui = this.registry.uiCommand(id);
    if (ui) {
      await ui(this, params);
      return undefined;
    }
    for (const map of this.registry.inputDialogList()) {
      const name = map(id, params);
      if (name && this.registry.dialogFor(name)) {
        this.openDialog(name, { ...((params as Record<string, unknown> | undefined) ?? {}), command: id });
        return undefined;
      }
    }
    const { value, patch } = await this.client.run("cmd.run", { doc: this.snapshot.doc, id, params });
    this.apply(patch);
    return value;
  }
  /** Gallery hover preview; `null` ends it. */
  async preview(id: string | null, params?: unknown): Promise<void> {
    const { patch } = await this.client.run("cmd.preview", { doc: this.snapshot.doc, id, params });
    this.apply(patch);
  }
  /** Refreshes states for commands now visible (ribbon tab switch, menu open). */
  async refreshStates(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const states = await this.client.run("cmd.states", { doc: this.snapshot.doc, ids });
    this.set({ commands: { ...this.snapshot.commands, ...states } });
  }
  private dialogKey = 0;
  /** Opens a dialog over any already open (a dialog that hands over to another closes itself first). */
  openDialog(id: string, props?: Record<string, unknown>): void {
    // The host keeps spelling and AutoCorrect for every editor: its settings, not the editor's dialogs.
    const topic = HOST_PROOFING_DIALOGS[id];
    if (topic && this.host.proofing) return this.host.proofing.openSettings(topic);
    this.setDialogs([...this.snapshot.dialogs, { key: ++this.dialogKey, id, props }]);
  }
  /** Closes the dialog `key` (and any it opened), else the topmost one. */
  closeDialog(key?: number): void {
    const list = this.snapshot.dialogs;
    if (!list.length) return;
    const at = key === undefined ? list.length - 1 : list.findIndex((d) => d.key === key);
    if (at < 0) return;
    this.setDialogs(list.slice(0, at));
  }
  private setDialogs(dialogs: OpenDialog[]): void {
    const top = dialogs[dialogs.length - 1];
    this.set({ dialogs, dialog: top ? { id: top.id, props: top.props } : null });
  }
  /** View state the engine doesn't keep (PPTX: zoom, fit, Normal / Slide Sorter) is the UI's. */
  setView(view: ViewState): void {
    this.set({ view });
  }
  togglePane(id: string, show?: boolean): void {
    const shown = this.snapshot.panes.includes(id);
    const want = show ?? !shown;
    if (want === shown) return;
    this.set({ panes: want ? [...this.snapshot.panes, id] : this.snapshot.panes.filter((p) => p !== id) });
  }

  /** Applies a patch from any call (the canvas's input/pointer calls too). */
  apply(patch: Patch): void {
    const s = this.snapshot;
    const next: Partial<EditorSnapshot> = {
      rev: patch.rev,
      dirty: patch.dirty,
      selection: patch.selection,
      format: patch.format,
    };
    if (patch.pages) next.pages = patch.pages;
    if (patch.view) next.view = patch.view;
    if (patch.title) next.title = patch.title;
    if (patch.commands) next.commands = { ...s.commands, ...patch.commands };
    // The host's find highlights (`current`/`match` index matches, not rects).
    if (patch.find !== undefined) next.highlights = patch.find ? { rects: patch.find.rects, current: patch.find.current, match: patch.find.match, count: patch.find.count } : null;
    const pages = patch.pages ?? s.pages;
    if (patch.changedPages || patch.pages) {
      const revs = pages.map((_, i) => s.pageRevs[i] ?? patch.rev);
      const changed = patch.changedPages === "all" || !patch.changedPages ? pages.map((_, i) => i) : patch.changedPages;
      for (const i of changed) if (i < revs.length) revs[i] = patch.rev;
      next.pageRevs = revs;
    }
    this.set(next);
    if (patch.dirty !== s.dirty || (patch.title && patch.title !== s.title)) this.host.onStatus?.({ dirty: patch.dirty, title: patch.title ?? s.title });
    for (const l of this.patchListeners) l(patch);
    for (const request of patch.uiRequests ?? []) {
      let handled = false;
      for (const h of this.uiRequestHandlers) if (h(request)) { handled = true; break; }
      if (!handled && request.kind === "dialog" && typeof request.id === "string" && this.registry.dialogFor(request.id)) this.openDialog(request.id, request as Record<string, unknown>);
    }
  }

  private set(partial: Partial<EditorSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    for (const l of this.listeners) l();
  }
}

export const EditorContext = createContext<EditorController | null>(null);

export function useEditor(): EditorController {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("useEditor outside an editor");
  return editor;
}

/** Re-renders when the selected slice changes (compare by value for primitives, by identity otherwise). */
export function useEditorState<T>(select: (s: EditorSnapshot) => T): T {
  const editor = useEditor();
  return useSyncExternalStore(editor.subscribe, () => select(editor.state));
}
