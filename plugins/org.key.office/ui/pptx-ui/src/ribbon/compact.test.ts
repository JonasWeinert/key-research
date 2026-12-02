// The compact strip's lists name controls the tabs have: every command and group reference
// resolves (Key's contributed groups, `group:key-…`, come from the host), each section shows
// something, and section keytips don't collide.
import { describe, expect, it } from "vitest";
import { compactSections, findInTab, resolveSection } from "@key/office-kit/ribbon/sections";
import type { CompactSectionDef } from "@key/office-kit/ribbon/model";
import { ALL_TABS, TABS } from "./tabs";

describe("compact strip", () => {
  it("resolves every reference", () => {
    const missing: string[] = [];
    for (const tab of ALL_TABS) {
      const lists = tab.sections?.length ? tab.sections.map((s: CompactSectionDef) => s.items) : tab.compact ? [tab.compact] : [];
      for (const list of lists)
        for (const r of list) {
          const ref = typeof r === "string" ? r : "ref" in r ? r.ref : null;
          if (!ref || ref === "|" || ref.startsWith("group:key-")) continue;
          const ok = ref.startsWith("group:") ? tab.groups.some((g) => g.id === ref.slice(6)) : !!findInTab(tab, ref);
          if (!ok) missing.push(`${tab.name}: ${ref}`);
        }
      for (const s of tab.sections ?? []) for (const g of s.groups ?? []) if (!tab.groups.some((x) => x.id === g)) missing.push(`${tab.name}/${s.id} more: ${g}`);
    }
    expect(missing).toEqual([]);
  });

  it("gives every section an icon and entries", () => {
    for (const s of compactSections(ALL_TABS)) {
      expect(s.icon, s.key).toBeTruthy();
      expect(resolveSection(s).filter((x) => x.kind !== "separator").length, s.key).toBeGreaterThan(0);
    }
  });

  it("keeps the built-in sections' keytips apart", () => {
    const keys = compactSections(TABS).map((s) => s.keytip);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(keys.filter((o) => o !== k && o.startsWith(k))).toEqual([]);
  });
});
