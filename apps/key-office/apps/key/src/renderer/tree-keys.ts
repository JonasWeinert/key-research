// The sidebar tree's keyboard model, as in Finder and VS Code on a Mac (WorkspaceSection,
// LinkedFolders): ↑↓ move (⇧ extends the selection), → opens a folder or goes into it, ←
// closes it or goes to its parent, Home/End, Return or F2 renames, ⌘↓ or Space opens, ⌘⌫
// moves to the Trash, ⌘D duplicates, ⌘C/⌘V copy and paste, ⌘N makes a note in the selected
// folder, typing a name selects the next row that starts with it, ⌘A selects every row.
// The pure parts live here so they can be tested; the components wire them to their rows.

/** What a row's context menu shows beside its commands. */
export const SHORTCUTS = {
  open: "⌘↓",
  rename: "↩",
  duplicate: "⌘D",
  copy: "⌘C",
  paste: "⌘V",
  trash: "⌘⌫",
  newNote: "⌘N",
} as const;

export type TreeCommand =
  | { type: "move"; delta: number; extend: boolean }
  | { type: "edge"; end: boolean; extend: boolean }
  | { type: "expand" }
  | { type: "collapse" }
  | { type: "rename" }
  | { type: "open"; keepFocus: boolean; beside: boolean }
  | { type: "trash" }
  | { type: "duplicate" }
  | { type: "newNote" }
  | { type: "selectAll" }
  | { type: "clear" }
  | { type: "type"; text: string };

/** The command a key press means in the tree (copy and paste come as copy/paste events). */
export function treeCommand(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): TreeCommand | undefined {
  const cmd = e.metaKey || e.ctrlKey;
  switch (e.key) {
    case "ArrowDown":
      return cmd ? { type: "open", keepFocus: false, beside: e.altKey } : { type: "move", delta: 1, extend: e.shiftKey };
    case "ArrowUp":
      return cmd ? undefined : { type: "move", delta: -1, extend: e.shiftKey };
    case "ArrowRight":
      return cmd ? undefined : { type: "expand" };
    case "ArrowLeft":
      return cmd ? undefined : { type: "collapse" };
    case "Home":
      return { type: "edge", end: false, extend: e.shiftKey };
    case "End":
      return { type: "edge", end: true, extend: e.shiftKey };
    case "Enter":
      // Return renames (Finder); ⌥↩ opens beside, as in the item menu.
      if (e.altKey) return { type: "open", keepFocus: false, beside: true };
      return cmd ? { type: "open", keepFocus: false, beside: false } : { type: "rename" };
    case "F2":
      return { type: "rename" };
    case " ":
      return cmd ? undefined : { type: "open", keepFocus: true, beside: false };
    case "Backspace":
    case "Delete":
      return cmd ? { type: "trash" } : undefined;
    case "Escape":
      return { type: "clear" };
  }
  if (cmd && !e.altKey && !e.shiftKey) {
    const key = e.key.toLowerCase();
    if (key === "d") return { type: "duplicate" };
    if (key === "n") return { type: "newNote" };
    if (key === "a") return { type: "selectAll" };
    return undefined;
  }
  if (!cmd && !e.altKey && e.key.length === 1 && /\S/.test(e.key)) return { type: "type", text: e.key };
  return undefined;
}

const fold = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Type-ahead: the row whose label starts with `query`, searching from `from` (a repeated
 *  single letter moves on to the next match, as in Finder). -1 when none does. */
export function typeAhead(labels: string[], from: number, query: string): number {
  if (!query || !labels.length) return -1;
  const q = fold(query);
  const repeat = q.length > 1 && [...q].every((c) => c === q[0]);
  const needle = repeat ? q[0] : q;
  const start = q.length === 1 || repeat ? from + 1 : Math.max(0, from);
  for (let i = 0; i < labels.length; i++) {
    const at = (start + i) % labels.length;
    if (fold(labels[at]).startsWith(needle)) return at;
  }
  return -1;
}

/** The part of a name a rename selects: a file's name without its extension, all of anything else. */
export function renameRange(name: string, isFile: boolean): [number, number] {
  if (!isFile) return [0, name.length];
  const dot = name.lastIndexOf(".");
  return dot > 0 ? [0, dot] : [0, name.length];
}

/** Why a new name can't be used, or undefined. `siblings` are the other names in the folder;
 *  files also can't contain "/" or ":"; `unique` (folders, files) refuses a name in use. */
export function nameProblem(name: string, options: { siblings?: string[]; isFile?: boolean; unique?: boolean } = {}): string | undefined {
  const clean = name.trim();
  if (!clean) return "A name can’t be empty";
  if (options.isFile && /[/:]/.test(clean)) return "A name can’t contain “/” or “:”";
  if (options.isFile && /^\.+$/.test(clean)) return "That name is reserved";
  if (options.unique && options.siblings?.some((s) => s.toLowerCase() === clean.toLowerCase())) return `“${clean}” is already taken here. Choose a different name.`;
  return undefined;
}

/** The keys from `anchor` to `to` in the shown order (both included). */
export function rangeOf(order: string[], anchor: string | undefined, to: string): string[] {
  const a = anchor ? order.indexOf(anchor) : -1;
  const b = order.indexOf(to);
  if (b < 0) return [];
  if (a < 0) return [to];
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  return order.slice(lo, hi + 1);
}

/** Selection after a click: plain selects one, ⌘ toggles, ⇧ extends from the anchor. */
export function clickSelection(order: string[], selected: string[], anchor: string | undefined, key: string, mods: { meta?: boolean; shift?: boolean }): { selected: string[]; anchor: string } {
  if (mods.shift) return { selected: rangeOf(order, anchor ?? key, key), anchor: anchor ?? key };
  if (mods.meta) return { selected: selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key], anchor: key };
  return { selected: [key], anchor: key };
}

/** A file target for documents (workspace-files.ts's FileTarget, without importing it here). */
export interface TreeFileTarget {
  folderId?: string;
  dir?: string;
  label?: string;
}

/** What LinkedFolders does for its own rows (keys "lf:", "ld:", "lfile:"), for the tree's keys. */
export interface LinkedRows {
  open(key: string, how: { keepFocus: boolean; beside: boolean }): void;
  toggle(key: string, open?: boolean): void;
  canRename(key: string): boolean;
  trash(keys: string[]): void;
  duplicate(keys: string[]): void;
  /** Files' paths, for the clipboard. */
  paths(keys: string[]): string[];
  /** Where documents pasted at a row go. */
  target(key: string): TreeFileTarget;
}
export const isLinkedKey = (key: string) => /^(lf|ld|lfile):/.test(key);

/** The tree's shared state and row wiring, from WorkspaceSection to LinkedFolders. */
export interface TreeHost {
  selected: ReadonlySet<string>;
  focusKey?: string;
  renaming?: string;
  setRenaming(key?: string): void;
  /** A row's treeitem props: focus (roving), selection, its key and label for the keys. */
  rowProps(key: string, label: string): Record<string, unknown>;
  /** A press on a row: selects it (⌘ toggles, ⇧ extends) and answers whether it should also act. */
  press(key: string, e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }): boolean;
  register(rows: LinkedRows | undefined): void;
  /** Keeps the keyboard in the sidebar after a row opened something. */
  keepFocus(key: string): void;
}
