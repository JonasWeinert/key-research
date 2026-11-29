import { describe, expect, it } from "vitest";
import { clickSelection, nameProblem, rangeOf, renameRange, treeCommand, typeAhead } from "./tree-keys";

const key = (k: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) => treeCommand({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

describe("treeCommand", () => {
  it("follows Finder and VS Code on a Mac", () => {
    expect(key("Enter")).toEqual({ type: "rename" });
    expect(key("F2")).toEqual({ type: "rename" });
    expect(key("ArrowDown", { metaKey: true })).toEqual({ type: "open", keepFocus: false, beside: false });
    expect(key(" ")).toEqual({ type: "open", keepFocus: true, beside: false });
    expect(key("Enter", { altKey: true })).toMatchObject({ type: "open", beside: true });
    expect(key("Backspace", { metaKey: true })).toEqual({ type: "trash" });
    expect(key("Backspace")).toBeUndefined();
    expect(key("d", { metaKey: true })).toEqual({ type: "duplicate" });
    expect(key("n", { metaKey: true })).toEqual({ type: "newNote" });
    expect(key("a", { metaKey: true })).toEqual({ type: "selectAll" });
    expect(key("ArrowDown", { shiftKey: true })).toEqual({ type: "move", delta: 1, extend: true });
    expect(key("ArrowLeft")).toEqual({ type: "collapse" });
    expect(key("r")).toEqual({ type: "type", text: "r" });
    expect(key("c", { metaKey: true })).toBeUndefined();
  });
});

describe("typeAhead", () => {
  const labels = ["Alpha", "beta", "Bravo", "Ölmalerei", "Charlie"];
  it("finds the next row starting with the letters typed", () => {
    expect(typeAhead(labels, 0, "b")).toBe(1);
    expect(typeAhead(labels, 1, "b")).toBe(2);
    expect(typeAhead(labels, 2, "b")).toBe(1);
    expect(typeAhead(labels, 1, "br")).toBe(2);
    expect(typeAhead(labels, 0, "bb")).toBe(1);
    expect(typeAhead(labels, 0, "ol")).toBe(3);
    expect(typeAhead(labels, 0, "z")).toBe(-1);
  });
});

describe("renaming", () => {
  it("selects a file's name without its extension", () => {
    expect(renameRange("Report.final.docx", true)).toEqual([0, 12]);
    expect(renameRange(".hidden", true)).toEqual([0, 7]);
    expect(renameRange("Chapter 1.notes", false)).toEqual([0, 15]);
  });
  it("checks names inline", () => {
    expect(nameProblem("  ")).toMatch(/empty/);
    expect(nameProblem("Drafts", { siblings: ["drafts"], unique: true })).toMatch(/already taken/);
    expect(nameProblem("Drafts", { siblings: ["drafts"] })).toBeUndefined();
    expect(nameProblem("a:b.docx", { isFile: true })).toMatch(/“\/” or “:”/);
  });
});

describe("selection", () => {
  const order = ["a", "b", "c", "d"];
  it("selects ranges and toggles", () => {
    expect(rangeOf(order, "d", "b")).toEqual(["b", "c", "d"]);
    expect(clickSelection(order, ["a"], "a", "c", { shift: true })).toEqual({ selected: ["a", "b", "c"], anchor: "a" });
    expect(clickSelection(order, ["a"], "a", "c", { meta: true })).toEqual({ selected: ["a", "c"], anchor: "c" });
    expect(clickSelection(order, ["a", "c"], "c", "c", { meta: true }).selected).toEqual(["a"]);
    expect(clickSelection(order, ["a", "c"], "c", "b", {})).toEqual({ selected: ["b"], anchor: "b" });
  });
});
