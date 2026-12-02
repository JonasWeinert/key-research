// Proofing in the DOCX editor on the office kit's shared pieces (`@key/office-kit/proofing`): the
// Spelling & Grammar pane walking WordCraft's `review.spelling`, the context menu's proofing rows,
// the status bar's items and F7 / ⇧F7. WordCraft draws the squiggles in its own layout; the host
// shares the dictionaries with decks (plugins/org.key.office/crates/key-office/docx/src/spell.rs).
import { engine } from "@key/office-kit/dialogs/form";
import { read } from "@key/office-kit/panes/kit";
import { attachProofingKeys, checkSpelling, registerSpellingPane, type ProofActions, type ProofingStatusState, type SpellIssue, type SpellingSource } from "@key/office-kit/proofing";
import { runCommand } from "@key/office-kit/ribbon/util";
import type { EditorController, EditorSnapshot } from "@key/office-kit/state/editor";
import { docxRegistry, registerUiCommand } from "../state/editor";

/** An issue as WordCraft's `review.spelling` / `review.suggestions` answer it. */
export interface EngineIssue {
  start?: unknown;
  end?: unknown;
  text?: string;
  kind?: "spelling" | "grammar";
  message?: string;
  suggestions?: string[];
  lang?: string;
  done?: boolean;
  before?: string;
  after?: string;
}

/** The engine's issue as the pane's (null once the check is complete). */
export function spellIssue(i: EngineIssue | null | undefined): SpellIssue | null {
  if (!i || i.done || !i.text) return null;
  return {
    key: `${JSON.stringify(i.start ?? null)}|${i.text}`,
    kind: i.kind === "grammar" ? "grammar" : "spelling",
    word: i.text,
    message: i.message,
    lang: i.lang,
    suggestions: Array.isArray(i.suggestions) ? i.suggestions.filter((s): s is string => typeof s === "string") : [],
    before: i.before,
    after: i.after,
  };
}

/** The pane's walk on WordCraft: `review.spelling` selects each issue from the caret on (wrapping
 *  once when a check starts), and Change, Ignore All and Add to Dictionary act on the selection. */
export function docxSpelling(editor: EditorController): SpellingSource {
  // After Change All the caret may be anywhere: the next step wraps.
  let wrap = false;
  return {
    async next(restart) {
      const i = await engine<EngineIssue>(editor, "review.spelling", { wrap: restart || wrap });
      wrap = false;
      return spellIssue(i);
    },
    // The issue is selected: the walk goes on from its end.
    ignoreOnce: async () => {},
    ignoreAll: async (i) => void (await engine(editor, "review.ignoreAll", { word: i.word })),
    addToDictionary: async (i) => void (await engine(editor, "review.addToDictionary", { word: i.word })),
    async change(i, to, all) {
      if (!all) return void (await engine(editor, "review.applySuggestion", { text: to }));
      await engine(editor, "edit.replaceAll", { text: i.word, with: to, wholeWord: true, matchCase: true });
      wrap = true;
    },
    // The host's one list when it keeps one (Key), else the engine's.
    addToAutoCorrect: async (i, to) =>
      editor.host?.proofing?.addAutoCorrect ? editor.host?.proofing.addAutoCorrect(i.word, to) : void (await engine(editor, "tools.autocorrect", { add: { from: i.word, to } })),
    autoCorrectOptions: () => editor.openDialog("autoCorrect"),
    readAloud: () => void editor.run("review.readAloud", {}),
    async stale(i) {
      const now = spellIssue(await read<EngineIssue | null>(editor, "review.suggestions", {}));
      return !now || now.key !== i.key;
    },
  };
}

registerSpellingPane(docxRegistry, docxSpelling);
// Home › Editor is Word's other name for the same check.
registerUiCommand("review.editor", (editor) => checkSpelling(editor));

/** The context menu's proofing rows act on the issue at the caret (the right-click put it there). */
export const docxProofActions: ProofActions = {
  replace: (editor, text) => void runCommand(editor, "review.applySuggestion", { text }),
  ignoreAll: (editor) => void runCommand(editor, "review.ignoreAll"),
  addToDictionary: (editor) => void runCommand(editor, "review.addToDictionary"),
};

/** The status bar's proofing item: issues in the whole document, as the layout marks them. */
export function docxProofingStatus(s: EditorSnapshot): ProofingStatusState {
  const extra = s.format.extra ?? {};
  const issues = extra.proofingIssues;
  return { on: extra.proofing !== false, issues: typeof issues === "number" ? issues : null, scope: "document" };
}

/** F7 and ⇧F7, as in the deck editor (before WordCraft's keymap, which would only select the issue). */
export function attachProofing(editor: EditorController): void {
  attachProofingKeys(editor);
}
