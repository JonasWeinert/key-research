// Every DeckCraft command whose location names a ribbon tab has a control (a button, a menu row,
// a gallery or a launcher) on the ribbon; the rest are reached another way, listed here by how.
// The fixture is the engine registry's ids and locations (tools/command-locations.py).
import { describe, expect, it } from "vitest";
import { commandIds } from "@key/office-kit/ribbon/model";
import locations from "./__fixtures__/command-locations.json";
import { ALL_TABS, findCommand, parseLocation, searchEntries, TABS } from "./tabs";

/** Places that aren't ribbon tabs: menus, panes and dialogs of their own. */
const NOT_TABS = new Set(["", "Edit", "File", "Arrange", "Comments", "Format", "Format Background", "Format Shape", "Selection Pane", "Animation Pane", "Tools", "Window", "Draw", "Video Format", "Diagram Design"]);
/** Commands on a ribbon tab that are reached another way, grouped by how. */
const ELSEWHERE: Record<string, string[]> = {
  "the slide rail and sorter (context menu, drag)": ["slide.move"],
  "galleries' own rows": ["font.rescan"],
  "the notes pane under the slide": ["slide.notes"],
  "the spelling pane": ["review.addToDictionary", "review.spellingChange"],
};
const NOT_ON_RIBBON = new Set(Object.values(ELSEWHERE).flat());

describe("ribbon layout", () => {
  it("has PowerPoint's tabs in order", () => {
    expect(TABS.map((t) => t.name)).toEqual(["Home", "Insert", "Design", "Transitions", "Animations", "Slide Show", "Review", "View"]);
  });

  it("places engine commands on the tab their location names", () => {
    const missing: string[] = [];
    for (const { id, location } of locations as { id: string; location: string }[]) {
      const { tab } = parseLocation(location);
      if (NOT_TABS.has(tab) || NOT_ON_RIBBON.has(id)) continue;
      if (!findCommand(id).length) missing.push(`${id} (${location})`);
    }
    expect(missing).toEqual([]);
  });

  it("gives every tab a unique keytip and every group an icon", () => {
    const keys = ALL_TABS.map((t) => t.keytip);
    expect(new Set(keys).size).toBe(keys.length);
    for (const t of ALL_TABS) for (const g of t.groups) expect(g.icon, `${t.name} › ${g.title}`).toBeTruthy();
  });

  it("names only engine commands, the UI's views and ui.* commands", () => {
    const known = new Set((locations as { id: string }[]).map((l) => l.id));
    const ui = new Set(["view.normal", "view.slideSorter", "view.readingView", "view.notesPane", "view.ruler", "view.gridlines", "view.zoom", "view.fit", "view.guides", "proof.check"]);
    const unknown = ALL_TABS.flatMap((t) => commandIds(t)).filter((id) => !known.has(id) && !ui.has(id));
    expect([...new Set(unknown)]).toEqual([]);
  });

  it("lists search entries with paths", () => {
    const home = ALL_TABS.find((t) => t.name === "Home")!;
    expect(commandIds(home)).toEqual(expect.arrayContaining(["format.bold", "slide.new", "edit.paste"]));
    expect(searchEntries().find((e) => e.label === "Widescreen (16:9)")).toMatchObject({ cmd: "design.slideSize", params: { preset: "widescreen" }, path: "Design › Customize › Slide Size" });
  });
});
