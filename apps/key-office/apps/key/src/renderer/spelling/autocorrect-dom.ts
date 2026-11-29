// AutoCorrect in Key's own text fields, text areas and plain editable text (canvas cards' text,
// titles, comments): Key's one list, applied when a word ends, as in the note editor
// (note-editor/autocorrect.ts) and the office editors. Not in ProseMirror (the note editor does
// its own, through its transactions), not in fields that opt out (`autocorrect="off"`, as the
// office editors' input sink does, or `data-no-autocorrect`), not in passwords, e-mail
// addresses, URLs, numbers or search boxes.
import { correction, type AutoCorrectRules } from "../../shared/spelling";
import { currentRules } from "./client";

const TEXT_TYPES = new Set(["text", ""]);

/** Whether AutoCorrect applies in `el`. */
export function autoCorrects(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement | HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.closest("[data-no-autocorrect], .ProseMirror, [autocorrect='off']")) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly;
  if (el instanceof HTMLInputElement) return TEXT_TYPES.has(el.type) && !el.readOnly && el.getAttribute("role") !== "combobox" && el.getAttribute("role") !== "searchbox";
  return el.isContentEditable;
}

/** Applies a correction in a field: the text before the caret, just before `typed` went in. */
function fixField(el: HTMLInputElement | HTMLTextAreaElement, rules: AutoCorrectRules): void {
  const at = el.selectionStart ?? 0;
  if (at !== el.selectionEnd || at < 2) return;
  const typed = el.value.slice(at - 1, at);
  const before = el.value.slice(0, at - 1);
  const line = before.slice(before.lastIndexOf("\n") + 1);
  const c = correction(line, typed, rules);
  if (!c) return;
  el.setRangeText(c.text, at - 1 - c.length, at - 1, "end");
  el.setSelectionRange(at - 1 - c.length + c.text.length + 1, at - 1 - c.length + c.text.length + 1);
  // React keeps its own copy of the value: tell it, as typing would.
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Applies a correction in editable text: the text node before the caret. */
function fixEditable(rules: AutoCorrectRules): void {
  const sel = window.getSelection();
  if (!sel || !sel.isCollapsed || !sel.anchorNode || sel.anchorNode.nodeType !== Node.TEXT_NODE) return;
  const node = sel.anchorNode as Text;
  const at = sel.anchorOffset;
  if (at < 2) return;
  const typed = node.data.slice(at - 1, at);
  const c = correction(node.data.slice(0, at - 1), typed, rules);
  if (!c) return;
  const start = at - 1 - c.length;
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, at - 1);
  sel.removeAllRanges();
  sel.addRange(range);
  // Through the editing command, so the page's undo takes it back.
  document.execCommand("insertText", false, c.text);
  const after = sel.anchorNode && sel.anchorNode.nodeType === Node.TEXT_NODE ? sel.anchorOffset + 1 : 0;
  if (after && sel.anchorNode) sel.collapse(sel.anchorNode, Math.min(after, (sel.anchorNode as Text).data.length));
}

let installed = false;

/** Listens once for the whole page. */
export function installAutoCorrect(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  currentRules();
  document.addEventListener(
    "input",
    (e) => {
      const ev = e as InputEvent;
      if (ev.inputType !== "insertText" || !ev.data || ev.data.length !== 1 || ev.isComposing) return;
      const rules = currentRules();
      if (!rules || (!rules.replaceText && !rules.capitalizeSentences)) return;
      const el = ev.target as Element | null;
      if (!autoCorrects(el)) return;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) fixField(el, rules);
      else fixEditable(rules);
    },
    true,
  );
}
