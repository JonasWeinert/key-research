// The DOCX editor's Spelling & Grammar walk for the office kit's pane: WordCraft's commands behind
// the same buttons the deck editor has, and its status bar item.
import { describe, expect, it } from "vitest";
import type { EditorController, EditorSnapshot } from "@key/office-kit/state/editor";
import { docxRegistry } from "../state/editor";
import { docxProofingStatus, docxSpelling, spellIssue } from "./index";

function fake(answers: Record<string, unknown[]>) {
  const log: unknown[] = [];
  const ed = {
    state: { doc: 1 },
    client: {
      run: async (cmd: string, a: { id?: string; name?: string; params?: unknown }) => {
        const id = a.id ?? a.name;
        log.push([id, a.params]);
        if (cmd === "query") throw new Error("not a query");
        const queue = answers[id!];
        return { value: queue?.length ? queue.shift() : null, patch: {} };
      },
    },
    apply: () => {},
    run: async (id: string) => void log.push(["run", id]),
    openDialog: (id: string) => void log.push(["dialog", id]),
  };
  return { ed: ed as unknown as EditorController, log };
}

const teh = { start: { path: [0], off: 4 }, end: { path: [0], off: 7 }, text: "teh", kind: "spelling" as const, suggestions: ["the"], lang: "en-US", before: "See ", after: " end" };

describe("DOCX Spelling & Grammar", () => {
  it("walks WordCraft's review.spelling and acts with its proofing commands", async () => {
    const { ed, log } = fake({ "review.spelling": [teh, { done: true }, { done: true }], "review.suggestions": [teh, null] });
    const s = docxSpelling(ed);
    const issue = await s.next(true);
    expect(issue).toMatchObject({ word: "teh", kind: "spelling", suggestions: ["the"], before: "See ", after: " end", lang: "en-US" });
    expect(log[0]).toEqual(["review.spelling", { wrap: true }]);
    expect(await s.stale!(issue!)).toBe(false);
    expect(await s.stale!(issue!)).toBe(true);
    await s.change(issue!, "the", false);
    await s.ignoreAll(issue!);
    await s.addToDictionary(issue!);
    await s.addToAutoCorrect!(issue!, "the");
    expect(log).toContainEqual(["review.applySuggestion", { text: "the" }]);
    expect(log).toContainEqual(["review.ignoreAll", { word: "teh" }]);
    expect(log).toContainEqual(["review.addToDictionary", { word: "teh" }]);
    expect(log).toContainEqual(["tools.autocorrect", { add: { from: "teh", to: "the" } }]);
    // Change All replaces every one, and the walk then wraps.
    await s.change(issue!, "the", true);
    expect(log).toContainEqual(["edit.replaceAll", { text: "teh", with: "the", wholeWord: true, matchCase: true }]);
    expect(await s.next(false)).toBeNull();
    expect(log.at(-1)).toEqual(["review.spelling", { wrap: true }]);
    expect(await s.next(false)).toBeNull();
    expect(log.at(-1)).toEqual(["review.spelling", { wrap: false }]);
    expect(spellIssue({ done: true })).toBeNull();
    // The shared pane and `review.spelling` are registered for the DOCX editor.
    expect(docxRegistry.paneFor("proofing")?.title).toBe("Spelling & Grammar");
    expect(docxRegistry.uiCommand("review.spelling")).toBeTruthy();
    expect(docxRegistry.uiCommand("review.editor")).toBeTruthy();
  });

  it("counts the document's issues for the status bar", () => {
    const s = (extra: Record<string, unknown>) => ({ format: { extra } }) as unknown as EditorSnapshot;
    expect(docxProofingStatus(s({ proofingIssues: 3 }))).toEqual({ on: true, issues: 3, scope: "document" });
    expect(docxProofingStatus(s({ proofing: false }))).toEqual({ on: false, issues: null, scope: "document" });
  });
});
