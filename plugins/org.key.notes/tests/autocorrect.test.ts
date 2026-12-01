// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { autoCorrectRules, DEFAULT_SPELLING } from "../../../apps/key-office/apps/key/src/shared/spelling";
import { NoteAutoCorrect } from "../ui/note-editor/autocorrect";

let editor: Editor | null = null;
afterEach(() => editor?.destroy());

/** Types `text` at the end, a character at a time, as the view's text input does. */
function type(e: Editor, text: string) {
  for (const ch of text) {
    const { from, to } = e.state.selection;
    const handled = e.view.someProp("handleTextInput", (f) => f(e.view, from, to, ch, () => e.state.tr.insertText(ch, from, to)));
    if (!handled) e.view.dispatch(e.state.tr.insertText(ch, from, to));
  }
}

describe("AutoCorrect in notes", () => {
  it("corrects with Key's list when a word ends, and not in code", () => {
    const rules = autoCorrectRules({ ...DEFAULT_SPELLING.autocorrect, capitalizeSentences: true });
    editor = new Editor({ element: document.createElement("div"), extensions: [StarterKit, NoteAutoCorrect.configure({ rules: () => rules })], content: "<p></p>" });
    editor.commands.focus("end");
    type(editor, "i think teh plan works. then go ");
    expect(editor.getText()).toBe("I think the plan works. Then go ");
    editor.commands.setContent("<pre><code>a </code></pre>");
    // The end of the code block's text (a paragraph follows it).
    editor.commands.setTextSelection(3);
    type(editor, "teh ");
    expect(editor.getText().trimEnd()).toBe("a teh");
  });

  it("leaves text alone without rules", () => {
    editor = new Editor({ element: document.createElement("div"), extensions: [StarterKit, NoteAutoCorrect.configure({ rules: () => null })], content: "<p></p>" });
    editor.commands.focus("end");
    type(editor, "teh ");
    expect(editor.getText()).toBe("teh ");
  });
});
