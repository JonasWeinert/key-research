// How long a source takes to read, from its page range.
export type Pace = "skim" | "read" | "study";
export const PACES: { value: Pace; label: string }[] = [
  { value: "skim", label: "Skim" },
  { value: "read", label: "Read" },
  { value: "study", label: "Study" },
];
/** Minutes a page, by pace. */
const MINUTES_PER_PAGE: Record<Pace, number> = { skim: 1, read: 3, study: 6 };

/** Pages in a range like "123–145", "e1002", "12-15, 20-22" or "34". */
export function pageCount(pages: string | undefined | null): number | null {
  if (!pages) return null;
  let total = 0;
  for (const part of pages.split(/[,;]/)) {
    const range = /(\d+)\s*[-–—]\s*(\d+)/.exec(part);
    if (range) {
      const [from, to] = [Number(range[1]), Number(range[2])];
      if (to >= from) total += to - from + 1;
    } else if (/^\s*\d+\s*$/.test(part)) total += 1;
  }
  return total > 0 ? total : null;
}

export const minutes = (pages: number, pace: Pace) => pages * MINUTES_PER_PAGE[pace];

export function duration(total: number): string {
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60), rest = total % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export const QUICK = "Quick read";
export const LONG = "Long read";
export const tagFor = (total: number, longRead: number) => (total > longRead ? LONG : QUICK);
