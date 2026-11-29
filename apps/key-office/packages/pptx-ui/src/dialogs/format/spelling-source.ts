// Where the Spelling dialog gets its words and how it changes them: today DeckCraft's own commands
// (`review.spelling`, `review.dictionary`, `review.spellingChange`, `review.addToDictionary`,
// `slide.notes`). The host's spelling protocol replaces this one adapter when it lands; the dialog
// only talks to `SpellingSource`.
import { query } from "@key/office-kit/dialogs/engine";
import type { EditorController } from "@key/office-kit/state/editor";
import { deckOf } from "./common";
import { arrOf, obj, orderIssues, parseIssues, repeatedGap, replaceInNotes, spellingChangeParams, str, type SpellingIssue } from "./params";

export interface DictionaryInfo {
  available: boolean;
  lang: string;
  /** The dictionary file in use. */
  found: string | null;
  /** Where dictionaries are looked for. */
  folders: string[];
}

export interface SpellingSource {
  /** Every issue in the presentation (slides, tables, notes), leaving out `ignore`. */
  check(ignore: string[]): Promise<SpellingIssue[]>;
  dictionary(): Promise<DictionaryInfo | null>;
  /** Changes this word (or, with `all`, every one) to `to`. */
  change(issue: SpellingIssue, to: string, all: boolean): Promise<void>;
  /** Deletes a repeated word and the space before it. */
  deleteRepeated(issue: SpellingIssue): Promise<void>;
  addToDictionary(word: string): Promise<void>;
  /** Shows the issue: its slide, and the word selected in its text. */
  reveal(issue: SpellingIssue): Promise<void>;
}

export function engineSpelling(editor: EditorController): SpellingSource {
  const notesOf = async (slide: number) => str(obj(await query(editor, "slide.inspect", { index: slide })).notes) ?? "";
  const rewriteNotes = async (i: SpellingIssue, word: string, to: string, start: number) => {
    const next = replaceInNotes(await notesOf(i.slide), i.para, start, word, to);
    if (next === null) throw new Error(`“${word}” is no longer in the notes.`);
    await editor.run("slide.notes", { index: i.slide, text: next });
  };
  return {
    check: async (ignore) => orderIssues(parseIssues(await query(editor, "review.spelling", ignore.length ? { ignore } : {}))),
    dictionary: async () => {
      try {
        const v = obj(await query(editor, "review.dictionary", {}));
        return { available: v.available === true, lang: str(v.lang) ?? "en-US", found: str(v.found) ?? null, folders: arrOf(v.folders).filter((f): f is string => typeof f === "string") };
      } catch {
        return null;
      }
    },
    change: async (i, to, all) => {
      if (i.notes && !all) return rewriteNotes(i, i.word, to, i.start);
      await editor.run("review.spellingChange", spellingChangeParams(i, to, all));
    },
    deleteRepeated: async (i) => {
      const from = i.deleteFrom ?? i.start;
      if (i.notes) {
        const line = (await notesOf(i.slide)).split("\n")[i.para];
        return rewriteNotes(i, repeatedGap(i, line), "", from);
      }
      let paragraph: string | undefined;
      if (i.row === undefined && i.shape !== undefined) {
        try {
          const t = obj(await query(editor, "text.get", { id: i.shape }));
          paragraph = str(obj(arrOf(t.paragraphs)[i.para]).text);
        } catch {
          /* spaces, as most repeated words are */
        }
      }
      await editor.run("review.spellingChange", { ...spellingChangeParams({ ...i, start: from }, ""), word: repeatedGap(i, paragraph) });
    },
    addToDictionary: async (word) => {
      await editor.run("review.addToDictionary", { word });
    },
    reveal: async (i) => {
      const d = deckOf(editor);
      if (d.deck.current !== i.slide) await d.goTo(i.slide);
      if (i.notes) {
        if (!d.chrome.notes) d.setChrome({ notes: true });
        return;
      }
      if (i.shape === undefined) return;
      try {
        const cell = i.row !== undefined && i.col !== undefined ? { cell: [i.row, i.col] } : {};
        await editor.run("text.edit", { id: i.shape, at: [i.para, i.start], ...cell });
        await editor.run("text.select", { anchor: [i.para, i.start], caret: [i.para, i.end] });
      } catch {
        /* the slide is shown either way */
      }
    },
  };
}
