// Links to a heading, the same on every writing surface: `key://file/<id>#heading:<slug>` (a
// document in a linked folder), `key://source/<id>#heading:<slug>` (a library document) and now
// `key://note/<id>#heading:<slug>` (a note). The slug is the documents' (key-office-host's
// `extract::slug`): lowercase letters and digits, runs of anything else one dash, at most 64
// characters; a heading repeated in one document gets "-2", "-3".

const MAX = 64;

/** "Methods & Results" → "methods-results"; "***" → "section". */
export function headingSlug(text: string): string {
  let out = "";
  let dash = false;
  for (const c of text.toLowerCase()) {
    if (/[\p{L}\p{N}]/u.test(c)) {
      if (dash && out) out += "-";
      dash = false;
      out += c;
    } else dash = true;
    if ([...out].length >= MAX) break;
  }
  out = [...out].slice(0, MAX).join("").replace(/-+$/, "");
  return out || "section";
}

/** The anchors of headings in order (repeats numbered), as documents name theirs. */
export function headingAnchors(headings: string[]): string[] {
  const seen = new Map<string, number>();
  return headings.map((h) => {
    const base = headingSlug(h);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return `heading:${n === 1 ? base : `${base}-${n}`}`;
  });
}

/** A note's headings (levels 1–3, outside code fences) with their anchors. */
export function noteHeadings(markdown: string): { text: string; level: number; anchor: string }[] {
  const found: { text: string; level: number }[] = [];
  let fence: string | null = null;
  for (const line of markdown.split("\n")) {
    const open = /^\s*(```+|~~~+)/.exec(line);
    if (open) {
      if (!fence) fence = open[1][0];
      else if (open[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const m = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) found.push({ level: m[1].length, text: m[2].replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`~]/g, "").trim() });
  }
  const anchors = headingAnchors(found.map((h) => h.text));
  return found.map((h, i) => ({ ...h, anchor: anchors[i] }));
}

/** "Plan#Meth" → the note's title words and the heading's ("[[Plan#Methods" links to that heading). */
export function splitHeadingQuery(query: string): { title: string; heading: string } | null {
  const at = query.indexOf("#");
  if (at < 0) return null;
  return { title: query.slice(0, at).trim(), heading: query.slice(at + 1).trim() };
}
