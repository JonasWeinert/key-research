// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { buildSchemaExtensions } from "../../../../../../../plugins/org.key.notes/ui/note-editor/schema";
import { CommandRegistry } from "../commands/registry";
import { installVimEditing, resetVimSurfaces, vimStatus } from "./controller";
import { attachNoteVim, noteLines, noteVimKey } from "./prosemirror";
import { setVimRegister } from "./session";

// jsdom lays nothing out; ProseMirror's scrolling asks for rectangles.
const noRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
const rect = () => new DOMRect(0, 0, 0, 0);
for (const proto of [Element.prototype, Range.prototype] as { getClientRects?: unknown; getBoundingClientRect?: unknown }[]) {
  proto.getClientRects = noRects;
  proto.getBoundingClientRect = rect;
}
document.elementFromPoint = () => null;

let editor: Editor;
let off: () => void;
let uninstall: () => void;
let vim = true;
let registry: CommandRegistry;

function make(content: string, contentType: "markdown" | "html" = "html") {
  const el = document.createElement("div");
  document.body.append(el);
  editor = new Editor({ element: el, extensions: buildSchemaExtensions(), content, contentType });
  off = attachNoteVim(editor);
  editor.view.dom.focus();
  editor.view.dom.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
}
/** The caret at the first occurrence of `text` (plus `offset`). */
function caretAt(text: string, offset = 0) {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(text)) at = pos + node.text!.indexOf(text) + offset;
  });
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
}
function press(keys: string) {
  const results: boolean[] = [];
  for (const token of keys.match(/<[^>]+>|./gu) ?? []) {
    const init: KeyboardEventInit = { bubbles: true, cancelable: true };
    if (token === "<Esc>") init.key = "Escape";
    else if (token === "<C-r>") Object.assign(init, { key: "r", ctrlKey: true });
    else if (token === "<CR>") init.key = "Enter";
    else Object.assign(init, { key: token, shiftKey: token !== token.toLowerCase() });
    const event = new KeyboardEvent("keydown", init);
    editor.view.dom.dispatchEvent(event);
    results.push(event.defaultPrevented);
  }
  return results;
}
/** Insert-mode typing: what the browser would do (beforeinput, then the text in the editor). */
function type(text: string) {
  for (const ch of text) {
    const input = new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: ch });
    editor.view.dom.dispatchEvent(input);
    editor.commands.insertContent(ch);
  }
}
const texts = () => noteLines(editor.state.doc).map(l => l.text);

beforeEach(() => {
  vim = true;
  setVimRegister(null);
  registry = new CommandRegistry();
  uninstall = installVimEditing(window, { enabled: () => vim, keymap: () => ({}), platform: "mac", registry });
});
afterEach(() => {
  off?.(); uninstall?.(); editor?.destroy(); resetVimSurfaces();
  document.body.replaceChildren();
});

describe("notes Vim adapter", () => {
  it("moves and deletes through transactions, one undo step per command", () => {
    make("<p>one two three</p><p>four</p>");
    caretAt("one");
    expect(press("dw")).toEqual([true, true]);
    expect(texts()).toEqual(["two three", "four"]);
    press("x");
    expect(texts()).toEqual(["wo three", "four"]);
    press("u");
    expect(texts()).toEqual(["two three", "four"]);
    press("u");
    expect(texts()).toEqual(["one two three", "four"]);
    press("<C-r>");
    expect(texts()).toEqual(["two three", "four"]);
  });

  it("keeps marks: deletions leave the rest bold, a yanked bold word pastes bold", () => {
    make("<p><strong>bold</strong> plain</p>");
    caretAt("plain");
    press("x");
    expect(editor.getHTML()).toBe("<p><strong>bold</strong> lain</p>");
    caretAt("bold");
    press("ye$p");
    expect(editor.getHTML()).toBe("<p><strong>bold</strong> lain<strong>bold</strong></p>");
  });

  it("deletes and pastes whole blocks with dd and p, keeping their types", () => {
    make("<h2>Title</h2><p>first</p><p>second</p>");
    caretAt("first");
    press("dd");
    expect(editor.getHTML()).toBe("<h2>Title</h2><p>second</p>");
    press("k");
    press("p");
    expect(editor.getHTML()).toBe("<h2>Title</h2><p>first</p><p>second</p>");
    caretAt("Title");
    press("yyjP");
    expect(editor.getHTML()).toBe("<h2>Title</h2><h2>Title</h2><p>first</p><p>second</p>");
    press("ggdGdd");
    expect(texts()).toEqual([""]);
  });

  it("selects in visual mode as the editor's selection", () => {
    make("<p>abcdef</p><p>ghi</p>");
    caretAt("b");
    press("vll");
    const sel = editor.state.selection;
    expect(editor.state.doc.textBetween(sel.from, sel.to)).toBe("bcd");
    expect(vimStatus()?.mode).toBe("visual");
    press("d");
    expect(texts()).toEqual(["aef", "ghi"]);
    press("Vj");
    expect(editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, "\n")).toBe("aef\nghi");
    press("<Esc>");
    expect(vimStatus()?.mode).toBe("normal");
    expect(editor.state.selection.empty).toBe(true);
  });

  it("undoes a change and what was typed after it as one step, as Vim does", () => {
    // Seconds apart, so prosemirror-history's time grouping can't be what joins them.
    let now = 1_000_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 5000));
    try {
      make("<p>one two</p><p>three</p>");
      caretAt("one");
      press("cw");
      type("ONE");
      press("<CR>");
      type("x");
      press("<Esc>");
      expect(texts()).toEqual(["ONE", "x two", "three"]);
      press("u");
      expect(texts()).toEqual(["one two", "three"]);
      press("<C-r>");
      expect(texts()).toEqual(["ONE", "x two", "three"]);
      // A caret moved in insert mode ends the step: what is typed after it is its own.
      caretAt("three");
      press("cw");
      type("a");
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1)));
      type("b");
      press("<Esc>");
      expect(texts()[0]).toBe("bONE");
      press("u");
      expect(texts()).toEqual(["ONE", "x two", "a"]);
      press("u");
      expect(texts()).toEqual(["ONE", "x two", "three"]);
    } finally { clock.mockRestore(); }
  });

  it("leaves insert mode alone (typing, Enter) and repeats the change with .", () => {
    make("<p>a</p><p>b</p>");
    caretAt("a");
    press("A");
    expect(vimStatus()?.mode).toBe("insert");
    expect(press("x")).toEqual([false]);
    type("hi");
    press("<Esc>j.");
    expect(texts()).toEqual(["ahi", "bhi"]);
    press("u");
    expect(texts()).toEqual(["ahi", "b"]);
  });

  it("never touches a composition: IME keys pass in every mode and a commit is recorded", () => {
    make("<p>x</p>");
    caretAt("x");
    const composing = new KeyboardEvent("keydown", { key: "Process", bubbles: true, cancelable: true, isComposing: true });
    editor.view.dom.dispatchEvent(composing);
    expect(composing.defaultPrevented).toBe(false);
    const legacy = new KeyboardEvent("keydown", { key: "a", keyCode: 229, bubbles: true, cancelable: true });
    editor.view.dom.dispatchEvent(legacy);
    expect(legacy.defaultPrevented).toBe(false);
    expect(texts()).toEqual(["x"]);
    press("a");
    editor.view.dom.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "仮名" }));
    editor.commands.insertContent("仮名");
    press("<Esc>");
    caretAt("x");
    press(".");
    expect(texts()).toEqual(["x仮名仮名"]);
  });

  it("draws a block cursor in normal mode only, and nothing at all with Vim off", () => {
    make("<p>abc</p>");
    caretAt("b");
    press("l");
    expect(editor.view.dom.getAttribute("data-vim-mode")).toBe("normal");
    expect(editor.view.dom.querySelector(".ne-vim-cursor")?.textContent).toBe("c");
    press("i");
    expect(editor.view.dom.getAttribute("data-vim-mode")).toBe("insert");
    expect(editor.view.dom.querySelector(".ne-vim-cursor")).toBeNull();
    press("<Esc>");
    vim = false;
    expect(press("x")).toEqual([false]);
    expect(editor.view.dom.hasAttribute("data-vim-mode")).toBe(false);
    expect(editor.view.dom.querySelector(".ne-vim-cursor")).toBeNull();
    expect(noteVimKey.getState(editor.state)?.mode).toBeNull();
  });

  it("registers the Vim keys as remappable commands only while Vim is on", () => {
    make("<p>abc</p>");
    press("l");
    expect(registry.get("vim.down")?.keys?.mac).toEqual(["j"]);
    expect(registry.available("vim.down", {})).toBe(true);
    press("i");
    expect(registry.available("vim.down", {})).toBe(false);
    expect(registry.available("vim.normalMode", {})).toBe(true);
    press("<Esc>");
    vim = false;
    press("l");
    expect(registry.get("vim.down")).toBeUndefined();
  });
});
