// The Selection Pane's list (egui selpane.rs): the slide's objects front-most first, a group's
// members under it unless folded, and where a dragged row lands among its siblings. Pure.

/** A shape as `slide.inspect` summarises it. */
export interface ShapeSummary {
  id: number;
  name: string;
  kind: string;
  preset?: string;
  placeholder?: string;
  hidden?: boolean;
  text?: string;
  children?: ShapeSummary[];
}

export interface LayerRow {
  id: number;
  name: string;
  kind: string;
  depth: number;
  group: boolean;
  hidden: boolean;
  /** Inside a hidden group. */
  dimmed: boolean;
  locked: boolean;
  parent: number | null;
  /** Its index among its siblings in the file's order (0 = back). */
  index: number;
  /** How many siblings it has, itself included. */
  siblings: number;
}

const KIND_NAMES: Record<string, string> = { textBox: "TextBox", placeholder: "Placeholder", picture: "Picture", table: "Table", chart: "Chart", group: "Group", media: "Media", connector: "Connector", line: "Straight Connector", smartArt: "Diagram", ink: "Ink", object: "Object", shape: "Shape" };

/** The name a row shows: the shape's own, else its kind and id (PowerPoint names every shape). */
export function displayName(s: Pick<ShapeSummary, "id" | "name" | "kind" | "preset" | "placeholder">): string {
  if (s.name.trim()) return s.name;
  const kind = s.placeholder ? `${s.placeholder} Placeholder` : s.kind === "shape" && s.preset ? s.preset.charAt(0).toUpperCase() + s.preset.slice(1).replace(/([a-z])([A-Z0-9])/g, "$1 $2") : (KIND_NAMES[s.kind] ?? "Object");
  return `${kind} ${s.id}`;
}

/** The rows as listed: front-most first, members under their group unless it is folded. */
export function layerRows(shapes: ShapeSummary[], collapsed: Set<number>, locked: Set<number>): LayerRow[] {
  const out: LayerRow[] = [];
  const walk = (list: ShapeSummary[], depth: number, parent: number | null, dim: boolean) => {
    if (depth > 64) return;
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i]!;
      const group = s.kind === "group" || !!s.children;
      out.push({ id: s.id, name: displayName(s), kind: s.kind, depth, group, hidden: !!s.hidden, dimmed: dim, locked: locked.has(s.id), parent, index: i, siblings: list.length });
      if (group && s.children && !collapsed.has(s.id)) walk(s.children, depth + 1, s.id, dim || !!s.hidden);
    }
  };
  walk(shapes, 0, null, false);
  return out;
}

/** The index (file order, 0 = back) a dragged row gets when dropped above (`before`) or below
 *  `target`, a sibling; null when it can't go there (another parent) or stays. */
export function dropIndex(rows: LayerRow[], dragged: number, target: number, before: boolean): number | null {
  const d = rows.find((r) => r.id === dragged);
  const t = rows.find((r) => r.id === target);
  if (!d || !t || d.parent !== t.parent || d.id === t.id) return null;
  // Rows run front to back: above the target is in front of it (a higher index).
  let index = before ? t.index + 1 : t.index;
  if (d.index < index) index--;
  return index === d.index ? null : Math.max(0, Math.min(d.siblings - 1, index));
}

/** Every id in a shape JSON tree (`shape.inspect`) whose `locked` is set. */
export function lockedIn(shape: unknown, out = new Set<number>(), depth = 0): Set<number> {
  const s = shape as { id?: number; locked?: boolean; kind?: { children?: unknown[] } } | null | undefined;
  if (!s || depth > 64) return out;
  if (s.locked && typeof s.id === "number") out.add(s.id);
  for (const c of s.kind?.children ?? []) lockedIn(c, out, depth + 1);
  return out;
}
