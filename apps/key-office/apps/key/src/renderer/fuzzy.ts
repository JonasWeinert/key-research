/** Subsequence match; higher is better, -1 when the query does not match. */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 0;
  if (t.startsWith(q)) return 1000 - t.length;
  const word = t.indexOf(` ${q}`);
  if (word >= 0) return 800 - word;
  const sub = t.indexOf(q);
  if (sub >= 0) return 600 - sub;
  let score = 0;
  let last = -1;
  for (const ch of q) {
    const at = t.indexOf(ch, last + 1);
    if (at < 0) return -1;
    score += at === last + 1 ? 6 : 1;
    last = at;
  }
  return score;
}

/** A command's match: its label's letters in order, or its keywords as written. Scattered
 *  letters across a long keyword list (a help topic's) would match almost any query and put the
 *  command above what was searched for. */
export function commandScore(query: string, command: { label: string; keywords?: string }): number {
  const keywords = command.keywords ?? "";
  const inKeywords = !!query && keywords.toLowerCase().includes(query.toLowerCase());
  return Math.max(fuzzyScore(query, command.label), inKeywords ? fuzzyScore(query, `${command.label} ${keywords}`) : -1);
}
