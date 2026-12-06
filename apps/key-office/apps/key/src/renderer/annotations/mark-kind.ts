// How a text annotation marks its words (roadmap R5): a highlight, an underline or a
// strikethrough, in its palette colour. The readers' selection tools offer the three; the one
// picked last is what the swatches make next, in every reader.
import { useEffect, useState } from "react";
import type { AnnotationKind } from "./annotation";

export type MarkKind = Extract<AnnotationKind, "highlight" | "underline" | "strike">;
export const MARK_KINDS: readonly MarkKind[] = ["highlight", "underline", "strike"];
export const MARK_KIND_LABEL: Record<MarkKind, string> = { highlight: "Highlight", underline: "Underline", strike: "Strikethrough" };
/** The icon of each (assets/icons/key-icons.json). */
export const MARK_KIND_ICON = { highlight: "highlight", underline: "underline", strike: "strikethrough" } as const satisfies Record<MarkKind, string>;

/** The kind a text annotation draws as; any other kind (and none) is a highlight. */
export function markKindOf(annotation: { kind?: string | null } | null | undefined): MarkKind {
  const kind = annotation?.kind;
  return kind === "underline" || kind === "strike" ? kind : "highlight";
}

const KEY = "key.reader.markKind";
const listeners = new Set<(kind: MarkKind) => void>();

/** The kind the swatches make next. */
export function storedMarkKind(): MarkKind {
  try {
    return markKindOf({ kind: localStorage.getItem(KEY) });
  } catch {
    return "highlight";
  }
}

export function setStoredMarkKind(kind: MarkKind) {
  try {
    localStorage.setItem(KEY, kind);
  } catch {
    /* kept for this window only */
  }
  for (const listen of listeners) listen(kind);
}

/** The kind the swatches make next, kept in step across this window's readers. */
export function useMarkKind(): [MarkKind, (kind: MarkKind) => void] {
  const [kind, setKind] = useState(storedMarkKind);
  useEffect(() => {
    listeners.add(setKind);
    return () => void listeners.delete(setKind);
  }, []);
  return [kind, setStoredMarkKind];
}
