// X1: what reading mode says to a screen reader about its annotations. Highlights draw as CSS
// Custom Highlights, which assistive tech does not see, so each annotated block has a button
// (ReadingMode.tsx) whose name says its annotations in words: the colour by its palette name (and
// meaning), underline or strikethrough, the words marked, and the comment. The colour is never
// the only signal (docs/design/accessibility.md).
import { markKindOf } from "../../../apps/key-office/apps/key/src/renderer/annotations/mark-kind";
import { markdownToPlainText } from "../../../apps/key-office/apps/key/src/renderer/markdown-plain-text";

/** An annotation on reading mode's text: where it is and how it looks. */
export interface ReadingAnnotation {
  part?: string;
  start: number;
  end: number;
  color: string;
  kind?: string;
  comment?: string;
}

/** The text of an item's part: its own text (""), its "caption", or a table cell ("cell:row:column"). */
export interface ReadingItemText {
  text: string;
  caption?: { text: string };
  table?: { rows: { text: string }[][] };
}

const KIND_WORD = { highlight: "highlight", underline: "underline", strike: "strikethrough" } as const;
const QUOTE_MAX = 80;

export function partText(item: ReadingItemText, part = ""): string {
  if (!part) return item.text;
  if (part === "caption") return item.caption?.text ?? "";
  const cell = /^cell:(\d+):(\d+)$/.exec(part);
  return cell ? item.table?.rows[Number(cell[1])]?.[Number(cell[2])]?.text ?? "" : "";
}

function quote(text: string): string {
  const words = text.replace(/\s+/g, " ").trim();
  return words.length > QUOTE_MAX ? `${words.slice(0, QUOTE_MAX - 1).trimEnd()}…` : words;
}

/** One annotation in words, e.g. "Green highlight (Method): “the sample was…”, comment: check n". */
export function annotationPhrase(mark: ReadingAnnotation, item: ReadingItemText, colorName: (color: string) => string): string {
  const marked = quote(partText(item, mark.part).slice(mark.start, mark.end));
  const comment = mark.comment ? markdownToPlainText(mark.comment).replace(/\s+/g, " ").trim() : "";
  return `${colorName(mark.color)} ${KIND_WORD[markKindOf(mark)]}${marked ? `: “${marked}”` : ""}${comment ? `, comment: ${comment}` : ""}`;
}

/** The name of a block's annotations button: every annotation on it, in reading order. */
export function annotationsLabel(marks: ReadingAnnotation[], item: ReadingItemText, colorName: (color: string) => string): string {
  const ordered = [...marks].sort((a, b) => (a.part ?? "").localeCompare(b.part ?? "") || a.start - b.start);
  const phrases = ordered.map((mark) => annotationPhrase(mark, item, colorName));
  return phrases.length === 1 ? phrases[0] : `${phrases.length} annotations: ${phrases.join("; ")}`;
}

/** A palette colour's spoken name: "Green", or "Green (Method)" when it has a meaning. */
export function spokenColor(entry: { name: string; meaning?: string } | undefined, color: string): string {
  if (!entry) return color.charAt(0).toUpperCase() + color.slice(1);
  return entry.meaning ? `${entry.name} (${entry.meaning})` : entry.name;
}
