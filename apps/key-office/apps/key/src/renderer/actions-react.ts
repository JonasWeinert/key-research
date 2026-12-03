import { useEffect, useLayoutEffect, useRef } from "react";
import { bridge } from "./preload-bridge";
import { RendererActions, installRendererActions, type UiViewAdapter } from "./actions";

const registries = new WeakMap<Document, RendererActions>();
export function rendererActions(owner: Document = document): RendererActions {
  let actions = registries.get(owner);
  if (!actions) { actions = new RendererActions(owner); registries.set(owner, actions); }
  return actions;
}
export function visibleActionView(root: HTMLElement | null): boolean {
  return !!root?.isConnected && !root.closest("[hidden], [inert], [aria-hidden='true']");
}
/** Read the latest committed adapter without unregistering on every selection change. */
export function useUiView(viewId: string | undefined, adapter: UiViewAdapter): void {
  const latest = useRef(adapter);
  useLayoutEffect(() => { latest.current = adapter; });
  const hasSelection = !!adapter.selection, canSelect = !!adapter.setSelection, canReveal = !!adapter.reveal;
  useLayoutEffect(() => {
    if (!viewId) return;
    return rendererActions().register(viewId, {
      workspaceId: adapter.workspaceId,
      visible: () => latest.current.visible(),
      ...(hasSelection ? { selection: () => latest.current.selection!() } : {}),
      ...(canSelect ? { setSelection: ids => latest.current.setSelection!(ids) } : {}),
      ...(canReveal ? { reveal: anchor => latest.current.reveal!(anchor) } : {}),
    });
  }, [viewId, adapter.workspaceId, hasSelection, canSelect, canReveal]);
}
/** Shell only: native readers retain their existing reader-focus channel. */
export function useRendererActions(): void {
  useEffect(() => {
    const key = bridge();
    if (key.onActionRequest && key.actionResult) return installRendererActions({ onActionRequest: key.onActionRequest, actionResult: key.actionResult }, rendererActions());
  }, []);
}
