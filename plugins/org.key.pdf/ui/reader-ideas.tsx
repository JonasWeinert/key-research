// R9 in the PDF reader and its reading mode: a highlight's idea menu (Promote to a new idea, or add
// it to one) and its "Promoted to “…”" mark, from org.key.ideas's seam (renderer/annotations/ideas).
// Neither shows while that plugin is off, nor for a PDF from the web (not in the library).
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { promotedText as describe, useIdeas, usePromotedIdeas } from "../../../apps/key-office/apps/key/src/renderer/annotations/ideas";

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

export interface ReaderIdeas {
  onIdea?: (annotationId: string, anchor: HTMLElement) => void;
  promotedText: (annotationId: string) => string;
  /** The open idea menu, if any. */
  menu: ReactNode;
}

/** `workspaceId` is the typed workspace (left out: no typed actions); `hash` the PDF's, to find its library source. */
export function useReaderIdeas(invoke: Invoke | undefined, workspaceId: string | undefined, hash: string | undefined, inLibrary: boolean): ReaderIdeas {
  const ideas = useIdeas();
  const [sourceId, setSourceId] = useState<string>();
  useEffect(() => {
    setSourceId(undefined);
    if (!ideas || !invoke || !workspaceId || !hash || !inLibrary) return;
    let live = true;
    invoke<{ items: { id: string }[] }>("store_sources", { ids: [hash], limit: 1, scope: "all" }).then(
      (found) => live && setSourceId(found.items[0]?.id),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [ideas, invoke, workspaceId, hash, inLibrary]);
  const marks = usePromotedIdeas(workspaceId, sourceId);
  const [open, setOpen] = useState<{ ids: string[]; anchor: DOMRect }>();
  const promotedText = useCallback((id: string) => describe(marks.get(id)), [marks]);
  // The card the button is on closes as the menu opens: the menu hangs where the button was.
  const onIdea = useCallback((id: string, anchor: HTMLElement) => setOpen({ ids: [id], anchor: anchor.getBoundingClientRect() }), []);
  const Chooser = ideas?.IdeaChooser;
  return {
    onIdea: ideas && workspaceId && sourceId ? onIdea : undefined,
    promotedText,
    menu: Chooser && workspaceId && open ? <Chooser workspaceId={workspaceId} annotationIds={open.ids} anchor={open.anchor} onClose={() => setOpen(undefined)} /> : null,
  };
}
