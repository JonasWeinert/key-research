import { describe, expect, it } from "vitest";
import { cellKey, correctedRows, deskWork, keptLinks, matchRow, placeNotes } from "../ui/AgentDesk";
import type { Entry } from "../ui/model";
import { fold } from "../ui/model";
import { FIXTURES } from "../ui/specimen-fixtures";

describe("the research desk's work pane", () => {
  it("reads sources, the draft, the evidence table and files from a thread", () => {
    const work = deskWork(fold(FIXTURES.long.entries));
    const cited = work.sources.filter((s) => s.state === "cited");
    expect(cited.map((s) => [s.href, s.num])).toEqual([["key://source/s3", 1], ["key://source/s6", 2], ["key://source/s4", 3], ["key://note/n12", 4]]);
    // Read through Key and searched: s3 was read, then cited, so it counts once as cited.
    expect(work.sources.filter((s) => s.href === "key://source/s3")).toHaveLength(1);
    expect(cited[0].title).toBe("Peer effects with random assignment: results for Dartmouth roommates");
    expect(work.drafts.map((d) => d.path)).toEqual(["chapters/related-work.md"]);
    expect(work.files.map((d) => d.path)).toEqual(["chapters/related-work.md"]);
    expect(work.commands.length).toBeGreaterThan(0);
    expect(work.table?.header).toEqual(["Study", "Setting", "Design", "Effect on GPA"]);
    expect(work.table?.rows).toHaveLength(3);
    // The thread wrote a note in its latest turn, so the pane shows the draft.
    expect(work.mode).toBe("draft");
  });

  it("shows sources for a thread that searched and read", () => {
    const work = deskWork(fold(FIXTURES.running.entries));
    expect(work.mode).toBe("sources");
    expect(work.sources.some((s) => s.state === "read" && s.id === "s3" && s.queries.includes("peer effects"))).toBe(true);
  });

  it("keeps the row sources of a linked table", () => {
    const work = deskWork(fold(FIXTURES.long.entries));
    expect(work.table?.linked).toBe(true);
    expect(work.table?.sources).toEqual(["key://source/s3", "key://source/s6", "key://source/s4"]);
  });

  it("recognises a table without links when the thread read sources, matching rows by title", () => {
    const at = Date.now();
    const table = [
      "| Study | Design | Effect |",
      "|---|---|---|",
      "| Peer effects with random assignment | Roommates | 0.12 |",
      "| A study the thread never saw | Survey | unclear |",
    ].join("\n");
    const entries: Entry[] = [
      ...FIXTURES.running.entries,
      { type: "message.completed", itemId: "mx", text: table, at },
      { type: "turn.completed", status: "completed", error: null, at: at + 1 },
    ];
    const work = deskWork(fold(entries));
    expect(work.table?.linked).toBe(false);
    expect(work.table?.sources).toEqual(["key://source/s3", null]);
    expect(work.mode).toBe("evidence");
    // A table in a thread that touched no sources is just a table.
    const bare = deskWork(fold([{ type: "user", text: "Compare", at }, { type: "message.completed", itemId: "m", text: table, at }] as Entry[]));
    expect(bare.table).toBeNull();
  });

  it("matches rows to sources by title only when the words agree", () => {
    const sources = [{ href: "key://source/a", kind: "source", id: "a", title: "Classroom peer effects and student achievement" }];
    expect(matchRow(["Classroom peer effects and student achievement (2004)", "RCT"], sources)).toBe("key://source/a");
    expect(matchRow(["peer effects, student achievement in classroom settings", "x"], sources)).toBe("key://source/a");
    expect(matchRow(["Housing markets", "OLS"], sources)).toBeNull();
  });
});

describe("correcting the evidence table", () => {
  const table = { at: 5, turn: 2, header: ["Study", "N", "Effect"], rows: [["[Sacerdote](key://source/s3)", "?", "0.12 (p. 4)"]], sources: ["key://source/s3"], linked: true };

  it("puts corrections in place of the agent's values", () => {
    const edits = { [cellKey(table, 0, 1)]: "1,589", [cellKey(table, 0, 2)]: "0.11" };
    expect(correctedRows(table, edits)).toEqual([["[Sacerdote](key://source/s3)", "1,589", "0.11"]]);
    expect(cellKey(table, 0, 1)).toBe("2:5:0:1");
  });

  it("keeps the page link a correction dropped", () => {
    expect(keptLinks("0.12 (p. 4)", "0.11")).toEqual([{ href: null, label: "p. 4" }]);
    expect(keptLinks("0.12 (p. 4)", "0.11 (p. 4)")).toEqual([]);
    expect(keptLinks("[Sacerdote](key://source/s3#page:7)", "Sacerdote 2001")).toEqual([{ href: "key://source/s3#page:7", label: "p. 7" }]);
  });
});

describe("the sidenote margin", () => {
  it("sets each note beside its citation and pushes overlapping notes down", () => {
    const placed = placeNotes([{ href: "a", top: 100 }, { href: "b", top: 110 }, { href: "c", top: 400 }, { href: "d", top: null }], { a: 40, b: 40, c: 40, d: 40 });
    expect(placed).toEqual({ a: 100, b: 148, c: 400, d: 448 });
  });
});
