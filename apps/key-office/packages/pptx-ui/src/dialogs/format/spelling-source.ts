// The deck's Spelling & Grammar walk for the office kit's shared pane (`SpellingSource`): the
// host's proofing (the same checker, user dictionary and Ignore All list the squiggles use, and
// the DOCX editor's): `proof.list {suggestions}` for every issue in the deck in reading order
// (slide, shapes, tables, notes), `proof.replace` / `proof.ignore` / `proof.learn` on one, and
// `slide.go` + `text.edit` + `text.select` to show it selected.
import type { SpellIssue, SpellingSource } from "@key/office-kit/proofing";
import type { EditorController } from "@key/office-kit/state/editor";
import type { HostCommands } from "../../engine/protocol";
import { proofHost } from "../../proofing/state";
import { deckOf } from "./common";
import type { SpellingIssue } from "./params";

/** An issue as the host lists it: what `proof.*` take (`id`, valid while its slide is shown). */
export interface HostIssue extends SpellingIssue {
  id: string;
  kind: "spelling" | "grammar";
  message: string;
  before?: string;
  after?: string;
}

type Listed = HostCommands["proof.list"]["result"][number];

/** `proof.list`'s items as the dialog's issues, in the host's reading order (slide, shapes, notes). */
export function issuesFromList(list: unknown, ignore: string[] = []): HostIssue[] {
  if (!Array.isArray(list)) return [];
  const skip = new Set(ignore.map((w) => w.toLowerCase()));
  return (list as Listed[])
    .filter((x) => x && typeof x.id === "string" && !skip.has(String(x.word).toLowerCase()))
    .map((x) => ({
      id: x.id,
      kind: x.kind === "grammar" ? "grammar" : "spelling",
      message: x.message ?? "",
      slide: x.slide,
      shape: typeof x.shape === "number" ? x.shape : undefined,
      row: x.cell ? x.cell[0] : undefined,
      col: x.cell ? x.cell[1] : undefined,
      notes: x.notes || undefined,
      para: x.para,
      start: x.start,
      end: x.end,
      word: x.word,
      lang: x.lang,
      before: typeof x.before === "string" ? x.before : undefined,
      after: typeof x.after === "string" ? x.after : undefined,
      suggestions: Array.isArray(x.suggestions) ? x.suggestions.filter((s): s is string => typeof s === "string") : [],
    }));
}

/** `to` in the case of the word it replaces (Change All: "Recieve" → "Receive", "RECIEVE" → "RECEIVE"). */
export function matchCase(word: string, to: string): string {
  const letters = [...word].filter((c) => c.toLowerCase() !== c.toUpperCase());
  if (letters.length > 1 && letters.every((c) => c === c.toUpperCase())) return to.toUpperCase();
  const first = letters[0];
  if (!first || !to) return to;
  const head = first === first.toUpperCase() ? to[0].toUpperCase() : to[0].toLowerCase();
  return head + to.slice(1);
}

const placeKey = (i: HostIssue) => `${i.notes ? "n" : (i.shape ?? "")}:${i.row ?? ""}:${i.col ?? ""}`;

/** Change All's order: every issue of `issue`'s word (any case), slide by slide, and within a
 *  paragraph from its end, so a replacement never moves the characters of one still to come. */
export function changeAllOrder(list: HostIssue[], issue: HostIssue): HostIssue[] {
  const word = issue.word.toLowerCase();
  const same = list.filter((i) => i.kind === issue.kind && i.word.toLowerCase() === word);
  const at = new Map<string, number>();
  list.forEach((i) => !at.has(`${i.slide}|${placeKey(i)}`) && at.set(`${i.slide}|${placeKey(i)}`, at.size));
  return same.sort((a, b) => a.slide - b.slide || at.get(`${a.slide}|${placeKey(a)}`)! - at.get(`${b.slide}|${placeKey(b)}`)! || b.para - a.para || b.start - a.start);
}

/** `text.edit` for an issue's text: its shape (and cell), or the notes, with the caret at the word. */
export function editParams(i: SpellingIssue): Record<string, unknown> | null {
  if (i.notes) return { notes: true, at: [i.para, i.start] };
  if (i.shape === undefined) return null;
  return { id: i.shape, at: [i.para, i.start], ...(i.row !== undefined && i.col !== undefined ? { cell: [i.row, i.col] } : {}) };
}

/** Where an issue is, as the pane says it. */
export const whereOf = (i: SpellingIssue) => `Slide ${i.slide + 1}${i.notes ? ", notes" : i.row !== undefined ? ", table" : ""}`;

/** What Ignore Once remembers: the place and the word (ids move when text before them changes). */
const keyOf = (i: HostIssue) => [i.slide, i.notes ? "n" : (i.shape ?? ""), i.row ?? "", i.col ?? "", i.para, i.start, i.word].join(":");

/** The pane's issue for a host issue. */
export function spellIssue(i: HostIssue): SpellIssue {
  return { key: keyOf(i), kind: i.kind, word: i.word, message: i.message || undefined, lang: i.lang, suggestions: i.suggestions, before: i.before, after: i.after, where: whereOf(i) };
}

/** The first issue at or after `from` (wrapping) not in `skip`; -1 when every one is. */
export function nextUnskipped(list: HostIssue[], skip: Set<string>, from: number): number {
  for (let n = 0; n < list.length; n++) {
    const i = (Math.max(0, from) + n) % list.length;
    if (!skip.has(keyOf(list[i]))) return i;
  }
  return -1;
}

/** The deck's walk: from the current slide on, wrapping once round the deck, as PowerPoint checks. */
export function deckSpelling(editor: EditorController): SpellingSource {
  const d = deckOf(editor);
  let list: HostIssue[] = [];
  let at = 0;
  let current: HostIssue | null = null;
  const skip = new Set<string>();
  /** `proof.*` ids name the slide shown: go there first. */
  const show = async (slide: number) => {
    if (d.deck.current !== slide) await d.goTo(slide);
  };
  const reveal = async (i: HostIssue) => {
    await show(i.slide);
    if (i.notes && !d.chrome.notes) d.setChrome({ notes: true });
    const edit = editParams(i);
    if (!edit) return;
    try {
      await editor.run("text.edit", edit);
      await editor.run("text.select", { anchor: [i.para, i.start], caret: [i.para, i.end] });
    } catch {
      /* the slide is shown either way */
    }
  };
  const issueFor = (i: SpellIssue) => (current && keyOf(current) === i.key ? current : list.find((x) => keyOf(x) === i.key)) ?? null;
  return {
    async next(restart) {
      if (restart) skip.clear();
      list = issuesFromList(await proofHost(editor, "proof.list", { suggestions: true }));
      const from = restart ? Math.max(0, list.findIndex((i) => i.slide >= d.deck.current)) : at;
      at = nextUnskipped(list, skip, from);
      current = at >= 0 ? list[at] : null;
      if (!current) {
        at = 0;
        return null;
      }
      await reveal(current);
      return spellIssue(current);
    },
    async ignoreOnce(i) {
      skip.add(i.key);
    },
    async ignoreAll(i) {
      await proofHost(editor, "proof.ignore", { word: i.word });
    },
    async addToDictionary(i) {
      await proofHost(editor, "proof.learn", { word: i.word });
    },
    async change(i, to, all) {
      const issue = issueFor(i);
      if (!issue) throw new Error("The word isn't there any more. Check again to continue.");
      await show(issue.slide);
      if (!all) return void (await proofHost(editor, "proof.replace", { id: issue.id, text: to }));
      const every = changeAllOrder(issuesFromList(await proofHost(editor, "proof.list", {})), issue);
      // One undo step for every slide's words (the host's `proof.replace {changes}`).
      const changes = (every.length ? every : [issue]).map((x) => ({ id: x.id, text: x.id === issue.id ? to : matchCase(x.word, to) }));
      await proofHost(editor, "proof.replace", { changes });
    },
    // The host's one list when it keeps one (Key), else the engine's.
    async addToAutoCorrect(i, to) {
      if (editor.host?.proofing?.addAutoCorrect) return editor.host?.proofing.addAutoCorrect(i.word, to);
      await editor.run("text.autocorrect", { add: [i.word, to] });
    },
    ...(editor.host?.proofing ? { autoCorrectOptions: () => editor.host?.proofing?.openSettings("autocorrect") } : {}),
    left: () => list.filter((i) => !skip.has(keyOf(i))).length,
  };
}
