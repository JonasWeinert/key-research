// The editor's shared state and verbs. Every UI part (canvas, ribbon, dialogs, panes, citations)
// reads state from an EditorController and acts through it; none talks to the host directly
// except the canvas's tile and pointer paths. Keep this file small and stable: it is the seam
// between the teams building the UI.
import type { ComponentType } from "react";
import { createContext, useContext, useSyncExternalStore } from "react";
import type { EngineClient } from "../engine/client";
import type { CommandInfo, CommandState, DocId, FormatState, PageSize, Patch, SelectionGeometry, UiRequest, ViewState } from "../engine/protocol";
import type { HostIntegration } from "../host/integration";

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
  /** The open modal dialog, if any. */
  dialog: { id: string; props?: Record<string, unknown> } | null;
  /** Bumped when pages must be redrawn: page index → revision to draw at least. */
  pageRevs: number[];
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

const dialogs = new Map<string, DialogComponent>();
const panes = new Map<string, PaneDefinition>();
/** `ui.*` commands the egui front end implemented itself, implemented here (open a dialog, toggle a pane…). */
const uiCommands = new Map<string, (editor: EditorController, params?: unknown) => void | Promise<void>>();

/** A ribbon group contributed by another part (e.g. Citations on References). */
export interface RibbonGroupDefinition {
  /** Ribbon tab label as in command locations ("References"). */
  tab: string;
  id: string;
  title: string;
  /** Place after this built-in group title; default: first. */
  after?: string;
  component: ComponentType<{ editor: EditorController }>;
}
const ribbonGroups: RibbonGroupDefinition[] = [];
export function registerRibbonGroup(def: RibbonGroupDefinition): void {
  ribbonGroups.push(def);
}
export function ribbonGroupsFor(tab: string): RibbonGroupDefinition[] {
  return ribbonGroups.filter((g) => g.tab === tab);
}

/** Maps a user-run command lacking its input to the dialog that asks for it (egui's `input_dialog`):
 * `editor.run("para.tabs")` opens Tabs, `editor.run("insert.symbol")` opens Symbol. */
type InputDialog = (id: string, params: unknown) => string | null | undefined;
const inputDialogs: InputDialog[] = [];
export function registerInputDialog(map: InputDialog): void {
  inputDialogs.push(map);
}

export function registerDialog(id: string, component: DialogComponent): void {
  dialogs.set(id, component);
}
export function registerPane(def: PaneDefinition): void {
  panes.set(def.id, def);
}
export function registerUiCommand(id: string, run: (editor: EditorController, params?: unknown) => void | Promise<void>): void {
  uiCommands.set(id, run);
}
export function dialogFor(id: string): DialogComponent | undefined {
  return dialogs.get(id);
}
export function paneFor(id: string): PaneDefinition | undefined {
  return panes.get(id);
}
export function registeredUiCommands(): string[] {
  return [...uiCommands.keys()];
}

type Listener = () => void;

export class EditorController {
  private snapshot: EditorSnapshot;
  private listeners = new Set<Listener>();
  private patchListeners = new Set<(patch: Patch) => void>();
  private uiRequestHandlers = new Set<(request: UiRequest) => boolean>();
  commandList: CommandInfo[] = [];

  constructor(
    readonly client: EngineClient,
    readonly host: HostIntegration,
    initial: { doc: DocId; title: string; pages: PageSize[]; patch: Patch },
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
      pageRevs: (p.pages ?? initial.pages).map(() => p.rev),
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

  // ── acting ───────────────────────────────────────────────────────────
  /** Runs a command: `ui.*` ones the UI implements, everything else in the engine. */
  async run(id: string, params?: unknown): Promise<unknown> {
    const ui = uiCommands.get(id);
    if (ui) {
      await ui(this, params);
      return undefined;
    }
    for (const map of inputDialogs) {
      const name = map(id, params);
      if (name && dialogs.has(name)) {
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
  openDialog(id: string, props?: Record<string, unknown>): void {
    this.set({ dialog: { id, props } });
  }
  closeDialog(): void {
    this.set({ dialog: null });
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
      if (!handled && request.kind === "dialog" && typeof request.id === "string" && dialogs.has(request.id)) this.openDialog(request.id, request as Record<string, unknown>);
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
  if (!editor) throw new Error("useEditor outside DocxEditor");
  return editor;
}

/** Re-renders when the selected slice changes (compare by value for primitives, by identity otherwise). */
export function useEditorState<T>(select: (s: EditorSnapshot) => T): T {
  const editor = useEditor();
  return useSyncExternalStore(editor.subscribe, () => select(editor.state));
}
