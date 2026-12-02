// A note's citations as a document's: the same Citations pane (org.key.office's ui/references.tsx,
// beside the note), the same card over a citation (ui/work-card.tsx) and the same status item
// ("12 citations", ⌃⌘⇧C), all driven by the note editor's CitationsApi — the office kit's one
// API for every writing surface. Office lends the pane and the card (`org.key.office.citations`);
// while it is off the note has neither, and no status item to open the pane.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { citationCountLabel, citationsPaneTip, isCitationsPaneKey, type CitationsApi } from "./citation-model/surface";
import type { Invoke } from "./library-api";
import { WorkCards } from "./citation-model/work-cards";
import { useSeam } from "./contributions/seams";
import type { OfficeCitations } from "../../../../../../plugins/org.key.office/ui/index";
import { useStatusItems } from "./status-bar";

const OPEN_KEY = "key.note.citations.open";
const readOpen = () => {
  try {
    return localStorage.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
};

const EMPTY = { subscribe: () => () => {}, snapshot: () => null };

export interface NoteCitations {
  /** The editor's `onCitations`. */
  onCitations(api: CitationsApi | null): void;
  /** The editor's `showWork`: the card over a citation. */
  cards: WorkCards;
  api: CitationsApi | null;
  open: boolean;
  setOpen(open: boolean): void;
  /** ⌃⌘⇧C from anywhere in the note's tab. */
  onKeyDown(e: KeyboardEvent): boolean;
}

/** The note's citations wiring, with its status item. */
export function useNoteCitations(viewId: string, focusNote: () => void): NoteCitations {
  const [api, setApi] = useState<CitationsApi | null>(null);
  const [open, setOpenState] = useState(readOpen);
  const cards = useMemo(() => new WorkCards(), []);
  useEffect(() => () => cards.close(), [cards]);
  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next);
      try {
        localStorage.setItem(OPEN_KEY, next ? "1" : "0");
      } catch {
        /* remembered per viewer only */
      }
      if (!next) {
        cards.close();
        api?.clearFocus();
        focusNote();
      }
    },
    [api, cards, focusNote],
  );
  const office = useSeam<OfficeCitations>("org.key.office.citations");
  const source = api ?? EMPTY;
  const snap = useSyncExternalStore(source.subscribe, source.snapshot);
  useStatusItems(
    api && office ? viewId : undefined,
    snap ? [{ id: "citations", label: citationCountLabel(snap), icon: "quote", active: open, title: citationsPaneTip(open), priority: 55 }] : [],
    (id) => id === "citations" && setOpen(!open),
  );
  const onKeyDown = (e: KeyboardEvent) => {
    if (!api || !office || !isCitationsPaneKey(e)) return false;
    e.preventDefault();
    setOpen(!open);
    return true;
  };
  return { onCitations: setApi, cards, api, open, setOpen, onKeyDown };
}

/** The pane beside the note, and the card over its citations. */
export function NoteCitationsPane({ citations, invoke, workspaceId }: { citations: NoteCitations; invoke: Invoke; workspaceId: string }) {
  const { api, open, cards } = citations;
  const office = useSeam<OfficeCitations>("org.key.office.citations");
  if (!office) return null;
  const { CitationsPanel, DocumentWorkCard } = office;
  return (
    <>
      {api && open && (
        <aside className="kx-note-citations" aria-label="Citations">
          {/* ⌃⌘⇧C here reaches the note's tab (NotePage), which hides the pane. */}
          <CitationsPanel api={api} invoke={invoke} workspaceId={workspaceId} cards={cards} />
        </aside>
      )}
      <DocumentWorkCard cards={cards} invoke={invoke} workspaceId={workspaceId} />
    </>
  );
}
