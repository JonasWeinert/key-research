// Which viewers keep their rasters: one policy for PDF readers and document (DOCX) tabs across
// all windows. Viewers on screen are hot. Of the others, the WARM_VIEWERS most recently used stay
// warm (their tiles and caches stay, so switching back is instant); the rest are put away: a PDF
// reader's view is released (and its document closed in key-desktop-host), a document tab is
// suspended (its canvas drops tiles and thumbnails, key-office-host its cached tiles; the document,
// its undo and the editor stay, and it draws again when shown).
export const WARM_VIEWERS = 2;

export interface Viewer {
  id: string;
  lastUsed: number;
}

/** The viewers to put away: those not shown, beyond the warm ones (the shown ones count toward the
 *  warm set, as the PDF readers' rule always did, so two readers side by side keep no third). */
export function coldViewers<T extends Viewer>(viewers: T[], shown: ReadonlySet<string>, warm = WARM_VIEWERS): T[] {
  const keep = Math.max(0, warm - viewers.filter((v) => shown.has(v.id)).length);
  return viewers
    .filter((v) => !shown.has(v.id))
    .sort((a, b) => b.lastUsed - a.lastUsed)
    .slice(keep);
}
