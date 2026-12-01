import type { ChangeSet } from "@codemirror/state";
/** Apply normalized editor offsets to original disk text. Unedited CRLF/CR/LF bytes
 * stay intact, including files with mixed line endings. New lines use the first style. */
export function applyTextChanges(raw: string, changes: ChangeSet): string {
  const separator = raw.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  const edits: { from: number; to: number; text: string }[] = [];
  let rawIndex = 0, normalized = 0;
  const rawOffset = (offset: number) => {
    while (normalized < offset && rawIndex < raw.length) {
      if (raw[rawIndex] === "\r" && raw[rawIndex + 1] === "\n") rawIndex++;
      rawIndex++; normalized++;
    }
    return rawIndex;
  };
  changes.iterChanges((from, to, _fromB, _toB, insert) => {
    edits.push({ from: rawOffset(from), to: rawOffset(to), text: insert.toString().replace(/\r\n|\r|\n/g, separator) });
  });
  for (const edit of edits.reverse()) raw = raw.slice(0, edit.from) + edit.text + raw.slice(edit.to);
  return raw;
}
