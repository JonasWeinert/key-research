/** Pane navigation is shell state; document edits and unsaved checks stay in their engines. */
export interface PaneHistoryEntry<C> { title: string; contentKey?: string; content?: C }
export interface PaneHistoryView<C> extends PaneHistoryEntry<C> {
  id: string;
  kind: string;
  dirty?: boolean;
  back?: PaneHistoryEntry<C>[];
  forward?: PaneHistoryEntry<C>[];
  nav?: number;
}
export interface WebHistory {
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
}
export const paneHistoryEntry = <C>(pane: PaneHistoryEntry<C>): PaneHistoryEntry<C> => ({ title: pane.title, contentKey: pane.contentKey, content: pane.content });

export function stepPaneHistory<C, V extends PaneHistoryView<C>>(pane: V | undefined, step: number, effects: {
  views(): Iterable<V>;
  open(view: V): boolean;
  focus(viewId: string): void;
  webHistory(view: V): WebHistory | undefined;
  syncResidency(): void;
  changed(): void;
}): void {
  if (pane?.kind === "web") {
    const history = effects.webHistory(pane);
    if (step < 0 ? history?.canGoBack() : history?.canGoForward()) step < 0 ? history!.goBack() : history!.goForward();
    return;
  }
  if (!pane || pane.dirty) return;
  const from = step < 0 ? pane.back : pane.forward;
  const entry = from?.pop();
  if (!entry) return;
  const elsewhere = [...effects.views()].find(view => view !== pane && view.contentKey === entry.contentKey);
  if (elsewhere && effects.open(elsewhere)) return effects.focus(elsewhere.id);
  (step < 0 ? (pane.forward ??= []) : (pane.back ??= [])).push(paneHistoryEntry(pane));
  Object.assign(pane, entry, { dirty: false, nav: (pane.nav ?? 0) + 1 });
  effects.syncResidency();
  effects.changed();
}
