export interface ReaderHorizontalGeometry {
  baseContentWidth: number;
  contentWidth: number;
  pageLeft: (pageWidth: number) => number;
}

/**
 * Keeps pages centred in the real viewport while adding trailing scroll room
 * for a floating panel. The panel therefore overlays the page at rest, but
 * the user can scroll exactly `panelInset` farther to uncover its right edge.
 */
export function readerHorizontalGeometry(
  viewportWidth: number,
  widestPageWidth: number,
  pagePadding: number,
  panelInset: number,
): ReaderHorizontalGeometry {
  const baseContentWidth = Math.max(
    viewportWidth,
    widestPageWidth + pagePadding * 2,
  );
  return {
    baseContentWidth,
    contentWidth: baseContentWidth + Math.max(0, panelInset),
    pageLeft: pageWidth => (baseContentWidth - pageWidth) / 2,
  };
}

/**
 * The zoom (relative to fitting the widest page to the view's width) at which the tallest
 * page fits the view's height below a floating toolbar: "Fit page".
 */
export function fitPageZoom(
  viewportWidth: number,
  viewportHeight: number,
  widestPageWidth: number,
  tallestPageHeight: number,
  pagePadding: number,
  topInset: number,
  columns = 1,
  pageGap = 0,
): number {
  const widthScale = fitWidthScale(viewportWidth, widestPageWidth, pagePadding, columns, pageGap);
  const heightScale = Math.max(0.05, (viewportHeight - topInset - pagePadding * 2) / Math.max(1, tallestPageHeight));
  return Math.min(5, Math.max(0.2, heightScale / widthScale));
}

/** One page per row, or two side by side (pages 1–2, 3–4, …): the reader's page layout. */
export type ReaderSpread = 'single' | 'two';

/** Columns a layout draws: two pages need at least two pages to show. */
export function spreadColumns(spread: ReaderSpread, pageCount: number): 1 | 2 {
  return spread === 'two' && pageCount > 1 ? 2 : 1;
}

/** The scale at which a row of `columns` of the widest page fills the view's width. */
export function fitWidthScale(viewportWidth: number, widestPageWidth: number, pagePadding: number, columns = 1, pageGap = 0) {
  return Math.max(0.05, (viewportWidth - pagePadding * 2 - pageGap * (columns - 1)) / (Math.max(1, widestPageWidth) * columns));
}

/**
 * Places pages in rows of `columns`, each centred in a column `slotWidth` wide, the row
 * starting at `rowLeft`; a row is as tall as its tallest page. Returns each page's place and
 * where the next row would start.
 */
export function placePageRows(
  sizes: ReadonlyArray<{ width: number; height: number }>,
  columns: 1 | 2,
  slotWidth: number,
  rowLeft: number,
  firstTop: number,
  pageGap: number,
): { places: Array<{ left: number; top: number }>; end: number } {
  const places: Array<{ left: number; top: number }> = [];
  let top = firstTop;
  for (let start = 0; start < sizes.length; start += columns) {
    let rowHeight = 0;
    for (let column = 0; column < columns && start + column < sizes.length; column += 1) {
      const size = sizes[start + column];
      places.push({ left: rowLeft + column * (slotWidth + pageGap) + (slotWidth - size.width) / 2, top });
      rowHeight = Math.max(rowHeight, size.height);
    }
    top += rowHeight + pageGap;
  }
  return { places, end: top };
}

/** Half-open page range intersecting a viewport. No DOM reads; O(log pages). */
export function readerPageWindow(
  pages: ReadonlyArray<{ top: number; height: number }>, top: number, bottom: number,
): [number, number] {
  let low = 0, high = pages.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (pages[middle].top + pages[middle].height < top) low = middle + 1;
    else high = middle;
  }
  const first = low;
  high = pages.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (pages[middle].top <= bottom) low = middle + 1;
    else high = middle;
  }
  return [first, low];
}
