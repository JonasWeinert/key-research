// AutoCorrect in notes: Key's one list (Settings › Spelling & AutoCorrect, renderer/spelling),
// applied when a word ends, as in text fields and the office editors. The correction and the
// character that ended the word are one step, so Undo takes back both. Not in code blocks or
// inline code.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { correction, type AutoCorrectRules } from "../../../../apps/key-office/apps/key/src/shared/spelling";
import { currentRules } from "../../../../apps/key-office/apps/key/src/renderer/spelling/client";

export interface NoteAutoCorrectOptions {
  /** The rules now (tests give their own). */
  rules: () => AutoCorrectRules | null;
}

export const NoteAutoCorrect = Extension.create<NoteAutoCorrectOptions>({
  name: "noteAutoCorrect",
  addOptions() {
    return { rules: currentRules };
  },
  addProseMirrorPlugins() {
    const rulesOf = this.options.rules;
    return [
      new Plugin({
        key: new PluginKey("noteAutoCorrect"),
        props: {
          handleTextInput(view, from, to, text) {
            const rules = rulesOf();
            if (!rules || (!rules.replaceText && !rules.capitalizeSentences) || from !== to || text.length !== 1) return false;
            const $from = view.state.doc.resolve(from);
            const parent = $from.parent;
            if (parent.type.spec.code || $from.marks().some((m) => m.type.spec.code)) return false;
            const before = parent.textBetween(0, $from.parentOffset, undefined, "￼");
            const c = correction(before, text, rules);
            if (!c) return false;
            const start = from - c.length;
            const marks = $from.marks();
            const tr = view.state.tr.insertText(c.text, start, from);
            tr.insert(start + c.text.length, view.state.schema.text(text, marks));
            view.dispatch(tr.scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});
