// The compact strip as data: the sections the selector offers (one per tab, or a tab's own
// `sections`), each section's entries resolved against its tab's controls, and which entries
// fit the width. Pure, so the tests can walk every editor's tabs.
import type { IconName } from "../icons";
import type { RibbonGroupDefinition } from "../state/editor";
import type { CompactRef, CompactSectionDef, Control, GroupDef, TabDef } from "./model";

export interface CompactSection {
  /** Unique among the shown sections: the tab's name, or `<tab>/<section id>`. */
  key: string;
  tab: TabDef;
  label: string;
  icon: IconName;
  keytip: string;
  refs: CompactRef[];
  /** Group ids its "More" palette shows; null: all of the tab's. */
  groups: string[] | null;
  contextual: boolean;
}

/** An entry of the strip once resolved. `rank` orders what is left out first when the strip is
 *  narrow (lower first; the source group's priority). */
export type CompactItem =
  | { kind: "control"; control: Control; label: boolean; group: string; rank: number }
  | { kind: "group"; id: string; title: string; icon: IconName; group: string; rank: number; contributed: boolean }
  | { kind: "separator" };

/** The sections for these tabs, in their order. */
export function compactSections(tabs: TabDef[]): CompactSection[] {
  return tabs.flatMap((tab): CompactSection[] => {
    const base = { tab, contextual: !!tab.contextual };
    if (tab.sections?.length)
      return tab.sections.map((s: CompactSectionDef) => ({
        ...base, key: `${tab.name}/${s.id}`, label: s.label, icon: s.icon, keytip: s.keytip ?? tab.keytip, refs: s.items, groups: s.groups ?? null,
      }));
    return [{ ...base, key: tab.name, label: tab.label ?? tab.name, icon: tab.icon ?? tab.groups[0]?.icon ?? "more", keytip: tab.keytip, refs: tab.compact ?? autoRefs(tab), groups: null }];
  });
}

/** Leaf controls of a group, in order (rows and stacks opened up). */
function leaves(controls: Control[], out: Control[] = []): Control[] {
  for (const c of controls) {
    if (c.type === "row" || c.type === "stack") leaves(c.items, out);
    else if (c.type !== "separator") out.push(c);
  }
  return out;
}

const PER_GROUP = 3;
/** Without a curated list: the first few controls of each group (fields and check boxes as the
 *  group's dropdown), and a group whose first control is a gallery as its dropdown. */
export function autoRefs(tab: TabDef): CompactRef[] {
  const out: CompactRef[] = [];
  for (const g of tab.groups) {
    const all = leaves(g.controls);
    const plain = all.filter((c) => c.type !== "check" && c.type !== "number" && c.type !== "custom" && c.type !== "gallery");
    if (out.length) out.push("|");
    if (all[0]?.type === "gallery" || !plain.length) {
      out.push(`group:${g.id}`);
      continue;
    }
    for (const c of plain.slice(0, PER_GROUP)) out.push({ control: c });
    if (all.length > PER_GROUP) out.push(`group:${g.id}`);
  }
  return out;
}

const idOf = (c: Control) => ("cmd" in c || "about" in c ? [(c as { about?: string }).about, (c as { cmd?: string }).cmd] : []);

/** The first control in `tab` that runs or stands for `ref`, with its group. */
export function findInTab(tab: TabDef, ref: string): { control: Control; group: GroupDef } | null {
  for (const g of tab.groups)
    for (const c of leaves(g.controls)) if (idOf(c).includes(ref)) return { control: c, group: g };
  return null;
}

/** Resolves a section's entries against its tab (and the groups other parts contribute to it).
 *  Separators never lead, trail or double up. */
export function resolveSection(section: CompactSection, contributed: RibbonGroupDefinition[] = []): CompactItem[] {
  const tab = section.tab;
  const groupOf = (c: Control) => tab.groups.find((g) => leaves(g.controls).includes(c));
  const out: CompactItem[] = [];
  const asGroup = (g: GroupDef): Extract<CompactItem, { kind: "group" }> => ({ kind: "group", id: g.id, title: g.title, icon: g.icon, group: g.id, rank: g.priority ?? 0, contributed: false });
  for (const r of section.refs) {
    if (r === "|") {
      if (out.length && out[out.length - 1].kind !== "separator") out.push({ kind: "separator" });
      continue;
    }
    const ref = typeof r === "string" ? r : "ref" in r ? r.ref : null;
    const label = typeof r === "object" && !!r.label;
    const own = typeof r === "object" ? r.priority : undefined;
    if (ref?.startsWith("group:")) {
      const id = ref.slice(6);
      const g = tab.groups.find((x) => x.id === id);
      if (g) out.push({ ...asGroup(g), rank: own ?? g.priority ?? 0 });
      else {
        const c = contributed.find((x) => x.id === id);
        // Contributed groups (Key's citations) stay prominent as the window narrows.
        if (c) out.push({ kind: "group", id: c.id, title: c.title, icon: "citation", group: c.id, rank: own ?? 3, contributed: true });
      }
      continue;
    }
    if (ref) {
      const hit = findInTab(tab, ref);
      if (!hit) continue;
      // A gallery inline would be too tall for the strip: its group drops it down.
      const rank = own ?? hit.group.priority ?? 0;
      out.push(hit.control.type === "gallery" ? { ...asGroup(hit.group), rank } : { kind: "control", control: hit.control, label, group: hit.group.id, rank });
      continue;
    }
    const control = (r as { control: Control }).control;
    const g = groupOf(control);
    const rank = own ?? g?.priority ?? 0;
    out.push(control.type === "gallery" && g ? { ...asGroup(g), rank } : { kind: "control", control, label, group: g?.id ?? "", rank });
  }
  while (out.length && out[out.length - 1].kind === "separator") out.pop();
  // The same group's dropdown once only.
  const seen = new Set<string>();
  return out.filter((x) => x.kind !== "group" || (seen.has(x.id) ? false : (seen.add(x.id), true)));
}

/**
 * Which entries fit `available` px: every one when they do; otherwise the lowest-ranked go
 * first, the last of equals first, until the rest fit. A separator shows only between two shown
 * entries (`sepWidth` each). Returns a shown flag per entry.
 */
export function fitItems(items: CompactItem[], widths: number[], available: number, sepWidth = 9): boolean[] {
  const shown = items.map((x) => x.kind !== "separator");
  const total = () => {
    let sum = 0;
    let prev = false;
    let pendingSep = false;
    items.forEach((x, i) => {
      if (x.kind === "separator") {
        pendingSep = prev;
        return;
      }
      if (!shown[i]) return;
      if (pendingSep) sum += sepWidth;
      pendingSep = false;
      sum += widths[i] ?? 0;
      prev = true;
    });
    return sum;
  };
  const order = items
    .map((x, i) => ({ i, rank: x.kind === "separator" ? Infinity : x.rank }))
    .filter((x) => x.rank !== Infinity)
    .sort((a, b) => a.rank - b.rank || b.i - a.i);
  for (const { i } of order) {
    if (total() <= available) break;
    shown[i] = false;
  }
  // Separators: between shown entries only.
  let prev = -1;
  items.forEach((x, i) => {
    if (x.kind !== "separator") {
      if (shown[i]) prev = i;
      return;
    }
    const next = items.findIndex((y, j) => j > i && y.kind !== "separator" && shown[j]);
    shown[i] = prev >= 0 && next >= 0 && !items.slice(prev + 1, i).some((y) => y.kind === "separator");
  });
  return shown;
}

/** The section shown for a tab: the one last used among the tab's sections, else its first. */
export function sectionForTab(sections: CompactSection[], tab: string, last: Record<string, string>): CompactSection | undefined {
  const of = sections.filter((s) => s.tab.name === tab);
  return of.find((s) => s.key === last[tab]) ?? of[0];
}
