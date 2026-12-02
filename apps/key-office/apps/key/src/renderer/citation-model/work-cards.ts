// Which card over a cited work a writing surface shows (a document tab's, a note's): the editor's
// hover card, or one the user pinned. The store is the shell's, beside the citation model, so a
// note keeps its editor's `showWork` while org.key.office (which draws the card, ui/work-card.tsx)
// is off; nothing is drawn then.
import type { WorkCardHandle, WorkCardRequest } from "@key/office-kit/host/integration";

/** A card the Citations pane opens beside a row: before the pane or after it. */
export type CardRequest = WorkCardRequest & { placement?: "before" | "after" };

export interface ShownCard {
  id: number;
  request: CardRequest;
  anchor: DOMRect;
}

/** The one card a document tab shows (the editor's hover card, or one pinned). */
export class WorkCards {
  private shown: ShownCard | null = null;
  private listeners = new Set<() => void>();
  private next = 0;
  /** Pinned by the user (Details): a hover elsewhere doesn't take its place. */
  private held = false;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  get = () => this.shown;
  private set(shown: ShownCard | null) {
    this.shown = shown;
    for (const l of this.listeners) l();
  }

  show = (request: CardRequest): WorkCardHandle | void => {
    if (request.mode === "hover" && this.held && this.shown) return;
    const id = ++this.next;
    this.held = request.mode === "pinned";
    this.set({ id, request, anchor: request.anchor });
    return {
      move: (anchor) => this.shown?.id === id && this.set({ ...this.shown, anchor }),
      close: () => {
        // The editor's hover ended; a card the user pinned stays.
        if (this.shown?.id !== id || (this.held && request.mode === "hover")) return;
        this.held = false;
        this.set(null);
      },
    };
  };
  /** The user pinned it (Details). */
  hold(id: number) {
    if (this.shown?.id === id) this.held = true;
  }
  /** Closed by the user, or the document went. */
  close(id?: number) {
    const shown = this.shown;
    if (!shown || (id !== undefined && shown.id !== id)) return;
    this.held = false;
    this.set(null);
    shown.request.onClose?.();
  }
}
