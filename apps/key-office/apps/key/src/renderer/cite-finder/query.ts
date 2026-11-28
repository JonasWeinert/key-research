// What the citation finder reads from its search field: "smith 2020 p. 12" searches "smith"
// in works from 2020 and cites page 12 of the one picked. A locator is read from the end of
// the query (as notes read "smith p. 12"), a year from a standalone four-digit number.
import type { CiteItem } from "../cite";

export const LOCATOR_LABELS = ["page", "chapter", "section", "paragraph", "figure", "table", "line", "volume", "note"] as const;
export type LocatorLabel = (typeof LOCATOR_LABELS)[number];

/** How a locator may be written before its number, per label. */
const LOCATOR_WORDS: [RegExp, LocatorLabel][] = [
  [/^(?:pp?\.?|pages?)$/i, "page"],
  [/^(?:ch(?:ap)?\.?|chapters?)$/i, "chapter"],
  [/^(?:sec(?:t)?\.?|sections?|§§?)$/i, "section"],
  [/^(?:para\.?|paragraphs?|¶)$/i, "paragraph"],
  [/^(?:figs?\.?|figures?)$/i, "figure"],
  [/^(?:tab\.?|tables?)$/i, "table"],
  [/^(?:ll?\.|lines?)$/i, "line"],
  [/^(?:vols?\.?|volumes?)$/i, "volume"],
  [/^(?:nn?\.|notes?)$/i, "note"],
];

/** A locator value: "12", "12-14", "12–14", "iv", "12f". */
const VALUE = String.raw`(\d+[a-z]?(?:\s*[-–—]\s*\d+[a-z]?)?|[ivxlcdm]+(?:\s*[-–—]\s*[ivxlcdm]+)?)`;
const TAIL = new RegExp(String.raw`^(.*?)(?:^|[\s,;])((?:pp?|pages?|ch(?:ap)?|chapters?|sec(?:t)?|sections?|§§?|para|paragraphs?|¶|figs?|figures?|tab|tables?|ll?|lines?|vols?|volumes?|nn?|notes?)\.?)\s*${VALUE}\s*$`, "i");

export interface CiteQuery {
  /** What is searched for. */
  text: string;
  /** A year the works must be from. */
  year?: string;
  /** Where in the work picked next ("p. 12" → page 12). */
  locator?: { label: LocatorLabel; locator: string };
}

export function parseCiteQuery(raw: string): CiteQuery {
  let text = raw.trim();
  let locator: CiteQuery["locator"];
  const tail = TAIL.exec(text);
  if (tail) {
    // "l." and "n." need their dot: "smith n 4" searches for it.
    const label = LOCATOR_WORDS.find(([pattern]) => pattern.test(tail[2]))?.[1];
    if (label) {
      locator = { label, locator: tail[3].replace(/\s*[-—]\s*/g, "–").replace(/\s*–\s*/g, "–") };
      text = tail[1].replace(/[\s,;]+$/, "");
    }
  }
  let year: string | undefined;
  const years = [...text.matchAll(/(?:^|\s|\()((?:1[5-9]|20)\d\d)[a-z]?\)?(?=\s|,|$)/g)];
  if (years.length === 1) {
    year = years[0][1];
    text = (text.slice(0, years[0].index) + " " + text.slice(years[0].index! + years[0][0].length)).replace(/\s+/g, " ").replace(/[\s,]+$/, "").trim();
  }
  return { text, ...(year ? { year } : {}), ...(locator ? { locator } : {}) };
}

const SHORT: Record<string, string> = { page: "p.", chapter: "ch.", section: "§", paragraph: "para.", figure: "fig.", table: "table", line: "l.", volume: "vol.", note: "n." };

/** "p. 12", "ch. 3": a locator as the finder's chips show it. */
export const locatorText = (item: Pick<CiteItem, "label" | "locator">) => (item.locator ? `${SHORT[item.label || "page"] ?? item.label} ${item.locator}` : "");

/** Only what is set, so the citation keeps short items. */
export function cleanItem(item: CiteItem): CiteItem {
  const out: CiteItem = { id: item.id };
  for (const key of ["locator", "label", "prefix", "suffix"] as const) {
    const value = item[key]?.trim();
    if (value && !(key === "label" && (value === "page" || !item.locator?.trim()))) out[key] = value;
  }
  if (item.suppressAuthor) out.suppressAuthor = true;
  if (item.authorOnly) out.authorOnly = true;
  if (item.narrative) out.narrative = true;
  return out;
}
