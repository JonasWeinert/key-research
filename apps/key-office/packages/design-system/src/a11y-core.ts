// F10: the accessibility kit's pure parts, with no DOM: which item a key moves to, and the ARIA
// position of a row in a virtual list. The hooks in a11y.tsx use them, and @key/plugin-ui
// re-exports them for sandboxed plugins (their kit nodes are drawn by Key, which keeps focus).

export type Orientation = "vertical" | "horizontal" | "both";

/** The index a key moves to among `count` items from `index`, or undefined for a key that does
 *  not move: arrows along `orientation`, Home and End; `loop` wraps at the ends. `disabled`
 *  items are skipped. */
export function rovingNext(key: string, index: number, count: number, options: { orientation?: Orientation; loop?: boolean; rtl?: boolean; disabled?: (i: number) => boolean } = {}): number | undefined {
  if (count <= 0) return undefined;
  const { orientation = "vertical", loop = true, rtl = false, disabled = () => false } = options;
  const vertical = orientation !== "horizontal";
  const horizontal = orientation !== "vertical";
  let step = 0;
  let from = index;
  if (key === "Home") (step = 1), (from = -1);
  else if (key === "End") (step = -1), (from = count);
  else if (vertical && key === "ArrowDown") step = 1;
  else if (vertical && key === "ArrowUp") step = -1;
  else if (horizontal && key === "ArrowRight") step = rtl ? -1 : 1;
  else if (horizontal && key === "ArrowLeft") step = rtl ? 1 : -1;
  else return undefined;
  const edge = key === "Home" || key === "End";
  for (let n = 1, at = from; n <= count; n++) {
    at += step;
    if (at < 0 || at >= count) {
      if (!loop || edge) return undefined;
      at = (at + count) % count;
    }
    if (!disabled(at)) return at;
  }
  return undefined;
}

/** The first item from `start` (wrapping) whose label starts with `typed` (type-ahead). */
export function typeahead(labels: readonly string[], typed: string, start: number): number | undefined {
  const t = typed.toLocaleLowerCase();
  if (!t) return undefined;
  for (let n = 0; n < labels.length; n++) {
    const at = (start + n) % labels.length;
    if (labels[at]?.toLocaleLowerCase().startsWith(t)) return at;
  }
  return undefined;
}

/** A row's position for assistive tech when only some rows are in the DOM: its place in the list
 *  (`aria-setsize`/`aria-posinset`) or, in a grid or table, its row number (`aria-rowindex`, 1 for
 *  the header row when `header` is set). `count` -1 says the length is not known yet. */
export function virtualA11y(index: number, count: number, kind: "list" | "grid" = "list", header = false): Record<string, number> {
  return kind === "grid" ? { "aria-rowindex": index + 1 + (header ? 1 : 0) } : { "aria-setsize": count, "aria-posinset": index + 1 };
}
