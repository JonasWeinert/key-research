import { useEffect, useState, useSyncExternalStore } from "react";
import type { EditorController } from "../../state/editor";
import { controllerFor, type CitationController, type UiState } from "../controller";
import type { CitationState } from "../session";

const noop = () => () => {};

export function useController(editor: EditorController): CitationController | null {
  return controllerFor(editor);
}
export function useCiteState(c: CitationController | null): CitationState | null {
  return useSyncExternalStore(c ? c.session.subscribe : noop, () => c?.session.state ?? null);
}
export function useCiteUi(c: CitationController | null): UiState | null {
  return useSyncExternalStore(c ? c.subscribe : noop, () => c?.ui ?? null);
}
/** A value loaded once per `deps` (style lists, previews). */
export function useAsync<T>(load: () => Promise<T>, deps: unknown[]): T | undefined {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    let live = true;
    void load()
      .then((v) => live && setValue(v))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, deps);
  return value;
}
