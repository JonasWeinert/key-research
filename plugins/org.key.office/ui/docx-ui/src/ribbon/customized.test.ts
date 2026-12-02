import { describe, expect, it } from "vitest";
import { applyLayout, parseLayout } from "@key/office-kit/ribbon/customized";
import { TABS } from "./tabs";

describe("customized ribbon", () => {
  it("keeps the built-in tabs for the default ribbon", () => {
    expect(applyLayout(TABS, parseLayout({ tabs: [], qat: [], ribbonDefault: true, qatDefault: true }))).toBe(TABS);
  });

  it("orders, hides and extends tabs as the layout says", () => {
    const layout = parseLayout({
      tabs: [
        { name: "Insert", custom: false, hidden: false, groups: [] },
        { name: "Home", custom: false, hidden: false, groups: [{ name: "Mine", commands: ["format.bold", "format.italic"] }] },
        { name: "Draw", custom: false, hidden: true, groups: [] },
        { name: "My Tab", custom: true, hidden: false, groups: [{ name: "Tools", commands: ["edit.undo", "edit.redo", "format.bold", "format.italic"] }] },
      ],
      qat: ["edit.undo"],
      ribbonDefault: false,
      qatDefault: false,
    });
    const tabs = applyLayout(TABS, layout);
    const names = tabs.map((t) => t.name);
    expect(names.slice(0, 3)).toEqual(["Insert", "Home", "My Tab"]);
    expect(names).not.toContain("Draw");
    // The tabs the layout leaves out stay, after it.
    expect(names).toContain("Review");
    const home = tabs.find((t) => t.name === "Home")!;
    expect(home.groups.at(-1)).toMatchObject({ title: "Mine", controls: [{ cmd: "format.bold", size: "large" }, { cmd: "format.italic", size: "large" }] });
    const mine = tabs.find((t) => t.name === "My Tab")!;
    expect(mine.groups[0].controls).toMatchObject([{ type: "stack" }, { type: "stack" }]);
  });

  it("rejects what isn't a layout", () => {
    expect(parseLayout(null)).toBeNull();
    expect(parseLayout({ qat: [] })).toBeNull();
  });
});

describe("ribbon groups", () => {
  it("stack at most three small controls in a column", async () => {
    const { ALL_TABS } = await import("./tabs");
    const tall: string[] = [];
    const walk = (where: string, c: { type: string; items?: unknown[] }) => {
      if (c.type === "stack" && (c.items?.length ?? 0) > 3) tall.push(where);
      if (c.type === "row" || c.type === "stack") for (const x of c.items ?? []) walk(where, x as { type: string; items?: unknown[] });
    };
    for (const t of ALL_TABS) for (const g of t.groups) for (const c of g.controls) walk(`${t.name} › ${g.title}`, c);
    expect(tall).toEqual([]);
  });
});
