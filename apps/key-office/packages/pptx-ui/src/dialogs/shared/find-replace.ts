// Home › Editing › Find / Replace (`find`, `replace`): the office kit's Find and Replace bound to
// DeckCraft (egui dialogs/find.rs). Find Next lists the matches (`text.find`, slide text, table
// cells and notes), steps to the next one and selects it (`slide.go`, `text.edit {id, at, cell?}`,
// `text.select`); Replace replaces the match it went to (`text.replace {at}`) and finds the next;
// Replace All runs `text.replace` without `at`. `text.find` / `text.replace` without `text` open it.
import { registerFindReplaceDialog, type FindContext, type FindQuery, type FindReplaceBinding } from "@key/office-kit/dialogs/shared/find-replace";
import { arr, num, obj, query } from "@key/office-kit/dialogs/engine";
import type { EditorController } from "@key/office-kit/state/editor";
import { pptxRegistry, registerInputDialog, type PptxController } from "../../state/controller";

/** A `text.find` match: char offsets `[start, end)` in paragraph `para`; `shape` null = the notes. */
export interface DeckMatch {
  slide: number;
  shape: number | null;
  cell?: [number, number];
  para: number;
  start: number;
  end: number;
}

export const findParams = (q: FindQuery) => ({ text: q.text, matchCase: !!q.options.matchCase, wholeWords: !!q.options.wholeWords });

export function parseMatches(v: unknown): DeckMatch[] {
  return arr(v).flatMap((x) => {
    const m = obj(x);
    const slide = num(m.slide);
    if (slide === null) return [];
    const cell = arr(m.cell);
    return [
      {
        slide,
        shape: num(m.shape),
        ...(cell.length === 2 && typeof cell[0] === "number" && typeof cell[1] === "number" ? { cell: [cell[0], cell[1]] as [number, number] } : {}),
        para: num(m.para) ?? 0,
        start: num(m.start) ?? 0,
        end: num(m.end) ?? 0,
      },
    ];
  });
}

/** The status line after going to match `n` of `total`. */
export function matchStatus(n: number, total: number, m: DeckMatch): string {
  return `Match ${n + 1} of ${total} on slide ${m.slide + 1}${m.shape === null ? " (notes)" : ""}.`;
}

const notFound = (q: FindQuery) => `We couldn't find “${q.text}”.`;

/** Shows the match's slide and selects the match in its text. */
async function goToMatch(editor: EditorController, m: DeckMatch): Promise<void> {
  const deck = editor as PptxController;
  if (typeof deck.goTo === "function") await deck.goTo(m.slide);
  else await editor.run("slide.go", { index: m.slide });
  if (m.shape === null) return; // the notes pane edits the notes itself
  await editor.run("text.edit", { id: m.shape, at: [m.para, m.start], ...(m.cell ? { cell: m.cell } : {}) });
  await editor.run("text.select", { anchor: [m.para, m.start], caret: [m.para, m.end] });
}

async function findNext({ editor, scratch }: FindContext, q: FindQuery): Promise<string> {
  const list = parseMatches(await query(editor, "text.find", findParams(q)));
  if (!list.length) {
    delete scratch.cur;
    return notFound(q);
  }
  const n = ((scratch.next as number | undefined) ?? 0) % list.length;
  const m = list[n];
  scratch.cur = m;
  scratch.next = n + 1;
  await goToMatch(editor, m);
  return matchStatus(n, list.length, m);
}

export const pptxFindBinding: FindReplaceBinding = {
  options: [
    { key: "matchCase", label: "Match case" },
    { key: "wholeWords", label: "Find whole words only" },
  ],
  findNext,
  async replace(ctx, q) {
    const cur = ctx.scratch.cur as DeckMatch | undefined;
    let replaced = false;
    if (cur) {
      const r = obj(await ctx.editor.run("text.replace", { ...findParams(q), with: q.with, at: cur }));
      replaced = (num(r.replaced) ?? 0) > 0;
      // The replaced match is gone: the next one now has its place in the list.
      if (replaced) ctx.scratch.next = Math.max(0, ((ctx.scratch.next as number | undefined) ?? 1) - 1);
    }
    const status = await findNext(ctx, q);
    return replaced ? `Replaced. ${status === notFound(q) ? "No more matches." : status}` : status;
  },
  async replaceAll(ctx, q) {
    const r = obj(await ctx.editor.run("text.replace", { ...findParams(q), with: q.with }));
    delete ctx.scratch.cur;
    const n = num(r.replaced) ?? 0;
    return n ? `All done. We made ${n} replacement${n === 1 ? "" : "s"}.` : notFound(q);
  },
};

registerFindReplaceDialog(pptxRegistry, "find", pptxFindBinding, "find");
registerFindReplaceDialog(pptxRegistry, "replace", pptxFindBinding, "replace");

const has = (p: unknown, k: string) => {
  const v = obj(p)[k];
  return typeof v === "string" ? v.length > 0 : v !== undefined && v !== null;
};
registerInputDialog((id, params) => {
  if (id === "text.find") return has(params, "text") ? null : "find";
  if (id === "text.replace") return has(params, "text") ? null : "replace";
  return null;
});
